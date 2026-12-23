import { requestCheckout } from '../checkoutClient'

const answer = (body: unknown, status = 200) => jest.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch

describe('requestCheckout', () => {
  it('posts to the checkout route', async () => {
    const fetchImpl = answer({ status: 'redirect', url: 'https://sandbox.polar.sh/c/1' })
    expect(await requestCheckout(fetchImpl)).toEqual({ kind: 'redirect', url: 'https://sandbox.polar.sh/c/1' })
    expect(fetchImpl).toHaveBeenCalledWith('/api/pro/checkout', { method: 'POST' })
  })

  it.each([
    [{ status: 'already_pro' }, 200, 'already_pro'],
    [{ status: 'needs_support' }, 409, 'needs_support'],
    [{ error: 'signed_out' }, 401, 'signed_out'],
    [{ status: 'try_later' }, 503, 'try_later'],
    [{ status: 'redirect' }, 200, 'try_later'],
    [{ status: 'surprise' }, 200, 'try_later'],
  ])('maps %j with status %s to %s', async (body, status, kind) => {
    expect((await requestCheckout(answer(body, status))).kind).toBe(kind)
  })

  it('answers try_later for a network failure or a non-JSON body', async () => {
    expect(await requestCheckout(jest.fn().mockRejectedValue(new Error('offline')))).toEqual({ kind: 'try_later' })
    expect(await requestCheckout(jest.fn(async () => new Response('<html>', { status: 502 })) as unknown as typeof fetch)).toEqual({ kind: 'try_later' })
  })
})
