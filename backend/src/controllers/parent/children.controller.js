import { childPhotoFields, mediaLink, privateAsset, unsignedReference } from '../../services/privateMedia.js'
import { assertCleanImage } from '../../services/imageModeration.service.js'
import { z } from 'zod'
import { prisma } from '../../config/prisma.js'
import { AppError } from '../../utils/AppError.js'
import { LANGUAGES, MAX_GRADE } from '../../data/catalog.js'
import { currentSchoolYear } from '../../services/progression.service.js'
import { checkSubjectsFitLevel, cleanSubjects, subjectColumns, subjectFields, subjectsOf } from '../../utils/childSubjects.js'
import { imageUrl, optionalText, personName, ymd } from '../../utils/validators.js'
import { attendanceReviewInclude, attendanceSource, attendanceTracked, buildChildReport, toSummaryDto } from '../../services/progress.service.js'

const childSchema = z
  .object({
    name: personName("Child's name", 60),
    educationLevel: z.enum(['KINDERGARTEN', 'PRIMARY', 'SECONDARY'], { message: 'Choose an education level' }),
    grade: z.coerce.number({ message: 'Choose a grade' }).int('Choose a grade').min(1, 'Choose a grade'),
    ...subjectFields,
    notes: optionalText(500, 'Notes'),
    preferredLanguage: z.enum(LANGUAGES, { message: 'Choose a language from the list' }).optional().nullable(),
    goals: optionalText(300, 'Academic goals'),
    photoUrl: imageUrl().optional().nullable(),
  })
  .refine((d) => d.grade <= MAX_GRADE[d.educationLevel], { message: 'That grade does not exist for the chosen level', path: ['grade'] })
  .superRefine(checkSubjectsFitLevel)

// What to store: the request without its subject fields, plus the cleaned list in both columns
const toColumns = (data) => {
  const { subjects: _list, subject: _one, ...rest } = data
  return { ...rest, ...subjectColumns(cleanSubjects(data)) }
}

async function photoColumns(data, parentId, current = null) {
  if (data.photoUrl == null) return data
  const asset = privateAsset(data.photoUrl, 'wondertutor/children/' + parentId)
  if (!asset || asset.format === 'pdf') throw new AppError(400, 'Upload a private child photo through WonderTutor. Public photos and another family’s photos cannot be used.')
  const photoUrl = unsignedReference(data.photoUrl)
  if (photoUrl !== current) await assertCleanImage(photoUrl) // only new photos are checked
  return { ...data, photoUrl }
}

export const toChildDto = (c) => ({
  id: c.id,
  publicId: c.publicId,
  name: c.name,
  educationLevel: c.educationLevel,
  grade: c.grade,
  subjects: subjectsOf(c),
  subject: subjectsOf(c)[0] ?? null, // the first one, for screens that show a single subject
  notes: c.notes,
  preferredLanguage: c.preferredLanguage,
  goals: c.goals,
  gradeYear: c.gradeYear,
  ...childPhotoFields(c),
  bookingCount: c._count?.bookings ?? undefined,
})

// Ownership check used by every child route: a parent can only touch their own children
async function ownChild(req) {
  const child = await prisma.child.findFirst({ where: { id: Number(req.params.id), parentId: req.parent.id } })
  if (!child) throw new AppError(404, 'Child not found')
  return child
}

export async function listChildren(req, res) {
  const children = await prisma.child.findMany({
    where: { parentId: req.parent.id },
    orderBy: { createdAt: 'asc' },
    include: { _count: { select: { bookings: true } } },
  })
  res.json({ children: children.map(toChildDto) })
}

export async function createChild(req, res) {
  const data = await photoColumns(childSchema.parse(req.body), req.parent.id)
  // gradeYear: the grade the parent entered is true for this school year, so the January progression starts from here
  const child = await prisma.child.create({ data: { ...toColumns(data), gradeYear: currentSchoolYear(), parentId: req.parent.id } })
  res.status(201).json({ child: toChildDto(child) })
}

export async function updateChild(req, res) {
  const existing = await ownChild(req)
  const data = await photoColumns(childSchema.parse(req.body), req.parent.id, existing.photoUrl)
  // Changing the level or grade (a correction, or a child repeating a year) is true for this year, so it is not moved up again
  const gradeChanged = data.educationLevel !== existing.educationLevel || data.grade !== existing.grade
  const child = await prisma.child.update({ where: { id: existing.id }, data: { ...toColumns(data), ...((gradeChanged || existing.gradeYear == null) && { gradeYear: currentSchoolYear() }) } })
  res.json({ child: toChildDto(child) })
}

