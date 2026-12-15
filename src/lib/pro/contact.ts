/**
 * Where "Contact us" links go. Set NEXT_PUBLIC_SUPPORT_EMAIL to use a mail link.
 * Without it the link opens the privacy page, which lists the contact address.
 */
export function getContactHref(): string {
  const address = process.env.NEXT_PUBLIC_SUPPORT_EMAIL
  return address ? `mailto:${address}?subject=Kobo%20Note%20Up%20Pro` : '/privacy'
}
