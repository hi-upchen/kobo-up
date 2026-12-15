import { createHmac, timingSafeEqual } from 'crypto'

const SESSION_VERSION = 1
const MIN_SECRET_LENGTH = 32

export interface SessionIdentity {
  sub: string
  email: string
}

export interface SessionData extends SessionIdentity {
  iat: number
  exp: number
  v: number
}

export interface SessionOptions {
  secret: string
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
  { secret, now = nowSeconds() }: SessionOptions,
): string {
  const data: SessionData = {
    sub: identity.sub,
    email: identity.email,
    iat: now,
    exp: now + maxAgeSeconds,
    v: SESSION_VERSION,
  }
  const body = Buffer.from(JSON.stringify(data)).toString('base64url')
  return `${body}.${sign(body, secret)}`
}

/**
 * Returns the session data, or null for a missing, tampered, expired or unknown-version value.
 * It compares the signature in constant time before it parses anything.
 */
export function readSessionValue(
  value: string | undefined | null,
  { secret, now = nowSeconds() }: SessionOptions,
): SessionData | null {
  if (!value) return null
  const parts = value.split('.')
  if (parts.length !== 2) return null
  const [body, signature] = parts

  const expected = Buffer.from(sign(body, secret))
  const actual = Buffer.from(signature)
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null

  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
    if (
      data?.v !== SESSION_VERSION ||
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