export async function deleteChild(req, res) {
  const existing = await ownChild(req)
  // Bookings keep a reference to the child (lesson history, payments), so a child with bookings can't be removed
  const bookings = await prisma.booking.count({ where: { childId: existing.id } })
  if (bookings > 0) throw new AppError(409, 'This child has lesson history and cannot be removed.')
  await prisma.child.delete({ where: { id: existing.id } })
  res.json({ message: 'Child removed' })
}

// GET /parent/children/:id/progress : the child's learning journey, built from completed lessons.
// Attendance (check-in photo, times) and session summaries are written by the Tutor Portal; parents only read them.
// Both lesson modes now record check-in/out. Legacy online lessons without a
// tracking record stay outside the attendance denominator.
export async function childProgress(req, res) {
  const child = await ownChild(req)
  const tutorSelect = { include: { user: { select: { fullName: true, profilePhotoUrl: true } } } }
  const [lessons, next] = await Promise.all([
    prisma.booking.findMany({
      where: { childId: child.id, status: 'COMPLETED' },
      include: { tutor: tutorSelect, attendance: true, summary: true, review: true, complaints: attendanceReviewInclude },
      orderBy: { startAt: 'desc' },
    }),
    prisma.booking.findFirst({
      where: { childId: child.id, status: 'CONFIRMED', startAt: { gt: new Date() } },
      include: { tutor: tutorSelect },
      orderBy: { startAt: 'asc' },
    }),
  ])

  const hours = (b) => (b.endAt - b.startAt) / 3_600_000
  const bySubject = {}
  for (const b of lessons) {
    const s = (bySubject[b.subject] ||= { subject: b.subject, lessons: 0, hours: 0, tutors: new Set(), lastLessonAt: b.startAt })
    s.lessons++
    s.hours += hours(b)
    s.tutors.add(b.tutor.user.fullName)
  }
  const physical = lessons.filter((b) => b.teachingMode === 'PHYSICAL')
  const checkedIn = lessons.filter((b) => b.attendance?.checkInAt)

  res.json({
    child: toChildDto(child),
    stats: {
      completedLessons: lessons.length,
      totalHours: Math.round(lessons.reduce((t, b) => t + hours(b), 0) * 10) / 10,
      physicalLessons: physical.length,
      attendanceTrackedLessons: lessons.filter(attendanceTracked).length,
      checkedInLessons: checkedIn.length,
      adminConfirmedLessons: lessons.filter(b => attendanceSource(b) === 'ADMIN_REVIEW').length,
      summariesReceived: lessons.filter((b) => b.summary).length,
      firstLessonAt: lessons.length ? lessons[lessons.length - 1].startAt : null,
    },
    subjects: Object.values(bySubject)
      .map((s) => ({ ...s, hours: Math.round(s.hours * 10) / 10, tutors: [...s.tutors] }))
      .sort((a, b) => b.lessons - a.lessons),
    nextLesson: next && { id: next.id, publicId: next.publicId, subject: next.subject, startAt: next.startAt, endAt: next.endAt, tutorName: next.tutor.user.fullName, teachingMode: next.teachingMode },
    timeline: lessons.map((b) => ({
      bookingId: b.id,
      bookingPublicId: b.publicId,
      subject: b.subject,
      startAt: b.startAt,
      endAt: b.endAt,
      teachingMode: b.teachingMode,
      attendanceSource: attendanceSource(b),
      tutor: { id: b.tutorId, name: b.tutor.user.fullName, photoUrl: b.tutor.user.profilePhotoUrl },
      attendance: b.attendance && { checkInAt: b.attendance.checkInAt, checkOutAt: b.attendance.checkOutAt, checkInPhotoUrl: mediaLink(b.attendance.checkInPhotoUrl, 'wondertutor/attendance/' + b.id) },
      summary: b.summary && toSummaryDto(b.summary),
      rating: b.review?.rating ?? null,
    })),
  })
}

// GET /parent/children/:id/report?from=&to=&subject=
// A progress report for one child over a period: totals, a line per subject, and every lesson with what the tutor wrote.
// It is built from the same completed lessons as the progress page, so the two never disagree.
const reportQuery = z
  .object({ from: ymd('Use a real date like 2026-01-01').optional(), to: ymd('Use a real date like 2026-12-31').optional(), subject: z.string().trim().max(60).optional() })
  .refine((q) => !q.from || !q.to || q.from <= q.to, { message: 'The start date must be on or before the end date', path: ['to'] })

export async function childReport(req, res) {
  const child = await ownChild(req)
  const q = reportQuery.parse(Object.fromEntries(Object.entries(req.query).filter(([, v]) => v !== '')))
  // The calculation is shared with the AI assistant (services/progress.service.js)
  const report = await buildChildReport(child, q)
  res.json({
    generatedAt: new Date(),
    child: toChildDto(child),
    parentName: req.user.fullName,
    ...report,
    lessons: report.lessons.map(({ tutorId: _t, ...l }) => l), // page contract unchanged
  })
}
