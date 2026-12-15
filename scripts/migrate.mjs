// Runs the SQL files in src/lib/db/migrations in name order.
// Each file runs once. Its name is recorded in schema_migrations.
// Run by hand: DATABASE_URL_UNPOOLED=... npm run db:migrate
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import postgres from 'postgres'

// One person runs this by hand, so it takes no lock against a second run.
const url = process.env.DATABASE_URL_UNPOOLED
if (!url) {
  console.error('DATABASE_URL_UNPOOLED is not set')
  process.exit(1)
}

function isLocal(connectionString) {
  const host = new URL(connectionString).hostname
  return host === 'localhost' || host === '127.0.0.1'
}

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/lib/db/migrations')
const sql = postgres(url, { max: 1, ssl: isLocal(url) ? false : 'require' })

try {
  await sql`CREATE TABLE IF NOT EXISTS schema_migrations (
    name text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`
  const done = new Set((await sql`SELECT name FROM schema_migrations`).map((r) => r.name))
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()
  for (const file of files) {
    if (done.has(file)) continue
    const text = await readFile(path.join(dir, file), 'utf8')
    await sql.begin(async (tx) => {
      await tx.unsafe(text)
      await tx`INSERT INTO schema_migrations (name) VALUES (${file})`
    })
    console.log(`applied ${file}`)
  }
  console.log('migrations up to date')
} catch (err) {
  // Print the message only. The connection string must not reach the logs.
  console.error('migration failed:', err instanceof Error ? err.message : 'unknown error')
  process.exitCode = 1
} finally {
  await sql.end()
}
