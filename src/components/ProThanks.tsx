'use client'

import { useEffect, useRef, useState } from 'react'
import { AccountStatusPanel } from '@/components/AccountStatusPanel'
import { Heading } from '@/components/heading'
import { Text, TextLink } from '@/components/text'
import { refreshAccount, useAccount } from '@/lib/pro/accountClient'
import { getContactHref } from '@/lib/pro/contact'

export const POLL_INTERVAL_MS = 2_000
export const POLL_LIMIT_MS = 30_000

/**
 * Confirms a payment. The payment can reach the server a few seconds after the buyer returns,
 * so this page asks again every 2 seconds, for up to 30 seconds, until Pro shows.
 * After that it says the payment went through and gives the next step.
 */
export function ProThanks() {
  const account = useAccount()
  const [timedOut, setTimedOut] = useState(false)
  const waiting = account.loaded && account.signedIn && account.status !== 'pro' && account.status !== 'needs_support'
  const startedAt = useRef<number | null>(null)
  const inFlight = useRef(false)

  useEffect(() => {
    if (!waiting) return
    startedAt.current ??= Date.now()
    const timer = setInterval(() => {
      if (Date.now() - (startedAt.current as number) >= POLL_LIMIT_MS) {
        clearInterval(timer)
        setTimedOut(true)
        return
      }
      // A slow answer must not pile up more requests behind it.
      if (inFlight.current) return
      inFlight.current = true
      void refreshAccount({ fresh: true }).finally(() => {
        inFlight.current = false
      })
    }, POLL_INTERVAL_MS)
    return () => clearInterval(timer)
  }, [waiting])

  return (
    <div className="py-16 text-center sm:py-24">
      {!account.loaded ? (
        <Text role="status">Checking your account…</Text>
      ) : !account.signedIn ? (
        <>
          <Heading level={1}>Sign in to finish</Heading>
          <Text className="mt-4">Sign in with the Google account you used to buy Pro.</Text>
          <div className="mt-6 flex justify-center">
            <AccountStatusPanel variant="page" />
          </div>
        </>
      ) : account.status === 'pro' ? (
        <>
          <Heading level={1}>Pro is active on this account.</Heading>
          <Text className="mt-4">Thank you.</Text>
          <Text className="mt-6"><TextLink href="/">Back to Kobo Note Up</TextLink></Text>
        </>
      ) : account.status === 'needs_support' ? (
        <div className="flex justify-center"><AccountStatusPanel variant="page" /></div>
      ) : timedOut ? (
        <>
          <Heading level={1}>Still confirming</Heading>
          <Text className="mt-4">
            Your payment went through. It can take a minute to show up. Refresh this page, or{' '}
            <TextLink href={getContactHref()}>contact us</TextLink> if Pro does not appear.
          </Text>
        </>
      ) : (
        <>
          <Heading level={1}>Confirming your purchase…</Heading>
          <Text className="mt-4" role="status">This usually takes a few seconds. We check every 2 seconds, for up to 30 seconds.</Text>
        </>
      )}
    </div>
  )
}
