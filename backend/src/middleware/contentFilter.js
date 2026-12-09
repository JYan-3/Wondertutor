import { AppError } from '../utils/AppError.js'
import { blockedWordMessage, findBlockedWord } from '../utils/contentFilter.js'

// Private reports to admin are not screened, so people can quote the abuse they are reporting.
// Admin pages and payment callbacks are skipped, and so is the private AI assistant chat.
const SKIP_PATHS = [
  /^\/admin(\/|$)/,
  /^\/parent\/complaints\/?$/,
  /^\/parent\/reviews\/[^/]+\/report$/,
  /^\/parent\/quizzes\/[^/]+\/report$/,
  /^\/parent\/assistant(\/|$)/,
  /^\/parent\/bookings\/[^/]+\/review$/, // public reviews have their own stricter check (reviewContent.js)
  /payments?\//,
]
// Fields that are never free text (secrets, links, codes, ids)
const SKIP_KEYS = /password|token|credential|signature|url|link|email|captcha|code|otp|version|secret|reference|(^|[a-z])id$|Id$/i

function scan(value, key = '', depth = 0) {
  if (depth > 6 || SKIP_KEYS.test(key)) return null
  if (typeof value === 'string') return findBlockedWord(value)
  if (Array.isArray(value)) {
    for (const item of value) { const hit = scan(item, key, depth + 1); if (hit) return hit }
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) { const hit = scan(v, k, depth + 1); if (hit) return hit }
  }
  return null
}

// Runs on every API write before the route, so new forms are covered without extra code
export function contentFilter(req, _res, next) {
  if (!['POST', 'PUT', 'PATCH'].includes(req.method) || !req.body || typeof req.body !== 'object') return next()
  if (SKIP_PATHS.some(p => p.test(req.path))) return next()
  // A tutor asking admin to step in may need to quote what was said
  if (req.body.action === 'escalate') return next()
  const word = scan(req.body)
  next(word ? new AppError(400, blockedWordMessage(word)) : undefined)
}
