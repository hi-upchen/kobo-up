import * as alertModule from '@/lib/alert'
import {
  clearEntitlementMemoryForTests,
  defaultEntitlementDeps,
  getEntitlement,
  localPolarApiBase,
  writeCopy,
  type EntitlementDeps,
} from '../entitlement'

const NOW = Date.UTC(2026, 11, 15, 12, 0, 0)
const BENEFIT = 'benefit-1'
const SUB = 'sub-1'
const EXTERNAL = 'google:sub-1'
const EMAIL = 'Reader@Example.com'

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status })
}

const stateWith = (benefits: string[]) => ({
  id: 'cust-1',
  external_id: EXTERNAL,
  email: 'x@y.z',
  granted_benefits: benefits.map((benefit_id) => ({ benefit_id })),
})

interface Setup {
  copy?: { is_pro: boolean; checked_at: Date } | null
  readError?: boolean
  readErrorValue?: Error
  writeError?: boolean
  /** Polar answers keyed by "METHOD path". A function can make an answer depend on call order. */
  polar: Record<string, () => Response | Promise<Response>>
}

function setup({ copy = null, readError = false, writeError = false, readErrorValue, polar }: Setup) {
  const writes: unknown[][] = []
  const sql = jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('?')
    if (text.includes('select')) {
      if (readError) throw readErrorValue ?? new Error('connect ECONNREFUSED')
      return copy ? [copy] : []
    }
    if (writeError) throw new Error('write failed')
    writes.push(values)
    return []
  })
  const fetchImpl = jest.fn(async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname + new URL(url).search
    const handler = polar[`${init?.method ?? 'GET'} ${path}`]
    if (!handler) throw new Error(`unexpected request ${init?.method} ${path}`)
    return handler()
  })
  const alert = jest.fn().mockResolvedValue(undefined)
  const deps: EntitlementDeps = {
    sql: sql as unknown as EntitlementDeps['sql'],
    polar: { apiBase: 'https://polar.test', token: 'tok', fetchImpl: fetchImpl as unknown as typeof fetch },
    benefitId: BENEFIT,
    now: () => NOW,
    alert,
    timeoutMs: 8000,
  }
  return { deps, sql, fetchImpl, alert, writes }
}

const STATE = `GET /v1/customers/external/${encodeURIComponent(EXTERNAL)}/state`
const BY_EMAIL = `GET /v1/customers/?email=${encodeURIComponent(EMAIL.toLowerCase())}`
const ago = (ms: number) => new Date(NOW - ms)
const MIN = 60_000
const HOUR = 60 * MIN

beforeEach(() => clearEntitlementMemoryForTests())

