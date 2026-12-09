// Booking housekeeping that runs on a timer, so no booking is left hanging and nobody forgets a lesson.
//
//  1. Requests the tutor never answered (PENDING) or counter-offers the parent never answered (COUNTER_OFFERED)
//     expire 3 hours before the lesson, the last moment a tutor can accept.
//  2. Unpaid holds expire at their pay-by time or one hour before the lesson, whichever comes first,
//     which gives the tutor a clear answer and frees the slot for other parents.
//  3. Parents and tutors get an in-app reminder once, during the 24 hours before a confirmed lesson. The parent also gets
//     an email (unless they switched reminder emails off in My Profile).
//  4. A parent whose booking is waiting for payment gets one reminder (in-app and email) when the payment deadline is
//     six hours away or closer.
//  5. A physical lesson with no confirmed address: the parent is reminded when it is found and again in the last 24 hours,
//     because the tutor cannot accept or check in without it.
//  6. Lesson reports: the tutor is reminded when the lesson ends and 6 hours before the 24-hour deadline. A lesson with
//     no report after 24 hours goes to admin as an attendance review, and admin decides whether the tutor is paid.
//  7. A time-change request nobody answered closes once the lesson (or the proposed new time) has started.
//
// Nothing here moves money: an expired booking was never paid. Each function takes `now` so tests can control time.
import { prisma } from '../config/prisma.js'
import { notify, notifyWithEmail } from './notification.service.js'
import { promoteChildren } from './progression.service.js'
import { publicReference } from '../utils/publicIds.js'
import { cleanupExpiredSessions } from './session.service.js'
import { expireCancellationChoices, expireCancellationResponses, remindCancellationResponses } from './cancellationChoice.service.js'
import { retryVerificationCleanups } from './verificationCleanup.js'
import { retryAttendanceEvidenceCleanups } from './attendanceEvidenceCleanup.js'
import { retryPaymentEmails } from './paymentEmailDelivery.js'
import { hasConfirmedLessonLocation } from './lessonLocation.service.js'
import { MISSED_CHECK_IN, REPORT_DUE_MS, reportDue } from './lessonSession.service.js'
import { openAttendanceRefund } from './attendanceRefund.js'
import { attendanceResponseDeadline } from './attendanceResponse.js'

import { paymentDeadline, PAYMENT_DEADLINE_MINUTES, ACCEPT_CUTOFF_HOURS } from './paymentWindow.js'
export { PAYMENT_DEADLINE_MINUTES }
export const REMINDER_HOURS = 24
export const PAYMENT_REMINDER_HOURS = 6
const OFF_NOTE = 'You get reminder emails because they are switched on in My Profile > Privacy & account. You can switch them off there.'

