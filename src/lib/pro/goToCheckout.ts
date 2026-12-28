/** Opens the Polar checkout in this tab. A separate module so tests can replace it. */
export function goToCheckout(url: string): void {
  window.location.assign(url)
}
