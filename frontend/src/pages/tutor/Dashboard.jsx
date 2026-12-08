import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import api, { errorMessage } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import TutorPageHeader from '../../components/TutorPageHeader'
import Icon from '../../components/ui/Icon'
import { LoadError, SectionCard, Spinner } from '../../components/ui/Common'
import { recordRef } from '../../lib/recordRef'
import { fmtDate, fmtTimeRange, greeting } from '../../lib/format'

const ACTIONS = [
  { to: '/tutor/availability', icon: 'calendar', action: 'Set teaching hours' },
  { to: '/tutor/setup', icon: 'user', action: 'Edit my profile' },
  { to: '/tutor/preview', icon: 'eye', action: 'Preview my profile' },
]

function LessonRow({ lesson, showDate = false, featured = false }) {
  return <div className="flex min-w-0 flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
    <div className="min-w-0 break-words"><strong className={featured ? 'font-display text-2xl text-navy sm:text-3xl' : 'text-navy'}>{lesson.student} · {lesson.subject}</strong>
      <p className="text-sm text-slate-600">{showDate && fmtDate(lesson.startAt) + ' · '}{fmtTimeRange(lesson.startAt, lesson.endAt)} (MYT)</p>
    </div>
    <Link to={lesson.to} className={featured ? 'btn-primary min-h-11 sm:shrink-0' : 'inline-flex min-h-11 items-center gap-2 self-start text-sm font-semibold text-brand-700 hover:underline sm:self-center'}>{lesson.action}{!featured && <Icon name="arrow-right" className="h-4 w-4 shrink-0" />}</Link>
  </div>
}

function ContinueLesson() {
  const [last, setLast] = useState(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    api.get('/tutor/bookings', { signal: controller.signal }).then(({ data }) => {
      if (controller.signal.aborted) return
      const completed = (data.bookings || []).filter(b => b.status === 'COMPLETED' && b.report)
      completed.sort((a, b) => Date.parse(b.startAt) - Date.parse(a.startAt))
      setLast(completed[0] || null)
    }).catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [])
  return <SectionCard title="Continue where you left off" className="tutor-paper-note">
    {last ? <><p className="font-semibold text-navy">{last.child.name} · {last.subject}</p><p className="mt-2 whitespace-pre-line break-words text-sm">{last.report.progressNote || 'No progress note recorded.'}</p><p className="mt-2 whitespace-pre-line break-words text-sm"><strong>Homework:</strong> {last.report.homework || 'No homework recorded.'}</p><Link className="mt-3 inline-flex min-h-11 items-center gap-2 font-semibold text-brand-700" to={'/tutor/bookings/' + recordRef(last) + '/session'}>View lesson report <Icon name="arrow-right" className="h-5 w-5" /></Link></>
      : <><p className="text-sm">{failed ? 'Open My Students to review the latest lesson notes.' : 'Your latest completed lesson report will appear here.'}</p><Link className="mt-3 inline-flex min-h-11 items-center font-semibold text-brand-700" to="/tutor/students">Open My Students →</Link></>}
  </SectionCard>
}

export default function TutorDashboard() {
  const { user } = useAuth()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    let sequence = 0
    async function refresh() {
      const request = ++sequence
      try {
        const { data } = await api.get('/tutor/dashboard')
        if (active && request === sequence) { setData(data); setError('') }
      } catch (e) {
        if (active && request === sequence) setError(errorMessage(e))
      }
    }
    refresh()
    const timer = setInterval(refresh, 60000)
    window.addEventListener('focus', refresh)
    return () => { active = false; clearInterval(timer); window.removeEventListener('focus', refresh) }
  }, [attempt])

  if (error) return <LoadError message={error} onRetry={() => { setError(''); setAttempt(n => n + 1) }} />
  if (!data) return <Spinner />
  const hasSchedule = data.nextLesson !== undefined && Array.isArray(data.actions) && Array.isArray(data.todaySessions)
  const stats = [
    ['New requests', data.newRequests, 'clock', 'Requests waiting for your response'],
    ['Upcoming lessons', data.upcomingSessions, 'calendar', 'Confirmed lessons ahead'],
    ['Parent rating', data.ratingCount ? `${Number(data.ratingAvg).toFixed(1)} / 5` : 'No reviews yet', 'star', data.ratingCount ? `${data.ratingCount} parent review${data.ratingCount === 1 ? '' : 's'}` : 'Ratings appear after parents review lessons'],
  ]

  return (
    <div className="space-y-6">
      <TutorPageHeader dashboard title={`${greeting()}, ${user.fullName}!`} subtitle="Your teaching day, at a glance." />
      {hasSchedule ? <>
      <div className="grid min-w-0 items-stretch gap-4 lg:grid-cols-2">
      <SectionCard title="Next lesson" icon="calendar" className="tutor-next-lesson">
        {data.nextLesson ? <LessonRow lesson={data.nextLesson} showDate featured /> : <p>No upcoming confirmed lessons.</p>}
      </SectionCard>
        <SectionCard title="Needs your reply" icon="clock" className={data.actions?.length ? 'tutor-needs-attention' : ''}>
          {data.actions?.length ? <div className="divide-y divide-slate-100">{data.actions.map(lesson => <LessonRow key={lesson.ref} lesson={lesson} showDate />)}</div> : <p>No outstanding requests or session follow-ups.</p>}
          <Link to="/tutor/bookings" className="inline-flex min-h-11 items-center text-sm font-semibold text-brand-700 hover:underline">View all bookings</Link>
        </SectionCard>
      </div>
      <div className="grid min-w-0 items-stretch gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <SectionCard title="Today's lessons" icon="calendar" className="tutor-today-list">
          {data.todaySessions?.length ? <div className="divide-y divide-slate-100">{data.todaySessions.map(lesson => <LessonRow key={lesson.ref} lesson={lesson} />)}</div> : <p>No sessions scheduled today.</p>}
        </SectionCard>
        <ContinueLesson />
      </div>
      </> : <SectionCard title="Lesson schedule" icon="calendar">
        <p>The dashboard could only load your totals. Open Bookings to see your lessons and requests.</p>
        <Link to="/tutor/bookings" className="btn-outline mt-3 min-h-11">View all bookings</Link>
      </SectionCard>}
      <dl className="grid gap-3 sm:grid-cols-3" aria-label="Teaching overview">
        {stats.map(([label, value, icon, hint]) => (
          <div key={label} className="tutor-overview-stat min-w-0 border border-brand-100 bg-white p-4 sm:p-5">
            <dt className="flex items-center gap-2 text-sm font-semibold text-slate-600"><Icon name={icon} className="h-5 w-5 text-brand-500" />{label}</dt>
            <dd className="mt-3 text-2xl font-bold text-navy">{value}</dd>
            <dd className="mt-1 text-xs text-slate-500">{hint}</dd>
          </div>
        ))}
      </dl>
      <SectionCard title="Manage your teaching" icon="briefcase">
        <div className="grid gap-2 sm:grid-cols-3">
          {ACTIONS.map((item) => (
            <Link key={item.to} to={item.to} className="flex min-h-11 items-center gap-2 rounded-xl bg-brand-50 px-3 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-100">
              <Icon name={item.icon} className="h-5 w-5" />{item.action}<Icon name="arrow-right" className="ml-auto h-4 w-4" />
            </Link>
          ))}
        </div>
      </SectionCard>
    </div>
  )
}
