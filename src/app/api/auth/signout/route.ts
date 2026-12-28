/**
 * POST /api/auth/signout
 *
 * Clears the session cookie. It needs a same-host Origin header.
 */
import type { NextRequest } from 'next/server'
import { sessionCookieOptions } from '@/lib/auth/session'
import { SESSION_COOKIE, accountsEnabled, cookieSecure, hasAllowedOrigin, json, notFound } from '@/lib/pro/accountsHttp'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  if (!accountsEnabled()) return notFound()
  if (!hasAllowedOrigin(request)) return json({ error: 'forbidden' }, 403)
  const response = json({ ok: true })
  response.cookies.set(SESSION_COOKIE, '', sessionCookieOptions(0, cookieSecure()))
  return response
}
