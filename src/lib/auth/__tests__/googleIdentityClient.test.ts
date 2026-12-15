/**
 * @jest-environment jsdom
 */
import { ensureGoogleInitialized, invalidateGoogleInitialization } from '../googleIdentityClient'

const MIN = 60_000

describe('ensureGoogleInitialized', () => {
  const initialize = jest.fn()
  let clock: number
  let nonceCount: number
  const fetchNonce = jest.fn(async () => `nonce-${++nonceCount}`)
  const options = () => ({ clientId: 'client', fetchNonce, now: () => clock })

  beforeEach(() => {
    clock = 1_000_000
    nonceCount = 0
    initialize.mockClear()
    fetchNonce.mockClear()
    invalidateGoogleInitialization()
    ;(window as unknown as { google: unknown }).google = {
      accounts: { id: { initialize, renderButton: jest.fn() } },
    }
  })

  it('sets Google up once and shares it between callers', async () => {
    await ensureGoogleInitialized(options())
    await ensureGoogleInitialized(options())
    expect(fetchNonce).toHaveBeenCalledTimes(1)
    expect(initialize).toHaveBeenCalledTimes(1)
    expect(initialize).toHaveBeenCalledWith(expect.objectContaining({ client_id: 'client', nonce: 'nonce-1' }))
  })

  it('fetches a new nonce after an attempt is done (second sign-in on one page)', async () => {
    await ensureGoogleInitialized(options())
    invalidateGoogleInitialization()
    await ensureGoogleInitialized(options())
    expect(fetchNonce).toHaveBeenCalledTimes(2)
    expect(initialize).toHaveBeenLastCalledWith(expect.objectContaining({ nonce: 'nonce-2' }))
  })

  it('renews a nonce older than 8 minutes but not a younger one', async () => {
    await ensureGoogleInitialized(options())
    clock += 7 * MIN
    await ensureGoogleInitialized(options())
    expect(fetchNonce).toHaveBeenCalledTimes(1)
    clock += 2 * MIN
    await ensureGoogleInitialized(options())
    expect(fetchNonce).toHaveBeenCalledTimes(2)
  })

  it('does not cache a failed setup', async () => {
    fetchNonce.mockRejectedValueOnce(new Error('offline'))
    await expect(ensureGoogleInitialized(options())).rejects.toThrow('offline')
    await expect(ensureGoogleInitialized(options())).resolves.toBeTruthy()
    expect(fetchNonce).toHaveBeenCalledTimes(2)
  })
})
