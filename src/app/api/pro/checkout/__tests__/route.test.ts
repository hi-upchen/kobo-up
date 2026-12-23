import { createSessionValue } from '@/lib/auth/session'
import { SECRET, request, setFlag } from '@/test-utils/routeTestKit'

jest.mock('@/lib/alert', () => ({ sendAlert: jest.fn().mockResolvedValue(undefined) }))
jest.mock('@/lib/pro/entitlement', () => ({
  getEntitlement: jest.fn(),
  defaultEntitlementDeps: jest.fn(() => ({ polar: { apiBase: 'https://sandbox-api.polar.sh', token: 'tok' } })),
}))
jest.mock('@/lib/polar/client', () => ({ createCheckout: jest.fn() }))
import { sendAlert } from '@/lib/alert'
import { createCheckout } from '@/lib/polar/client'
import { defaultEntitlementDeps, getEntitlement } from '@/lib/pro/entitlement'
import { POST } from '../route'

const cookie = () => createSessionValue({ sub: 'sub-1', email: 'Reader@Example.com' }, 3600, { secret: SECRET, purpose: 'session' })
const post = (o: { cookies?: Record<string, string>; origin?: string | null } = {}) =>
  POST(request('/api/pro/checkout', { method: 'POST', cookies: { kobo_session: cookie() }, ...o }))

beforeEach(() => {
  setFlag('checkout')
  process.env.SESSION_SECRET = SECRET
  process.env.POLAR_PRODUCT_ID = 'prod-1'
  jest.mocked(getEntitlement).mockReset().mockResolvedValue('not_pro')
  jest.mocked(createCheckout).mockReset().mockResolvedValue({ id: 'ch1', url: 'https://sandbox.polar.sh/checkout/ch1' })
  jest.mocked(sendAlert).mockClear()
})

afterAll(() => {
  setFlag(undefined)
  delete process.env.SESSION_SECRET
  delete process.env.POLAR_PRODUCT_ID
})

describe('POST /api/pro/checkout', () => {
  it.each(['off', 'signin', undefined])('answers 404 when the flag is %s', async (flag) => {
    setFlag(flag)
    expect((await post()).status).toBe(404)
    expect(getEntitlement).not.toHaveBeenCalled()
  })

  it('refuses a foreign or missing origin', async () => {
    expect((await post({ origin: 'https://evil.test' })).status).toBe(403)
    expect((await post({ origin: null })).status).toBe(403)
    expect(createCheckout).not.toHaveBeenCalled()
  })

  it('answers 401 when signed out or the cookie is bad', async () => {
    expect((await post({ cookies: {} })).status).toBe(401)
    expect((await post({ cookies: { kobo_session: 'tampered' } })).status).toBe(401)
    expect(createCheckout).not.toHaveBeenCalled()
  })

  it('creates a checkout linked to the account with the session email', async () => {
    const response = await post()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ status: 'redirect', url: 'https://sandbox.polar.sh/checkout/ch1' })
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(getEntitlement).toHaveBeenCalledWith('sub-1', 'Reader@Example.com', { force: true, strict: true }, expect.anything())
    expect(createCheckout).toHaveBeenCalledWith(expect.anything(), {
      products: ['prod-1'],
      externalCustomerId: 'google:sub-1',
      customerEmail: 'Reader@Example.com',
      successUrl: 'https://kobo.test/pro/thanks?checkout_id={CHECKOUT_ID}',
    })
  })

  it('does not sell again to an account that already has Pro', async () => {
    jest.mocked(getEntitlement).mockResolvedValue('pro')
    const response = await post()
    expect(await response.json()).toEqual({ status: 'already_pro' })
    expect(createCheckout).not.toHaveBeenCalled()
  })

  it('answers needs_support when the email belongs to another account', async () => {
    jest.mocked(getEntitlement).mockResolvedValue('needs_support')
    const response = await post()
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ status: 'needs_support' })
    expect(createCheckout).not.toHaveBeenCalled()
  })

  it('answers try_later when Polar cannot say whether the account has Pro', async () => {
    jest.mocked(getEntitlement).mockResolvedValue('unavailable')
    const response = await post()
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ status: 'try_later' })
    expect(createCheckout).not.toHaveBeenCalled()
  })

  it('answers try_later when Polar fails to create the checkout', async () => {
    jest.mocked(createCheckout).mockRejectedValue(new Error('Polar POST request failed with status 500'))
    const response = await post()
    expect(response.status).toBe(503)
    expect(JSON.stringify(await response.json())).not.toContain('500')
  })

  it('closes checkout and alerts when the product or token is not configured', async () => {
    delete process.env.POLAR_PRODUCT_ID
    expect((await post()).status).toBe(503)
    process.env.POLAR_PRODUCT_ID = 'prod-1'
    jest.mocked(defaultEntitlementDeps).mockReturnValueOnce({ polar: { apiBase: 'x', token: '' } } as never)
    expect((await post()).status).toBe(503)
    expect(sendAlert).toHaveBeenCalledTimes(2)
    expect(getEntitlement).not.toHaveBeenCalled()
  })
})
