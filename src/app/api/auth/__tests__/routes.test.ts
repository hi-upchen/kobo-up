import { generateKeyPair, SignJWT } from 'jose'
import { HOST, SECRET, request, setCookieOf, setFlag } from '@/test-utils/routeTestKit'

const CLIENT_ID = 'client.apps.googleusercontent.com'
const NONCE = 'nonce-1'
let keys: Awaited<ReturnType<typeof generateKeyPair>>

jest.mock('@/lib/alert', () => ({ sendAlert: jest.fn().mockResolvedValue(undefined) }))
jest.mock('@/lib/db', () => ({ sql: jest.fn().mockResolvedValue([]) }))
// Real verification, with a local key in place of Google's key set.
jest.mock('@/lib/auth/googleIdToken', () => {
  const actual = jest.requireActual('@/lib/auth/googleIdToken')
  return {
    ...actual,
    verifyGoogleIdToken: (token: string, options: object) =>
      actual.verifyGoogleIdToken(token, { ...options, getKey: async () => keys.publicKey }),
  }
})

import { GET as nonceGet } from '../nonce/route'
import { POST as googlePost } from '../google/route'
import { POST as signoutPost } from '../signout/route'
import { sql } from '@/lib/db'
import { sendAlert } from '@/lib/alert'

async function idToken(o: { nonce?: string; aud?: string; verified?: boolean; exp?: string } = {}) {
  return new SignJWT({ email: 'reader@example.com', email_verified: o.verified ?? true, nonce: o.nonce ?? NONCE })
    .setProtectedHeader({ alg: 'RS256' })
    .setSubject('sub-1')
    .setIssuer('https://accounts.google.com')
    .setAudience(o.aud ?? CLIENT_ID)
    .setExpirationTime(o.exp ?? '5m')
    .sign(keys.privateKey)
}

beforeAll(async () => {
  keys = await generateKeyPair('RS256')
})

beforeEach(() => {
  setFlag('signin')
  process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID = CLIENT_ID
  process.env.SESSION_SECRET = SECRET
  jest.mocked(sql).mockClear()
  jest.mocked(sendAlert).mockClear()
})

afterAll(() => {
  setFlag(undefined)
  delete process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID
  delete process.env.SESSION_SECRET
})

describe('flag off', () => {
  it('answers 404 on every auth route', async () => {
    setFlag('off')
    expect((await nonceGet()).status).toBe(404)
    expect((await googlePost(request('/api/auth/google', { method: 'POST', body: {} }))).status).toBe(404)
    expect((await signoutPost(request('/api/auth/signout', { method: 'POST' }))).status).toBe(404)
  })

  it('answers 404 when the flag is unset', async () => {
    setFlag(undefined)
    expect((await nonceGet()).status).toBe(404)
  })
})

describe('GET /api/auth/nonce', () => {
  it('returns a nonce and sets it in a short httpOnly cookie, uncached', async () => {
    const response = await nonceGet()
    const { nonce } = await response.json()
    expect(response.status).toBe(200)
    expect(nonce).toMatch(/^[0-9a-f]{64}$/)
    const cookie = setCookieOf(response, 'kobo_google_nonce')!
    expect(cookie).toContain(`kobo_google_nonce=${nonce}`)
    expect(cookie).toMatch(/HttpOnly/i)
    expect(cookie).toMatch(/SameSite=lax/i)
    expect(cookie).toContain('Path=/')
    expect(cookie).toContain('Max-Age=600')
    expect(response.headers.get('cache-control')).toBe('no-store')
  })
})

