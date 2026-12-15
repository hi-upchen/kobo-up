import postgres, { type Sql } from 'postgres'

let client: Sql | undefined

// Builds the client on first use. Import never reads the env var or opens a connection.
function getClient(): Sql {
  if (!client) {
    const url = process.env.DATABASE_URL
    if (!url) throw new Error('DATABASE_URL is not set')
    // The pooler runs in transaction mode, which cannot use prepared statements.
    // One connection per serverless instance keeps the pool small.
    client = postgres(url, { prepare: false, max: 1, ssl: 'require' })
  }
  return client
}

/**
 * The only database handle in the app. Use it as a tagged template: sql`select 1`.
 * It throws a clear error when DATABASE_URL is missing, and only when used.
 */
export const sql = new Proxy(function () {} as unknown as Sql, {
  apply: (_target, _this, args) => (getClient() as unknown as (...a: unknown[]) => unknown)(...args),
  get: (_target, prop) => Reflect.get(getClient(), prop),
}) as Sql
