/**
 * Page buyers land on after paying. It shows only when the accounts flag is "checkout".
 */
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { ProThanks } from '@/components/ProThanks'
import { getProAccountsMode } from '@/lib/pro/accountsFlag'

export const metadata: Metadata = {
  title: 'Thank you | Kobo Note Up Pro',
  robots: { index: false, follow: false },
}

export default function ProThanksPage() {
  if (getProAccountsMode() !== 'checkout') notFound()
  return <ProThanks />
}