describe('POST /api/auth/google', () => {
  const post = async (credential: unknown, opts: Parameters<typeof request>[1] = {}) =>
    googlePost(
      request('/api/auth/google', {
        method: 'POST',
        cookies: { kobo_google_nonce: NONCE },
        body: { credential },
        ...opts,
      }),
    )

  it('signs in with a valid token and sets the session cookie', async () => {
    const response = await post(await idToken())
    expect(response.status).toBe(200)
    const cookie = setCookieOf(response, 'kobo_session')!
    expect(cookie).toMatch(/HttpOnly/i)
    expect(cookie).toMatch(/SameSite=lax/i)
    expect(cookie).toContain('Path=/')
    expect(cookie).toContain(`Max-Age=${60 * 60 * 24 * 30}`)
    expect(setCookieOf(response, 'kobo_google_nonce')).toContain('Max-Age=0')
    expect(sql).toHaveBeenCalled()
    expect(JSON.stringify(await response.json())).not.toContain('reader@example.com')
  })

  it('sets Secure on the session cookie in production', async () => {
    const env = process.env as Record<string, string | undefined>
    const previous = env.NODE_ENV
    env.NODE_ENV = 'production'
    try {
      expect(setCookieOf(await post(await idToken()), 'kobo_session')).toMatch(/Secure/i)
    } finally {
      env.NODE_ENV = previous
    }
  })

  it('still signs in when the database is down', async () => {
    jest.mocked(sql).mockRejectedValueOnce(new Error('down'))
    expect((await post(await idToken())).status).toBe(200)
  })

  it('rejects a wrong or missing Origin with 403', async () => {
    expect((await post(await idToken(), { origin: 'https://evil.example' })).status).toBe(403)
    expect((await post(await idToken(), { origin: null })).status).toBe(403)
    expect((await post(await idToken(), { origin: `https://${HOST}.evil.example` })).status).toBe(403)
  })

  it('rejects Origin null, a malformed Origin and a different Host header', async () => {
    const token = await idToken()
    expect((await post(token, { origin: 'null' })).status).toBe(403)
    expect((await post(token, { origin: 'not a url' })).status).toBe(403)
    // The browser Origin names this site, but the request reached another host.
    expect((await post(token, { host: 'other.test' })).status).toBe(403)
    expect((await post(token, { origin: 'https://kobo.test:8443' })).status).toBe(403)
  })

  it('accepts a mixed-case host, since host names are case-insensitive', async () => {
    expect((await post(await idToken(), { origin: 'https://KOBO.Test' })).status).toBe(200)
    expect((await post(await idToken(), { host: 'KOBO.test' })).status).toBe(200)
  })

  it('rejects a nonce mismatch and a missing nonce cookie with 401 and a specific error', async () => {
    const mismatch = await post(await idToken({ nonce: 'other' }))
    expect(mismatch.status).toBe(401)
    expect((await mismatch.json()).error).toBe('nonce_mismatch')
    const missing = await post(await idToken(), { cookies: {} })
    expect(missing.status).toBe(401)
    expect((await missing.json()).error).toBe('nonce_missing')
  })

  it('clears the nonce cookie after a failed token check, so the browser must fetch a new one', async () => {
    for (const token of ['garbage', await idToken({ nonce: 'other' }), await idToken({ aud: 'other' })]) {
      const response = await post(token)
      expect(response.status).toBe(401)
      expect(setCookieOf(response, 'kobo_google_nonce')).toContain('Max-Age=0')
      expect(setCookieOf(response, 'kobo_session')).toBeUndefined()
    }
  })

  it('rejects a garbage token, a wrong audience, an expired token and an unverified email with 401', async () => {
    expect((await post('garbage')).status).toBe(401)
    expect((await post(await idToken({ aud: 'other' }))).status).toBe(401)
    expect((await post(await idToken({ exp: '-1h' }))).status).toBe(401)
    expect((await post(await idToken({ verified: false }))).status).toBe(401)
  })

  it('does not echo the token and sets no session cookie on failure', async () => {
    const response = await post('garbage-token-value')
    expect(await response.text()).not.toContain('garbage-token-value')
    expect(setCookieOf(response, 'kobo_session')).toBeUndefined()
  })

  it('rejects a missing, non-string or oversized credential with 400', async () => {
    expect((await post(undefined)).status).toBe(400)
    expect((await post(42)).status).toBe(400)
    expect((await post('x'.repeat(9000))).status).toBe(400)
    const notJson = googlePost(
      request('/api/auth/google', { method: 'POST', cookies: { kobo_google_nonce: NONCE }, body: 'not json' }),
    )
    expect((await notJson).status).toBe(400)
  })

  it('answers 503 and alerts when configuration is missing', async () => {
    process.env.SESSION_SECRET = 'short'
    const response = await post(await idToken())
    expect(response.status).toBe(503)
    expect(sendAlert).toHaveBeenCalledWith(expect.objectContaining({ key: 'pro-auth-not-configured' }))
    delete process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID
    process.env.SESSION_SECRET = SECRET
    expect((await post(await idToken())).status).toBe(503)
  })
})

describe('POST /api/auth/signout', () => {
  it('clears the session cookie', async () => {
    const response = await signoutPost(request('/api/auth/signout', { method: 'POST' }))
    expect(response.status).toBe(200)
    expect(setCookieOf(response, 'kobo_session')).toContain('Max-Age=0')
  })

  it('rejects Origin null and a different Host header with 403', async () => {
    expect((await signoutPost(request('/api/auth/signout', { method: 'POST', origin: 'null' }))).status).toBe(403)
    expect((await signoutPost(request('/api/auth/signout', { method: 'POST', host: 'other.test' }))).status).toBe(403)
  })

  it('rejects a wrong Origin with 403', async () => {
    const response = await signoutPost(request('/api/auth/signout', { method: 'POST', origin: 'https://evil.example' }))
    expect(response.status).toBe(403)
    expect(setCookieOf(response, 'kobo_session')).toBeUndefined()
  })
})
