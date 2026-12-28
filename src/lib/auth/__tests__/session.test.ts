import { createHmac } from 'crypto'
import { createSessionValue, readSessionValue, sessionCookieOptions } from '../session'

const secret = 'a'.repeat(32)
const purpose = 'session'
const identity = { sub: 'google-sub', email: 'a@example.com' }
const NOW = 1_800_000_000
const MONTH = 60 * 60 * 24 * 30

describe('session value', () => {
  it('round-trips the identity', () => {
    const value = createSessionValue(identity, MONTH, { secret, purpose, now: NOW })
    expect(readSessionValue(value, { secret, purpose, now: NOW + 10 })).toEqual({
      ...identity,
      purpose,
      iat: NOW,
      exp: NOW + MONTH,
      v: 1,
    })
  })

  it('returns null for an expired value', () => {
    const value = createSessionValue(identity, MONTH, { secret, purpose, now: NOW })
    expect(readSessionValue(value, { secret, purpose, now: NOW + MONTH })).toBeNull()
  })

  it('returns null for a value signed with another secret', () => {
    const value = createSessionValue(identity, MONTH, { secret: 'b'.repeat(32), purpose, now: NOW })
    expect(readSessionValue(value, { secret, purpose, now: NOW })).toBeNull()
  })

  it('returns null when the payload is changed', () => {
    const value = createSessionValue(identity, MONTH, { secret, purpose, now: NOW })
    const [, signature] = value.split('.')
    const forgedBody = Buffer.from(
      JSON.stringify({ ...identity, sub: 'someone-else', purpose, iat: NOW, exp: NOW + MONTH, v: 1 }),
    ).toString('base64url')
    expect(readSessionValue(`${forgedBody}.${signature}`, { secret, purpose, now: NOW })).toBeNull()
  })

  it('returns null when the signature is changed, truncated or missing', () => {
    const value = createSessionValue(identity, MONTH, { secret, purpose, now: NOW })
    expect(readSessionValue(value.slice(0, -2) + 'AA', { secret, purpose, now: NOW })).toBeNull()
    expect(readSessionValue(value.slice(0, -4), { secret, purpose, now: NOW })).toBeNull()
    expect(readSessionValue(value.split('.')[0], { secret, purpose, now: NOW })).toBeNull()
  })

  it('returns null for empty or malformed values', () => {
    expect(readSessionValue(undefined, { secret, purpose })).toBeNull()
    expect(readSessionValue('', { secret, purpose })).toBeNull()
    expect(readSessionValue('a.b.c', { secret, purpose })).toBeNull()
  })

  it('throws when creating a value with a short secret', () => {
    expect(() => createSessionValue(identity, MONTH, { secret: 'short', purpose })).toThrow('at least 32')
  })

  it('reads as signed out, without throwing, for a missing or short secret', () => {
    const value = createSessionValue(identity, MONTH, { secret, purpose, now: NOW })
    expect(readSessionValue(value, { secret: '', purpose, now: NOW })).toBeNull()
    expect(readSessionValue(value, { secret: 'short', purpose, now: NOW })).toBeNull()
  })

  it('rejects a value signed for another purpose', () => {
    const value = createSessionValue(identity, MONTH, { secret, purpose: 'other', now: NOW })
    expect(readSessionValue(value, { secret, purpose, now: NOW })).toBeNull()
  })

  it('returns null for a valid signature over a body that is not JSON', () => {
    const body = Buffer.from('not json').toString('base64url')
    const signature = createHmac('sha256', secret).update(body).digest('base64url')
    expect(readSessionValue(`${body}.${signature}`, { secret, purpose, now: NOW })).toBeNull()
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
