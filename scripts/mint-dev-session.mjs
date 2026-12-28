// Prints a signed session cookie value for local testing.
// Usage: SESSION_SECRET=<32+ chars> node scripts/mint-dev-session.mjs <sub> <email>
// It uses the app's own signing code, so the value matches what the server expects.
// WARNING: never run it with a production secret loaded. A value minted with the
// production SESSION_SECRET is a valid login for any account. Use a throwaway local secret.
// It refuses to run when VERCEL_ENV or NODE_ENV says production. It cannot tell which
// file a secret came from, so the secret itself is your responsibility.
import { createSessionValue } from '../src/lib/auth/session.ts'

if (process.env.VERCEL_ENV === 'production' || process.env.NODE_ENV === 'production') {
  console.error('Refusing to mint a session value for production.')
  process.exit(1)
}
const [sub, email] = process.argv.slice(2)
if (!sub || !email) {
  console.error('Usage: SESSION_SECRET=<throwaway local secret> node scripts/mint-dev-session.mjs <sub> <email>')
  console.error('Never run it with a production secret loaded.')
  process.exit(1)
}
const secret = process.env.SESSION_SECRET ?? ''
const thirtyDays = 60 * 60 * 24 * 30
console.log(createSessionValue({ sub, email }, thirtyDays, { secret, purpose: 'session' }))
