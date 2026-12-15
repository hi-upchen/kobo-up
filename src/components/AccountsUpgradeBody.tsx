'use client'

import { AccountStatusPanel } from '@/components/AccountStatusPanel'
import { LicenseEntry } from '@/components/LicenseEntry'
import { useHasStoredLicense } from '@/lib/pro/licenseClient'

/**
 * Body of the upgrade dialog when accounts are on.
 * A browser that still holds a license key keeps its key box. Everyone else sees Google sign-in only.
 */
export function AccountsUpgradeBody() {
  const hasStoredLicense = useHasStoredLicense()
  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-700 dark:text-zinc-300">Pro is a one-time US$19 lifetime license.</p>
      {hasStoredLicense && <LicenseEntry />}
      <AccountStatusPanel variant="dialog" />
    </div>
  )
}
