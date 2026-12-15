import { sendAlert } from '@/lib/alert'
import { sql as appSql } from '@/lib/db'
import {
  PolarApiError,
  getCustomerStateByExternalId,
  listCustomersByEmail,
  setCustomerExternalId,
  type PolarConfig as PolarClientConfig,
  type PolarCustomerState,
} from '@/lib/polar/client'
import { getPolarConfig } from '@/lib/pro/polarConfig'

/** Pro on a stored copy is trusted for 24 hours. A "not Pro" copy is trusted for 5 minutes. */
export const PRO_COPY_FRESH_MS = 24 * 60 * 60 * 1000
export const NOT_PRO_COPY_FRESH_MS = 5 * 60 * 1000

export type EntitlementStatus =
  | 'pro'
  | 'not_pro'
  /** The purchase email is linked to another Google account, or matches several customers. */
  | 'needs_support'
  /** Polar failed and no stored copy exists, so the answer is unknown. */
  | 'unavailable'

type SqlTag = (strings: TemplateStringsArray, ...values: unknown[]) => PromiseLike<Record<string, unknown>[]>

export interface EntitlementDeps {
  sql: SqlTag
  polar: PolarClientConfig
  benefitId: string
  now: () => number
  alert: typeof sendAlert
}

interface StoredCopy {
  isPro: boolean
  checkedAt: number
}

type CopyRead = { ok: true; copy: StoredCopy | null } | { ok: false }

export function defaultEntitlementDeps(): EntitlementDeps {
  const polar = getPolarConfig()
  // The override lets a local run point at a fake server. Production ignores it.
  const apiBase =
    process.env.VERCEL_ENV !== 'production' && process.env.POLAR_API_BASE
      ? process.env.POLAR_API_BASE
      : polar.apiBase
  return {
    sql: appSql as unknown as SqlTag,
    polar: { apiBase, token: process.env.POLAR_ACCESS_TOKEN ?? '' },
    benefitId: polar.benefitId,
    now: Date.now,
    alert: sendAlert,
  }
}

async function readCopy(sub: string, deps: EntitlementDeps): Promise<CopyRead> {
  try {
    const rows = await deps.sql`select is_pro, checked_at from pro_entitlements where google_sub = ${sub}`
    const row = rows[0]
    if (!row) return { ok: true, copy: null }
    return { ok: true, copy: { isPro: row.is_pro === true, checkedAt: new Date(row.checked_at as string | Date).getTime() } }
  } catch (err) {
    await deps.alert({
      key: 'pro-db-unavailable',
      title: 'Pro accounts: database unreachable',
      detail: `Reads fall back to Polar. ${err instanceof Error ? err.message : 'unknown error'}`,
      fix: 'Check that the Supabase project is not paused and DATABASE_URL is correct.',
    })
    return { ok: false }
  }
}

async function writeCopy(
  sub: string,
  customerId: string | null,
  isPro: boolean,
  deps: EntitlementDeps,
): Promise<void> {
  try {
    await deps.sql`
      insert into pro_entitlements (google_sub, polar_customer_id, is_pro, source, checked_at)
      values (${sub}, ${customerId}, ${isPro}, 'state', ${new Date(deps.now())})
      on conflict (google_sub) do update set
        polar_customer_id = coalesce(excluded.polar_customer_id, pro_entitlements.polar_customer_id),
        is_pro = excluded.is_pro,
        source = 'state',
        checked_at = excluded.checked_at`
  } catch (err) {
    await deps.alert({
      key: 'pro-db-write-failed',
      title: 'Pro accounts: could not save the entitlement copy',
      detail: err instanceof Error ? err.message : 'unknown error',
      fix: 'Check the database and that the migration has run.',
    })
  }
}

function isFresh(copy: StoredCopy, now: number): boolean {
  return now - copy.checkedAt < (copy.isPro ? PRO_COPY_FRESH_MS : NOT_PRO_COPY_FRESH_MS)
}

function statusFromState(state: PolarCustomerState | null, benefitId: string): 'pro' | 'not_pro' {
  return state?.granted_benefits.some((b) => b.benefit_id === benefitId) ? 'pro' : 'not_pro'
}

async function needsSupport(sub: string, deps: EntitlementDeps): Promise<EntitlementStatus> {
  await deps.alert({
    key: `pro-needs-support:${sub}`,
    title: 'Pro accounts: a purchase could not be matched',
    detail: 'A signed-in Google account matches a Polar customer that is linked elsewhere, or several customers.',
    fix: 'Look at the customer in the Polar dashboard and fix it by hand.',
  })
  return 'needs_support'
}

interface PolarAnswer {
  status: EntitlementStatus
  customerId: string | null
}

/**
 * Asks Polar in this order: state by our own ID, then the customer by verified email.
 * It links a customer that has no ID yet. It never links one that already has another ID.
 */
async function lookupInPolar(sub: string, email: string, deps: EntitlementDeps): Promise<PolarAnswer> {
  const externalId = `google:${sub}`
  const state = await getCustomerStateByExternalId(deps.polar, externalId)
  if (state) return { status: statusFromState(state, deps.benefitId), customerId: state.id }

  const customers = await listCustomersByEmail(deps.polar, email)
  if (customers.length === 0) return { status: 'not_pro', customerId: null }
  if (customers.length > 1) return { status: await needsSupport(sub, deps), customerId: null }

  const customer = customers[0]
  if (customer.external_id && customer.external_id !== externalId) {
    return { status: await needsSupport(sub, deps), customerId: null }
  }
  if (!customer.external_id) {
    try {
      await setCustomerExternalId(deps.polar, customer.id, externalId)
    } catch (err) {
      // 422 means Polar refused the link, for example because the ID is taken.
      if (err instanceof PolarApiError && err.status === 422) {
        return { status: await needsSupport(sub, deps), customerId: null }
      }
      throw err
    }
  }
  const linked = await getCustomerStateByExternalId(deps.polar, externalId)
  return { status: statusFromState(linked, deps.benefitId), customerId: linked?.id ?? customer.id }
}

/**
 * Tells whether a Google account has Pro. Polar is the source of truth.
 * The database holds a copy, so most calls never reach Polar.
 *
 * Failure rules: a database failure skips the copy and asks Polar. A Polar failure uses
 * the stored copy whatever its age. With neither, the status is "unavailable".
 * The result holds no customer data.
 */
export async function getEntitlement(
  sub: string,
  email: string,
  { force = false }: { force?: boolean } = {},
  deps: EntitlementDeps = defaultEntitlementDeps(),
): Promise<EntitlementStatus> {
  const read = await readCopy(sub, deps)
  const copy = read.ok ? read.copy : null
  if (!force && copy && isFresh(copy, deps.now())) return copy.isPro ? 'pro' : 'not_pro'

  try {
    const answer = await lookupInPolar(sub, email, deps)
    if (read.ok && (answer.status === 'pro' || answer.status === 'not_pro')) {
      await writeCopy(sub, answer.customerId, answer.status === 'pro', deps)
    }
    return answer.status
  } catch (err) {
    await deps.alert({
      key: 'pro-polar-unavailable',
      title: 'Pro accounts: Polar request failed',
      detail: err instanceof PolarApiError ? `Polar answered with status ${err.status}.` : 'Polar could not be reached.',
      fix: 'Check the Polar status page, POLAR_ACCESS_TOKEN and its scopes.',
    })
    if (copy) return copy.isPro ? 'pro' : 'not_pro'
    return 'unavailable'
  }
}
