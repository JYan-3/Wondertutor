import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { vi } from 'vitest'
import AppLayout from '../layouts/AppLayout'

let sessionUser
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: sessionUser }) }))
vi.mock('../api/client', () => ({
  default: { get: async () => ({ data: { unread: 0, notifications: [], children: [] } }) },
}))

function CurrentPage() {
  const { pathname } = useLocation()
  return <h1>{pathname}</h1>
}

test.each([
  ['PARENT', 'Saved Tutors', '/parent/favourites'],
  ['TUTOR', 'Availability', '/tutor/availability'],
  ['ADMIN', 'Settings', '/admin/settings'],
])('the %s mobile menu exposes its destinations and closes on navigation', async (role, label, destination) => {
  sessionUser = { id: 1, role, fullName: 'Test User' }
  const base = '/' + role.toLowerCase()
  render(<MemoryRouter initialEntries={[base]}><Routes>
    <Route element={<AppLayout />}><Route path="*" element={<CurrentPage />} /></Route>
  </Routes></MemoryRouter>)

  const primaryLinks = within(screen.getByRole('navigation', { name: 'Main' })).getAllByRole('link')
  const accountLinks = within(screen.getByRole('navigation', { name: 'Account' })).queryAllByRole('link')
  const expected = new Set([...primaryLinks, ...accountLinks].map(link => link.getAttribute('href')))
  const user = userEvent.setup()
  const openMenu = () => user.click(screen.getByRole('button', { name: /^open menu$/i }))
  await openMenu()
  const menu = within(screen.getByRole('navigation', { name: 'Portal menu' }))
  const destinations = menu.getAllByRole('link').map(link => link.getAttribute('href'))
  expect(destinations.sort()).toEqual([...expected].sort())
  expect(menu.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page')
  await user.click(menu.getByRole('link', { name: label }))
  expect(screen.getByRole('heading', { name: destination })).toBeInTheDocument()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  await openMenu()
  const reopened = within(screen.getByRole('navigation', { name: 'Portal menu' }))
  expect(reopened.getByRole('link', { name: label })).toHaveAttribute('aria-current', 'page')
  expect(reopened.getByRole('link', { name: 'Dashboard' })).not.toHaveAttribute('aria-current')
})

test('the tutor footer groups profile actions under Account and opens the tutor guide', async () => {
  sessionUser = { id: 1, role: 'TUTOR', fullName: 'Test Tutor' }
  render(<MemoryRouter initialEntries={['/tutor']}><Routes>
    <Route element={<AppLayout />}><Route path="/tutor/*" element={<CurrentPage />} /></Route>
    <Route path="/for-tutors" element={<h1>Tutor guide</h1>} />
  </Routes></MemoryRouter>)

  const footer = within(screen.getByRole('contentinfo'))
  const account = within(footer.getByRole('navigation', { name: 'Account' }))
  const shortcuts = within(footer.getByRole('navigation', { name: 'Portal shortcuts' }))
  expect(account.getByRole('link', { name: 'My Profile' })).toHaveAttribute('href', '/tutor/profile')
  expect(account.getByRole('link', { name: 'Edit teaching profile' })).toHaveAttribute('href', '/tutor/setup')
  expect(account.getByRole('button', { name: 'Log out' })).toBeInTheDocument()
  expect(shortcuts.queryByRole('link', { name: 'My Profile' })).not.toBeInTheDocument()
  expect(shortcuts.getByRole('link', { name: 'Earnings' })).toHaveAttribute('href', '/tutor/earnings')

  await userEvent.click(footer.getByRole('link', { name: 'Open the tutor guide' }))
  expect(screen.getByRole('heading', { name: 'Tutor guide' })).toBeInTheDocument()
})

test('the tutor account menu opens the profile pages and closes after a choice', async () => {
  sessionUser = { id: 1, role: 'TUTOR', fullName: 'Test Tutor' }
  render(<MemoryRouter initialEntries={['/tutor']}><Routes>
    <Route element={<AppLayout />}><Route path="*" element={<CurrentPage />} /></Route>
  </Routes></MemoryRouter>)

  const header = within(screen.getByRole('banner'))
  expect(header.queryByRole('link', { name: 'Edit teaching profile' })).not.toBeInTheDocument()
  await userEvent.click(header.getByRole('button', { name: 'Account menu' }))
  expect(header.getAllByRole('link', { name: 'My Profile' }).some(a => a.getAttribute('href') === '/tutor/profile')).toBe(true)
  expect(header.getByRole('button', { name: 'Log out' })).toBeInTheDocument()

  await userEvent.click(header.getByRole('link', { name: 'Edit teaching profile' }))
  expect(screen.getByRole('heading', { name: '/tutor/setup' })).toBeInTheDocument()
  expect(header.queryByRole('link', { name: 'Edit teaching profile' })).not.toBeInTheDocument()
})

test('the parent account menu does not show tutor links', async () => {
  sessionUser = { id: 1, role: 'PARENT', fullName: 'Test Parent' }
  render(<MemoryRouter initialEntries={['/parent']}><Routes>
    <Route element={<AppLayout />}><Route path="*" element={<CurrentPage />} /></Route>
  </Routes></MemoryRouter>)

  const header = within(screen.getByRole('banner'))
  await userEvent.click(header.getByRole('button', { name: 'Account menu' }))
  expect(header.getByRole('link', { name: 'Saved Tutors' })).toBeInTheDocument()
  expect(header.queryByRole('link', { name: 'Edit teaching profile' })).not.toBeInTheDocument()
})
