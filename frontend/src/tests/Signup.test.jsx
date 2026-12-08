import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'

vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ saveSession: vi.fn(), googleLogin: vi.fn(), user: null, loading: false }) }))
vi.mock('../api/client', () => ({
  default: { get: vi.fn(), post: vi.fn() },
  errorMessage: (e) => e?.response?.data?.message || e.message,
}))

import api from '../api/client'
import Signup from '../pages/auth/Signup'

// Each test types through the whole sign-up form, which takes longer than the default 5 s when the full suite runs in parallel
vi.setConfig({ testTimeout: 15_000 })

const setup = () => {
  sessionStorage.clear()
  api.get.mockResolvedValue({ data: {
    subjects: ['Mathematics', 'English', 'Science', 'Physics'], locations: [], tutors: [],
    subjectLevels: { Mathematics: ['KINDERGARTEN', 'PRIMARY', 'SECONDARY'], English: ['KINDERGARTEN', 'PRIMARY', 'SECONDARY'], Science: ['PRIMARY', 'SECONDARY'], Physics: ['SECONDARY'] },
  } })
  api.post.mockResolvedValue({ data: { message: 'ok' } })
  return render(<MemoryRouter><Signup /></MemoryRouter>)
}

const choose = async (name) => userEvent.click(screen.getByRole('radio', { name: new RegExp(name) }))
const next = async () => userEvent.click(screen.getByRole('button', { name: /^(Next|Create Account)/ }))
const menu = () => screen.getByRole('complementary')

async function fillBasic() {
  await userEvent.type(screen.getByLabelText(/Full Name/), 'Miki Lim')
  await userEvent.type(screen.getByLabelText(/Email Address/), 'miki@example.com')
  await userEvent.type(screen.getByLabelText(/Create Password/), 'Parent1234')
  await userEvent.type(screen.getByLabelText(/Confirm Password/), 'Parent1234')
}

beforeEach(() => vi.clearAllMocks())

