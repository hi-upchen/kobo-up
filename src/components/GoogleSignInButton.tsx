'use client'

import { useEffect, useRef, useState } from 'react'
import {
  ensureGoogleInitialized,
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

    const unregister = registerGoogleCredentialHandler(async (credential) => {
      setMessage(null)
      const ok = await signInWithCredential(credential)
      if (!ok && !cancelled) setMessage('Sign-in failed. Please try again.')
    })

    ensureGoogleInitialized({ clientId, fetchNonce: () => fetchNonce() })
      .then((google) => {
        const container = containerRef.current
        if (cancelled || !container) return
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

    return () => {
      cancelled = true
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
