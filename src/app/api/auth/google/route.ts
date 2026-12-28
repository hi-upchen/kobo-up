/**
 * POST /api/auth/google
 *
 * Takes the ID token from Google's sign-in button, verifies it, and sets the session cookie.
 * The body is { credential }. It needs a same-host Origin header and the nonce cookie.
 * Answers: 200 signed in, 400 bad body, 401 bad token or nonce (error is invalid_token,
 * nonce_missing or nonce_mismatch), 403 wrong origin, 503 missing configuration.
 * The nonce cookie is cleared after every verified attempt, successful or not.
 * Errors never echo the token.
 */
import type { NextRequest, NextResponse } from 'next/server'
import { sendAlert } from '@/lib/alert'
import { GoogleTokenError, verifyGoogleIdToken } from '@/lib/auth/googleIdToken'
import { createSessionValue, sessionCookieOptions } from '@/lib/auth/session'
import { sql } from '@/lib/db'
import {
  NONCE_COOKIE,
  SESSION_COOKIE,
  SESSION_MAX_AGE_SECONDS,
  SESSION_PURPOSE,
  accountsEnabled,
  cookieSecure,
  getSessionSecret,
  hasAllowedOrigin,
  json,
  notFound,
} from '@/lib/pro/accountsHttp'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const MAX_BODY_CHARS = 8192
const MIN_SECRET_LENGTH = 32

export async function POST(request: NextRequest) {
  if (!accountsEnabled()) return notFound()
  if (!hasAllowedOrigin(request)) return json({ error: 'forbidden' }, 403)

  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID
  const secret = getSessionSecret()
  if (!clientId || secret.length < MIN_SECRET_LENGTH) {
    await sendAlert({
      key: 'pro-auth-not-configured',
      title: 'Pro accounts: sign-in is not configured',
      detail: 'NEXT_PUBLIC_GOOGLE_CLIENT_ID or SESSION_SECRET is missing or too short.',
      fix: 'Set both variables in Vercel and redeploy.',
    })
    return json({ error: 'not_configured' }, 503)
  }

  const text = await request.text().catch(() => '')
  let credential: unknown
  try {
    credential = text.length <= MAX_BODY_CHARS ? JSON.parse(text)?.credential : undefined
  } catch {
    credential = undefined
  }
  if (typeof credential !== 'string' || credential === '') return json({ error: 'bad_request' }, 400)

  const nonce = request.cookies.get(NONCE_COOKIE)?.value
  if (!nonce) return json({ error: 'nonce_missing' }, 401)

  let identity
  try {
    identity = await verifyGoogleIdToken(credential, { clientId, expectedNonce: nonce })
  } catch (err) {
    if (!(err instanceof GoogleTokenError)) throw err
    // The nonce is single-use. The browser fetches a new one before the next attempt.
    return withNonceCleared(json({ error: err.code }, 401))
  }

  // The users row is a convenience. Sign-in must work while the database is down.
  try {
    await sql`
      insert into users (google_sub, email) values (${identity.sub}, ${identity.email})
      on conflict (google_sub) do update set email = excluded.email, last_sign_in_at = now()`
  } catch {
    // Ignored on purpose.
  }

  const response = json({ ok: true })
  const value = createSessionValue(identity, SESSION_MAX_AGE_SECONDS, { secret, purpose: SESSION_PURPOSE })
  response.cookies.set(SESSION_COOKIE, value, sessionCookieOptions(SESSION_MAX_AGE_SECONDS, cookieSecure()))
  return withNonceCleared(response)
}

function withNonceCleared(response: NextResponse): NextResponse {
  response.cookies.set(NONCE_COOKIE, '', sessionCookieOptions(0, cookieSecure()))
  return response
}
