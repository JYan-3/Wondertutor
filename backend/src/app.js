import express from 'express'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import cors from 'cors'
import helmet from 'helmet'
import morgan from 'morgan'
import { env } from './config/env.js'
import routes from './routes/index.js'
import { errorHandler, notFound } from './middleware/error.js'
import { rateLimit } from './middleware/rateLimit.js'
import { prisma } from './config/prisma.js'
import { requireFrontendBuild } from './services/deployment.service.js'
import { csrfProtection } from './middleware/csrf.js'
import { contentFilter } from './middleware/contentFilter.js'

const app = express()

// CSP is relaxed because the pages load Google sign-in, reCAPTCHA and Cloudinary scripts/images
// Behind the hosting provider's proxy the real visitor IP is in X-Forwarded-For; rate limiting needs it
if (env.nodeEnv === 'production') app.set('trust proxy', 1)
app.use(helmet({
  contentSecurityPolicy: false,
  // Google sign-in uses a popup that returns the credential to the opening page.
  crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
}))
app.use(cors({ origin: env.clientUrl, credentials: true }))
app.use(express.json({ limit: '1mb' }))
app.use(express.urlencoded({ extended: false, limit: '100kb' })) // payment providers post callbacks as forms
if (env.nodeEnv !== 'test') app.use(morgan('dev')) // keep test output readable

// A general ceiling per address, on top of the stricter limits on login, codes and places: it stops one machine from
// hammering the API (and any endpoint that is expensive to answer) without bothering normal use.
app.use('/api', rateLimit({ name: 'api', windowMs: 60_000, max: 600 }))
// Health probes expose no account data, credentials, paths or provider settings.
app.get('/api/health', (_req, res) => res.set('Cache-Control', 'no-store').json({ status: 'ok' }))
app.get('/api/ready', rateLimit({ name: 'readiness', windowMs: 60_000, max: 30 }), async (_req, res) => {
  let timer
  try {
    await Promise.race([
      prisma.$queryRaw`SELECT 1`,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('readiness timeout')), 2000) }),
    ])
    res.set('Cache-Control', 'no-store').json({ status: 'ready' })
  } catch {
    res.set('Cache-Control', 'no-store').status(503).json({ status: 'unavailable' })
  } finally { clearTimeout(timer) }
})
app.use('/api', csrfProtection, contentFilter, routes)

// In production one Node app serves both the API and the built React site (frontend/dist),
// so the whole project lives on a single domain and needs no CORS or second hosting plan.
// The site is in frontend/dist in the repo, or in ./public when the backend is uploaded on its own (flat host layout).
const here = path.dirname(fileURLToPath(import.meta.url))
const dist = requireFrontendBuild([path.resolve(here, '../../frontend/dist'), path.resolve(here, '../public')], env.nodeEnv === 'production')
if (env.nodeEnv === 'production' && dist) {
  app.use(express.static(dist))
  // React Router handles page URLs in the browser, so any non-API path returns index.html
  app.get(/^\/(?!api\/).*/, (req, res) => res.sendFile(path.join(dist, 'index.html')))
}

app.use(notFound)
app.use(errorHandler)

export default app
