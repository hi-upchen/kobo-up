import {
  ACCOUNT_STORAGE_KEY,
  ACCOUNT_VALID_MS,
  fetchAccount,
  fetchNonce,
  postGoogleCredential,
  readStoredAccountPro,
  signOutRequest,
  type AccountDeps,
} from '../accountClient'

const NOW = 1_800_000_000_000

function memoryStorage(initial?: unknown): AccountDeps['storage'] & { raw: () => string | null } {
  let value: string | null = initial === undefined ? null : JSON.stringify(initial)
  return {
    getItem: () => value,
    setItem: (_k: string, v: string) => {
      value = v
    },
    removeItem: () => {
      value = null
    },
    raw: () => value,
  }
}

function deps(response: Response | Error, stored?: unknown) {
  const storage = memoryStorage(stored)
  const fetchImpl = jest.fn(async () => {
    if (response instanceof Error) throw response
    return response
  })
  return { storage, fetchImpl, d: { storage, fetchImpl: fetchImpl as unknown as typeof fetch, now: () => NOW } }
}

const me = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

describe('readStoredAccountPro', () => {
  it('is true for a Pro answer under 14 days old', () => {
    const s = memoryStorage({ pro: true, checkedAt: NOW - ACCOUNT_VALID_MS })
    expect(readStoredAccountPro(s, NOW)).toBe(true)
  })

  it('is false when older than 14 days, not Pro, missing or corrupt', () => {
    expect(readStoredAccountPro(memoryStorage({ pro: true, checkedAt: NOW - ACCOUNT_VALID_MS - 1 }), NOW)).toBe(false)
    expect(readStoredAccountPro(memoryStorage({ pro: false, checkedAt: NOW }), NOW)).toBe(false)
    expect(readStoredAccountPro(memoryStorage(), NOW)).toBe(false)
    const corrupt = memoryStorage()
    corrupt.setItem(ACCOUNT_STORAGE_KEY, '{nope')
    expect(readStoredAccountPro(corrupt, NOW)).toBe(false)
  })
})

describe('fetchAccount', () => {
  it('stores only pro and checkedAt for a Pro account', async () => {
    const { d, storage } = deps(me({ signedIn: true, pro: true, status: 'pro', maskedEmail: 'r•••@x.com' }))
    const view = await fetchAccount(d)
    expect(view).toMatchObject({ signedIn: true, pro: true, status: 'pro', maskedEmail: 'r•••@x.com' })
    expect(JSON.parse(storage.raw()!)).toEqual({ pro: true, checkedAt: NOW })
    expect(storage.raw()).not.toContain('x.com')
  })

  it('stores pro false for a signed-in account without Pro', async () => {
    const { d, storage } = deps(me({ signedIn: true, pro: false, status: 'not_pro', maskedEmail: 'a•••@x.com' }))
    expect((await fetchAccount(d))?.pro).toBe(false)
    expect(JSON.parse(storage.raw()!)).toEqual({ pro: false, checkedAt: NOW })
  })

  it('clears the stored answer when signed out', async () => {
    const { d, storage } = deps(me({ signedIn: false }), { pro: true, checkedAt: NOW })
    expect((await fetchAccount(d))?.signedIn).toBe(false)
    expect(storage.raw()).toBeNull()
  })

  it('treats 404 as signed out and clears the stored answer', async () => {
    const { d, storage } = deps(new Response(null, { status: 404 }), { pro: true, checkedAt: NOW })
    expect(await fetchAccount(d)).toMatchObject({ signedIn: false, pro: false })
    expect(storage.raw()).toBeNull()
  })

  it('keeps the stored Pro answer when the status is unavailable', async () => {
    const stored = { pro: true, checkedAt: NOW - 1000 }
    const { d, storage } = deps(me({ signedIn: true, pro: false, status: 'unavailable', maskedEmail: 'r•••@x.com' }), stored)
    expect(await fetchAccount(d)).toMatchObject({ signedIn: true, status: 'unavailable', pro: true })
    expect(JSON.parse(storage.raw()!)).toEqual(stored)
  })

  it('returns null and keeps storage on a network error or a 5xx', async () => {
    const stored = { pro: true, checkedAt: NOW }
    const offline = deps(new Error('offline'), stored)
    expect(await fetchAccount(offline.d)).toBeNull()
    const broken = deps(new Response('x', { status: 500 }), stored)
    expect(await fetchAccount(broken.d)).toBeNull()
    expect(broken.storage.raw()).not.toBeNull()
  })

  it('treats an unknown status as unavailable', async () => {
    const { d } = deps(me({ signedIn: true, status: 'weird' }))
    expect((await fetchAccount(d))?.status).toBe('unavailable')
  })
})

describe('other calls', () => {
  it('posts the credential as JSON and reports success or the server error name', async () => {
    const ok = deps(me({ ok: true }))
    await expect(postGoogleCredential('tok', ok.d)).resolves.toEqual({ ok: true })
    expect(ok.fetchImpl).toHaveBeenCalledWith('/api/auth/google', expect.objectContaining({ method: 'POST' }))
    await expect(postGoogleCredential('tok', deps(me({ error: 'nonce_mismatch' }, 401)).d)).resolves.toEqual({
      ok: false,
      error: 'nonce_mismatch',
    })
    await expect(postGoogleCredential('tok', deps(new Response('x', { status: 500 })).d)).resolves.toEqual({
      ok: false,
      error: null,
    })
    await expect(postGoogleCredential('tok', deps(new Error('x')).d)).resolves.toEqual({ ok: false, error: null })
  })

  it('reads the nonce and fails on a bad answer', async () => {
    await expect(fetchNonce((async () => me({ nonce: 'abc' })) as unknown as typeof fetch)).resolves.toBe('abc')
    await expect(fetchNonce((async () => me({}, 404)) as unknown as typeof fetch)).rejects.toThrow()
  })

  it('clears storage on sign out even when the request fails', async () => {
    const { d, storage } = deps(new Error('offline'), { pro: true, checkedAt: NOW })
    await signOutRequest(d)
    expect(storage.raw()).toBeNull()
  })
})
