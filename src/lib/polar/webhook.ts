import { createHmac, timingSafeEqual } from 'crypto'

const DEFAULT_TOLERANCE_SECONDS = 300

export class WebhookVerificationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WebhookVerificationError'
  }
}

export interface WebhookHeaders {
  'webhook-id'?: string | null
  'webhook-timestamp'?: string | null
  'webhook-signature'?: string | null
}

export interface VerifyWebhookOptions {
  secret: string
  /** Current time in seconds. Tests pass a fixed value. */
  now?: number
  toleranceSeconds?: number
}

// The official Polar SDK accepts both key forms, so this check does too.
// Polar documents the secret as a string. Some setups use it as plain text and others
// decode the part after "whsec_" as base64. Trying both keeps either setup working.
function signingKeys(secret: string): Buffer[] {
  const keys = [Buffer.from(secret, 'utf8')]
  const rest = secret.startsWith('whsec_') ? secret.slice('whsec_'.length) : secret
  const decoded = Buffer.from(rest, 'base64')
  if (decoded.length > 0 && !decoded.equals(keys[0])) keys.push(decoded)
  return keys
}

function matches(expected: Buffer, candidate: string): boolean {
  const actual = Buffer.from(candidate, 'base64')
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

/**
 * Checks a Standard Webhooks signature and returns the raw body on success.
 * The signed text is `{webhook-id}.{webhook-timestamp}.{body}` with HMAC-SHA256.
 *
 * The body must be the raw request text. Parsed and re-serialized JSON breaks the signature.
 * It throws WebhookVerificationError for a missing header, a stale timestamp or a bad signature.
 */
export function verifyWebhook(
  rawBody: string,
  headers: WebhookHeaders,
  { secret, now = Math.floor(Date.now() / 1000), toleranceSeconds = DEFAULT_TOLERANCE_SECONDS }: VerifyWebhookOptions,
): string {
  if (!secret) throw new WebhookVerificationError('Webhook secret is not configured')
  const id = headers['webhook-id']
  const timestamp = headers['webhook-timestamp']
  const signatureHeader = headers['webhook-signature']
  if (!id || !timestamp || !signatureHeader) throw new WebhookVerificationError('Missing webhook headers')

  const seconds = Number(timestamp)
  if (!Number.isFinite(seconds)) throw new WebhookVerificationError('Invalid webhook timestamp')
  if (Math.abs(now - seconds) > toleranceSeconds) throw new WebhookVerificationError('Webhook timestamp is outside the allowed window')

  const signed = `${id}.${timestamp}.${rawBody}`
  const expectedByKey = signingKeys(secret).map((key) => createHmac('sha256', key).update(signed).digest())

  // The header holds space-separated entries such as "v1,<base64>".
  for (const entry of signatureHeader.split(' ')) {
    const [version, signature] = entry.split(',', 2)
    if (version !== 'v1' || !signature) continue
    if (expectedByKey.some((expected) => matches(expected, signature))) return rawBody
  }
  throw new WebhookVerificationError('Webhook signature does not match')
}
