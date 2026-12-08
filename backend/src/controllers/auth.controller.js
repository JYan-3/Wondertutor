import { randomBytes } from 'node:crypto'
import bcrypt from 'bcrypt'
import { currentSchoolYear } from '../services/progression.service.js'
import { z } from 'zod'
import { OAuth2Client } from 'google-auth-library'
import { prisma } from '../config/prisma.js'
import { env } from '../config/env.js'
import { AppError } from '../utils/AppError.js'
import { anonymousCsrf, currentCsrfToken, recordActivity, revokeSession, sessionInfo, startSession } from '../services/session.service.js'
import { issueOtp, checkOtp } from '../services/otp.service.js'
import { sendEmail } from '../services/email.service.js'
import { escapeHtml, notify } from '../services/notification.service.js'
import { verifyRecaptcha } from '../services/recaptcha.service.js'
import { tutorStatusForUser } from '../services/tutorSetup.service.js'
import { cleanPreferences, preferencesSchema } from '../utils/preferences.js'
import { MAX_GRADE, findLocation } from '../data/catalog.js'
import { checkSubjectsFitLevel, cleanSubjects, subjectColumns, subjectFields } from '../utils/childSubjects.js'
import { email as emailRule, optionalText, otpCode, password as passwordRule, personName, phoneMY } from '../utils/validators.js'

// Never send passwordHash etc. to the client.
// tutorStatus (tutors only) tells the frontend whether to open the setup, the status page or the portal.
export function toUserDto(u, tutorStatus = null) {
  return {
    id: u.id,
    email: u.email,
    role: u.role,
    fullName: u.fullName,
    phone: u.phone,
    profilePhotoUrl: u.profilePhotoUrl,
    isEmailVerified: u.isEmailVerified,
    status: u.status,
    tutorStatus,
  }
}

const userResponse = async (u) => toUserDto(u, await tutorStatusForUser(u))

const registerSchema = z
  .object({
    role: z.enum(['PARENT', 'TUTOR'], { message: 'Role must be PARENT or TUTOR' }),
    fullName: personName('Full name'),
    email: emailRule,
    phone: phoneMY('Phone number'),
    password: passwordRule,
    recaptchaToken: z.string().max(4000).optional(),
    // PDPA: nobody gets an account without accepting the Privacy Notice, and the time is kept as the record
    acceptedPrivacy: z.literal(true, { message: 'Please agree to the Privacy Notice to create an account' }),
    // Parent-only (signup "Basic Information" + optional "My Children" sections)
    address: optionalText(200, 'Address'),
    children: z
      .array(
        z.object({
          name: personName("Child's name", 60),
          educationLevel: z.enum(['KINDERGARTEN', 'PRIMARY', 'SECONDARY']),
          grade: z.coerce.number().int().min(1).max(6),
          ...subjectFields, // the subjects the child needs tuition in
          notes: optionalText(500, 'Notes'), // learning needs or goals
        })
          .refine((c) => c.grade <= MAX_GRADE[c.educationLevel], { message: 'That grade does not exist for the chosen level', path: ['grade'] })
          .superRefine(checkSubjectsFitLevel),
      )
      .max(5)
      .optional(),
    preferences: preferencesSchema.optional(),
    // Tutor-only, and optional: a tutor gives these in the profile setup after the email is verified.
    // Still accepted here so an older form that sends them keeps working.
    gender: z.enum(['MALE', 'FEMALE', 'UNSPECIFIED']).optional(),
    emergencyContactName: personName('Emergency contact name').optional(),
    emergencyContactPhone: phoneMY('Emergency contact number').optional(),
  })
  // An emergency contact is someone else: their number cannot be the tutor's own
  .refine((d) => !d.emergencyContactPhone || d.emergencyContactPhone !== d.phone, {
    message: 'The emergency contact number must be different from your own number',
    path: ['emergencyContactPhone'],
  })

