'use client'

/**
 * Button that starts the checkout for Kobo Note Up Pro.
 * Signed out, or with the accounts flag below "checkout", it opens the Polar link in a new tab.
 * Signed in with the flag at "checkout", it asks the server for a checkout tied to the account.
 * It sends one analytics event on click.
 */
import { CheckoutNotice } from '@/components/CheckoutNotice'
import { useAccountCheckout } from '@/lib/pro/checkoutClient'
import { pushToDataLayer } from '@/utils/gtm'

export const POLAR_CHECKOUT_URL =
  'https://buy.polar.sh/polar_cl_5eMJ17HtfEoaPQkYrBVQvfkDJQRckzohXpH933mYJ8O'

const PAGE_CLASS =
  'inline-flex items-center rounded-lg bg-indigo-600 px-5 py-3 text-base font-semibold text-white shadow-sm hover:bg-indigo-500'

interface ProCheckoutButtonProps {
  location: string
  /** Replaces the page button style, for example inside a dialog. */
  className?: string
  label?: string
}

export function ProCheckoutButton({
  location,
  className = PAGE_CLASS,
  label = 'Get early-bird Pro: US$19 one-time',
}: ProCheckoutButtonProps) {
  const checkout = useAccountCheckout()
  const track = () => pushToDataLayer({ event: 'pro_checkout_click', location })

  if (checkout.enabled) {
    return (
      <>
        <button
          type="button"
          disabled={checkout.busy}
          onClick={() => {
            track()
            checkout.start()
          }}
          className={`${className} disabled:opacity-60`}
        >
          {checkout.busy ? 'Opening checkout…' : label}
        </button>
        {checkout.failure && <CheckoutNotice outcome={checkout.failure} />}
      </>
    )
  }
  return (
    <a href={POLAR_CHECKOUT_URL} target="_blank" rel="noopener noreferrer" onClick={track} className={className}>
      {label}
    </a>
  )
}
