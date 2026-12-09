import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import api, { errorMessage } from '../../api/client'
import TutorPaymentStatus from '../../components/TutorPaymentStatus'
import TutorPageHeader from '../../components/TutorPageHeader'
import { ErrorBox, LoadError, Spinner, StatusPill } from '../../components/ui/Common'
import { fmtDate, fmtTime, fmtTimeRange, money } from '../../lib/format'
import { gradeLabel } from '../../lib/education'
import { matchesRecordRef, recordRef } from '../../lib/recordRef'
import { hasConfirmedLessonLocation, lessonLocationMapUrl } from '../../lib/lessonLocation'
import { ACCEPT_CUTOFF_HOURS, replyBy } from '../../lib/paymentWindow'

const groups = {
  Requests: ['PENDING', 'COUNTER_OFFERED'], Lessons: ['AWAITING_PAYMENT', 'CONFIRMED'],
  History: ['CANCELLED', 'REJECTED', 'DISPUTED', 'COMPLETED'],
}
const labels = { accept: 'Accept request', decline: 'Decline request', counter: 'Offer a different rate', cancel: 'Cancel lesson',
  escalate: 'Ask admin to review', reschedule: 'Request a time change', link: 'Save class link',
  'approve-time': 'Accept new time', 'decline-time': 'Decline and escalate', 'withdraw-time': 'Withdraw time change' }

const cancellationReschedule = b => b.status === 'CANCELLED' && b.cancellationChoice?.status === 'RESCHEDULING'
const needsReply = b => b.status === 'PENDING' || ((groups.Lessons.includes(b.status) || cancellationReschedule(b)) && b.reschedule?.status === 'PENDING' && !b.reschedule.mine)

const groupFor = b => cancellationReschedule(b) ? 'Requests' : Object.keys(groups).find(g => groups[g].includes(b.status)) || 'History'

function BookingRowStatus({ booking: b }) {
  let reply
  if (b.status === 'PENDING') reply = 'Your reply needed'
  if (b.status === 'COUNTER_OFFERED') reply = 'Waiting for parent to reply to your offer'
  if (groups.Lessons.includes(b.status) || cancellationReschedule(b)) {
    if (b.reschedule?.status === 'ESCALATED') reply = 'Admin reviewing time change'
    if (b.reschedule?.status === 'PENDING') reply = b.reschedule.mine ? 'Waiting for parent to reply to time change' : 'Your reply needed on time change'
  }
  const paymentDue = b.status === 'AWAITING_PAYMENT' && b.payBy
  const due = ['PENDING', 'COUNTER_OFFERED'].includes(b.status) && replyBy(b)
  return <span className="mt-1 block text-sm font-semibold text-navy">
    {reply && <span className="block">{reply}</span>}
    {due && <span className="block">{b.status === 'PENDING' ? 'Reply' : 'Parent must reply'} by {fmtDate(due)}, {fmtTime(due)} (MYT)</span>}
    {paymentDue && <span className="block">Payment due {fmtDate(b.payBy)}, {fmtTime(b.payBy)} (MYT)</span>}
    {cancellationReschedule(b) && b.reschedule?.responseBy && <span className="block">Reply by {fmtDate(b.reschedule.responseBy)}, {fmtTime(b.reschedule.responseBy)} (MYT)</span>}
    {!reply && !paymentDue && <span>{b.status[0] + b.status.slice(1).toLowerCase().replaceAll('_', ' ')}</span>}
  </span>
}