// POST /api/auth/register
export async function register(req, res) {
  const data = registerSchema.parse(req.body)
  await verifyRecaptcha(data.recaptchaToken)

  const existing = await prisma.user.findUnique({ where: { email: data.email } })
  if (existing?.isEmailVerified) throw new AppError(409, 'An account with this email already exists')

  const passwordHash = await bcrypt.hash(data.password, 12)
  const location = data.address ? findLocation(data.address) : null

  await prisma.$transaction(async (tx) => {
    // Allow retrying signup with an unverified email (e.g. typo in details)
    if (existing) await tx.user.delete({ where: { id: existing.id } })

    await tx.user.create({
      data: {
        email: data.email,
        passwordHash,
        role: data.role,
        fullName: data.fullName,
        phone: data.phone,
        privacyAcceptedAt: new Date(),
        ...(data.role === 'PARENT' && {
          parent: {
            create: {
              address: data.address || null,
              // Known areas also store coordinates: the matching distance score needs them from the very first search
              latitude: location?.lat ?? null,
              longitude: location?.lng ?? null,
              preferences: cleanPreferences(data.preferences) ?? undefined,
              children: { create: (data.children ?? []).map(({ subjects, subject, ...c }) => ({ ...c, gradeYear: currentSchoolYear(), notes: c.notes || null, ...subjectColumns(cleanSubjects({ subjects, subject })) })) },
            },
          },
        }),
        ...(data.role === 'TUTOR' && {
          tutor: {
            create: {
              gender: data.gender ?? null,
              emergencyContactName: data.emergencyContactName ?? null,
              emergencyContactPhone: data.emergencyContactPhone ?? null,
            },
          },
        }),
      },
    })
  })

  try {
    await issueOtp(data.email)
  } catch (err) {
    // Signing up again inside the 60-second wait: the details above are already saved and the code sent a moment
    // ago still works for them, so this is not an error for the user
    if (!(existing && err.status === 429)) throw err
  }
  res.status(201).json({ message: 'Account created. Please check your email for the verification code.' })
}

// POST /api/auth/verify-otp
export async function verifyOtp(req, res) {
  const { email, code } = z
    .object({ email: emailRule, code: otpCode })
    .parse(req.body)

  const user = await prisma.user.findUnique({ where: { email } })
  if (!user) throw new AppError(404, 'Account not found')

  await checkOtp(email, code)
  const verified = await prisma.user.update({ where: { id: user.id }, data: { isEmailVerified: true } })

  const session = await startSession(req, res, verified, { remember: true })
  res.json({ user: await userResponse(verified), csrfToken: session.csrfToken, session: sessionInfo(session, verified) })
}

// POST /api/auth/resend-otp
export async function resendOtp(req, res) {
  const { email } = z.object({ email: emailRule }).parse(req.body)
  const user = await prisma.user.findUnique({ where: { email } })
  if (!user || user.isEmailVerified) throw new AppError(400, 'Nothing to verify for this email')
  await issueOtp(email)
  res.json({ message: 'A new code has been sent' })
}

// ───────────── Forgot / reset password ─────────────
const newPasswordSchema = passwordRule

// POST /api/auth/forgot-password { email }
// Always gives the same answer, so nobody can use this form to find out which emails have an account.
export async function forgotPassword(req, res) {
  const { email } = z.object({ email: emailRule }).parse(req.body)
  const user = await prisma.user.findUnique({ where: { email } })
  if (user && user.status !== 'DEACTIVATED') {
    try {
      await issueOtp(email, 'reset')
    } catch (err) {
      // Neither "wait 60 s" nor a failed email is shown: both would reveal that the account exists.
      // A failed send is already logged by issueOtp; anything else unexpected is logged here.
      if (err.status !== 429 && err.status !== 502) console.error('Forgot password failed:', err.message)
    }
  }
  res.json({ message: 'If an account uses this email, we have sent a 6-digit code to it.' })
}

// POST /api/auth/reset-password { email, code, newPassword }
export async function resetPassword(req, res) {
  const { email, code, newPassword } = z
    .object({
      email: emailRule,
      code: otpCode,
      newPassword: newPasswordSchema,
    })
    .parse(req.body)
  const user = await prisma.user.findUnique({ where: { email } })
  if (!user || user.status === 'DEACTIVATED') throw new AppError(400, 'Code expired, please request a new one')
  await checkOtp(email, code)
  // Proving access to the inbox also verifies the email (useful for an account that never finished signup)
  const passwordHash = await bcrypt.hash(newPassword, 12)
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { passwordHash, isEmailVerified: true } }),
    prisma.authSession.deleteMany({ where: { userId: user.id } }),
    prisma.pushSubscription.deleteMany({ where: { userId: user.id } }),
  ])
  res.json({ message: 'Your password has been reset. You can now log in.' })
}

