import postgres, { type Sql } from 'postgres'

let client: Sql | undefined

// Local databases usually have no TLS. Every other host must use it.
function needsTls(url: string): boolean {
  const host = new URL(url).hostname
  return host !== 'localhost' && host !== '127.0.0.1'
}

// Builds the client on first use. Import never reads the env var or opens a connection.
function getClient(): Sql {
  if (!client) {
    const url = process.env.DATABASE_URL
    if (!url) throw new Error('DATABASE_URL is not set')
    // The pooler runs in transaction mode, which cannot use prepared statements.
    // One connection per serverless instance keeps the pool small.
    client = postgres(url, { prepare: false, max: 1, connect_timeout: 5, ssl: needsTls(url) ? 'require' : false })
  }
  return client
}

// Property reads that tools make on any object. They must not open the client or throw.
function isIncidentalProbe(prop: string | symbol): boolean {
  return typeof prop === 'symbol' || prop === 'then' || prop === 'toJSON' || prop === 'inspect'
}

/**
 * The only database handle in the app. Use it as a tagged template: sql`select 1`.
 * It throws a clear error when DATABASE_URL is missing, and only when used.
 */
export const sql = new Proxy(function () {} as unknown as Sql, {
  apply: (_target, _this, args) => (getClient() as unknown as (...a: unknown[]) => unknown)(...args),
  get: (_target, prop) => (isIncidentalProbe(prop) ? undefined : Reflect.get(getClient(), prop)),
}) as Sql
