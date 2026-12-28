'use client'

import { AccountStatusPanel } from '@/components/AccountStatusPanel'
import { LicenseEntry } from '@/components/LicenseEntry'
import { useHasStoredLicense } from '@/lib/pro/licenseClient'

/**
 * The "Already bought it?" area of the Pro page when accounts are on.
 * A browser that still holds a license key keeps its key box and its license status.
 * Everyone else sees the Google sign-in only.
 */
export function ProAccountSection() {
  const hasStoredLicense = useHasStoredLicense()
  return (
    <div className="space-y-4">
      {hasStoredLicense && <LicenseEntry />}
      <AccountStatusPanel variant="page" />
    </div>
  )
}