describe('signup: parent sections', () => {
  test('a parent gets Basic, Contact, My Children and Preferences; the last two are marked optional', async () => {
    setup()
    await userEvent.click(screen.getByRole('button', { name: /^Continue as/ }))
    const m = within(menu())
    for (const label of ['Basic Information', 'Contact Details', 'My Children', 'Preferences']) expect(m.getByRole('button', { name: new RegExp(label) })).toBeEnabled()
    expect(m.getAllByText('Optional')).toHaveLength(2)
  })

  test('the password is asked for in Basic Information and the phone number in Contact Details', async () => {
    setup()
    await userEvent.click(screen.getByRole('button', { name: /^Continue as/ }))
    expect(screen.getByLabelText(/Create Password/)).toBeInTheDocument()
    expect(screen.getByLabelText(/Phone Number/)).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText(/Full Name/), 'Miki Lim')
    await userEvent.type(screen.getByLabelText(/Email Address/), 'miki@example.com')
    await next()
    expect(await screen.findByRole('alert')).toHaveTextContent(/Password must be at least 8 characters/)
  })

  test('every child needs a level and a subject', async () => {
    setup()
    await userEvent.click(screen.getByRole('button', { name: /^Continue as/ }))
    await fillBasic()
    await next()
    await userEvent.type(screen.getByLabelText(/Phone Number/), '123456789')
    await next()
    await userEvent.click(screen.getByRole('button', { name: /Add a child/ }))
    await userEvent.type(screen.getByLabelText(/Child's Name/), 'Sarah')
    await userEvent.selectOptions(screen.getByLabelText(/Education Level/), 'PRIMARY:5')
    await next()
    expect(await screen.findByRole('alert')).toHaveTextContent(/at least one subject for each child/)
  })

  test('a child is offered only the subjects that exist at their level, and changing the level drops the ones that do not', async () => {
    setup()
    await userEvent.click(screen.getByRole('button', { name: /^Continue as/ }))
    await fillBasic()
    await next()
    await userEvent.type(screen.getByLabelText(/Phone Number/), '123456789')
    await next()
    await userEvent.click(screen.getByRole('button', { name: /Add a child/ }))
    expect(screen.getByText(/Choose the education level first/)).toBeInTheDocument() // no level yet: nothing to pick
    await userEvent.selectOptions(screen.getByLabelText(/Education Level/), 'SECONDARY:4')
    await userEvent.click(await screen.findByRole('button', { name: 'Physics' }))
    expect(screen.getByRole('button', { name: 'Physics' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.selectOptions(screen.getByLabelText(/Education Level/), 'PRIMARY:3')
    expect(screen.queryByRole('button', { name: 'Physics' })).not.toBeInTheDocument() // Primary has no Physics
    expect(screen.getByRole('button', { name: 'Science' })).toBeInTheDocument()
  })

  test('sends the children (with subject and goals) and the chosen preferences, then asks for the email code', async () => {
    setup()
    await userEvent.click(screen.getByRole('button', { name: /^Continue as/ }))
    await fillBasic()
    await next()
    await userEvent.type(screen.getByLabelText(/Phone Number/), '123456789')
    await next()
    await userEvent.click(screen.getByRole('button', { name: /Add a child/ }))
    await userEvent.type(screen.getByLabelText(/Child's Name/), 'Sarah')
    await userEvent.selectOptions(screen.getByLabelText(/Education Level/), 'PRIMARY:5')
    await userEvent.click(screen.getByRole('button', { name: 'Mathematics' }))
    await userEvent.click(screen.getByRole('button', { name: 'Science' })) // a child can need more than one subject
    await userEvent.type(screen.getByLabelText(/Learning needs or goals/), 'Faster at word problems')
    await next()
    // Preferences: Physical, Evening, Saturday, Structured, up to RM 60
    await userEvent.click(screen.getByRole('radio', { name: 'Physical' }))
    await userEvent.click(screen.getByRole('radio', { name: 'Evening' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Sat' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Structured' }))
    await userEvent.selectOptions(screen.getByLabelText(/Maximum budget per hour/), '60')
    await userEvent.click(screen.getByRole('checkbox', { name: /Privacy Notice/ })) // the PDPA consent
    await next()

    const [url, body] = api.post.mock.calls.find(([u]) => u === '/auth/register')
    expect(url).toBe('/auth/register')
    expect(body).toMatchObject({
      role: 'PARENT', fullName: 'Miki Lim', email: 'miki@example.com', phone: '+60123456789', acceptedPrivacy: true,
      children: [{ name: 'Sarah', educationLevel: 'PRIMARY', grade: 5, subjects: ['Mathematics', 'Science'], notes: 'Faster at word problems' }],
      preferences: { mode: 'PHYSICAL', gender: 'ANY', characteristics: ['Structured'], days: [6], timePreset: 'EVENING', budgetMax: 60 },
    })
    expect(await screen.findByText('Check your email')).toBeInTheDocument()
  })

  test('preferences are left out of the request when none are chosen', async () => {
    setup()
    await userEvent.click(screen.getByRole('button', { name: /^Continue as/ }))
    await fillBasic()
    await next()
    await userEvent.type(screen.getByLabelText(/Phone Number/), '123456789')
    await next()
    await next() // children are optional
    await userEvent.click(screen.getByRole('checkbox', { name: /Privacy Notice/ }))
    await next() // preferences are optional: Create Account
    const [, body] = api.post.mock.calls.find(([u]) => u === '/auth/register')
    expect(body.preferences).toBeUndefined()
    expect(body.children).toEqual([])
  })

  test('without ticking the Privacy Notice no account is created, and the notice opens in a new tab', async () => {
    setup()
    await userEvent.click(screen.getByRole('button', { name: /^Continue as/ }))
    await fillBasic()
    await next()
    await userEvent.type(screen.getByLabelText(/Phone Number/), '123456789')
    await next()
    await next() // children are optional
    await next() // preferences are optional: Create Account, but the box is not ticked
    expect(await screen.findByRole('alert')).toHaveTextContent(/Privacy Notice/)
    expect(api.post.mock.calls.find(([u]) => u === '/auth/register')).toBeUndefined()
    const link = screen.getByRole('link', { name: 'Privacy Notice' })
    expect(link).toHaveAttribute('href', '/privacy')
    expect(link).toHaveAttribute('target', '_blank')
  })

  test('progress is remembered for the session but the password never is', async () => {
    setup()
    await userEvent.click(screen.getByRole('button', { name: /^Continue as/ }))
    await fillBasic()
    const draft = sessionStorage.getItem('wt-signup-draft')
    expect(draft).toContain('miki@example.com')
    expect(draft).not.toContain('Parent1234')
  })
})

describe('signup: tutor', () => {
  const openTutorForm = async () => {
    setup()
    await choose("I'm a Tutor")
    await userEvent.click(screen.getByRole('button', { name: /^Continue as Tutor/ }))
  }
  const fillTutor = async () => {
    await userEvent.type(screen.getByLabelText(/Full name/), 'Daniel Tan')
    await userEvent.type(screen.getByLabelText(/Email address/), 'daniel@example.com')
    await userEvent.type(screen.getByLabelText(/Phone number/), '0123456789')
    await userEvent.type(screen.getByLabelText(/^Password/), 'Tutor1234')
    await userEvent.type(screen.getByLabelText(/Confirm password/), 'Tutor1234')
  }
  const create = () => userEvent.click(screen.getByRole('button', { name: 'Create account and send code' }))

  test('the tutor form asks only for the account details: no parent sections, gender or emergency contact', async () => {
    await openTutorForm()
    expect(screen.getByLabelText(/Phone number/)).toBeInTheDocument()
    expect(screen.queryByText('My Children')).not.toBeInTheDocument()
    expect(screen.queryByText('Preferences')).not.toBeInTheDocument()
    expect(screen.queryByText(/Emergency/)).not.toBeInTheDocument()
    expect(screen.queryByText('Gender')).not.toBeInTheDocument()
    expect(screen.getByText('Complete profile')).toBeInTheDocument() // the 4th step only tutors have
  })

  test('the terms must be accepted before the account is created', async () => {
    await openTutorForm()
    await fillTutor()
    await create()
    expect(await screen.findByRole('alert')).toHaveTextContent(/agree to the Privacy Notice/)
    expect(api.post.mock.calls.find(([u]) => u === '/auth/register')).toBeUndefined()
  })

  test('sends only the account fields, then shows the code step with the real code rules', async () => {
    await openTutorForm()
    await fillTutor()
    await userEvent.click(screen.getByRole('checkbox', { name: /Privacy Notice/ }))
    await create()
    const [, body] = api.post.mock.calls.find(([u]) => u === '/auth/register')
    expect(body).toEqual({ role: 'TUTOR', fullName: 'Daniel Tan', email: 'daniel@example.com', phone: '+60123456789', password: 'Tutor1234', acceptedPrivacy: true })
    expect(await screen.findByText('Check your email')).toBeInTheDocument()
    expect(screen.getByText(/works for 10 minutes/)).toBeInTheDocument()
    expect(screen.getByText(/After 5 wrong tries/)).toBeInTheDocument()
    expect(screen.getByRole('group', { name: '6-digit verification code' })).toBeInTheDocument()
  })

  test('the code boxes move forward while typing and accept a pasted code', async () => {
    await openTutorForm()
    await fillTutor()
    await userEvent.click(screen.getByRole('checkbox', { name: /Privacy Notice/ }))
    await create()
    await screen.findByText('Check your email')
    await userEvent.type(screen.getByLabelText('Digit 1 of 6'), '12')
    expect(screen.getByLabelText('Digit 2 of 6')).toHaveValue('2')
    expect(screen.getByLabelText('Digit 3 of 6')).toHaveFocus()
    await userEvent.click(screen.getByLabelText('Digit 1 of 6'))
    await userEvent.paste('654321')
    expect(screen.getByLabelText('Digit 6 of 6')).toHaveValue('1')
    expect(screen.getByRole('button', { name: 'Verify and continue' })).toBeEnabled()
  })

  test('Google sign-up stays on the Choose role step and is not repeated on the tutor form', async () => {
    setup()
    await choose("I'm a Tutor")
    expect(screen.getByText(/Sign up with Google/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /^Continue as Tutor/ }))
    expect(screen.queryByText(/Sign up with Google/)).not.toBeInTheDocument()
    expect(screen.queryByText(/or use your email/)).not.toBeInTheDocument()
    expect(screen.queryByText(/By continuing with Google/)).not.toBeInTheDocument()
  })

  test('the tutor form is split into About you and Secure your account', async () => {
    await openTutorForm()
    const about = within(screen.getByRole('region', { name: 'About you' }))
    const secure = within(screen.getByRole('region', { name: 'Secure your account' }))
    expect(about.getByLabelText(/Full name/)).toBeInTheDocument()
    expect(about.getByLabelText(/Email address/)).toHaveAccessibleDescription(/6-digit code/)
    expect(about.getByLabelText(/Phone number/)).toHaveAccessibleDescription(/reach you on, e\.g\. 12-345 6789/)
    expect(secure.getByLabelText(/^Password/)).toBeInTheDocument()
    expect(secure.getByLabelText(/Confirm password/)).toBeInTheDocument()
  })

  test('one Show/Hide button reveals and hides both passwords', async () => {
    await openTutorForm()
    const password = screen.getByLabelText(/^Password/), confirm = screen.getByLabelText(/Confirm password/)
    expect(password).toHaveAttribute('type', 'password')
    expect(confirm).toHaveAttribute('type', 'password')
    const show = screen.getByRole('button', { name: 'Show passwords' })
    expect(show).toHaveAttribute('type', 'button')
    expect(show).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(show)
    expect(password).toHaveAttribute('type', 'text')
    expect(confirm).toHaveAttribute('type', 'text')
    const hide = screen.getByRole('button', { name: 'Hide passwords' })
    expect(hide).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(hide)
    expect(password).toHaveAttribute('type', 'password')
    expect(confirm).toHaveAttribute('type', 'password')
    expect(password).toHaveAttribute('autocomplete', 'new-password')
  })

  test('the confirm field says whether the two passwords match', async () => {
    await openTutorForm()
    await userEvent.type(screen.getByLabelText(/^Password/), 'Tutor1234')
    expect(screen.queryByText(/^Passwords (do not )?match$/)).not.toBeInTheDocument()
    await userEvent.type(screen.getByLabelText(/Confirm password/), 'Tutor12')
    expect(screen.getByText('Passwords do not match')).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText(/Confirm password/), '34')
    expect(screen.getByText('Passwords match')).toBeInTheDocument()
    expect(screen.queryByText('Passwords do not match')).not.toBeInTheDocument()
  })

  test('two equal passwords that break the rules are not shown as a match', async () => {
    await openTutorForm()
    await userEvent.type(screen.getByLabelText(/^Password/), 'abc')
    await userEvent.type(screen.getByLabelText(/Confirm password/), 'abc')
    expect(screen.queryByText('Passwords match')).not.toBeInTheDocument()
    expect(screen.getByText('Password must be at least 8 characters.')).toBeInTheDocument()
  })

  test('the country box is a real choice and the number is sent with that country code', async () => {
    await openTutorForm()
    await fillTutor()
    const code = screen.getByRole('combobox', { name: 'Country code' })
    expect(code).toHaveValue('MY')
    await userEvent.selectOptions(code, 'SG')
    await userEvent.clear(screen.getByLabelText(/Phone number/))
    await userEvent.type(screen.getByLabelText(/Phone number/), '9123 4567')
    expect(screen.getByLabelText(/Phone number/)).toHaveAccessibleDescription(/9123 4567/)
    await userEvent.click(screen.getByRole('checkbox', { name: /Privacy Notice/ }))
    await create()
    const [, body] = api.post.mock.calls.find(([u]) => u === '/auth/register')
    expect(body.phone).toBe('+6591234567')
  })

  test('a number typed with its own country code moves the country box to match', async () => {
    await openTutorForm()
    await userEvent.type(screen.getByLabelText(/Phone number/), '+65 9123 4567')
    expect(screen.getByRole('combobox', { name: 'Country code' })).toHaveValue('SG')
    expect(screen.getByLabelText(/Phone number/)).toHaveValue('9123 4567')
  })

  test('a country code that is not in the list shows no country beside the number', async () => {
    await openTutorForm()
    await userEvent.type(screen.getByLabelText(/Phone number/), '+971 50 123 4567')
    const code = screen.getByRole('combobox', { name: 'Country code' })
    expect(code).toHaveDisplayValue('Other country')
    expect(screen.getByLabelText(/Phone number/)).toHaveValue('+971 50 123 4567')
    // choosing a listed country starts the number again under that code
    await userEvent.selectOptions(code, 'MY')
    expect(screen.getByLabelText(/Phone number/)).toHaveValue('')
  })

  test('nothing on the form promises Terms of Use, because only the Privacy Notice exists', async () => {
    setup()
    expect(screen.queryByText(/Terms of Use/)).not.toBeInTheDocument()
    await choose("I'm a Tutor")
    await userEvent.click(screen.getByRole('button', { name: /^Continue as Tutor/ }))
    expect(screen.queryByText(/Terms of Use/)).not.toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: /I agree to the Privacy Notice/ })).toBeInTheDocument()
  })

  const reopen = () => {
    cleanup()
    return render(<MemoryRouter><Signup /></MemoryRouter>)
  }

  test('a refresh on the code step comes back to the code step with the same email', async () => {
    await openTutorForm()
    await fillTutor()
    await userEvent.click(screen.getByRole('checkbox', { name: /Privacy Notice/ }))
    await create()
    await screen.findByText('Check your email')
    reopen()
    expect(screen.getByText('Check your email')).toBeInTheDocument()
    expect(screen.getByText('daniel@example.com')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Resend code in/ })).toBeDisabled()
    expect(api.post.mock.calls.filter(([u]) => u === '/auth/register')).toHaveLength(1) // nothing is sent again
  })

  test('after Change email, or once the code is too old, a refresh starts from the beginning', async () => {
    await openTutorForm()
    await fillTutor()
    await userEvent.click(screen.getByRole('checkbox', { name: /Privacy Notice/ }))
    await create()
    await screen.findByText('Check your email')
    await userEvent.click(screen.getByRole('button', { name: 'Change email' }))
    reopen()
    expect(screen.queryByText('Check your email')).not.toBeInTheDocument()
    expect(screen.getByRole('radiogroup', { name: 'I am joining as' })).toBeInTheDocument()

    const draft = JSON.parse(sessionStorage.getItem('wt-signup-draft'))
    sessionStorage.setItem('wt-signup-draft', JSON.stringify({ ...draft, codeSentAt: Date.now() - 11 * 60 * 1000 }))
    reopen()
    expect(screen.queryByText('Check your email')).not.toBeInTheDocument()
  })
})