describe('getEntitlement', () => {
  it('returns pro from Polar state and saves a copy', async () => {
    const s = setup({ polar: { [STATE]: () => json(stateWith([BENEFIT])) } })
    await expect(getEntitlement(SUB, EMAIL, {}, s.deps)).resolves.toBe('pro')
    expect(s.writes).toHaveLength(1)
    expect(s.writes[0]).toEqual([SUB, 'cust-1', true, 'state', new Date(NOW)])
  })

  it('returns not_pro when the state has no matching benefit', async () => {
    const s = setup({ polar: { [STATE]: () => json(stateWith(['other'])) } })
    await expect(getEntitlement(SUB, EMAIL, {}, s.deps)).resolves.toBe('not_pro')
  })

  it('trusts a fresh pro copy and skips Polar', async () => {
    const s = setup({ copy: { is_pro: true, checked_at: ago(23 * HOUR) }, polar: {} })
    await expect(getEntitlement(SUB, EMAIL, {}, s.deps)).resolves.toBe('pro')
    expect(s.fetchImpl).not.toHaveBeenCalled()
  })

  it('trusts a fresh not-pro copy for 5 minutes only', async () => {
    const fresh = setup({ copy: { is_pro: false, checked_at: ago(4 * MIN) }, polar: {} })
    await expect(getEntitlement(SUB, EMAIL, {}, fresh.deps)).resolves.toBe('not_pro')
    expect(fresh.fetchImpl).not.toHaveBeenCalled()

    const stale = setup({
      copy: { is_pro: false, checked_at: ago(6 * MIN) },
      polar: { [STATE]: () => json(stateWith([BENEFIT])) },
    })
    await expect(getEntitlement(SUB, EMAIL, {}, stale.deps)).resolves.toBe('pro')
  })

  it('rereads Polar when a pro copy is older than 24 hours', async () => {
    const s = setup({
      copy: { is_pro: true, checked_at: ago(25 * HOUR) },
      polar: { [STATE]: () => json(stateWith(['other'])) },
    })
    await expect(getEntitlement(SUB, EMAIL, {}, s.deps)).resolves.toBe('not_pro')
  })

  it('rereads Polar when forced, even with a fresh copy', async () => {
    const s = setup({
      copy: { is_pro: false, checked_at: ago(MIN) },
      polar: { [STATE]: () => json(stateWith([BENEFIT])) },
    })
    await expect(getEntitlement(SUB, EMAIL, { force: true }, s.deps)).resolves.toBe('pro')
  })

  it('is not_pro when no customer has that email', async () => {
    const s = setup({ polar: { [STATE]: () => json({}, 404), [BY_EMAIL]: () => json({ items: [] }) } })
    await expect(getEntitlement(SUB, EMAIL, {}, s.deps)).resolves.toBe('not_pro')
    expect(s.writes).toHaveLength(1)
  })

  it('links a customer found by email that has no external id, then rereads state', async () => {
    let stateCalls = 0
    const s = setup({
      polar: {
        [STATE]: () => (++stateCalls === 1 ? json({}, 404) : json(stateWith([BENEFIT]))),
        [BY_EMAIL]: () => json({ items: [{ id: 'cust-1', external_id: null, email: EMAIL }] }),
        'PATCH /v1/customers/cust-1': () => json({ id: 'cust-1', external_id: EXTERNAL, email: EMAIL }),
      },
    })
    await expect(getEntitlement(SUB, EMAIL, {}, s.deps)).resolves.toBe('pro')
    const patch = s.fetchImpl.mock.calls.find(([, init]) => init?.method === 'PATCH')
    expect(JSON.parse(patch![1]!.body as string)).toEqual({ external_id: EXTERNAL })
  })

  it('does not link a customer bound to another external id', async () => {
    const s = setup({
      polar: {
        [STATE]: () => json({}, 404),
        [BY_EMAIL]: () => json({ items: [{ id: 'cust-1', external_id: 'google:other', email: EMAIL }] }),
      },
    })
    await expect(getEntitlement(SUB, EMAIL, {}, s.deps)).resolves.toBe('needs_support')
    expect(s.fetchImpl.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false)
    expect(s.alert).toHaveBeenCalledWith(expect.objectContaining({ key: `pro-needs-support:${SUB}` }))
    expect(s.writes).toHaveLength(0)
  })

  it('returns needs_support for several customers with the same email', async () => {
    const s = setup({
      polar: {
        [STATE]: () => json({}, 404),
        [BY_EMAIL]: () => json({ items: [{ id: 'a', external_id: null, email: EMAIL }, { id: 'b', external_id: null, email: EMAIL }] }),
      },
    })
    await expect(getEntitlement(SUB, EMAIL, {}, s.deps)).resolves.toBe('needs_support')
  })

  it('returns needs_support when Polar refuses the link with 422 and the state is still empty', async () => {
    const s = setup({
      polar: {
        [STATE]: () => json({}, 404),
        [BY_EMAIL]: () => json({ items: [{ id: 'cust-1', external_id: null, email: EMAIL }] }),
        'PATCH /v1/customers/cust-1': () => json({}, 422),
      },
    })
    await expect(getEntitlement(SUB, EMAIL, {}, s.deps)).resolves.toBe('needs_support')
  })

  it('returns the status when the 422 comes from the same user winning a race in another tab', async () => {
    let stateCalls = 0
    const s = setup({
      polar: {
        [STATE]: () => (++stateCalls === 1 ? json({}, 404) : json(stateWith([BENEFIT]))),
        [BY_EMAIL]: () => json({ items: [{ id: 'cust-1', external_id: null, email: EMAIL }] }),
        'PATCH /v1/customers/cust-1': () => json({}, 422),
      },
    })
    await expect(getEntitlement(SUB, EMAIL, {}, s.deps)).resolves.toBe('pro')
    expect(s.alert).not.toHaveBeenCalled()
    expect(s.writes).toHaveLength(1)
  })

  it('asks Polar and alerts when the database is down, without writing', async () => {
    const s = setup({ readError: true, polar: { [STATE]: () => json(stateWith([BENEFIT])) } })
    await expect(getEntitlement(SUB, EMAIL, {}, s.deps)).resolves.toBe('pro')
    expect(s.alert).toHaveBeenCalledWith(expect.objectContaining({ key: 'pro-db-unavailable' }))
    expect(s.writes).toHaveLength(0)
  })

  it('still answers when saving the copy fails, and alerts', async () => {
    const s = setup({ writeError: true, polar: { [STATE]: () => json(stateWith([BENEFIT])) } })
    await expect(getEntitlement(SUB, EMAIL, {}, s.deps)).resolves.toBe('pro')
    expect(s.alert).toHaveBeenCalledWith(expect.objectContaining({ key: 'pro-db-write-failed' }))
  })

  it('uses a stale stored copy when Polar fails with 5xx', async () => {
    const s = setup({
      copy: { is_pro: true, checked_at: ago(10 * 24 * HOUR) },
      polar: { [STATE]: () => json({}, 503) },
    })
    await expect(getEntitlement(SUB, EMAIL, {}, s.deps)).resolves.toBe('pro')
    expect(s.alert).toHaveBeenCalledWith(expect.objectContaining({ key: 'pro-polar-unavailable' }))
  })

  it('ignores a stored copy when Polar fails in strict mode', async () => {
    const s = setup({
      copy: { is_pro: false, checked_at: ago(10 * 24 * HOUR) },
      polar: { [STATE]: () => json({}, 503) },
    })
    await expect(getEntitlement(SUB, EMAIL, { force: true, strict: true }, s.deps)).resolves.toBe('unavailable')
  })

  it('is unavailable when Polar fails and there is no copy', async () => {
    const s = setup({ polar: { [STATE]: () => json({}, 500) } })
    await expect(getEntitlement(SUB, EMAIL, {}, s.deps)).resolves.toBe('unavailable')
  })

  it('is unavailable when both the database and Polar fail', async () => {
    const s = setup({ readError: true, polar: { [STATE]: () => json({}, 500) } })
    await expect(getEntitlement(SUB, EMAIL, {}, s.deps)).resolves.toBe('unavailable')
  })

  it('treats a network error from Polar like a failure', async () => {
    const s = setup({ polar: { [STATE]: () => Promise.reject(new Error('offline')) } })
    await expect(getEntitlement(SUB, EMAIL, {}, s.deps)).resolves.toBe('unavailable')
  })

  it('sends a fixed description and the error code, never the raw database message', async () => {
    const error = Object.assign(new Error('password authentication failed for user "secret_user" at db.example'), {
      code: 'ECONNREFUSED',
    })
    const s = setup({ readError: true, readErrorValue: error, polar: { [STATE]: () => json(stateWith([BENEFIT])) } })
    await getEntitlement(SUB, EMAIL, {}, s.deps)
    const text = JSON.stringify(s.alert.mock.calls)
    expect(text).toContain('ECONNREFUSED')
    expect(text).not.toContain('secret_user')
    expect(text).not.toContain('db.example')
  })

  it('does not put the email or token into alert text', async () => {
    const s = setup({ polar: { [STATE]: () => json({}, 500) } })
    await getEntitlement(SUB, EMAIL, {}, s.deps)
    const text = JSON.stringify(s.alert.mock.calls)
    expect(text).not.toContain('Reader')
    expect(text).not.toContain('tok')
  })
})

