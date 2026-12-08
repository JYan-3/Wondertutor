import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom'
import Logo from '../components/Logo'
import MobileNavigation, { MobileNavLink } from '../components/MobileNavigation'
import Avatar from '../components/ui/Avatar'
import Icon from '../components/ui/Icon'
import { useClickOutside } from '../components/ui/Common'
import { useAuth } from '../context/AuthContext'
import api, { errorMessage } from '../api/client'
import { timeAgo } from '../lib/format'
import { MatchingProvider } from '../assistant/MatchingContext'
import AssistantWidget from '../assistant/AssistantWidget'
import TutorStatusBanner from '../components/TutorStatusBanner'
import ParentPageEffects from '../components/ParentPageEffects'
import SkipLink from '../components/SkipLink'
import PhoneNotifications from '../components/PhoneNotifications'

// Top nav items per role (matches the UI_v1 mockups)
const NAV = {
  PARENT: [
    ['/parent', 'Dashboard', 'home'],
    ['/parent/find-tutor', 'Find a Tutor', 'search'],
    ['/parent/bookings', 'My Bookings', 'calendar'],
    ['/parent/children', 'My Children', 'cap'],
    ['/parent/quizzes', 'Quizzes', 'book'],
    ['/parent/payments', 'Payments', 'card'],
  ],
  TUTOR: [
    ['/tutor', 'Dashboard', 'home'],
    ['/tutor/availability', 'Availability', 'clock'],
    ['/tutor/bookings', 'Bookings', 'calendar'],
    ['/tutor/students', 'Students', 'cap'],
    ['/tutor/quizzes', 'Quizzes', 'book'],
    ['/tutor/earnings', 'Earnings', 'wallet'],
    ['/tutor/profile', 'My Profile', 'user'],
  ],
  ADMIN: [
    ['/admin', 'Dashboard', 'home'],
    ['/admin/users', 'Users', 'user'],
    ['/admin/bookings', 'Bookings', 'calendar'],
    ['/admin/finance', 'Finance', 'wallet'],
    ['/admin/rates', 'Tutor rates', 'tag'],
    ['/admin/reports', 'Reports', 'chart'],
    ['/admin/complaints', 'Complaints', 'shield'],
    ['/admin/settings', 'Settings', 'settings'],
  ],
}

export default function AppLayout() {
  const { user } = useAuth()
  const items = NAV[user.role] || []
  const isParent = user.role === 'PARENT'
  const accountItems = (ACCOUNT_LINKS[user.role] || []).filter(([to]) => !items.some(([primary]) => primary === to))

  const shell = (
    <div className={`flex min-h-screen flex-col ${isParent ? 'parent-portal' : user.role === 'TUTOR' ? 'tutor-portal' : ''}`}>
      <SkipLink />
      {/* Same bar as the public pages (landing, login, signup): flat, full width, white, yellow underline on the current page */}
      <header className="brand-header sticky top-0 z-30 w-full bg-white">
        <div className="mx-auto flex max-w-[81.25rem] items-center justify-between gap-3 px-4 py-2 md:px-8">
          <Link to={items[0]?.[0] || '/'} aria-label="WonderTutor dashboard" className="flex min-h-11 min-w-11 items-center">
            <Logo mark className="h-9 sm:hidden" />
            <Logo className="hidden h-9 max-w-full object-contain sm:block" />
          </Link>
          <nav aria-label="Main" className="hidden items-center gap-4 text-sm font-medium text-navy lg:flex xl:gap-7">
            {items.map(([to, label]) => (
              <NavLink
                key={to}
                to={to}
                end={to.split('/').length === 2}
                className={({ isActive }) =>
                  `flex min-h-11 items-center whitespace-nowrap border-b-[3px] transition ${
                    isActive ? 'border-accent text-brand-500' : 'border-transparent hover:text-brand-500'
                  }`
                }
              >
                {label}
              </NavLink>
            ))}
          </nav>
          <div className="flex shrink-0 items-center gap-2 md:gap-4">
            <NotificationBell key={user.id} role={user.role} />
            <UserMenu />
            <MobileNavigation navigationLabel="Portal menu">
              {closeMenu => <>
                {items.map(([to, label, icon]) => (
                  <MobileNavLink key={to} to={to} end={to === items[0][0]} icon={icon} onClick={closeMenu}>{label}</MobileNavLink>
                ))}
                {accountItems.length > 0 && (
                  <div className="mt-3 border-t border-brand-100 pt-3">
                    <h3 className="mb-1 px-3 text-sm font-semibold text-slate-600">Account &amp; Help</h3>
                    {accountItems.map(([to, label, icon]) => (
                      <MobileNavLink key={to} to={to} icon={icon} onClick={closeMenu}>{label}</MobileNavLink>
                    ))}
                  </div>
                )}
              </>}
            </MobileNavigation>
          </div>
        </div>
      </header>
      <main id="main-content" tabIndex={-1} className="brand-main mx-auto w-full max-w-[81.25rem] flex-1 px-3 pb-16 pt-6 md:px-6">
        {user.role === 'TUTOR' && <TutorStatusBanner />}
        {isParent ? <ParentPageEffects><Outlet /></ParentPageEffects> : <Outlet />}
      </main>
      <AppFooter items={items} />
      {isParent && <AssistantWidget />}
    </div>
  )

  // The assistant + matching state only exists in the Parent Portal
  return isParent ? <MatchingProvider>{shell}</MatchingProvider> : shell
}

