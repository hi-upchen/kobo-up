import { createSessionValue, readSessionValue, sessionCookieOptions } from '../session'

const secret = 'a'.repeat(32)
const identity = { sub: 'google-sub', email: 'a@example.com' }
const NOW = 1_800_000_000
const MONTH = 60 * 60 * 24 * 30

describe('session value', () => {
  it('round-trips the identity', () => {
    const value = createSessionValue(identity, MONTH, { secret, now: NOW })
    expect(readSessionValue(value, { secret, now: NOW + 10 })).toEqual({
      ...identity,
      iat: NOW,
      exp: NOW + MONTH,
      v: 1,
    })
  })

  it('returns null for an expired value', () => {
    const value = createSessionValue(identity, MONTH, { secret, now: NOW })
    expect(readSessionValue(value, { secret, now: NOW + MONTH })).toBeNull()
  })

  it('returns null for a value signed with another secret', () => {
    const value = createSessionValue(identity, MONTH, { secret: 'b'.repeat(32), now: NOW })
    expect(readSessionValue(value, { secret, now: NOW })).toBeNull()
  })

  it('returns null when the payload is changed', () => {
    const value = createSessionValue(identity, MONTH, { secret, now: NOW })
    const [, signature] = value.split('.')
    const forgedBody = Buffer.from(
      JSON.stringify({ ...identity, sub: 'someone-else', iat: NOW, exp: NOW + MONTH, v: 1 }),
    ).toString('base64url')
    expect(readSessionValue(`${forgedBody}.${signature}`, { secret, now: NOW })).toBeNull()
  })

  it('returns null when the signature is changed, truncated or missing', () => {
    const value = createSessionValue(identity, MONTH, { secret, now: NOW })
    expect(readSessionValue(value.slice(0, -2) + 'AA', { secret, now: NOW })).toBeNull()
    expect(readSessionValue(value.slice(0, -4), { secret, now: NOW })).toBeNull()
    expect(readSessionValue(value.split('.')[0], { secret, now: NOW })).toBeNull()
  })

  it('returns null for empty or malformed values', () => {
    expect(readSessionValue(undefined, { secret })).toBeNull()
    expect(readSessionValue('', { secret })).toBeNull()
    expect(readSessionValue('a.b.c', { secret })).toBeNull()
  })

  it('rejects a short secret on sign and on read', () => {
    expect(() => createSessionValue(identity, MONTH, { secret: 'short' })).toThrow('at least 32')
    expect(() => readSessionValue('a.b', { secret: 'short' })).toThrow('at least 32')
  })

  it('builds cookie options with the given lifetime', () => {
    expect(sessionCookieOptions(MONTH, true)).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: MONTH,
    })
  })
})