// ───────────── Change login email (needs the password, and a code sent to the NEW address) ─────────────
// The code is stored under a key that includes the account id, so it cannot clash with, or be used for, a sign-up or password
// reset of the same address, and somebody else asking for a code for your address cannot disturb yours.
const changeKey = (userId, newEmail) => `change:${userId}:${newEmail}`

// POST /api/auth/change-email/request { newEmail, password }
export async function requestEmailChange(req, res) {
  const { newEmail, password } = z
    .object({ newEmail: emailRule, password: z.string().min(1, 'Enter your password').max(200, 'Incorrect password') })
    .parse(req.body)
  const user = req.user
  // A Google account's email is the Google address it signs in with, so it is changed in the Google account, not here
  if (!user.passwordHash) throw new AppError(400, 'This account signs in with Google, so its email is managed by your Google account.')
  if (!(await bcrypt.compare(password, user.passwordHash))) throw new AppError(400, 'Incorrect password')
  if (newEmail === user.email) throw new AppError(400, 'That is already your email address')
  if (await prisma.user.findUnique({ where: { email: newEmail } })) throw new AppError(409, 'That email address is already used by another account')
  await issueOtp(changeKey(user.id, newEmail), 'change', newEmail)
  res.json({ message: `We sent a 6-digit code to ${newEmail}. Enter it to finish changing your email.` })
}

// POST /api/auth/change-email/confirm { newEmail, code }
export async function confirmEmailChange(req, res) {
  const { newEmail, code } = z.object({ newEmail: emailRule, code: otpCode }).parse(req.body)
  const user = req.user
  await checkOtp(changeKey(user.id, newEmail), code)
  const oldEmail = user.email
  let updated
  try {
    // isEmailVerified: the code proved the new inbox is theirs
    updated = await prisma.user.update({ where: { id: user.id }, data: { email: newEmail, isEmailVerified: true } })
  } catch (err) {
    // Somebody registered this address between the request and the confirmation
    if (err.code === 'P2002') throw new AppError(409, 'That email address is already used by another account')
    throw err
  }
  // Tell the OLD address, so a hijacked session cannot move the account away without the real owner noticing
  try {
    await sendEmail({
      to: oldEmail,
      subject: 'Your WonderTutor login email was changed',
      html: `<p>The login email of your WonderTutor account was changed to <b>${escapeHtml(newEmail)}</b>.</p><p>If this was not you, reset your password straight away and contact us.</p>`,
    })
  } catch (err) {
    console.error('Email-change notice failed:', err.message)
  }
  await notify(user.id, { type: 'EMAIL_CHANGED', title: 'Login email changed', message: `Your login email is now ${newEmail}.` })
  res.json({ message: 'Your email has been changed. Use it the next time you log in.', user: await userResponse(updated) })
}

// Compared when the account does not exist or has no password, so an unknown email takes as long as a real one
// and the response time does not reveal which emails are registered. Random, so no typed password can match it.
const DUMMY_HASH = bcrypt.hashSync(randomBytes(32).toString('hex'), 12)

// POST /api/auth/login { email, password, recaptchaToken }
// reCAPTCHA is checked before the password, so a bot cannot use this form to try passwords
export async function login(req, res) {
  const { email, password, recaptchaToken, portal, remember } = z
    // No strength rules at login (old passwords stay valid), only a cap so nobody can post megabytes to bcrypt
    .object({
      email: emailRule,
      password: z.string().min(1, 'Enter your password').max(200, 'Incorrect email or password'),
      recaptchaToken: z.string().max(4000).optional(),
      portal: z.literal('ADMIN').optional(),
      remember: z.boolean().default(false),
    })
    .parse(req.body)
  await verifyRecaptcha(recaptchaToken)

  const user = await prisma.user.findUnique({ where: { email } })
  const matches = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH)
  if (!user?.passwordHash || !matches) throw new AppError(401, 'Incorrect email or password')
  if (portal === 'ADMIN' && user.role !== 'ADMIN') throw new AppError(403, 'Please use an administrator account to log in here.')
  if (!user.isEmailVerified) throw new AppError(403, 'Please verify your email before logging in')
  if (user.status === 'DEACTIVATED') throw new AppError(403, 'Your account has been deactivated. Please contact Admin.')

  const session = await startSession(req, res, user, { remember })
  res.json({ user: await userResponse(user), csrfToken: session.csrfToken, session: sessionInfo(session, user) })
}