function UserMenu() {
  const { user } = useAuth()
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useClickOutside(ref, useCallback(() => setOpen(false), []))

  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} aria-label="Account menu" aria-expanded={open} className="flex min-h-11 min-w-11 items-center justify-center gap-3 rounded-xl px-1 py-1 hover:bg-brand-50">
        <Avatar src={user.profilePhotoUrl} name={user.fullName} className="h-10 w-10" />
        <span className="hidden text-left leading-tight sm:block lg:hidden xl:block">
          <span className="block text-sm font-semibold text-navy">{user.fullName}</span>
          <span className="block text-xs capitalize text-slate-500">{user.role.toLowerCase()}</span>
        </span>
        <Icon name="down" className="hidden h-4 w-4 text-navy sm:block" />
      </button>
      {open && (
        <div className="pop-in absolute right-0 top-14 z-40 w-52 rounded-xl border border-brand-100 bg-white p-1.5 shadow-xl">
          {user.role === 'PARENT' && (
            <>
              <Link to="/parent/profile" onClick={() => setOpen(false)} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-navy hover:bg-brand-50">
                <Icon name="settings" className="h-4 w-4" /> My Profile
              </Link>
              <Link to="/parent/children" onClick={() => setOpen(false)} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-navy hover:bg-brand-50">
                <Icon name="user" className="h-4 w-4" /> My Children
              </Link>
              <Link to="/parent/favourites" onClick={() => setOpen(false)} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-navy hover:bg-brand-50">
                <Icon name="heart" className="h-4 w-4" /> Saved Tutors
              </Link>
            </>
          )}
          {user.role === 'PARENT' && (
            <Link to="/parent/complaints" onClick={() => setOpen(false)} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-navy hover:bg-brand-50">
              <Icon name="shield" className="h-4 w-4" /> My Complaints
            </Link>
          )}
          {user.role === 'TUTOR' && ACCOUNT_LINKS.TUTOR.map(([to, label, icon]) => (
            <Link key={to} to={to} onClick={() => setOpen(false)} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-navy hover:bg-brand-50">
              <Icon name={icon} className="h-4 w-4" /> {label}
            </Link>
          ))}
          <LogoutButton icon className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-red-600 hover:bg-red-50 disabled:opacity-60" />
        </div>
      )}
    </div>
  )
}

export function LogoutButton({ className, icon = false }) {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function leave() {
    if (busy) return
    const destination = user.role === 'ADMIN' ? '/admin/login' : '/login'
    setBusy(true)
    setError('')
    try {
      await logout()
      navigate(destination, { replace: true, state: null })
    } catch (err) {
      setError(`We couldn't log you out. ${errorMessage(err)}`)
    } finally { setBusy(false) }
  }
  return (
    <div>
      <button type="button" onClick={leave} disabled={busy} className={className}>
        {icon && <Icon name="logout" className="h-4 w-4" />} {busy ? 'Logging out…' : 'Log out'}
      </button>
      {error && <p role="alert" className="px-3 py-2 text-xs text-red-700">{error}</p>}
    </div>
  )
}

