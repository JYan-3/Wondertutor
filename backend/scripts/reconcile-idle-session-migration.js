import 'dotenv/config'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { prisma } from '../src/config/prisma.js'

const migrationName = '20261117130000_idle_sessions'

async function reconcileIdleSessions() {
  const history = await prisma.$queryRaw`
    SELECT migration_name AS name, finished_at AS finishedAt
    FROM _prisma_migrations
    WHERE rolled_back_at IS NULL AND (migration_name = ${migrationName} OR finished_at IS NULL)
  `
  if (history.some((entry) => entry.name !== migrationName)) {
    throw new Error('A different migration has an unresolved failure. Inspect migration status first.')
  }
  if (history.some((entry) => entry.finishedAt)) return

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
  if (!history.length && !columns.length && !indexes.length) return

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

  const cli = fileURLToPath(new URL('../node_modules/prisma/build/index.js', import.meta.url))
  execFileSync(process.execPath, [cli, 'migrate', 'resolve', '--applied', migrationName], { stdio: 'inherit' })
}

try {
  await reconcileIdleSessions()
} finally {
  await prisma.$disconnect()
}
