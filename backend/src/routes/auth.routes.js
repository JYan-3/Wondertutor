import { Router } from 'express'
import * as auth from '../controllers/auth.controller.js'
import { requireAuth } from '../middleware/auth.js'
import { byIpAndEmail, rateLimit } from '../middleware/rateLimit.js'

const router = Router()
router.get('/csrf', auth.csrf)
router.post('/logout', auth.logout)

// Brute-force protection on everything that checks a password or a code, or sends an email
const FIFTEEN_MIN = 15 * 60 * 1000
export const limiters = {
  login: rateLimit({ name: 'login', windowMs: FIFTEEN_MIN, max: 5, keyBy: byIpAndEmail, failuresOnly: true }),
  // Three codes' worth of tries: each code already stops after 5 wrong tries, so a new code must still be usable
  code: rateLimit({ name: 'code', windowMs: FIFTEEN_MIN, max: 15, keyBy: byIpAndEmail }),
  // Per IP only, so it has to leave room for a shared network (a campus or an office signing up together).
  // One address is still protected by the 60-second wait between codes.
  email: rateLimit({ name: 'email', windowMs: FIFTEEN_MIN, max: 20 }),
  // Changing the login email: counted per logged-in account, because the caller is known
  emailChange: rateLimit({ name: 'email-change', windowMs: FIFTEEN_MIN, max: 5, keyBy: (req) => req.user.id }),
  emailChangeCode: rateLimit({ name: 'email-change-code', windowMs: FIFTEEN_MIN, max: 10, keyBy: (req) => req.user.id }),
}

router.post('/register', limiters.email, auth.register)
router.post('/verify-otp', limiters.code, auth.verifyOtp)
router.post('/resend-otp', limiters.email, auth.resendOtp)
router.post('/login', limiters.login, auth.login)
router.post('/google', limiters.login, auth.googleLogin)
router.post('/forgot-password', limiters.email, auth.forgotPassword)
router.post('/reset-password', limiters.code, auth.resetPassword)
router.get('/me', requireAuth, auth.me)
router.post('/activity', requireAuth, rateLimit({ name: 'session-activity', windowMs: 60_000, max: 30, keyBy: req => req.session.id }), auth.activity)
router.post('/change-email/request', requireAuth, limiters.emailChange, auth.requestEmailChange)
router.post('/change-email/confirm', requireAuth, limiters.emailChangeCode, auth.confirmEmailChange)

export default router
