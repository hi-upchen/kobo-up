import { NextResponse, type NextRequest } from 'next/server'
import { getProAccountsMode } from '@/lib/pro/accountsFlag'
import { readSessionValue, type SessionData } from '@/lib/auth/session'

export const SESSION_COOKIE = 'kobo_session'
export const SESSION_PURPOSE = 'session'
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30
export const NONCE_COOKIE = 'kobo_google_nonce'
export const NONCE_MAX_AGE_SECONDS = 600

/** True when the rollout flag is "signin" or "checkout". Routes answer 404 otherwise. */
export function accountsEnabled(): boolean {
  return getProAccountsMode() !== 'off'
}

export function notFound(): NextResponse {
  return new NextResponse(null, { status: 404 })
}

/** JSON that no cache may keep, since every answer depends on the caller's cookie. */
export function json(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

/**
 * True when the Origin header names this same host.
 * A cross-site form or script cannot forge this header, so it blocks cross-site POSTs.
 * A missing Origin, "null" or a malformed value counts as foreign.
 * Host names are case-insensitive, so the two hosts are compared in lower case.
 */
export function hasAllowedOrigin(request: NextRequest): boolean {
  const origin = request.headers.get('origin')
  const host = request.headers.get('host')
  if (!origin || !host) return false
  try {
    return new URL(origin).host.toLowerCase() === host.toLowerCase()
  } catch {
    return false
  }
}

export function getSessionSecret(): string {
  return process.env.SESSION_SECRET ?? ''
}

export function cookieSecure(): boolean {
  return process.env.NODE_ENV === 'production'
}

/** The signed-in session of this request, or null. A bad secret reads as signed out. */
export function readRequestSession(request: NextRequest): SessionData | null {
  return readSessionValue(request.cookies.get(SESSION_COOKIE)?.value, {
    secret: getSessionSecret(),
    purpose: SESSION_PURPOSE,
  })
}

/** Shows the first character and the domain only, for example r•••@gmail.com. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@')
  if (at < 1) return '•••'
  return `${email[0]}•••${email.slice(at)}`
}
