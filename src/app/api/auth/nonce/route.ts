/**
 * GET /api/auth/nonce
 *
 * Hands out a one-time value for one Google sign-in attempt.
 * The browser gives it to Google. The same value stays in a short-lived cookie.
 * POST /api/auth/google accepts a token only when its nonce equals that cookie.
 */
import { randomBytes } from 'crypto'
import { NextResponse } from 'next/server'
import { NONCE_COOKIE, NONCE_MAX_AGE_SECONDS, accountsEnabled, cookieSecure, notFound } from '@/lib/pro/accountsHttp'
import { sessionCookieOptions } from '@/lib/auth/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  if (!accountsEnabled()) return notFound()
  const nonce = randomBytes(32).toString('hex')
  const response = NextResponse.json({ nonce }, { headers: { 'Cache-Control': 'no-store' } })
  response.cookies.set(NONCE_COOKIE, nonce, sessionCookieOptions(NONCE_MAX_AGE_SECONDS, cookieSecure()))
  return response
}
