export type ProAccountsMode = 'off' | 'signin' | 'checkout'

/**
 * Reads the Pro accounts rollout flag. Anything other than "signin" or "checkout" means "off".
 * Pass the value in so the caller decides where it comes from.
 * In client code the caller must pass process.env.NEXT_PUBLIC_PRO_ACCOUNTS literally,
 * because Next.js only inlines that exact expression.
 */
export function readProAccountsMode(value: string | undefined): ProAccountsMode {
  const normalized = value?.trim().toLowerCase()
  return normalized === 'signin' || normalized === 'checkout' ? normalized : 'off'
}

/**
 * Reads the flag from the environment. Next.js inlines the variable at build time,
 * so server routes and browser code both see the value the build was made with.
 */
export function getProAccountsMode(): ProAccountsMode {
  return readProAccountsMode(process.env.NEXT_PUBLIC_PRO_ACCOUNTS)
}
