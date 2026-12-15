import { createHmac } from 'crypto'
import { WebhookVerificationError, verifyWebhook } from '../webhook'

const NOW = 1_800_000_000
const body = '{"type":"customer.state_changed"}'

function sign(secretKey: Buffer | string, id: string, timestamp: number, payload: string) {
  return 'v1,' + createHmac('sha256', secretKey).update(`${id}.${timestamp}.${payload}`).digest('base64')
}

function headers(secret: string, o: { id?: string; timestamp?: number; payload?: string } = {}) {
  const id = o.id ?? 'msg_1'
  const timestamp = o.timestamp ?? NOW
  return {
    'webhook-id': id,
    'webhook-timestamp': String(timestamp),
    'webhook-signature': sign(secret, id, timestamp, o.payload ?? body),
  }
}

describe('verifyWebhook', () => {
  const secret = 'whsec_' + Buffer.from('super-secret-key').toString('base64')

  it('accepts a signature made with the secret as plain text', () => {
    expect(verifyWebhook(body, headers(secret), { secret, now: NOW })).toBe(body)
  })

  it('accepts a signature made with the base64-decoded secret', () => {
    const decoded = Buffer.from('super-secret-key')
    const h = { ...headers(secret), 'webhook-signature': sign(decoded, 'msg_1', NOW, body) }
    expect(verifyWebhook(body, h, { secret, now: NOW })).toBe(body)
  })

  it('accepts a list of signatures when one matches', () => {
    const h = headers(secret)
    h['webhook-signature'] = `v1,AAAA ${h['webhook-signature']}`
    expect(verifyWebhook(body, h, { secret, now: NOW })).toBe(body)
  })

  it('rejects a forged signature', () => {
    const h = headers('whsec_other-secret')
    expect(() => verifyWebhook(body, h, { secret, now: NOW })).toThrow(WebhookVerificationError)
  })

  it('rejects a changed body', () => {
    expect(() => verifyWebhook(body + ' ', headers(secret), { secret, now: NOW })).toThrow('does not match')
  })

  it('rejects a changed webhook id', () => {
    const h = { ...headers(secret), 'webhook-id': 'msg_2' }
    expect(() => verifyWebhook(body, h, { secret, now: NOW })).toThrow('does not match')
  })

  it('rejects a stale and a future timestamp', () => {
    const stale = headers(secret, { timestamp: NOW - 301 })
    expect(() => verifyWebhook(body, stale, { secret, now: NOW })).toThrow('timestamp')
    const future = headers(secret, { timestamp: NOW + 301 })
    expect(() => verifyWebhook(body, future, { secret, now: NOW })).toThrow('timestamp')
  })

  it('accepts a timestamp at the edge of the window', () => {
    const h = headers(secret, { timestamp: NOW - 300 })
    expect(verifyWebhook(body, h, { secret, now: NOW })).toBe(body)
  })

  it('accepts extra spaces between signatures', () => {
    const h = headers(secret)
    h['webhook-signature'] = `v1,AAAA   ${h['webhook-signature']}  `
    expect(verifyWebhook(body, h, { secret, now: NOW })).toBe(body)
  })

  it('rejects a signature header with no v1 entry', () => {
    const h = { ...headers(secret), 'webhook-signature': 'v2,AAAA v0,BBBB' }
    expect(() => verifyWebhook(body, h, { secret, now: NOW })).toThrow('does not match')
  })

  it('rejects missing headers, bad timestamps, unknown versions and an empty secret', () => {
    expect(() => verifyWebhook(body, {}, { secret, now: NOW })).toThrow('Missing')
    const bad = { ...headers(secret), 'webhook-timestamp': 'abc' }
    expect(() => verifyWebhook(body, bad, { secret, now: NOW })).toThrow('Invalid')
    const v2 = { ...headers(secret), 'webhook-signature': headers(secret)['webhook-signature'].replace('v1,', 'v2,') }
    expect(() => verifyWebhook(body, v2, { secret, now: NOW })).toThrow('does not match')
    expect(() => verifyWebhook(body, headers(secret), { secret: '', now: NOW })).toThrow('not configured')
  })
})
