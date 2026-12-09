// Tutor rule changes: late-cancel fee, price caps, address reminders, report deadline and old time-change requests
import { prisma } from '../config/prisma.js'
import { api, makeAdmin, makeBooking, makeParent, makeTutor, nextDate, MONDAY, resetDb, startServer, stopServer } from './helpers.js'
import { expireRescheduleRequests, flagMissingReports, sendAddressReminders, sendReportReminders } from '../services/lifecycle.service.js'

const HOUR = 3_600_000
let t, p, admin
beforeAll(async () => {
  await resetDb()
  await startServer()
  t = await makeTutor()
  p = await makeParent()
  admin = await makeAdmin()
})
afterAll(stopServer)

const lessonAt = (startAt, extra = {}) => makeBooking({ tutor: t.tutor, parent: p.parent, child: p.child, date: nextDate(MONDAY), status: 'CONFIRMED',
  extra: { startAt, endAt: new Date(startAt.getTime() + HOUR), ...extra } })
const paid = (b, amount = 100) => prisma.payment.create({ data: { bookingId: b.id, amount, commissionRate: 10, commissionAmount: amount / 10, status: 'PAID', paidAt: new Date() } })
async function tutorCancel(b) {
  const { updatedAt } = await prisma.booking.findUnique({ where: { id: b.id } })
  return api(t.token).post('/tutor/bookings/' + b.id, { action: 'cancel', version: updatedAt.toISOString(), reason: 'I am unwell.' })
}

test('a tutor cancelling a paid lesson inside 24 hours pays 10% of the fee; earlier cancellations cost nothing', async () => {
  const late = await lessonAt(new Date(Date.now() + 5 * HOUR))
  await paid(late)
  expect((await tutorCancel(late)).status).toBe(200)
  const fee = await prisma.tutorPenalty.findFirst({ where: { bookingId: late.id } })
  expect(fee).toMatchObject({ kind: 'LATE_CANCELLATION' })
  expect(Number(fee.amount)).toBe(10)
  const earnings = await api(t.token).get('/tutor/earnings')
  expect(earnings.penalties.map(x => [x.kind, Number(x.penaltyAmount)])).toEqual([['LATE_CANCELLATION', 10]])

  const early = await lessonAt(new Date(Date.now() + 30 * HOUR))
  await paid(early)
  expect((await tutorCancel(early)).status).toBe(200)
  expect(await prisma.tutorPenalty.count({ where: { bookingId: early.id } })).toBe(0)
})

test('proposed prices, counter-offers and per-tutor commission have the same ceilings as the profile', async () => {
  const b = await makeBooking({ tutor: t.tutor, parent: p.parent, child: p.child, date: nextDate(MONDAY), start: '09:00' })
  const counter = await api(t.token).post('/tutor/bookings/' + b.id, { action: 'counter', version: b.updatedAt.toISOString(), price: 600 })
  expect(counter.status).toBe(400)
  expect((await api(admin.token).patch(`/admin/rates/${t.tutor.id}`, { kind: 'COMMISSION', previous: 10, rate: 30, reason: 'Too high' })).status).toBe(400)
})

test('admin can put a tutor back on the base commission', async () => {
  const other = await makeTutor()
  const rates = () => api(admin.token).get('/admin/rates').then(r => r.tutors.find(x => x.id === other.tutor.id))
  expect((await api(admin.token).patch(`/admin/rates/${other.tutor.id}`, { kind: 'COMMISSION_BASE', previous: 10, reason: 'Reset' })).status).toBe(400)
  expect((await api(admin.token).patch(`/admin/rates/${other.tutor.id}`, { kind: 'COMMISSION', previous: 10, rate: 15, reason: 'Trial rate' })).status).toBe(204)
  expect(await rates()).toMatchObject({ ownCommission: true })
  expect((await api(admin.token).patch(`/admin/rates/${other.tutor.id}`, { kind: 'COMMISSION_BASE', previous: 15, reason: 'Trial ended' })).status).toBe(204)
  expect(await rates()).toMatchObject({ ownCommission: false })
  expect((await prisma.tutorProfile.findUnique({ where: { id: other.tutor.id } })).commissionRate).toBeNull()
})

test('parents are reminded about a missing lesson address once, then again in the last 24 hours', async () => {
  const b = await lessonAt(new Date(Date.now() + 48 * HOUR), { teachingMode: 'PHYSICAL' })
  const count = () => prisma.notification.count({ where: { userId: p.user.id, type: 'ADDRESS_REMINDER' } })
  await sendAddressReminders()
  await sendAddressReminders()
  expect(await count()).toBe(1)
  await sendAddressReminders(new Date(b.startAt.getTime() - 2 * HOUR))
  expect(await count()).toBe(2)
  await sendAddressReminders(new Date(b.startAt.getTime() - HOUR))
  expect(await count()).toBe(2)
})

test('a missing report gets reminders and, after 24 hours, an admin attendance review', async () => {
  const b = await lessonAt(new Date(Date.now() - 2 * HOUR))
  const reminders = () => prisma.notification.count({ where: { userId: t.user.id, type: 'REPORT_REMINDER' } })
  await sendReportReminders()
  await sendReportReminders()
  expect(await reminders()).toBe(1)
  await sendReportReminders(new Date(b.endAt.getTime() + 20 * HOUR))
  expect(await reminders()).toBe(2)

  expect((await flagMissingReports()).flagged).toBe(0)
  const later = new Date(b.endAt.getTime() + 24 * HOUR + 1000)
  expect((await flagMissingReports(later)).flagged).toBe(1)
  expect((await flagMissingReports(later)).flagged).toBe(0)
  expect(await prisma.complaint.count({ where: { bookingId: b.id, category: 'Missed check-in' } })).toBe(1)
  expect(await prisma.notification.count({ where: { userId: admin.user.id, title: 'Lesson report missing' } })).toBe(1)
})

test('an unanswered time-change request closes once the lesson starts', async () => {
  const b = await lessonAt(new Date(Date.now() + 2 * HOUR))
  const request = await prisma.rescheduleRequest.create({ data: { bookingId: b.id, requestedById: p.user.id,
    newStartAt: new Date(Date.now() + 72 * HOUR), newEndAt: new Date(Date.now() + 73 * HOUR) } })
  expect((await expireRescheduleRequests()).expired).toBe(0)
  expect((await expireRescheduleRequests(b.startAt)).expired).toBe(1)
  expect((await prisma.rescheduleRequest.findUnique({ where: { id: request.id } })).status).toBe('REJECTED')
  expect(await prisma.notification.count({ where: { userId: p.user.id, type: 'RESCHEDULE_EXPIRED' } })).toBe(1)
})