describe('signup: arriving from Log In with an unverified account', () => {
  const open = () => {
    sessionStorage.clear()
    api.get.mockResolvedValue({ data: { subjects: [], locations: [], tutors: [] } })
    return render(<MemoryRouter initialEntries={[{ pathname: '/signup', state: { verifyEmail: 'miki@example.com' } }]}><Signup /></MemoryRouter>)
  }

  test('opens on the code screen for that email with the resend wait running, and sends nothing itself', () => {
    open()
    expect(screen.getByText('Check your email')).toBeInTheDocument()
    expect(screen.getByText('miki@example.com')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Resend code in 1:00/ })).toBeDisabled()
    expect(api.post).not.toHaveBeenCalled()
  })

  test('Change email asks for the role first and keeps the email', async () => {
    open()
    await userEvent.click(screen.getByRole('button', { name: 'Change email' }))
    expect(screen.getByRole('radiogroup', { name: 'I am joining as' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /^Continue as Parent/ }))
    expect(screen.getByLabelText(/Email Address/)).toHaveValue('miki@example.com')
  })
})

describe('signup: contact details', () => {
  test('there is no photo upload at sign-up; parents add a photo later in My Profile', async () => {
    setup()
    await userEvent.click(screen.getByRole('button', { name: /^Continue as/ }))
    expect(screen.getByLabelText(/Phone Number/)).toBeInTheDocument()
    expect(screen.queryByText('Profile Photo')).not.toBeInTheDocument()
    expect(screen.queryByText(/once photo storage is connected/)).not.toBeInTheDocument()
  })
})

