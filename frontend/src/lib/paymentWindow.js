// Acceptance holds a lesson until the saved pay-by time or one hour before its
// current start, whichever is earlier. Rescheduling can bring that cutoff earlier.
export const paymentDeadline = ({ payBy, startAt }) => new Date(Math.min(
  payBy ? Date.parse(payBy) : Infinity,
  Date.parse(startAt) - 3_600_000,
))
// Requests and counter-offers must be answered 3 hours before the lesson, or they expire
export const ACCEPT_CUTOFF_HOURS = 3
export const replyBy = ({ startAt }) => new Date(Date.parse(startAt) - ACCEPT_CUTOFF_HOURS * 3_600_000)
