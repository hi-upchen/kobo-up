/**
 * GET /api/pro/me
 *
 * Tells the browser whether someone is signed in and whether the account has Pro.
 * The answer holds a masked email and a status, never the full email or Polar data.
 */
import type { NextRequest } from 'next/server'
import { getProAccountsMode } from '@/lib/pro/accountsFlag'
import { accountsEnabled, json, maskEmail, notFound, readRequestSession } from '@/lib/pro/accountsHttp'
import { getEntitlement } from '@/lib/pro/entitlement'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  if (!accountsEnabled()) return notFound()
  const session = readRequestSession(request)
  if (!session) return json({ signedIn: false, pro: false, status: null, maskedEmail: null })
  // "fresh" skips the stored copy. Only the checkout flag allows it, since only then a payment can be pending.
  const fresh = getProAccountsMode() === 'checkout' && request.nextUrl.searchParams.get('fresh') === '1'
  const status = await getEntitlement(session.sub, session.email, { force: fresh })
  return json({ signedIn: true, pro: status === 'pro', status, maskedEmail: maskEmail(session.email) })
}
