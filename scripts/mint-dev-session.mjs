// Prints a signed session cookie value for local testing.
// Usage: SESSION_SECRET=<32+ chars> node scripts/mint-dev-session.mjs <sub> <email>
// It uses the app's own signing code, so the value matches what the server expects.
// It refuses to run for production and never reads secrets from anywhere but the environment.
import { createSessionValue } from '../src/lib/auth/session.ts'

if (process.env.VERCEL_ENV === 'production' || process.env.NODE_ENV === 'production') {
  console.error('Refusing to mint a session value for production.')
  process.exit(1)
}
const [sub, email] = process.argv.slice(2)
if (!sub || !email) {
  console.error('Usage: node scripts/mint-dev-session.mjs <sub> <email>')
  process.exit(1)
}
const secret = process.env.SESSION_SECRET ?? ''
const thirtyDays = 60 * 60 * 24 * 30
console.log(createSessionValue({ sub, email }, thirtyDays, { secret, purpose: 'session' }))
