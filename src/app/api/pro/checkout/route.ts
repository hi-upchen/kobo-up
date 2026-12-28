/**
 * POST /api/pro/checkout
 *
 * Starts a Polar checkout for the signed-in Google account.
 * The email comes from the session, which holds the email Google verified.
 * The customer is linked by "google:<sub>", so the purchase follows the account.
 *
 * Polar is asked first whether the account already has Pro, and whether the email
 * belongs to a customer linked to another account. Any unclear answer means no checkout.
 * Answers: { status: "redirect", url } | "already_pro" | "needs_support" | "try_later".
 */
import type { NextRequest } from 'next/server'
import { sendAlert } from '@/lib/alert'
import { runInBackground } from '@/lib/background'
import { createCheckout } from '@/lib/polar/client'
import { getProAccountsMode } from '@/lib/pro/accountsFlag'
import { hasAllowedOrigin, json, notFound, readRequestSession } from '@/lib/pro/accountsHttp'
import { defaultEntitlementDeps, getEntitlement } from '@/lib/pro/entitlement'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const tryLater = () => json({ status: 'try_later' }, 503)

export async function POST(request: NextRequest) {
  if (getProAccountsMode() !== 'checkout') return notFound()
  if (!hasAllowedOrigin(request)) return json({ error: 'bad_origin' }, 403)
  const session = readRequestSession(request)
  if (!session) return json({ error: 'signed_out' }, 401)

  const deps = defaultEntitlementDeps()
  const productId = process.env.POLAR_PRODUCT_ID
  if (!productId || !deps.polar.token) {
    runInBackground(
      sendAlert({
        key: 'pro-checkout-not-configured',
        title: 'Pro accounts: checkout is not configured',
        detail: 'POLAR_PRODUCT_ID or POLAR_ACCESS_TOKEN is missing, so checkout is closed.',
        fix: 'Set both variables for this environment and redeploy.',
      }),
    )
    return tryLater()
  }

  const status = await getEntitlement(session.sub, session.email, { force: true, strict: true }, deps)
  if (status === 'pro') return json({ status: 'already_pro' })
  if (status === 'needs_support') return json({ status: 'needs_support' }, 409)
  if (status === 'unavailable') return tryLater()

  try {
    // The origin was checked against the host above. Polar fills in {CHECKOUT_ID}.
    const origin = new URL(request.url).origin
    const checkout = await createCheckout(deps.polar, {
      products: [productId],
      externalCustomerId: `google:${session.sub}`,
      customerEmail: session.email,
      successUrl: `${origin}/pro/thanks?checkout_id={CHECKOUT_ID}`,
    })
    return json({ status: 'redirect', url: checkout.url })
  } catch {
    return tryLater()
  }
}
