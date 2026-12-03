import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const clientUrl = 'https://wondertutor.wonderland-home.com'
// Fingerprint of the database name in the verified Hostinger backup.
const databaseNameHash = 'c38753ecf6ba4a95f16da7b58407c533b159ad120bd50fc2b0ca84950dc91935'

function isHostingerRepairTarget() {
  if (process.env.CLIENT_URL?.trim().replace(/\/$/, '') !== clientUrl) return false

  let database
  try {
    database = new URL(process.env.DATABASE_URL)
  } catch {
    throw new Error('The Hostinger repair requires a valid DATABASE_URL during the build.')
  }
  const candidateHash = createHash('sha256').update(database.pathname.slice(1)).digest('hex')
  if (database.protocol !== 'mysql:' || candidateHash !== databaseNameHash) {
    throw new Error('The build database differs from the verified WonderTutor repair target.')
  }
  return true
}

if (isHostingerRepairTarget()) {
  const reconcile = fileURLToPath(new URL('./resolve-hostinger-migrations.js', import.meta.url))
  execFileSync(process.execPath, [reconcile], { stdio: 'inherit' })
  execFileSync(process.execPath, [process.env.npm_execpath, 'run', 'db:deploy'], { stdio: 'inherit' })
}
