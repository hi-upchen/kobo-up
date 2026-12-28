/**
 * Browser side of the checkout. It asks /api/pro/checkout to start a Polar checkout
 * for the signed-in account, then reports what the server decided.
 * The network call is injectable for tests.
 */
import { useCallback, useState } from 'react'
import { getProAccountsMode } from '@/lib/pro/accountsFlag'
import { refreshAccount, useAccount } from '@/lib/pro/accountClient'
import { goToCheckout } from '@/lib/pro/goToCheckout'

export type CheckoutOutcome =
  | { kind: 'redirect'; url: string }
  | { kind: 'already_pro' }
  | { kind: 'needs_support' }
  | { kind: 'signed_out' }
  | { kind: 'try_later' }

/** Posts to the checkout route. Any answer it does not understand counts as "try later". */
export async function requestCheckout(fetchImpl: typeof fetch = (input, init) => fetch(input, init)): Promise<CheckoutOutcome> {
  let response: Response
  try {
    response = await fetchImpl('/api/pro/checkout', { method: 'POST' })
  } catch {
    return { kind: 'try_later' }
  }
  if (response.status === 401) return { kind: 'signed_out' }
  const body = await response.json().catch(() => null)
  if (body?.status === 'redirect' && typeof body.url === 'string') return { kind: 'redirect', url: body.url }
  if (body?.status === 'already_pro') return { kind: 'already_pro' }
  if (body?.status === 'needs_support') return { kind: 'needs_support' }
  return { kind: 'try_later' }
}

/**
 * Checkout from the signed-in account. It is on only when the flag is "checkout"
 * and someone is signed in. Otherwise the buy button keeps its old link.
 * The same tab goes to Polar, so the thank-you page can return to this one.
 */
export function useAccountCheckout() {
  const account = useAccount()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<CheckoutOutcome | null>(null)
  const enabled = getProAccountsMode() === 'checkout' && account.signedIn

  const start = useCallback(async () => {
    setBusy(true)
    setFailure(null)
    const outcome = await requestCheckout()
    if (outcome.kind === 'redirect') {
      goToCheckout(outcome.url)
      return
    }
    // Pro or a lost session changes what the page shows, so read the account again.
    if (outcome.kind === 'already_pro' || outcome.kind === 'signed_out') await refreshAccount({ fresh: true })
    setFailure(outcome)
    setBusy(false)
  }, [])

  return { enabled, busy, failure, start }
}
