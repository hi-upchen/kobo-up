import { createSessionValue } from '@/lib/auth/session'
import { SECRET, request, setFlag } from '@/test-utils/routeTestKit'

jest.mock('@/lib/pro/entitlement', () => ({ getEntitlement: jest.fn() }))
import { getEntitlement } from '@/lib/pro/entitlement'
import { GET } from '../route'

const cookieFor = (o: { secret?: string; purpose?: string; now?: number; age?: number } = {}) =>
  createSessionValue({ sub: 'sub-1', email: 'reader@example.com' }, o.age ?? 3600, {
    secret: o.secret ?? SECRET,
    purpose: o.purpose ?? 'session',
    now: o.now,
  })

const get = (cookies: Record<string, string> = {}, query = '') => GET(request(`/api/pro/me${query}`, { cookies }))

beforeEach(() => {
  setFlag('signin')
  process.env.SESSION_SECRET = SECRET
  jest.mocked(getEntitlement).mockReset()
})

afterAll(() => {
  setFlag(undefined)
  delete process.env.SESSION_SECRET
})

describe('GET /api/pro/me', () => {
  it('answers 404 when the flag is off', async () => {
    setFlag('off')
    expect((await get()).status).toBe(404)
  })

  it('answers signed out without a cookie, and does not ask for an entitlement', async () => {
    const response = await get()
    expect(await response.json()).toEqual({ signedIn: false, pro: false, status: null, maskedEmail: null })
    expect(getEntitlement).not.toHaveBeenCalled()
    expect(response.headers.get('cache-control')).toBe('no-store')
  })

  it('answers signed out for a tampered, expired or other-purpose cookie', async () => {
    const valid = cookieFor()
    const tampered = valid.replace(/.$/, valid.endsWith('A') ? 'B' : 'A')
    for (const value of [
      tampered,
      cookieFor({ now: 1_000, age: 60 }),
      cookieFor({ purpose: 'other' }),
      cookieFor({ secret: 'z'.repeat(40) }),
    ]) {
      expect((await (await get({ kobo_session: value })).json()).signedIn).toBe(false)
    }
  })

  it('answers signed out when the session secret is missing', async () => {
    const value = cookieFor()
    process.env.SESSION_SECRET = ''
    expect((await (await get({ kobo_session: value })).json()).signedIn).toBe(false)
  })

  it('returns pro with a masked email and never the full email', async () => {
    jest.mocked(getEntitlement).mockResolvedValue('pro')
    const response = await get({ kobo_session: cookieFor() })
    const text = await response.text()
    expect(JSON.parse(text)).toEqual({ signedIn: true, pro: true, status: 'pro', maskedEmail: 'r•••@example.com' })
    expect(text).not.toContain('reader@example.com')
    expect(getEntitlement).toHaveBeenCalledWith('sub-1', 'reader@example.com', { force: false })
  })

  it.each(['not_pro', 'needs_support', 'unavailable'] as const)('returns pro false for %s', async (status) => {
    jest.mocked(getEntitlement).mockResolvedValue(status)
    const body = await (await get({ kobo_session: cookieFor() })).json()
    expect(body).toMatchObject({ signedIn: true, pro: false, status })
  })

  it('asks Polar again for ?fresh=1, only when the flag is checkout', async () => {
    jest.mocked(getEntitlement).mockResolvedValue('not_pro')
    setFlag('checkout')
    await get({ kobo_session: cookieFor() }, '?fresh=1')
    expect(getEntitlement).toHaveBeenLastCalledWith('sub-1', 'reader@example.com', { force: true })
    setFlag('signin')
    await get({ kobo_session: cookieFor() }, '?fresh=1')
    expect(getEntitlement).toHaveBeenLastCalledWith('sub-1', 'reader@example.com', { force: false })
  })
})
