import { createHmac, timingSafeEqual } from 'crypto'

const SESSION_VERSION = 1
const MIN_SECRET_LENGTH = 32

/** The email is fixed when the session is created and stays for its whole lifetime. */
export interface SessionIdentity {
  sub: string
  email: string
}

export interface SessionData extends SessionIdentity {
  /** What the value is for. Reading requires the same purpose, so values cannot be swapped between uses. */
  purpose: string
  iat: number
  exp: number
  v: number
}

export interface SessionOptions {
  secret: string
  purpose: string
  /** Current time in seconds. Tests pass a fixed value. */
  now?: number
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000)
}

function sign(body: string, secret: string): string {
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`Session secret must be at least ${MIN_SECRET_LENGTH} characters`)
  }
  return createHmac('sha256', secret).update(body).digest('base64url')
}

/**
 * Builds the signed cookie value: base64url(JSON payload) + "." + HMAC-SHA256 signature.
 * The value is signed, not encrypted, so keep secrets out of the identity.
 */
export function createSessionValue(
  identity: SessionIdentity,
  maxAgeSeconds: number,
  { secret, purpose, now = nowSeconds() }: SessionOptions,
): string {
  const data: SessionData = {
    sub: identity.sub,
    email: identity.email,
    purpose,
    iat: now,
    exp: now + maxAgeSeconds,
    v: SESSION_VERSION,
  }
  const body = Buffer.from(JSON.stringify(data)).toString('base64url')
  return `${body}.${sign(body, secret)}`
}

/**
 * Returns the session data, or null for a missing, tampered, expired, wrong-purpose
 * or unknown-version value. It never throws: a bad secret reads as signed out.
 * It compares the signature in constant time before it parses anything.
 */
export function readSessionValue(
  value: string | undefined | null,
  { secret, purpose, now = nowSeconds() }: SessionOptions,
): SessionData | null {
  if (!value || !secret) return null
  const parts = value.split('.')
  if (parts.length !== 2) return null
  const [body, signature] = parts

  if (secret.length < MIN_SECRET_LENGTH) return null
  const expected = Buffer.from(sign(body, secret))
  const actual = Buffer.from(signature)
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null

  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
    if (
      data?.v !== SESSION_VERSION ||
      data.purpose !== purpose ||
      typeof data.sub !== 'string' ||
      typeof data.email !== 'string' ||
      typeof data.exp !== 'number' ||
      data.exp <= now
    ) {
      return null
    }
    return data as SessionData
  } catch {
    return null
  }
}

/** Cookie attributes for a session cookie. The caller owns the cookie name. */
export function sessionCookieOptions(maxAgeSeconds: number, secure: boolean) {
  return {
    httpOnly: true,
    secure,
    sameSite: 'lax' as const,
    path: '/',
    maxAge: maxAgeSeconds,
  }
}
