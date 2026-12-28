const REQUEST_TIMEOUT_MS = 8_000

export interface PolarConfig {
  /** Base URL such as https://api.polar.sh or the sandbox URL. */
  apiBase: string
  /** Organization access token. It is sent as a bearer token and never logged. */
  token: string
  /** Replaceable in tests. Defaults to the global fetch. */
  fetchImpl?: typeof fetch
}

export interface PolarGrantedBenefit {
  benefit_id: string
}

export interface PolarCustomerState {
  id: string
  external_id: string | null
  email: string
  granted_benefits: PolarGrantedBenefit[]
}

export interface PolarCustomer {
  id: string
  external_id: string | null
  email: string
}

export interface CreateCheckoutInput {
  products: string[]
  externalCustomerId: string
  customerEmail: string
  successUrl: string
}

export interface PolarCheckout {
  id: string
  url: string
}

/**
 * Thrown for any failed response except the 404 cases that return null.
 * The message holds the method and status only, so no customer ID or email reaches the logs.
 */
export class PolarApiError extends Error {
  constructor(public readonly status: number, method: string) {
    super(`Polar ${method} request failed with status ${status}`)
    this.name = 'PolarApiError'
  }
}

async function request<T>(
  config: PolarConfig,
  method: string,
  path: string,
  body?: unknown,
  { nullOn404 = false }: { nullOn404?: boolean } = {},
): Promise<T | null> {
  const doFetch = config.fetchImpl ?? fetch
  const response = await doFetch(`${config.apiBase.replace(/\/+$/, '')}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${config.token}`,
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    cache: 'no-store',
  })
  if (response.status === 404 && nullOn404) return null
  if (!response.ok) throw new PolarApiError(response.status, method)
  return (await response.json()) as T
}

/** Reads the customer state by our own ID. Returns null when no customer has that ID. */
export function getCustomerStateByExternalId(
  config: PolarConfig,
  externalId: string,
): Promise<PolarCustomerState | null> {
  return request<PolarCustomerState>(
    config,
    'GET',
    `/v1/customers/external/${encodeURIComponent(externalId)}/state`,
    undefined,
    { nullOn404: true },
  )
}

/**
 * Lists customers with this email, lowercased first.
 * The Polar sandbox matched the email case-insensitively on 2026-12-15, with one customer
 * looked up in stored, lower, upper and mixed case. The Polar docs do not state this.
 */
export async function listCustomersByEmail(config: PolarConfig, email: string): Promise<PolarCustomer[]> {
  const result = await request<{ items: PolarCustomer[] }>(
    config,
    'GET',
    `/v1/customers/?email=${encodeURIComponent(email.trim().toLowerCase())}`,
  )
  return result?.items ?? []
}

export function getCustomer(config: PolarConfig, customerId: string): Promise<PolarCustomer | null> {
  return request<PolarCustomer>(config, 'GET', `/v1/customers/${encodeURIComponent(customerId)}`, undefined, {
    nullOn404: true,
  })
}

/** Writes our ID onto a customer. Polar does not allow changing it afterwards. */
export async function setCustomerExternalId(
  config: PolarConfig,
  customerId: string,
  externalId: string,
): Promise<PolarCustomer> {
  const customer = await request<PolarCustomer>(
    config,
    'PATCH',
    `/v1/customers/${encodeURIComponent(customerId)}`,
    { external_id: externalId },
  )
  return customer as PolarCustomer
}

export async function createCheckout(config: PolarConfig, input: CreateCheckoutInput): Promise<PolarCheckout> {
  const checkout = await request<PolarCheckout>(config, 'POST', '/v1/checkouts/', {
    products: input.products,
    external_customer_id: input.externalCustomerId,
    customer_email: input.customerEmail,
    success_url: input.successUrl,
  })
  return checkout as PolarCheckout
}
