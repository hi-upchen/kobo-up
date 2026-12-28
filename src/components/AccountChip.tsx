'use client'

import { NavbarSpacer } from '@/components/navbar'
import { signOut, useAccount } from '@/lib/pro/accountClient'

/** Small account badge for the navigation bar. It renders nothing unless someone is signed in. */
export function AccountChip() {
  const account = useAccount()
  if (!account.signedIn) return null
  const initial = (account.maskedEmail ?? '?')[0].toUpperCase()
  return (
    <>
      <NavbarSpacer />
      <div className="flex items-center gap-2 text-sm text-zinc-700 dark:text-zinc-300">
        <span
          aria-hidden="true"
          className="flex size-6 items-center justify-center rounded-full bg-indigo-600 text-xs font-semibold text-white"
        >
          {initial}
        </span>
        <span className="hidden sm:inline">{account.maskedEmail}</span>
        {account.pro && (
          <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-xs font-semibold text-indigo-700 dark:bg-indigo-900 dark:text-indigo-200">
            Pro
          </span>
        )}
        <button type="button" onClick={signOut} className="underline hover:no-underline">
          Sign out
        </button>
      </div>
    </>
  )
}
