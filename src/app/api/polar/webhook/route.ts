/**
 * POST /api/polar/webhook
 *
 * Receives Polar events and refreshes the stored Pro copy of the affected account.
 * Only "customer.state_changed" is handled. It covers a grant, a revoke and a refund,
 * because each one changes the benefits granted to the customer. Other types get a 200 and no work.
 *
 * The signature is checked on the raw body. The payload is only a hint about who changed.
 * The new Pro state is read again from Polar, which stays the source of truth.
 * A failure answers 500 so Polar sends the event again.
 */
import type { NextRequest } from 'next/server'
import { sendAlert } from '@/lib/alert'
import { runInBackground } from '@/lib/background'
import { sql } from '@/lib/db'
import { getCustomerStateByExternalId } from '@/lib/polar/client'
import { WebhookVerificationError, verifyWebhook } from '@/lib/polar/webhook'
import { getProAccountsMode } from '@/lib/pro/accountsFlag'
import { json, notFound } from '@/lib/pro/accountsHttp'
import { defaultEntitlementDeps, statusFromState, writeCopy } from '@/lib/pro/entitlement'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const HANDLED_TYPE = 'customer.state_changed'
const GOOGLE_PREFIX = 'google:'
// Polar waits 10 seconds for an answer. Stop earlier so the 500 reaches Polar in time.
const HANDLER_TIMEOUT_MS = 8_000

function alertFailure(detail: string) {
  runInBackground(
    sendAlert({
      key: 'pro-webhook-failed',
      title: 'Pro accounts: a Polar webhook failed',
      detail,
      fix: 'Check the database, POLAR_ACCESS_TOKEN and the Polar delivery log. Polar sends the event again.',
    }),
  )
}

async function wasHandled(id: string): Promise<boolean> {
  const rows = await sql`select 1 from polar_webhook_events where webhook_id = ${id}`
  return rows.length > 0
}

/** Records the event id. It runs only after the copy was saved, so a lost event is never marked done. */
async function markHandled(id: string, type: string): Promise<void> {
  await sql`insert into polar_webhook_events (webhook_id, event_type) values (${id}, ${type}) on conflict (webhook_id) do nothing`
}

/**
 * Reads the state from Polar for the account named in the payload and saves it.
 * A failed write throws, so the caller answers 500 and Polar sends the event again.
 */
async function refreshFromPolar(externalId: unknown): Promise<void> {
  // A customer without one of our IDs is not a signed-in account yet. Sign-in links it later.
  if (typeof externalId !== 'string' || !externalId.startsWith(GOOGLE_PREFIX)) return
  const deps = defaultEntitlementDeps()
  const askedAt = deps.now()
  const state = await getCustomerStateByExternalId(deps.polar, externalId)
  const sub = externalId.slice(GOOGLE_PREFIX.length)
  await writeCopy(sub, state?.id ?? null, statusFromState(state, deps.benefitId) === 'pro', deps, {
    source: 'webhook',
    checkedAt: askedAt,
    throwOnError: true,
  })
}

/**
 * The work is safe to repeat, because the state is read again from Polar each time.
 * So the event id is saved last. A crash, a timeout or a failed write leaves no record,
 * and the next delivery does the work again.
 */
async function handle(rawBody: string, id: string): Promise<Response> {
  let event: { type?: unknown; data?: { external_id?: unknown } }
  try {
    event = JSON.parse(rawBody)
  } catch {
    return json({ error: 'bad_json' }, 400)
  }
  const type = typeof event.type === 'string' ? event.type : ''
  if (type !== HANDLED_TYPE) return json({ ignored: true }, 200)

  if (await wasHandled(id)) return json({ duplicate: true }, 200)
  await refreshFromPolar(event.data?.external_id)
  await markHandled(id, type)
  return json({ ok: true }, 200)
}

export async function POST(request: NextRequest) {
  if (getProAccountsMode() !== 'checkout') return notFound()
  const secret = process.env.POLAR_WEBHOOK_SECRET
  if (!secret) {
    alertFailure('POLAR_WEBHOOK_SECRET is not set, so every webhook is refused.')
    return json({ error: 'not_configured' }, 503)
  }
  const rawBody = await request.text()
  try {
    verifyWebhook(
      rawBody,
      {
        'webhook-id': request.headers.get('webhook-id'),
        'webhook-timestamp': request.headers.get('webhook-timestamp'),
        'webhook-signature': request.headers.get('webhook-signature'),
      },
      { secret },
    )
  } catch (err) {
    if (err instanceof WebhookVerificationError) return json({ error: 'bad_signature' }, 401)
    throw err
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<Response>((resolve) => {
    timer = setTimeout(() => resolve(json({ error: 'timeout' }, 500)), HANDLER_TIMEOUT_MS)
  })
  try {
    return await Promise.race([handle(rawBody, request.headers.get('webhook-id') as string), timeout])
  } catch {
    alertFailure('The webhook handler failed. The error is not logged to keep customer data out of logs.')
    return json({ error: 'failed' }, 500)
  } finally {
    clearTimeout(timer)
  }
}
