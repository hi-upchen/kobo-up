import {
  PolarApiError,
  createCheckout,
  getCustomer,
  getCustomerStateByExternalId,
  listCustomersByEmail,
  setCustomerExternalId,
  type PolarConfig,
} from '../client'

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function setup(response: Response) {
  const fetchImpl = jest.fn().mockResolvedValue(response)
  const config: PolarConfig = { apiBase: 'https://sandbox-api.polar.sh/', token: 'tok_secret', fetchImpl }
  return { fetchImpl, config }
}

const callOf = (fetchImpl: jest.Mock) => ({ url: fetchImpl.mock.calls[0][0], init: fetchImpl.mock.calls[0][1] })

describe('polar client', () => {
  it('reads state by external id with an encoded path and bearer token', async () => {
    const state = { id: 'c1', external_id: 'google:1', email: 'a@x.com', granted_benefits: [{ benefit_id: 'b1' }] }
    const { fetchImpl, config } = setup(json(state))
    await expect(getCustomerStateByExternalId(config, 'google:1')).resolves.toEqual(state)
    const { url, init } = callOf(fetchImpl)
    expect(url).toBe('https://sandbox-api.polar.sh/v1/customers/external/google%3A1/state')
    expect(init.headers.Authorization).toBe('Bearer tok_secret')
  })

  it('returns null when the state is not found', async () => {
    const { config } = setup(json({ detail: 'nope' }, 404))
    await expect(getCustomerStateByExternalId(config, 'google:1')).resolves.toBeNull()
  })

  it('throws PolarApiError on a 5xx and keeps the token out of the message', async () => {
    const { config } = setup(json({}, 503))
    const error = await getCustomerStateByExternalId(config, 'google:1').catch((e) => e)
    expect(error).toBeInstanceOf(PolarApiError)
    expect(error.status).toBe(503)
    expect(error.message).not.toContain('tok_secret')
  })

  it('throws on 401, 403 and 429 instead of returning null', async () => {
    for (const status of [401, 403, 429]) {
      const { config } = setup(json({}, status))
      await expect(getCustomerStateByExternalId(config, 'x')).rejects.toMatchObject({ status })
    }
  })

  it('lists customers by lowercased email', async () => {
    const { fetchImpl, config } = setup(json({ items: [{ id: 'c1', external_id: null, email: 'a@x.com' }] }))
    const result = await listCustomersByEmail(config, ' A@X.com ')
    expect(result).toHaveLength(1)
    expect(callOf(fetchImpl).url).toBe('https://sandbox-api.polar.sh/v1/customers/?email=a%40x.com')
  })

  it('gets a customer and returns null on 404', async () => {
    const found = setup(json({ id: 'c1', external_id: null, email: 'a@x.com' }))
    await expect(getCustomer(found.config, 'c1')).resolves.toMatchObject({ id: 'c1' })
    const missing = setup(json({}, 404))
    await expect(getCustomer(missing.config, 'c1')).resolves.toBeNull()
  })

  it('sets the external id with PATCH and surfaces a 422', async () => {
    const ok = setup(json({ id: 'c1', external_id: 'google:1', email: 'a@x.com' }))
    await setCustomerExternalId(ok.config, 'c1', 'google:1')
    const { url, init } = callOf(ok.fetchImpl)
    expect(url).toBe('https://sandbox-api.polar.sh/v1/customers/c1')
    expect(init.method).toBe('PATCH')
    expect(JSON.parse(init.body)).toEqual({ external_id: 'google:1' })

    const bad = setup(json({}, 422))
    await expect(setCustomerExternalId(bad.config, 'c1', 'google:1')).rejects.toMatchObject({ status: 422 })
  })

  it('creates a checkout with the snake_case body', async () => {
    const { fetchImpl, config } = setup(json({ id: 'ch1', url: 'https://pay.example/ch1' }, 201))
    const checkout = await createCheckout(config, {
      products: ['p1'],
      externalCustomerId: 'google:1',
      customerEmail: 'a@x.com',
      successUrl: 'https://kobo.example/pro/thanks?checkout_id={CHECKOUT_ID}',
    })
    expect(checkout.url).toBe('https://pay.example/ch1')
    const { url, init } = callOf(fetchImpl)
    expect(url).toBe('https://sandbox-api.polar.sh/v1/checkouts/')
    expect(JSON.parse(init.body)).toEqual({
      products: ['p1'],
      external_customer_id: 'google:1',
      customer_email: 'a@x.com',
      success_url: 'https://kobo.example/pro/thanks?checkout_id={CHECKOUT_ID}',
    })
  })

  it('does not swallow network errors', async () => {
    const config: PolarConfig = {
      apiBase: 'https://x.example',
      token: 't',
      fetchImpl: jest.fn().mockRejectedValue(new Error('offline')),
    }
    await expect(getCustomerStateByExternalId(config, 'x')).rejects.toThrow('offline')
  })
})