describe('alert rate limit', () => {
  beforeEach(() => {
    alertModule.resetAlertStateForTests()
    process.env.ALERT_TELEGRAM_BOT_TOKEN = 'bot'
    process.env.ALERT_TELEGRAM_CHAT_ID = 'chat'
  })
  afterEach(() => {
    delete process.env.ALERT_TELEGRAM_BOT_TOKEN
    delete process.env.ALERT_TELEGRAM_CHAT_ID
    jest.restoreAllMocks()
  })

  it('sends one alert for many requests while the database stays down', async () => {
    const telegram = jest.spyOn(global, 'fetch').mockResolvedValue(new Response('{}'))
    const s = setup({ readError: true, polar: { [STATE]: () => json(stateWith([BENEFIT])) } })
    const deps = { ...s.deps, alert: alertModule.sendAlert }
    for (let i = 0; i < 5; i++) await getEntitlement(SUB, EMAIL, {}, deps)
    expect(telegram).toHaveBeenCalledTimes(1)
  })
})

describe('time budget and short memory', () => {
  const never = () => new Promise<Response>(() => {})

  it('answers unavailable after the time budget when Polar never answers, and alerts without waiting', async () => {
    const s = setup({ polar: { [STATE]: never } })
    s.deps.timeoutMs = 30
    const started = Date.now()
    await expect(getEntitlement(SUB, EMAIL, {}, s.deps)).resolves.toBe('unavailable')
    expect(Date.now() - started).toBeLessThan(1000)
    expect(s.alert).toHaveBeenCalledWith(expect.objectContaining({ key: 'pro-lookup-timeout' }))
  })

  it('uses the stored copy when Polar never answers', async () => {
    const s = setup({ copy: { is_pro: true, checked_at: ago(3 * 24 * HOUR) }, polar: { [STATE]: never } })
    s.deps.timeoutMs = 30
    await expect(getEntitlement(SUB, EMAIL, {}, s.deps)).resolves.toBe('pro')
  })

  it('does not wait for a slow alert', async () => {
    const s = setup({ polar: { [STATE]: () => json({}, 500) } })
    s.alert.mockReturnValue(new Promise(() => {}))
    await expect(getEntitlement(SUB, EMAIL, {}, s.deps)).resolves.toBe('unavailable')
  })

  it('survives an alert that throws', async () => {
    const s = setup({ polar: { [STATE]: () => json({}, 500) } })
    s.alert.mockRejectedValue(new Error('telegram down'))
    await expect(getEntitlement(SUB, EMAIL, {}, s.deps)).resolves.toBe('unavailable')
  })

  it('remembers needs_support for 5 minutes and unavailable for 30 seconds, and force bypasses both', async () => {
    let clock = NOW
    const support = setup({
      polar: {
        [STATE]: () => json({}, 404),
        [BY_EMAIL]: () => json({ items: [{ id: 'c', external_id: 'google:other', email: EMAIL }] }),
      },
    })
    support.deps.now = () => clock
    await getEntitlement(SUB, EMAIL, {}, support.deps)
    const callsAfterFirst = support.fetchImpl.mock.calls.length
    clock += 4 * MIN
    await expect(getEntitlement(SUB, EMAIL, {}, support.deps)).resolves.toBe('needs_support')
    expect(support.fetchImpl.mock.calls.length).toBe(callsAfterFirst)
    await getEntitlement(SUB, EMAIL, { force: true }, support.deps)
    expect(support.fetchImpl.mock.calls.length).toBeGreaterThan(callsAfterFirst)
    clock += 6 * MIN
    await getEntitlement(SUB, EMAIL, {}, support.deps)
    expect(support.fetchImpl.mock.calls.length).toBeGreaterThan(callsAfterFirst + 2)

    clearEntitlementMemoryForTests()
    clock = NOW
    const down = setup({ polar: { [STATE]: () => json({}, 503) } })
    down.deps.now = () => clock
    await getEntitlement('other-sub', EMAIL, {}, down.deps)
    expect(down.fetchImpl).toHaveBeenCalledTimes(1)
    clock += 20_000
    await getEntitlement('other-sub', EMAIL, {}, down.deps)
    expect(down.fetchImpl).toHaveBeenCalledTimes(1)
    clock += 20_000
    await getEntitlement('other-sub', EMAIL, {}, down.deps)
    expect(down.fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('does not remember pro or not_pro answers', async () => {
    const s = setup({ polar: { [STATE]: () => json(stateWith([BENEFIT])) } })
    await getEntitlement(SUB, EMAIL, {}, s.deps)
    await getEntitlement(SUB, EMAIL, {}, s.deps)
    expect(s.fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('keeps the memory bounded', async () => {
    const s = setup({ polar: {} })
    // Fill with more accounts than the limit, then check the oldest was dropped.
    const fetchImpl = jest.fn(async () => json({}, 503))
    const deps = { ...s.deps, polar: { ...s.deps.polar, fetchImpl: fetchImpl as unknown as typeof fetch } }
    for (let i = 0; i < 320; i++) await getEntitlement(`u${i}`, EMAIL, {}, deps)
    const before = fetchImpl.mock.calls.length
    await getEntitlement('u0', EMAIL, {}, deps) // dropped, so it asks again
    expect(fetchImpl.mock.calls.length).toBe(before + 1)
    await getEntitlement('u319', EMAIL, {}, deps) // kept
    expect(fetchImpl.mock.calls.length).toBe(before + 1)
  })
})

describe('POLAR_API_BASE override', () => {
  const env = process.env as Record<string, string | undefined>
  const saved = { base: env.POLAR_API_BASE, node: env.NODE_ENV }
  afterEach(() => {
    env.POLAR_API_BASE = saved.base
    env.NODE_ENV = saved.node
    if (saved.base === undefined) delete env.POLAR_API_BASE
  })

  it('is used outside production for localhost and 127.0.0.1', () => {
    env.NODE_ENV = 'development'
    env.POLAR_API_BASE = 'http://127.0.0.1:1'
    expect(localPolarApiBase()).toBe('http://127.0.0.1:1')
    expect(defaultEntitlementDeps().polar.apiBase).toBe('http://127.0.0.1:1')
    env.POLAR_API_BASE = 'http://localhost:9'
    expect(localPolarApiBase()).toBe('http://localhost:9')
  })

  it('is ignored in production, even for localhost', () => {
    env.NODE_ENV = 'production'
    env.POLAR_API_BASE = 'http://127.0.0.1:1'
    expect(localPolarApiBase()).toBeNull()
    expect(defaultEntitlementDeps().polar.apiBase).toMatch(/polar\.sh$/)
  })

  it('is ignored for any other host or a malformed value', () => {
    env.NODE_ENV = 'development'
    for (const value of ['https://evil.example', 'http://localhost.evil.example', 'not a url', 'http://127.0.0.1.evil.example']) {
      env.POLAR_API_BASE = value
      expect(localPolarApiBase()).toBeNull()
    }
  })

  it('never links a customer whose email differs from the session email', async () => {
    const s = setup({
      polar: {
        [STATE]: () => json({}, 404),
        [BY_EMAIL]: () => json({ items: [{ id: 'cust-9', external_id: null, email: 'someone.else@example.com' }] }),
      },
    })
    await expect(getEntitlement(SUB, EMAIL, {}, s.deps)).resolves.toBe('not_pro')
    expect(s.fetchImpl.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false)
  })

  it('links a customer whose email differs only by case and spaces', async () => {
    let stateCalls = 0
    const s = setup({
      polar: {
        [STATE]: () => (++stateCalls === 1 ? json({}, 404) : json(stateWith([BENEFIT]))),
        [BY_EMAIL]: () => json({ items: [{ id: 'cust-1', external_id: null, email: ' READER@example.COM ' }] }),
        'PATCH /v1/customers/cust-1': () => json({ id: 'cust-1', external_id: EXTERNAL, email: EMAIL }),
      },
    })
    await expect(getEntitlement(SUB, EMAIL, {}, s.deps)).resolves.toBe('pro')
  })

  it('answers a second forced lookup within 2 seconds from the first, then asks Polar again', async () => {
    let clock = NOW
    const s = setup({ polar: { [STATE]: () => json(stateWith([BENEFIT])) } })
    s.deps.now = () => clock
    await getEntitlement(SUB, EMAIL, { force: true }, s.deps)
    clock += 1_000
    await expect(getEntitlement(SUB, EMAIL, { force: true }, s.deps)).resolves.toBe('pro')
    expect(s.fetchImpl).toHaveBeenCalledTimes(1)
    clock += 1_500
    await getEntitlement(SUB, EMAIL, { force: true }, s.deps)
    expect(s.fetchImpl).toHaveBeenCalledTimes(2)
    await getEntitlement('other-sub', EMAIL, { force: true }, s.deps)
  })

  it('does not keep a strict unavailable answer in the short memory', async () => {
    let clock = NOW
    let down = true
    const s = setup({ polar: { [STATE]: () => (down ? json({}, 503) : json(stateWith([BENEFIT]))) } })
    s.deps.now = () => clock
    await expect(getEntitlement(SUB, EMAIL, { force: true, strict: true }, s.deps)).resolves.toBe('unavailable')
    down = false
    clock += 100
    // A normal lookup must not be answered from the strict failure.
    await expect(getEntitlement(SUB, EMAIL, {}, s.deps)).resolves.toBe('pro')
  })

  it('dates the stored copy by when Polar was asked and never overwrites a newer copy', async () => {
    let clock = NOW
    const s = setup({
      polar: {
        [STATE]: async () => {
          clock += 5_000
          return json(stateWith([BENEFIT]))
        },
      },
    })
    s.deps.now = () => clock
    await getEntitlement(SUB, EMAIL, {}, s.deps)
    expect(s.writes[0][3]).toBe('state')
    expect(s.writes[0][4]).toEqual(new Date(NOW))
    const upsert = s.sql.mock.calls.find(([strings]) => strings.join('?').includes('insert into'))![0].join('?')
    expect(upsert).toContain('where pro_entitlements.checked_at <= excluded.checked_at')
  })

  it('writeCopy throws only when asked to', async () => {
    const failing = setup({ writeError: true, polar: {} })
    await expect(writeCopy(SUB, 'c', true, failing.deps)).resolves.toBeUndefined()
    await expect(writeCopy(SUB, 'c', true, failing.deps, { throwOnError: true })).rejects.toThrow('write failed')
    expect(failing.alert).toHaveBeenCalledWith(expect.objectContaining({ key: 'pro-db-write-failed' }))
  })
})
