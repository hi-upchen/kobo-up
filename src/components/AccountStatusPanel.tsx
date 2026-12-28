'use client'

/**
 * Shows what a visitor can do about Pro on their account.
 * Signed out: the Google button. Signed in: who they are and what was found.
 * The dialog and the Pro page both use it, with slightly different wording.
 */
import { GoogleSignInButton } from '@/components/GoogleSignInButton'
import { signOut, useAccount } from '@/lib/pro/accountClient'
import { getContactHref } from '@/lib/pro/contact'

const linkClass = 'underline hover:no-underline'
const noteClass = 'text-sm text-gray-700 dark:text-zinc-300'

function ContactLink() {
  return <a href={getContactHref()} className={linkClass}>Contact us</a>
}

export function AccountStatusPanel({ variant }: { variant: 'dialog' | 'page' }) {
  const account = useAccount()

  if (!account.signedIn) {
    return (
      <div>
        <p className={`mb-3 ${noteClass}`}>
          {variant === 'dialog'
            ? 'Already bought it? Sign in with Google using your purchase email.'
            : 'Sign in with Google using your purchase email. Pro unlocks on every device.'}
        </p>
        <GoogleSignInButton />
      </div>
    )
  }

  const who = account.maskedEmail ?? 'your account'
  if (account.status === 'pro') {
    return <p className={noteClass}>Pro is active on this account.</p>
  }
  if (account.status === 'needs_support') {
    return (
      <p className={noteClass}>
        This purchase is linked to another Google account. Sign in with that account, or <ContactLink />.{' '}
        <button type="button" onClick={signOut} className={linkClass}>Sign out</button>
      </p>
    )
  }
  if (account.status === 'unavailable') {
    return <p className={noteClass}>We could not check your purchase right now. Please try again later.</p>
  }
  return variant === 'dialog' ? (
    <p className={noteClass}>Signed in as {who}</p>
  ) : (
    <p className={noteClass}>
      <strong>We found no Pro purchase for {who}.</strong> Bought with a different email? <ContactLink /> and we will match it.
    </p>
  )
}
