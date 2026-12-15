import * as alertModule from '@/lib/alert'
import { getEntitlement, type EntitlementDeps } from '../entitlement'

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
  writeError?: boolean
  /** Polar answers keyed by "METHOD path". A function can make an answer depend on call order. */
  polar: Record<string, () => Response | Promise<Response>>
}

function setup({ copy = null, readError = false, writeError = false, polar }: Setup) {
  const writes: unknown[][] = []
  const sql = jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('?')
    if (text.includes('select')) {
      if (readError) throw new Error('connect ECONNREFUSED')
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
  }
  return { deps, sql, fetchImpl, alert, writes }
}

const STATE = `GET /v1/customers/external/${encodeURIComponent(EXTERNAL)}/state`
const BY_EMAIL = `GET /v1/customers/?email=${encodeURIComponent(EMAIL.toLowerCase())}`
const ago = (ms: number) => new Date(NOW - ms)
const MIN = 60_000
const HOUR = 60 * MIN

describe('getEntitlement', () => {
  it('returns pro from Polar state and saves a copy', async () => {
    const s = setup({ polar: { [STATE]: () => json(stateWith([BENEFIT])) } })
    await expect(getEntitlement(SUB, EMAIL, {}, s.deps)).resolves.toBe('pro')
    expect(s.writes).toHaveLength(1)
    expect(s.writes[0]).toEqual([SUB, 'cust-1', true, new Date(NOW)])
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
        [BY_EMAIL]: () => json({ items: [{ id: 'cust-1', external_id: null, email: 'x' }] }),
        'PATCH /v1/customers/cust-1': () => json({ id: 'cust-1', external_id: EXTERNAL, email: 'x' }),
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
        [BY_EMAIL]: () => json({ items: [{ id: 'cust-1', external_id: 'google:other', email: 'x' }] }),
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
        [BY_EMAIL]: () => json({ items: [{ id: 'a', external_id: null, email: 'x' }, { id: 'b', external_id: null, email: 'x' }] }),
      },
    })
    await expect(getEntitlement(SUB, EMAIL, {}, s.deps)).resolves.toBe('needs_support')
  })

  it('returns needs_support when Polar refuses the link with 422', async () => {
    const s = setup({
      polar: {
        [STATE]: () => json({}, 404),
        [BY_EMAIL]: () => json({ items: [{ id: 'cust-1', external_id: null, email: 'x' }] }),
        'PATCH /v1/customers/cust-1': () => json({}, 422),
      },
    })
    await expect(getEntitlement(SUB, EMAIL, {}, s.deps)).resolves.toBe('needs_support')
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