// POST /api/auth/google  { credential, role? }
// Google already verified the email, so no reCAPTCHA / OTP / password needed
const googleClient = new OAuth2Client()
export async function googleLogin(req, res) {
  if (!env.googleClientId) throw new AppError(501, 'Google login is not configured')
  const { credential, role, acceptedPrivacy } = z
    .object({
      credential: z.string().min(1).max(4096),
      role: z.enum(['PARENT', 'TUTOR']).optional(),
      // Only needed when this Google sign-in creates a new account (see the Privacy Notice)
      acceptedPrivacy: z.boolean().optional(),
    })
    .parse(req.body)

  // A bad, expired or wrong-audience token makes the library throw; its text is not shown to the user
  let g
  try {
    g = (await googleClient.verifyIdToken({ idToken: credential, audience: env.googleClientId })).getPayload()
  } catch {
    throw new AppError(401, 'Google sign-in could not be confirmed. Please try again.')
  }
  if (!g?.email || !g.email_verified) throw new AppError(400, 'Google account email is not verified')
  const email = g.email.toLowerCase()

  let user = await prisma.user.findFirst({ where: { OR: [{ googleId: g.sub }, { email }] } })

  // Checked before anything is changed, so a deactivated account is never modified
  if (user?.status === 'DEACTIVATED') throw new AppError(403, 'Your account has been deactivated. Please contact Admin.')

  // An email signup that was never verified did not prove it owns this address: whoever made it could have chosen
  // the password. Linking Google to it would leave that password working, so the row is removed (as register does
  // for an unverified retry) and the Google owner starts a clean account.
  if (user && !user.isEmailVerified && !user.googleId) {
    await prisma.$transaction([
      prisma.emailOtp.deleteMany({ where: { email } }),
      prisma.user.delete({ where: { id: user.id } }),
    ])
    user = null
  }

  if (user) {
    if (!user.googleId) user = await prisma.user.update({ where: { id: user.id }, data: { googleId: g.sub } })
  } else {
    if (!role) throw new AppError(400, 'Please choose Parent or Tutor to sign up with Google')
    if (acceptedPrivacy !== true) throw new AppError(400, 'Please agree to the Privacy Notice to create an account')
    user = await prisma.user.create({
      data: {
        email,
        googleId: g.sub,
        role,
        fullName: g.name || email,
        privacyAcceptedAt: new Date(),
        // The Google picture is not kept: photos are stored on our Cloudinary account only, and a tutor must upload
        // their own photo in the profile setup (FR 1.8)
        isEmailVerified: true,
        ...(role === 'PARENT' && { parent: { create: {} } }),
        // Tutor fills in phone, gender and emergency contact in the profile setup afterwards
        ...(role === 'TUTOR' && { tutor: { create: {} } }),
      },
    })
  }

  const session = await startSession(req, res, user, { remember: true })
  res.json({ user: await userResponse(user), csrfToken: session.csrfToken, session: sessionInfo(session, user) })
}

// GET /api/auth/me
export async function me(req, res) {
  res.json({ user: await userResponse(req.user), csrfToken: req.session.csrfToken, session: sessionInfo(req.session) })
}

// POST /api/auth/activity: only actual interaction (or Stay signed in) calls this.
export async function activity(req, res) {
  z.object({}).strict().parse(req.body ?? {})
  const session = await recordActivity(req.session)
  res.json({ session: sessionInfo(session) })
}

// Public bootstrap for login/signup and for recovering a stale tab's CSRF token.
// CORS prevents another origin from reading this token; unsafe routes also check Origin.
export function csrf(req, res) {
  res.set('Cache-Control', 'private, no-store')
  res.json({ csrfToken: currentCsrfToken(req) || anonymousCsrf(req, res) })
}

// Repeating logout is safe, but every attempt still passes global CSRF validation.
export async function logout(req, res) {
  const csrfToken = await revokeSession(req, res)
  res.json({ message: 'You have been logged out.', csrfToken })
}
