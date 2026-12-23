'use client'

import { useEffect, useRef, useState } from 'react'
import {
  NONCE_MAX_AGE_MS,
  ensureGoogleInitialized,
  invalidateGoogleInitialization,
  isInAppBrowser,
  registerGoogleCredentialHandler,
} from '@/lib/auth/googleIdentityClient'
import { fetchNonce, signInWithCredential } from '@/lib/pro/accountClient'

/**
 * Google's own "Sign in with Google" button.
 * Google draws the button and runs its popup. When Google returns a token,
 * this component sends it to the server and refreshes the account state.
 * It shows a short message when sign-in cannot work in this browser.
 */
export function GoogleSignInButton() {
  const containerRef = useRef<HTMLDivElement>(null)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID

    if (isInAppBrowser(navigator.userAgent)) {
      setMessage('Google sign-in does not work inside this app. Open this page in Safari or Chrome.')
      return
    }
    if (!clientId) {
      setMessage('Sign-in is not available right now.')
      return
    }

    // Draws the button with a fresh nonce. Google keeps one page-wide setup.
    const setup = () =>
      ensureGoogleInitialized({ clientId, fetchNonce: () => fetchNonce() })
        .then((google) => {
          const container = containerRef.current
          if (cancelled || !container) return
          container.replaceChildren()
          google.renderButton(container, {
            type: 'standard',
            theme: 'outline',
            size: 'large',
            text: 'signin_with',
            shape: 'rectangular',
            logo_alignment: 'center',
            locale: 'en',
            width: String(Math.min(container.offsetWidth || 280, 400)),
          })
        })
        .catch(() => {
          if (!cancelled) setMessage('Sign-in is not available right now. Please try again later.')
        })

    const unregister = registerGoogleCredentialHandler(async (credential) => {
      setMessage(null)
      const result = await signInWithCredential(credential)
      // The server used up the nonce, whatever the answer was. Renew it for the next attempt.
      invalidateGoogleInitialization()
      if (result.ok) return
      if (cancelled) return
      const expired = result.error === 'nonce_missing' || result.error === 'nonce_mismatch'
      setMessage(expired ? 'Sign-in took too long. Please press the button again.' : 'Sign-in failed. Please try again.')
      await setup()
    })

    setup()

    // The server drops a nonce after 10 minutes. A page left open that long would fail
    // on the first click, so the setup is renewed while the button is on screen.
    const renewal = setInterval(() => {
      invalidateGoogleInitialization()
      void setup()
    }, NONCE_MAX_AGE_MS)

    return () => {
      cancelled = true
      clearInterval(renewal)
      unregister()
    }
  }, [])

  return (
    <div>
      <div ref={containerRef} data-testid="google-signin-button" className="flex min-h-[44px] w-full justify-center" />
      {message && (
        <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-400">
          {message}
        </p>
      )}
    </div>
  )
}