const when = (d) =>
  new Date(d).toLocaleString('en-MY', { timeZone: 'Asia/Kuala_Lumpur', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

async function expire(booking, reason, parentMessage) {
  // updateMany with the old status: if the parent or tutor acted at the same moment, their action wins
  const { count } = await prisma.booking.updateMany({
    where: { id: booking.id, status: booking.status, startAt: booking.startAt, payBy: booking.payBy },
    data: { status: 'CANCELLED', cancelReason: reason, cancelledById: null },
  })
  if (!count) return false
  await prisma.payment.updateMany({ where: { bookingId: booking.id, status: 'PENDING' }, data: { status: 'FAILED' } })
  await notify(booking.parent.userId, { type: 'BOOKING_EXPIRED', title: 'Booking expired', message: parentMessage, link: `/parent/bookings?booking=${publicReference(booking)}` })
  await notify(booking.tutor.userId, { type: 'BOOKING_EXPIRED', title: 'Booking expired', message: `The ${booking.subject} booking on ${when(booking.startAt)} expired: ${reason.replace(/^Expired: /, '')}.`, link: '/tutor/bookings' })
  return true
}

export async function expireStaleBookings(now = new Date()) {
  const include = { parent: true, tutor: true }
  // Nobody can accept within the last 3 hours, so an unanswered request closes then
  const acceptEnd = new Date(now.getTime() + ACCEPT_CUTOFF_HOURS * 3_600_000)
  const unanswered = await prisma.booking.findMany({ where: { status: { in: ['PENDING', 'COUNTER_OFFERED'] }, startAt: { lte: acceptEnd } }, include })
  const deadline = new Date(now.getTime() + PAYMENT_DEADLINE_MINUTES * 60_000)
  const unpaid = await prisma.booking.findMany({ where: { status: 'AWAITING_PAYMENT', OR: [{ startAt: { lte: deadline } }, { payBy: { lte: now } }] }, include })

  let expired = 0
  for (const b of unanswered) {
    const ok = b.status === 'PENDING'
      ? await expire(b, 'Expired: the tutor did not respond at least 3 hours before the lesson', `Your ${b.subject} request for ${when(b.startAt)} expired because the tutor did not respond in time. You can book another tutor or time.`)
      : await expire(b, 'Expired: the counter-offer was not answered at least 3 hours before the lesson', `The counter-offer for your ${b.subject} lesson on ${when(b.startAt)} expired. You can send a new request.`)
    if (ok) expired++
  }
  for (const b of unpaid) {
    const reason = b.payBy && b.payBy < new Date(b.startAt - PAYMENT_DEADLINE_MINUTES * 60_000) ? 'Expired: payment was not completed within 24 hours' : 'Expired: payment was not completed at least 1 hour before the lesson'
    if (await expire(b, reason, `Your ${b.subject} lesson on ${when(b.startAt)} was released because the payment deadline passed.`)) expired++
  }
  return { expired }
}

export async function sendLessonReminders(now = new Date()) {
  const until = new Date(now.getTime() + REMINDER_HOURS * 3_600_000)
  const lessons = await prisma.booking.findMany({
    where: { status: 'CONFIRMED', startAt: { gt: now, lte: until } },
    include: { parent: { include: { user: true } }, tutor: true, child: true },
  })
  let sent = 0
  for (const b of lessons) {
    const link = `/parent/bookings?booking=${publicReference(b)}`
    // One reminder per lesson: the notification itself is the record that it was sent
    const already = await prisma.notification.findFirst({ where: { userId: b.parent.userId, type: 'LESSON_REMINDER', link: { in: [link, `/parent/bookings?booking=${b.id}`] } } })
    if (already) continue
    const how = b.teachingMode === 'ONLINE' ? 'online (the meeting link is in My Bookings)' : `at ${b.location || 'the agreed location'}`
    await remind(b.parent.user, { type: 'LESSON_REMINDER', title: 'Lesson reminder', message: `${b.child.name}'s ${b.subject} lesson is on ${when(b.startAt)}, ${how}.`, link })
    await notify(b.tutor.userId, { type: 'LESSON_REMINDER', title: 'Lesson reminder', message: `You have a ${b.subject} lesson with ${b.child.name} on ${when(b.startAt)}.`, link: `/tutor/bookings?booking=${b.id}` })
    sent++
  }
  return { sent }
}

// In-app always; by email too when the person has reminder emails on and the account is active
async function remind(user, payload) {
  if (user.status === 'ACTIVE' && user.emailReminders) await notifyWithEmail(user, payload, { note: OFF_NOTE })
  else await notify(user.id, payload)
}

// Remind once during the final six hours of the payment window.
export async function sendPaymentReminders(now = new Date()) {
  const horizon = new Date(now.getTime() + PAYMENT_DEADLINE_MINUTES * 60_000 + PAYMENT_REMINDER_HOURS * 3_600_000)
  const deadline = new Date(now.getTime() + PAYMENT_DEADLINE_MINUTES * 60_000)
  const unpaid = await prisma.booking.findMany({
    // startAt after the deadline: bookings that are about to expire are released by expireStaleBookings instead
    where: { status: 'AWAITING_PAYMENT', startAt: { gt: deadline }, AND: [
      { OR: [{ payBy: null }, { payBy: { gt: now } }] },
      { OR: [{ startAt: { lte: horizon } }, { payBy: { lte: new Date(now.getTime() + PAYMENT_REMINDER_HOURS * 3_600_000) } }] },
    ] },
    include: { parent: { include: { user: true } }, child: true },
  })
  let sent = 0
  for (const b of unpaid) {
    const link = `/parent/payments?booking=${publicReference(b)}`
    const already = await prisma.notification.findFirst({ where: { userId: b.parent.userId, type: 'PAYMENT_REMINDER', link: { in: [link, `/parent/payments?booking=${b.id}`] } } })
    if (already) continue
    const payBy = when(paymentDeadline(b))
    await remind(b.parent.user, {
      type: 'PAYMENT_REMINDER',
      title: 'Payment due soon',
      message: `Please pay for ${b.child.name}'s ${b.subject} lesson by ${payBy}. If it is not paid by then, the time is given to other parents.`,
      link,
    })
    sent++
  }
  return { sent }
}

export async function sendAddressReminders(now = new Date()) {
  const lessons = await prisma.booking.findMany({
    where: { teachingMode: 'PHYSICAL', status: { in: ['PENDING', 'COUNTER_OFFERED', 'AWAITING_PAYMENT', 'CONFIRMED'] }, startAt: { gt: now } },
    include: { parent: { include: { user: true } }, child: true },
  })
  let sent = 0
  for (const b of lessons) {
    if (hasConfirmedLessonLocation(b)) continue
    const link = `/parent/bookings?booking=${publicReference(b)}`
    const before = await prisma.notification.count({ where: { userId: b.parent.userId, type: 'ADDRESS_REMINDER', link } })
    const lastDay = b.startAt - now <= REMINDER_HOURS * 3_600_000
    if (before >= 2 || (before === 1 && !lastDay)) continue
    await remind(b.parent.user, {
      type: 'ADDRESS_REMINDER',
      title: 'Add the lesson address',
      message: `Please add the full address and map pin for ${b.child.name}'s ${b.subject} lesson on ${when(b.startAt)}. The tutor cannot accept or check in without it.`,
      link,
    })
    sent++
  }
  return { sent }
}

const REPORT_LAST_REMINDER_MS = 6 * 3_600_000

export async function sendReportReminders(now = new Date()) {
  const lessons = await prisma.booking.findMany({
    where: { status: 'CONFIRMED', summary: { is: null }, endAt: { lte: now, gt: new Date(now.getTime() - REPORT_DUE_MS) } },
    include: { tutor: true, child: true },
  })
  let sent = 0
  for (const b of lessons) {
    const link = `/tutor/bookings/${publicReference(b)}/session`
    const before = await prisma.notification.count({ where: { userId: b.tutor.userId, type: 'REPORT_REMINDER', link } })
    const lastHours = reportDue(b) - now <= REPORT_LAST_REMINDER_MS
    if (before >= 2 || (before === 1 && !lastHours)) continue
    await notify(b.tutor.userId, { type: 'REPORT_REMINDER', title: 'Lesson report due',
      message: `Please check out and submit the report for ${b.child.name}'s ${b.subject} lesson by ${when(reportDue(b))}. After that, admin reviews the lesson before you are paid.`, link })
    sent++
  }
  return { sent }
}

// No report 24 hours after the lesson: open an attendance review so admin decides whether the lesson is paid
export async function flagMissingReports(now = new Date()) {
  const due = await prisma.booking.findMany({
    where: { status: 'CONFIRMED', summary: { is: null }, endAt: { lte: new Date(now.getTime() - REPORT_DUE_MS) }, complaints: { none: { category: MISSED_CHECK_IN } } },
    select: { id: true },
  })
  let flagged = 0
  for (const { id } of due) {
    const done = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM Booking WHERE id = ${id} FOR UPDATE`
      const b = await tx.booking.findUnique({ where: { id }, include: { summary: true, tutor: true, parent: true, complaints: { where: { category: MISSED_CHECK_IN }, select: { id: true } } } })
      if (b.status !== 'CONFIRMED' || b.summary || b.complaints.length) return false
      const refunds = await openAttendanceRefund(tx, id)
      await tx.complaint.create({ data: { bookingId: id, filedById: b.tutor.userId, category: MISSED_CHECK_IN,
        description: 'Automatic review: no lesson report was submitted within 24 hours of the lesson end.',
        attendanceRefundId: refunds.length === 1 ? refunds[0].id : null, parentResponseDueAt: attendanceResponseDeadline(now) } })
      const admins = await tx.user.findMany({ where: { role: 'ADMIN', status: 'ACTIVE' }, select: { id: true } })
      const title = 'Lesson report missing'
      await tx.notification.createMany({ data: [
        ...admins.map(a => ({ userId: a.id, type: 'COMPLAINT_NEW', title, message: `No report was submitted for the ${b.subject} lesson within 24 hours.`, link: '/admin/complaints' })),
        { userId: b.tutor.userId, type: 'ATTENDANCE_REVIEW', title, message: `The ${b.subject} report was not submitted within 24 hours, so admin will review the lesson before you are paid.`, link: `/tutor/bookings/${publicReference(b)}/session` },
        { userId: b.parent.userId, type: 'ATTENDANCE_REVIEW', title, message: `The tutor did not submit the ${b.subject} lesson report in time. Please tell admin within 48 hours whether the lesson took place.`, link: `/parent/bookings?booking=${publicReference(b)}` },
      ] })
      return true
    })
    if (done) flagged++
  }
  return { flagged }
}

export async function expireRescheduleRequests(now = new Date()) {
  const stale = await prisma.rescheduleRequest.findMany({
    where: { status: 'PENDING', booking: { status: { in: ['AWAITING_PAYMENT', 'CONFIRMED'] } }, OR: [{ newStartAt: { lte: now } }, { booking: { startAt: { lte: now } } }] },
    include: { booking: { include: { parent: true, tutor: true } } },
  })
  let expired = 0
  for (const r of stale) {
    const { count } = await prisma.rescheduleRequest.updateMany({ where: { id: r.id, status: 'PENDING' }, data: { status: 'REJECTED' } })
    if (!count) continue
    const b = r.booking
    const mine = r.requestedById === b.parent.userId ? 'parent' : 'tutor'
    await notify(r.requestedById, { type: 'RESCHEDULE_EXPIRED', title: 'Time change request expired',
      message: `Your request to move the ${b.subject} lesson was not answered in time, so the lesson keeps its original time.`,
      link: `/${mine}/bookings?booking=${publicReference(b)}` })
    expired++
  }
  return { expired }
}

// One finite pass, shared by the local timer and the Hostinger cron entry point.
export async function runHousekeeping(now = new Date()) {
  let firstError
  // Continue the remaining jobs when an unrelated task fails, then report the pass as failed.
  async function run(name, task, fallback = {}) {
    let failed = false
    let result
    try { result = await task() } catch (error) {
      console.error(`[scheduler] ${name} failed`)
      firstError ??= error
      failed = true
      result = fallback
    }
    // A status write must never prevent another job from running.
    try {
      const stamp = new Date()
      await prisma.housekeepingStatus.upsert({ where: { name }, create: { name, lastAttemptAt: stamp, ...(failed ? { lastFailureAt: stamp } : { lastSuccessAt: stamp }) }, update: { lastAttemptAt: stamp, ...(failed ? { lastFailureAt: stamp } : { lastSuccessAt: stamp }) } })
    } catch { console.error('[scheduler] Could not record job status') }
    return result
  }
  await run('session cleanup', () => cleanupExpiredSessions(now))
  await run('cancellation choices', () => expireCancellationChoices(now))
  await run('cancellation responses', () => expireCancellationResponses(now))
  await run('cancellation response reminders', () => remindCancellationResponses(now))
  const { expired = 0 } = await run('booking expiry', () => expireStaleBookings(now))
  const { sent = 0 } = await run('lesson reminders', () => sendLessonReminders(now))
  const { sent: paymentReminders = 0 } = await run('payment reminders', () => sendPaymentReminders(now))
  await run('address reminders', () => sendAddressReminders(now))
  await run('report reminders', () => sendReportReminders(now))
  await run('missing reports', () => flagMissingReports(now))
  await run('reschedule expiry', () => expireRescheduleRequests(now))
  const { moved = 0 } = await run('student progression', () => promoteChildren(now))
  await run('push subscription cleanup', () => prisma.pushSubscription.deleteMany({ where: { expiresAt: { lte: now } } }))
  await run('verification upload cleanup', () => retryVerificationCleanups(now))
  await run('attendance evidence cleanup', () => retryAttendanceEvidenceCleanups(now))
  await run('payment notification emails', () => retryPaymentEmails(now))
  if (firstError) throw firstError
  return { expired, sent, paymentReminders, moved }
}

// Runs once at start-up and then every few minutes. Errors are logged, never thrown, so the API keeps running.
export function startScheduler(intervalMs = 5 * 60_000) {
  let running = false
  const run = async () => {
    if (running) return
    running = true
    try {
      const { expired, sent, paymentReminders, moved } = await runHousekeeping()
      if (moved) console.log(`[scheduler] moved ${moved} child(ren) up a grade for the new school year`)
      if (expired || sent || paymentReminders) console.log(`[scheduler] expired ${expired} booking(s), sent ${sent} lesson and ${paymentReminders} payment reminder(s)`)
    } catch (err) {
      console.error('[scheduler]', err.message)
    } finally {
      running = false
    }
  }
  run()
  const timer = setInterval(run, intervalMs)
  timer.unref?.()
  return timer
}