// Bell icon with unread dot + dropdown list (in-app notifications)
export function NotificationBell({ role }) {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [data, setData] = useState({ unread: 0, notifications: [] })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const request = useRef(0)
  const ref = useRef(null)
  useClickOutside(ref, useCallback(() => setOpen(false), []))

  const load = useCallback(() => {
    const current = ++request.current
    setLoading(true)
    setError('')
    return api.get('/notifications')
      .then((r) => { if (current === request.current) setData(r.data) })
      .catch(() => { if (current === request.current) setError("We couldn't load notifications. Please try again.") })
      .finally(() => { if (current === request.current) setLoading(false) })
  }, [])
  useEffect(() => {
    load()
    // Light polling so new booking replies show up without a refresh; skipped while the tab is in the background
    const t = setInterval(() => { if (!document.hidden) load() }, 60000)
    return () => { clearInterval(t); ++request.current }
  }, [load])

  async function openItem(n) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (!n.isRead) await api.post(`/notifications/${n.id}/read`)
      setOpen(false)
      load()
      if (n.link) navigate(n.link)
    } catch {
      setError("We couldn't mark this notification as read. Please try again.")
    } finally { setBusy(false) }
  }

  async function markAll() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await api.post('/notifications/read-all')
      await load()
    } catch {
      setError("We couldn't mark notifications as read. Please try again.")
    } finally { setBusy(false) }
  }

  return (
    <div className="relative" ref={ref} onKeyDown={(e) => { if (e.key === 'Escape' && open) setOpen(false) }}>
      <button
        onClick={() => { setOpen((o) => !o); if (!open) load() }}
        className="relative flex h-11 w-11 items-center justify-center rounded-full text-brand-500 hover:bg-brand-50 lg:h-10 lg:w-10"
        aria-label={data.unread ? `Notifications, ${data.unread} unread` : 'Notifications'}
        aria-expanded={open}
      >
        <Icon name="bell" className="h-6 w-6" />
        {data.unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-[11px] font-bold leading-none text-white ring-2 ring-white" aria-hidden="true">
            {data.unread > 9 ? '9+' : data.unread}
          </span>
        )}
      </button>
      {open && (
        <div className="pop-in fixed inset-x-3 top-14 z-40 flex max-h-[calc(100dvh-4.5rem)] flex-col overflow-y-auto rounded-xl border border-brand-100 bg-white shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-12 sm:w-[22rem]">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <span className="font-bold text-navy">Notifications</span>
            {data.unread > 0 && (
              <button
                className="text-xs font-semibold text-brand-500 hover:underline"
                disabled={busy || loading}
                onClick={markAll}
              >
                Mark all as read
              </button>
            )}
          </div>
          <div className="min-h-12 max-h-96 overflow-y-auto">
            {loading && <p role="status" className="px-4 py-3 text-sm text-slate-600">Loading notifications…</p>}
            {error && <div className="px-4 py-3"><p role="alert" className="text-sm text-red-700">{error}</p><button type="button" onClick={load} disabled={loading} className="mt-2 text-sm font-semibold text-brand-600 hover:underline">Try again</button></div>}
            {!loading && !error && data.notifications.length === 0 && <p className="p-6 text-center text-sm text-slate-500">You're all caught up.</p>}
            {data.notifications.map((n) => (
              <button
                key={n.id}
                disabled={busy}
                onClick={() => openItem(n)}
                className={`flex w-full gap-3 border-b border-slate-50 px-4 py-3 text-left hover:bg-brand-50 ${n.isRead ? '' : 'bg-brand-25'}`}
              >
                <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.isRead ? 'bg-transparent' : 'bg-brand-500'}`} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-navy">{n.title}</span>
                  <span className="line-clamp-3 block text-xs text-slate-600">{n.message}</span>
                  <span className="mt-0.5 block text-[11px] text-slate-400">{timeAgo(n.createdAt)}</span>
                </span>
              </button>
            ))}
          </div>
          {['PARENT', 'TUTOR'].includes(role) && <PhoneNotifications />}
        </div>
      )}
    </div>
  )
}

// Footer for the signed-in portals. Different from the public footer: it is about using the portal
// (shortcuts, account, where to get help), not about marketing the platform.
const ACCOUNT_LINKS = {
  PARENT: [
    ['/parent/profile', 'My Profile', 'user'],
    ['/parent/children', 'My Children', 'cap'],
    ['/parent/quizzes', 'Quizzes', 'book'],
    ['/parent/favourites', 'Saved Tutors', 'heart'],
    ['/parent/complaints', 'My Complaints', 'shield'],
    ['/parent/help', 'Help & FAQs', 'info'],
  ],
  TUTOR: [
    ['/tutor/profile', 'My Profile', 'user'],
    ['/tutor/setup', 'Edit teaching profile', 'edit'],
  ],
  ADMIN: [],
}
const HELP = {
  PARENT: { text: 'A problem with a booking, payment or tutor? Tell our admin team and track the reply.', to: '/parent/complaints', cta: 'Report an issue' },
  TUTOR: { text: 'Find help with your teaching profile, availability, bookings and withdrawals.', to: '/for-tutors', cta: 'Open the tutor guide' },
  ADMIN: { text: 'You are signed in as an administrator. Actions here affect parents and tutors.', to: null },
}

function AppFooter({ items }) {
  const { user } = useAuth()
  const account = ACCOUNT_LINKS[user.role] || []
  const help = HELP[user.role]
  const isTutor = user.role === 'TUTOR'
  const shortcuts = isTutor ? items.filter(([to]) => !account.some(([accountTo]) => accountTo === to)) : items
  const link = `inline-flex items-center text-slate-700 hover:text-brand-600 hover:underline ${isTutor ? 'min-h-11 md:min-h-9' : 'min-h-9'}`

  return (
    <footer className="brand-footer mt-auto border-t border-brand-100 bg-brand-50 text-sm text-slate-700">
      <div className={`mx-auto grid max-w-[81.25rem] gap-8 px-4 py-8 md:grid-cols-[1.3fr_1fr_1fr_1.4fr] md:px-8 ${isTutor ? 'grid-cols-2' : ''}`}>
        <div className={isTutor ? 'col-span-2 md:col-span-1' : undefined}>
          <Logo className={isTutor ? 'h-8 max-w-full object-contain' : 'h-8'} />
          <p className="mt-2 max-w-xs text-slate-600">Learn Today, Brighter Tomorrow.</p>
        </div>
        <nav aria-label="Portal shortcuts">
          <h2 className="mb-2 text-base font-bold text-navy">Quick Links</h2>
          <ul className="space-y-0.5">
            {shortcuts.map(([to, label]) => <li key={to}><Link to={to} className={link}>{label}</Link></li>)}
          </ul>
        </nav>
        <nav aria-label="Account">
          <h2 className="mb-2 text-base font-bold text-navy">Account</h2>
          <ul className="space-y-0.5">
            {account.map(([to, label]) => <li key={to}><Link to={to} className={link}>{label}</Link></li>)}
            <li>
              <LogoutButton className={`${link} text-red-700 hover:text-red-800 disabled:opacity-60`} />
            </li>
          </ul>
        </nav>
        {help && (
          <div className={isTutor ? 'col-span-2 md:col-span-1' : undefined}>
            <h2 className="mb-2 text-base font-bold text-navy">Need Help?</h2>
            <p className="text-slate-600">{help.text}</p>
            {help.to && <Link to={help.to} className="btn-outline mt-3 min-h-11">{help.cta}</Link>}
          </div>
        )}
      </div>
      <div className="mx-auto max-w-[81.25rem] px-4 md:px-8">
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-brand-200/70 py-4 text-xs text-slate-600">
          <span>&copy; {new Date().getFullYear()} WonderTutor. All rights reserved.</span>
          <Link to="/privacy" className="inline-flex min-h-9 items-center font-semibold text-brand-700 hover:underline">Privacy Notice</Link>
          <span>Signed in as {user.fullName} ({user.role.charAt(0) + user.role.slice(1).toLowerCase()})</span>
        </div>
      </div>
    </footer>
  )
}