function BookingDetails({ b, onUpdate, onReload, openLinkForm }) {
  const [form, setForm] = useState(() => openLinkForm && b.teachingMode === 'ONLINE' && b.status === 'CONFIRMED' && Date.parse(b.endAt) > Date.now() ? 'link' : '')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [needsRefresh, setNeedsRefresh] = useState(false)
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])
  const future = Date.parse(b.startAt) > now
  const active = groups.Lessons.includes(b.status)
  const venueMayBeConfirmed = [...groups.Requests, ...groups.Lessons].includes(b.status) && Date.parse(b.endAt) > now && !b.attendance?.checkInAt
  const request = b.reschedule
  function choose(action) { setForm(action); setMessage(''); setError('') }
  async function submit(action, fields = {}) {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const { data } = await api.post('/tutor/bookings/' + recordRef(b), { action, version: b.updatedAt, ...fields })
      onUpdate(data.booking)
      setForm('')
      setMessage(action === 'link' ? 'Class link saved.' : action === 'escalate' ? 'Sent to admin for review.' : 'Booking updated.')
    } catch (e) {
      setError(errorMessage(e))
      setNeedsRefresh(e.response?.status === 409)
    }
    finally { setBusy(false) }
  }
  async function refresh() {
    setBusy(true)
    try {
      await onReload()
      setForm('')
      setNeedsRefresh(false)
      setError('')
      setMessage('Booking refreshed. Check the latest details before responding.')
    } finally { setBusy(false) }
  }
  const button = (action, primary = false) => <button type="button" disabled={busy || needsRefresh} className={(primary ? 'btn-primary' : 'btn-outline') + ' min-h-11'} onClick={() => choose(action)}>{labels[action]}</button>
  return <section className="card min-w-0 space-y-4 break-words p-4 sm:p-6" aria-label="Booking details">
    <StatusPill status={b.status} />
    <TutorPaymentStatus payment={b.payment} />
    {['CONFIRMED', 'COMPLETED', 'DISPUTED'].includes(b.status) && <div><Link className="btn-primary min-h-11" to={'/tutor/bookings/' + recordRef(b) + '/session'}>{b.status === 'CONFIRMED' ? 'Open session' : 'View session record'}</Link></div>}
    <h2 className="text-xl font-bold text-navy">{b.subject} with {b.child.name}</h2>
    <p>{fmtDate(b.startAt)} · {fmtTimeRange(b.startAt, b.endAt)} (Malaysia time)</p>
    <dl className="tutor-paper-blue grid gap-3 rounded-xl p-4 text-sm sm:grid-cols-2">
      {[['Parent', b.parentName], ['Student', b.child.name + ' · ' + gradeLabel(b.child.educationLevel, b.child.grade)],
        ['Lesson', b.teachingMode === 'ONLINE' ? 'Online' : 'Physical · ' + (hasConfirmedLessonLocation(b) ? b.location : venueMayBeConfirmed ? 'Exact address awaiting parent confirmation' : 'Exact address not recorded')],
        ['Parent’s offer', money(b.proposedPrice) + ' / hour'], ...(b.counterPrice ? [['Tutor’s offer', money(b.counterPrice) + ' / hour']] : []),
        ...(b.agreedPrice ? [['Agreed rate', money(b.agreedPrice) + ' / hour']] : [])].map(([name, value]) =>
        <div key={name}><dt className="text-slate-600">{name}</dt><dd className="font-semibold text-navy">{value}</dd></div>)}
    </dl>
    {b.teachingMode === 'PHYSICAL' && (hasConfirmedLessonLocation(b)
      ? <a href={lessonLocationMapUrl(b)} target="_blank" rel="noopener noreferrer" className="btn-outline min-h-11">View lesson map</a>
      : <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{venueMayBeConfirmed
        ? 'For an active lesson that has not been checked in, ask the parent to confirm the full lesson address and entrance pin in My Bookings. Any new GPS check-in requires a confirmed venue.'
        : 'The exact address was not recorded for this lesson. Existing attendance and reports are kept; the previous area is not a confirmed GPS attendance point.'}</p>)}
    {b.parentSince && <p className="text-sm text-slate-600">Parent member since {fmtDate(b.parentSince)} · {b.completedLessons} completed lessons</p>}
    {b.messageToTutor && <p><b>Parent’s note</b> · {b.messageToTutor}</p>}
    {(b.cancelReason || b.rejectionReason) && <p><b>Reason</b> · {b.cancelReason || b.rejectionReason}</p>}
    {b.status === 'CANCELLED' && b.cancellationChoice?.status === 'OPEN' && <p>The parent has 48 hours to choose a new time or request a refund.</p>}
    {cancellationReschedule(b) && <p>The lesson stays cancelled unless the new time is accepted.</p>}
    {cancellationReschedule(b) && request?.responseBy && <p>Reply by {fmtDate(request.responseBy)}, {fmtTime(request.responseBy)} (Malaysia time). If you do not reply, the refund goes to admin review.</p>}
    {b.status === 'AWAITING_PAYMENT' && b.payBy && <p>Held until {fmtDate(b.payBy)}, {fmtTime(b.payBy)} while the parent pays.</p>}
    {b.status === 'COUNTER_OFFERED' && <p>Waiting for the parent to respond to your offer by {fmtDate(replyBy(b))}, {fmtTime(replyBy(b))} (Malaysia time). After that, the request expires.</p>}
    {b.status === 'PENDING' && (now < replyBy(b)
      ? <p>Reply by {fmtDate(replyBy(b))}, {fmtTime(replyBy(b))} (Malaysia time). Requests must be accepted at least {ACCEPT_CUTOFF_HOURS} hours before the lesson, or they expire.</p>
      : <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">The time to accept this request has ended. It will expire shortly.</p>)}
    {b.status === 'PENDING' && b.teachingMode === 'PHYSICAL' && !hasConfirmedLessonLocation(b) && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">You can accept or counter this request only after the parent adds the lesson address. They have been reminded to add it.</p>}
    {b.teachingMode === 'ONLINE' && active && <div className="space-y-2 border-y border-brand-100 py-4">
      <h3 className="font-bold text-navy">Online classroom</h3>
      <p className="text-sm text-slate-600">The parent can join from their confirmed lesson details.</p>
      {b.meetingLink && /^https:\/\//i.test(b.meetingLink) && <a href={b.meetingLink} target="_blank" rel="noreferrer" className="btn-outline min-h-11">Open class link</a>}
      {Date.parse(b.endAt) > now && <button disabled={busy || needsRefresh} className="btn-outline min-h-11" onClick={() => choose('link')}>{b.meetingLink ? 'Edit class link' : 'Add class link'}</button>}
    </div>}
    {request && ['PENDING','ESCALATED'].includes(request.status) && <div className="space-y-2 rounded-lg bg-brand-50 p-3">
      <b>{request.status === 'ESCALATED' ? 'Admin reviewing time change' : 'Proposed time change'}</b>
      <p>{fmtDate(request.startAt)}, {fmtTime(request.startAt)} · {request.reason}</p>
      {request.status === 'PENDING' && (active || cancellationReschedule(b)) && <div className="flex flex-wrap gap-2">{request.mine ? button('withdraw-time') : <>{button('approve-time')}{button('decline-time')}</>}</div>}
    </div>}
    <div className="flex flex-wrap gap-2">
      {b.status === 'PENDING' && <>{now < replyBy(b) && !(b.teachingMode === 'PHYSICAL' && !hasConfirmedLessonLocation(b)) && <>{button('accept', true)}{button('counter')}</>}{button('decline')}</>}
      {active && future && <>{!['PENDING','ESCALATED'].includes(request?.status) && button('reschedule')}{button('cancel')}</>}
      {(active || groups.Requests.includes(b.status) || b.status === 'CANCELLED') && button('escalate')}
    </div>
    {form && <form key={form} className="space-y-3 rounded-xl border border-brand-200 p-3" data-content-filter={form === 'escalate' ? 'off' : undefined} onSubmit={e => {
      e.preventDefault()
      const fields = Object.fromEntries(new FormData(e.currentTarget))
      if (form === 'counter') fields.price = Number(fields.price)
      if (form.endsWith('-time')) fields.requestId = request.id
      submit(form, fields)
    }}>
      <h3 className="font-bold text-navy">{labels[form]}</h3>
      {form === 'link' && <label className="block">Class link (HTTPS)<input className="input min-h-11 w-full text-base" type="url" name="url" required pattern="https://.+" maxLength={191} defaultValue={b.meetingLink || ''} placeholder="https://meet.google.com/…" /></label>}
      {form === 'counter' && <label className="block">Hourly rate (RM)<input className="input min-h-11 text-base" type="number" name="price" required min="0.01" max="500" step="0.01" /></label>}
      {form === 'reschedule' && <div className="grid gap-2 sm:grid-cols-2"><label>Date<input className="input min-w-0 text-base" type="date" required name="date" /></label><label>Start time<select className="input text-base" name="startTime">{Array.from({length:15}, (_, i) => String(7+i).padStart(2,'0') + ':00').map(t => <option key={t}>{t}</option>)}</select></label></div>}
      {['cancel','decline','escalate','reschedule'].includes(form) && <label className="block">Reason<textarea className="input text-base" name="reason" required maxLength={200} /></label>}
      {form === 'cancel' && b.status === 'CONFIRMED' && <p className="text-sm">The parent can request a new time or a refund within 48 hours. Otherwise the refund goes to admin review.</p>}
      {form === 'cancel' && b.status === 'CONFIRMED' && Date.parse(b.startAt) - now < 24 * 3_600_000 && <p role="alert" className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900">This lesson starts within 24 hours. Cancelling now takes a fee of 10% of the lesson fee from your earnings.</p>}
      <div className="flex flex-wrap gap-2"><button disabled={busy || needsRefresh} className="btn-primary min-h-11">{busy ? 'Saving…' : 'Confirm'}</button><button type="button" className="btn-outline min-h-11" disabled={busy} onClick={() => choose('')}>Go back</button></div>
    </form>}
    {error && <ErrorBox>{error}</ErrorBox>}
    {needsRefresh && <button type="button" className="btn-outline min-h-11" disabled={busy} onClick={refresh}>Refresh booking</button>}
    {message && <p role="status" className="font-semibold text-green-700">{message}</p>}
  </section>
}

export default function BookingRequests() {
  const [params] = useSearchParams()
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const [tab, setTab] = useState('Requests')
  const [query, setQuery] = useState('')
  const [replyOnly, setReplyOnly] = useState(false)
  const [id, setId] = useState(null)
  const [mobileDetail, setMobileDetail] = useState(false)
  const load = useCallback(async (focus) => {
    try {
      const { data } = await api.get('/tutor/bookings')
      setRows(data.bookings)
      const reference = typeof focus === 'string' || typeof focus === 'number' ? focus : params.get('booking')
      const match = data.bookings.find(b => matchesRecordRef(b, reference))
      if (match) { setTab(groupFor(match)); setId(match.id); setMobileDetail(true) }
      setError('')
    } catch (e) { setError(errorMessage(e)) }
  }, [params])
  useEffect(() => { load() }, [load])
  const visible = rows?.filter(b => (replyOnly ? needsReply(b) : groupFor(b) === tab) && `${b.child.name} ${b.subject}`.toLowerCase().includes(query.trim().toLowerCase())) || []
  const selected = visible.find(b => b.id === id) || visible[0]
  function updated(b) {
    setRows(prev => prev.map(row => row.id === b.id ? b : row))
    setReplyOnly(false)
    setTab(groupFor(b))
    setId(b.id)
  }
  return <div className="min-w-0 space-y-4">
    <TutorPageHeader title="My bookings" subtitle="Know what needs your reply and what happens next." />
    {error ? <LoadError message={error} onRetry={load} /> : !rows ? <Spinner /> : <>
      <div className="tutor-filter-bar flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" aria-label="Booking filters">{Object.keys(groups).map(g => <button key={g} aria-pressed={!replyOnly && g === tab} className={(!replyOnly && g === tab ? 'btn-primary' : 'btn-outline') + ' min-h-11'} onClick={() => { setTab(g); setReplyOnly(false); setId(null); setMobileDetail(false) }}>{g} ({rows.filter(b => groupFor(b) === g).length})</button>)}</div>
        <button type="button" aria-pressed={replyOnly} className={(replyOnly ? 'btn-primary' : 'btn-outline') + ' min-h-11'} onClick={() => { setReplyOnly(!replyOnly); setMobileDetail(false); setId(null) }}>Needs my reply ({rows.filter(needsReply).length})</button>
        <label className="min-w-0 flex-1 basis-full text-sm font-semibold sm:basis-48">Find a student or subject<input type="search" className="input mt-1 min-h-11 w-full text-base" value={query} onChange={e => { setQuery(e.target.value); setMobileDetail(false) }} placeholder="Name or subject" /></label>
      </div>
      {!selected ? <div className="card p-6">No bookings in this section yet.</div> : <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className={(mobileDetail ? 'hidden ' : '') + 'min-w-0 space-y-5'}>
          {[['Needs your reply', visible.filter(needsReply)], [tab === 'History' ? 'Past lessons' : tab === 'Lessons' ? 'Your lessons' : 'Waiting for others', visible.filter(b => !needsReply(b))]].map(([heading, items]) => items.length > 0 && <section key={heading}>
            <h2 className="mb-3 font-display text-2xl font-bold text-navy">{heading}</h2>
            <div className="card min-w-0 divide-y divide-brand-100 px-4">{items.map(b => <button key={b.id} aria-pressed={selected.id === b.id && mobileDetail} className="tutor-booking-row grid min-h-11 w-full min-w-0 gap-3 py-5 text-left sm:grid-cols-[minmax(0,1fr)_minmax(0,.85fr)_10rem] sm:items-center" onClick={() => { setId(b.id); setMobileDetail(true) }}>
              <span className="min-w-0 break-words"><strong className="block text-lg text-navy">{b.child.name} · {b.subject}</strong><span className="mt-1 block text-sm">{fmtDate(b.startAt)} · {fmtTimeRange(b.startAt, b.endAt)}</span><span className="mt-1 block text-sm">{b.teachingMode === 'ONLINE' ? 'Online lesson' : 'Physical lesson'}</span></span>
              <span className="min-w-0 break-words sm:border-l sm:border-brand-100 sm:pl-4"><BookingRowStatus booking={b} /></span>
              <span className={(needsReply(b) ? 'btn-primary' : 'btn-outline') + ' min-h-11 w-full text-center text-sm'}>{needsReply(b) ? b.status === 'PENDING' ? 'Review request' : 'Review time change' : 'View details'}</span>
            </button>)}</div>
          </section>)}
          <p className="text-sm text-slate-600">All lesson times are shown in Malaysia time.</p>
        </div>
        <aside className={(mobileDetail ? 'hidden ' : '') + 'tutor-paper-note card min-w-0 space-y-4 p-5'}>
          <h2 className="font-display text-2xl font-bold text-navy">Before your next lesson</h2>
          <p className="text-sm">□ Confirm the venue for physical lessons.</p>
          <p className="text-sm">□ Add the online class link.</p>
          <button className="min-h-11 border-t border-brand-100 text-left font-semibold text-brand-700" onClick={() => { setTab('Lessons'); setReplyOnly(false); setId(null) }}>Open upcoming lessons →</button>
        </aside>
        <div className={(mobileDetail ? '' : 'hidden ') + 'min-w-0 space-y-3 lg:col-span-2'}>
          <button className="btn-outline min-h-11" onClick={() => setMobileDetail(false)}>Back to list</button>
          <BookingDetails key={selected.id} b={selected} openLinkForm={params.get('action') === 'link' && matchesRecordRef(selected, params.get('booking'))} onUpdate={updated} onReload={() => load(recordRef(selected))} />
        </div>
      </div>}
    </>}
  </div>
}