describe('signup: public guide handoff', () => {
  test.each(['PARENT', 'TUTOR'])('a %s guide preselects its role without skipping the role choice', role => {
    sessionStorage.clear()
    api.get.mockResolvedValue({ data: { subjects: [], locations: [], tutors: [] } })
    render(<MemoryRouter initialEntries={[`/signup?role=${role}`]}><Signup /></MemoryRouter>)
    expect(screen.getByRole('radiogroup', { name: 'I am joining as' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: `Continue as ${role === 'PARENT' ? 'Parent' : 'Tutor'}` })).toBeEnabled()
  })

  test('a URL cannot suggest an admin role', () => {
    sessionStorage.clear()
    api.get.mockResolvedValue({ data: { subjects: [], locations: [], tutors: [] } })
    render(<MemoryRouter initialEntries={['/signup?role=ADMIN']}><Signup /></MemoryRouter>)
    expect(screen.getByRole('button', { name: 'Continue as Parent' })).toBeInTheDocument()
    expect(screen.getAllByRole('radio')).toHaveLength(2)
  })

  test('a role hint does not overwrite the tutor role of a draft being verified', () => {
    sessionStorage.setItem('wt-signup-draft', JSON.stringify({ role: 'TUTOR', form: { email: 'tutor@example.com' } }))
    api.get.mockResolvedValue({ data: { subjects: [], locations: [], tutors: [] } })
    render(<MemoryRouter initialEntries={[{ pathname: '/signup', search: '?role=PARENT', state: { verifyEmail: 'tutor@example.com' } }]}><Signup /></MemoryRouter>)
    expect(screen.getByText('Check your email')).toBeInTheDocument()
    expect(screen.getByText('tutor@example.com')).toBeInTheDocument()
  })
})
