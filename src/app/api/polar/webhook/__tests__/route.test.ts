import { createHmac } from 'crypto'
import { NextRequest } from 'next/server'
import { setFlag } from '@/test-utils/routeTestKit'

jest.mock('@/lib/alert', () => ({ sendAlert: jest.fn().mockResolvedValue(undefined) }))
jest.mock('@/lib/db', () => ({ sql: jest.fn() }))
jest.mock('@/lib/polar/client', () => ({ getCustomerStateByExternalId: jest.fn() }))
jest.mock('@/lib/pro/entitlement', () => ({
  defaultEntitlementDeps: jest.fn(() => ({ polar: { apiBase: 'https://sandbox-api.polar.sh', token: 'tok' }, benefitId: 'benefit-1' })),
  statusFromState: jest.requireActual('@/lib/pro/entitlement').statusFromState,
  writeCopy: jest.fn().mockResolvedValue(undefined),
}))
import { sendAlert } from '@/lib/alert'
import { sql } from '@/lib/db'
import { getCustomerStateByExternalId } from '@/lib/polar/client'
import { writeCopy } from '@/lib/pro/entitlement'
import { POST } from '../route'

// A throwaway secret and a payload shaped like Polar's customer.state_changed event.
// Shape source: https://polar.sh/docs/api-reference/webhooks/customer.state_changed
const SECRET = 'whsec_throwaway-test-secret'
const sqlMock = jest.mocked(sql) as unknown as jest.Mock

const payload = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    type: 'customer.state_changed',
    timestamp: '2026-12-23T10:00:00Z',
    data: { id: 'cust-1', external_id: 'google:sub-1', email: 'a@mailinator.com', granted_benefits: [], ...overrides },
  })

function deliver(body: string, { id = 'msg_1', secret = SECRET, timestamp = Math.floor(Date.now() / 1000), signature }: {
  id?: string; secret?: string; timestamp?: number; signature?: string
} = {}) {
  const sig = signature ?? 'v1,' + createHmac('sha256', Buffer.from(secret)).update(`${id}.${timestamp}.${body}`).digest('base64')
  return POST(new NextRequest('https://kobo.test/api/polar/webhook', {
    method: 'POST',
    headers: { 'webhook-id': id, 'webhook-timestamp': String(timestamp), 'webhook-signature': sig },
    body,
  }))
}

beforeEach(() => {
  setFlag('checkout')
  process.env.POLAR_WEBHOOK_SECRET = SECRET
  sqlMock.mockReset().mockResolvedValue([{ webhook_id: 'msg_1' }])
  jest.mocked(getCustomerStateByExternalId).mockReset().mockResolvedValue({
    id: 'cust-1', external_id: 'google:sub-1', email: 'a@mailinator.com', granted_benefits: [{ benefit_id: 'benefit-1' }],
  })
  jest.mocked(writeCopy).mockClear()
  jest.mocked(sendAlert).mockClear()
})

afterAll(() => {
  setFlag(undefined)
  delete process.env.POLAR_WEBHOOK_SECRET
})

describe('POST /api/polar/webhook', () => {
  it.each(['off', 'signin', undefined])('answers 404 when the flag is %s', async (flag) => {
    setFlag(flag)
    expect((await deliver(payload())).status).toBe(404)
    expect(sqlMock).not.toHaveBeenCalled()
  })

  it('refuses a bad signature, a wrong secret and a stale timestamp', async () => {
    expect((await deliver(payload(), { signature: 'v1,AAAA' })).status).toBe(401)
    expect((await deliver(payload(), { secret: 'other' })).status).toBe(401)
    expect((await deliver(payload(), { timestamp: Math.floor(Date.now() / 1000) - 3600 })).status).toBe(401)
    expect(sqlMock).not.toHaveBeenCalled()
    expect(writeCopy).not.toHaveBeenCalled()
  })

  it('refuses a body changed after signing', async () => {
    const signed = payload()
    const timestamp = Math.floor(Date.now() / 1000)
    const sig = 'v1,' + createHmac('sha256', Buffer.from(SECRET)).update(`msg_1.${timestamp}.${signed}`).digest('base64')
    expect((await deliver(payload({ email: 'b@mailinator.com' }), { timestamp, signature: sig })).status).toBe(401)
  })

  it('answers 503 and alerts when the secret is not configured', async () => {
    delete process.env.POLAR_WEBHOOK_SECRET
    expect((await deliver(payload())).status).toBe(503)
    expect(sendAlert).toHaveBeenCalled()
  })

  it('reads the state again from Polar and saves it as a webhook copy', async () => {
    const response = await deliver(payload())
    expect(response.status).toBe(200)
    expect(getCustomerStateByExternalId).toHaveBeenCalledWith(expect.anything(), 'google:sub-1')
    // The payload says no benefits. Polar's own state says Pro, and that one wins.
    expect(writeCopy).toHaveBeenCalledWith('sub-1', 'cust-1', true, expect.anything(), 'webhook')
  })

  it('saves not Pro after a revoke or refund', async () => {
    jest.mocked(getCustomerStateByExternalId).mockResolvedValue({
      id: 'cust-1', external_id: 'google:sub-1', email: 'a@mailinator.com', granted_benefits: [],
    })
    expect((await deliver(payload())).status).toBe(200)
    expect(writeCopy).toHaveBeenCalledWith('sub-1', 'cust-1', false, expect.anything(), 'webhook')
  })

  it('does nothing for a repeated event id', async () => {
    sqlMock.mockResolvedValue([])
    const response = await deliver(payload())
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ duplicate: true })
    expect(getCustomerStateByExternalId).not.toHaveBeenCalled()
    expect(writeCopy).not.toHaveBeenCalled()
  })

  it('answers 200 and does nothing for an unknown event type', async () => {
    const body = JSON.stringify({ type: 'order.created', data: {} })
    expect((await deliver(body)).status).toBe(200)
    expect(sqlMock).not.toHaveBeenCalled()
    expect(writeCopy).not.toHaveBeenCalled()
  })

  it('records the event but writes nothing for a customer without our ID', async () => {
    expect((await deliver(payload({ external_id: null }))).status).toBe(200)
    expect(getCustomerStateByExternalId).not.toHaveBeenCalled()
    expect(writeCopy).not.toHaveBeenCalled()
  })

  it('answers 400 for a signed body that is not JSON', async () => {
    expect((await deliver('not json')).status).toBe(400)
  })

  it('answers 500, releases the event id and alerts when Polar fails', async () => {
    jest.mocked(getCustomerStateByExternalId).mockRejectedValue(new Error('Polar GET request failed with status 503'))
    const response = await deliver(payload())
    expect(response.status).toBe(500)
    expect(sqlMock).toHaveBeenCalledTimes(2)
    expect(sqlMock.mock.calls[1][0].join('?')).toContain('delete from polar_webhook_events')
    expect(sendAlert).toHaveBeenCalledWith(expect.objectContaining({ key: 'pro-webhook-failed' }))
    expect(JSON.stringify(await response.json())).not.toContain('503')
  })

  it('answers 500 when the database fails on the first write', async () => {
    sqlMock.mockRejectedValue(new Error('ECONNREFUSED'))
    expect((await deliver(payload())).status).toBe(500)
    expect(writeCopy).not.toHaveBeenCalled()
  })
})
