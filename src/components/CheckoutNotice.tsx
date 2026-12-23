'use client'

import { getContactHref } from '@/lib/pro/contact'
import type { CheckoutOutcome } from '@/lib/pro/checkoutClient'

const linkClass = 'underline hover:no-underline'

function Contact() {
  return <a href={getContactHref()} className={linkClass}>Contact us</a>
}

/** What to tell the buyer when the server did not start a checkout. */
export function CheckoutNotice({ outcome }: { outcome: CheckoutOutcome }) {
  let text
  switch (outcome.kind) {
    case 'already_pro':
      text = <>Pro is already active on this account.</>
      break
    case 'needs_support':
      text = <>This email is already linked to another Google account. <Contact /> and we will help.</>
      break
    case 'signed_out':
      text = <>Your sign-in expired. Sign in again to continue.</>
      break
    default:
      text = <><strong>We could not start checkout. Nothing was charged.</strong> Try again, or <Contact />.</>
  }
  return <p role="alert" className="mt-3 w-full text-sm text-gray-700 dark:text-zinc-300">{text}</p>
}
