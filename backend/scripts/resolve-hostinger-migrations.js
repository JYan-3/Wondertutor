import 'dotenv/config'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { prisma } from '../src/config/prisma.js'

const baseline = '20261115100000_attendance_refund'
const idleMigration = '20261117130000_idle_sessions'
const demoMigration = '20261119120000_yanhsi_demo_students'
const demoMigrationHash = 'ec0def54d2835d92fb3ca8a695111b6dc9457df775712a383059d4be17077be6'

function resolveMigration(name) {
  const cli = fileURLToPath(new URL('../node_modules/prisma/build/index.js', import.meta.url))
  execFileSync(process.execPath, [cli, 'migrate', 'resolve', '--applied', name], { stdio: 'inherit' })
}

async function validateDemoOmission() {
  const migration = new URL(`../prisma/migrations/${demoMigration}/migration.sql`, import.meta.url)
  const sql = readFileSync(migration, 'utf8').replace(/\r\n/g, '\n')
  if (createHash('sha256').update(sql).digest('hex') !== demoMigrationHash) {
    throw new Error('The optional demonstration migration changed. Review it before skipping its inserts.')
  }
  const [markers] = await prisma.$queryRaw`
    SELECT (EXISTS(SELECT 1 FROM User WHERE email = 'yanhsi-demo-20261119@example.invalid')
      OR EXISTS(SELECT 1 FROM Child WHERE publicId LIKE 'd1910000-0000-4000-8000-%')
      OR EXISTS(SELECT 1 FROM Booking WHERE publicId LIKE 'd1910001-0000-4000-8000-%'
        OR publicId LIKE 'd1910002-0000-4000-8000-%')) AS present
  `
  if (Number(markers.present) !== 0) {
    throw new Error('Demonstration records already exist without a completed migration. Inspect them before proceeding.')
  }
}

async function validateIdleReconciliation(idleHistory) {
  const [columns, indexes] = await Promise.all([
    prisma.$queryRaw`
      SELECT COLUMN_TYPE AS columnType, IS_NULLABLE AS nullable,
        COLUMN_DEFAULT AS defaultValue, EXTRA AS extra
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND LOWER(TABLE_NAME) = 'authsession'
        AND COLUMN_NAME = 'idleExpiresAt'
    `,
    prisma.$queryRaw`
      SELECT COLUMN_NAME AS columnName, NON_UNIQUE AS nonUnique, INDEX_TYPE AS indexType,
        SUB_PART AS prefixLength, COLLATION AS direction
      FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND LOWER(TABLE_NAME) = 'authsession'
        AND INDEX_NAME = 'AuthSession_idleExpiresAt_idx'
    `,
  ])
  if (!idleHistory && !columns.length && !indexes.length) return false

  const [column] = columns
  const [index] = indexes
  const columnMatches = columns.length === 1 && column.columnType === 'datetime(3)' &&
    column.nullable === 'NO' && column.defaultValue === null && column.extra === ''
  const indexMatches = indexes.length === 1 && index.columnName === 'idleExpiresAt' &&
    Number(index.nonUnique) === 1 && index.indexType === 'BTREE' &&
    index.prefixLength === null && index.direction === 'A'
  if (!columnMatches || !indexMatches) {
    throw new Error('The existing AuthSession column or index differs from the migration. Inspect the schema first.')
  }

  // Existing deadlines must be valid. Keep sessions created since the idle-session change.
  const [sessions] = await prisma.$queryRaw`
    SELECT COUNT(*) AS invalidCount
    FROM AuthSession
    WHERE idleExpiresAt > expiresAt
  `
  if (Number(sessions.invalidCount) !== 0) {
    throw new Error('Existing idle deadlines exceed session expiry. Inspect the session data first.')
  }

  return true
}

try {
  const history = await prisma.$queryRaw`
    SELECT migration_name AS name, finished_at AS finishedAt
    FROM _prisma_migrations WHERE rolled_back_at IS NULL
  `
  if (!history.some((entry) => entry.name === baseline && entry.finishedAt)) {
    throw new Error('The expected WonderTutor migration baseline is missing.')
  }
  if (history.some((entry) => entry.name !== idleMigration && !entry.finishedAt)) {
    throw new Error('A different migration has an unresolved failure. Inspect migration status first.')
  }

  const idleHistory = history.find((entry) => entry.name === idleMigration)
  const omitDemoData = !history.some((entry) => entry.name === demoMigration)
  if (omitDemoData) await validateDemoOmission()
  if (!idleHistory?.finishedAt && await validateIdleReconciliation(idleHistory)) {
    resolveMigration(idleMigration)
  }
  if (omitDemoData) {
    // The reviewed migration is optional data only. Preserve its original checksum.
    resolveMigration(demoMigration)
    console.log('Recorded the optional demo migration without creating its demo records.')
  }
} finally {
  await prisma.$disconnect()
}
