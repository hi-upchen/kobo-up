import { sendAlert } from '@/lib/alert'
import { runInBackground } from '@/lib/background'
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
export const LOOKUP_TIMEOUT_MS = 8_000

/**
 * Short memory of results that are not worth asking Polar for again at once.
 * It lives in this server instance only, so each instance asks Polar on its own.
 * It keeps one affected user from causing several Polar calls on every page load.
 */
const NEEDS_SUPPORT_MEMORY_MS = 5 * 60 * 1000
const UNAVAILABLE_MEMORY_MS = 30 * 1000
const MEMORY_MAX_ENTRIES = 300
const shortMemory = new Map<string, { status: EntitlementStatus; expiresAt: number }>()

function remember(sub: string, status: EntitlementStatus, now: number): void {
  const ttl = status === 'needs_support' ? NEEDS_SUPPORT_MEMORY_MS : status === 'unavailable' ? UNAVAILABLE_MEMORY_MS : 0
  if (!ttl) return
  shortMemory.delete(sub)
  shortMemory.set(sub, { status, expiresAt: now + ttl })
  while (shortMemory.size > MEMORY_MAX_ENTRIES) shortMemory.delete(shortMemory.keys().next().value as string)
}

function recalled(sub: string, now: number): EntitlementStatus | null {
  const entry = shortMemory.get(sub)
  if (!entry) return null
  if (entry.expiresAt <= now) {
    shortMemory.delete(sub)
    return null
  }
  return entry.status
}

/**
 * A forced lookup skips the stored copy, so it always asks Polar.
 * This keeps one account from asking more than once every 2 seconds.
 * Inside that gap the previous forced answer is returned again.
 */
const FORCE_MIN_GAP_MS = 2_000
const lastForced = new Map<string, { status: EntitlementStatus; at: number }>()

function recentForced(key: string, now: number): EntitlementStatus | null {
  const entry = lastForced.get(key)
  return entry && now - entry.at < FORCE_MIN_GAP_MS ? entry.status : null
}

function rememberForced(key: string, status: EntitlementStatus, now: number): void {
  lastForced.delete(key)
  lastForced.set(key, { status, at: now })
  while (lastForced.size > MEMORY_MAX_ENTRIES) lastForced.delete(lastForced.keys().next().value as string)
}

/** Test helper. Forgets every remembered result. */
export function clearEntitlementMemoryForTests(): void {
  shortMemory.clear()
  lastForced.clear()
}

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
  /** Longest time one lookup may take before the answer falls back to the stored copy. */
  timeoutMs: number
}

interface StoredCopy {
  isPro: boolean
  checkedAt: number
}

type CopyRead = { ok: true; copy: StoredCopy | null } | { ok: false }

const LOCAL_HOSTS = ['localhost', '127.0.0.1']

/**
 * Returns POLAR_API_BASE only for a local run: not production, and a localhost address.
 * Anything else is ignored, so a stray variable can never send the token to another host.
 */
export function localPolarApiBase(): string | null {
  const value = process.env.POLAR_API_BASE
  if (!value || process.env.NODE_ENV === 'production') return null
  try {
    return LOCAL_HOSTS.includes(new URL(value).hostname) ? value : null
  } catch {
    return null
  }
}

export function defaultEntitlementDeps(): EntitlementDeps {
  const polar = getPolarConfig()
  return {
    sql: appSql as unknown as SqlTag,
    polar: { apiBase: localPolarApiBase() ?? polar.apiBase, token: process.env.POLAR_ACCESS_TOKEN ?? '' },
    benefitId: polar.benefitId,
    now: Date.now,
    alert: sendAlert,
    timeoutMs: LOOKUP_TIMEOUT_MS,
  }
}

/**
 * Sends an alert without waiting for it. Telegram can be slow, and no request may wait on it.
 * On Vercel the function stays alive until the alert is sent. Errors are swallowed.
 */
function notify(deps: EntitlementDeps, input: Parameters<typeof sendAlert>[0]): void {
  runInBackground(deps.alert(input))
}

/** The error class or code only. The message can hold connection details, so it is never sent. */
function errorKind(err: unknown): string {
  if (!(err instanceof Error)) return 'unknown'
  const code = (err as { code?: unknown }).code
  return typeof code === 'string' ? code : err.name
}

async function readCopy(sub: string, deps: EntitlementDeps): Promise<CopyRead> {
  try {
    const rows = await deps.sql`select is_pro, checked_at from pro_entitlements where google_sub = ${sub}`
    const row = rows[0]
    if (!row) return { ok: true, copy: null }
    return { ok: true, copy: { isPro: row.is_pro === true, checkedAt: new Date(row.checked_at as string | Date).getTime() } }
  } catch (err) {
    notify(deps, {
      key: 'pro-db-unavailable',
      title: 'Pro accounts: database unreachable',
      detail: `Reads fall back to Polar. Error: ${errorKind(err)}.`,
      fix: 'Check that the Supabase project is not paused and DATABASE_URL is correct.',
    })
    return { ok: false }
  }
}

export interface WriteCopyOptions {
  source?: 'state' | 'webhook'
  /** When Polar was asked. A copy that is older than the stored one never replaces it. */
  checkedAt?: number
  /** Webhooks need to know the write failed so Polar can send the event again. */
  throwOnError?: boolean
}

/**
 * Saves the answer as the stored copy and raises an alert when the write fails.
 * The write is skipped when the stored copy is newer than the answer.
 * That keeps a slow lookup from undoing a webhook that arrived while it ran.
 * It never throws, unless "throwOnError" is set.
 */
export async function writeCopy(
  sub: string,
  customerId: string | null,
  isPro: boolean,
  deps: EntitlementDeps,
  { source = 'state', checkedAt = deps.now(), throwOnError = false }: WriteCopyOptions = {},
): Promise<void> {
  try {
    await deps.sql`
      insert into pro_entitlements (google_sub, polar_customer_id, is_pro, source, checked_at)
      values (${sub}, ${customerId}, ${isPro}, ${source}, ${new Date(checkedAt)})
      on conflict (google_sub) do update set
        polar_customer_id = coalesce(excluded.polar_customer_id, pro_entitlements.polar_customer_id),
        is_pro = excluded.is_pro,
        source = excluded.source,
        checked_at = excluded.checked_at
      where pro_entitlements.checked_at <= excluded.checked_at`
  } catch (err) {
    notify(deps, {
      key: 'pro-db-write-failed',
      title: 'Pro accounts: could not save the entitlement copy',
      detail: `The database write failed. Error: ${errorKind(err)}.`,
      fix: 'Check the database and that the migration has run.',
    })
    if (throwOnError) throw err
  }
}

function isFresh(copy: StoredCopy, now: number): boolean {
  return now - copy.checkedAt < (copy.isPro ? PRO_COPY_FRESH_MS : NOT_PRO_COPY_FRESH_MS)
}

export function statusFromState(state: PolarCustomerState | null, benefitId: string): 'pro' | 'not_pro' {
  return state?.granted_benefits.some((b) => b.benefit_id === benefitId) ? 'pro' : 'not_pro'
}

function needsSupport(sub: string, deps: EntitlementDeps): PolarAnswer {
  notify(deps, {
    key: `pro-needs-support:${sub}`,
    title: 'Pro accounts: a purchase could not be matched',
    detail: 'A signed-in Google account matches a Polar customer that is linked elsewhere, or several customers.',
    fix: 'Look at the customer in the Polar dashboard and fix it by hand.',
  })
  return { status: 'needs_support', customerId: null }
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

  // Polar matches the email loosely. Only an exact match, ignoring case, may be linked.
  const wanted = email.trim().toLowerCase()
  const customers = (await listCustomersByEmail(deps.polar, email)).filter(
    (customer) => customer.email?.trim().toLowerCase() === wanted,
  )
  if (customers.length === 0) return { status: 'not_pro', customerId: null }
  if (customers.length > 1) return needsSupport(sub, deps)

  const customer = customers[0]
  if (customer.external_id && customer.external_id !== externalId) return needsSupport(sub, deps)
  if (!customer.external_id) {
    try {
      await setCustomerExternalId(deps.polar, customer.id, externalId)
    } catch (err) {
      if (!(err instanceof PolarApiError) || err.status !== 422) throw err
      // Polar refused the link. The same user may have won a race in another tab,
      // so read the state once more. Only an empty answer needs a person.
      const raced = await getCustomerStateByExternalId(deps.polar, externalId)
      if (!raced) return needsSupport(sub, deps)
      return { status: statusFromState(raced, deps.benefitId), customerId: raced.id }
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
 * The whole lookup stops after about 8 seconds and answers the same way.
 * With "strict", Polar failures and timeouts answer "unavailable" and the stored copy is ignored.
 * Checkout uses it, because a stale copy must never decide whether to sell again.
 * Alerts never delay the answer. The result holds no customer data.
 */
export async function getEntitlement(
  sub: string,
  email: string,
  { force = false, strict = false }: { force?: boolean; strict?: boolean } = {},
  deps: EntitlementDeps = defaultEntitlementDeps(),
): Promise<EntitlementStatus> {
  // A strict answer is not the same as a normal one, so each kind has its own gap.
  const forcedKey = `${strict ? 'strict' : 'normal'}:${sub}`
  if (force) {
    const recent = recentForced(forcedKey, deps.now())
    if (recent) return recent
  } else {
    const remembered = recalled(sub, deps.now())
    if (remembered) return remembered
  }
  // Taken before Polar is asked, so the saved copy is dated by what it knows.
  const askedAt = deps.now()

  let copy: StoredCopy | null = null
  const fallback = (): EntitlementStatus => (copy && !strict ? (copy.isPro ? 'pro' : 'not_pro') : 'unavailable')

  const lookup = async (): Promise<EntitlementStatus> => {
    const read = await readCopy(sub, deps)
    copy = read.ok ? read.copy : null
    if (!force && copy && isFresh(copy, deps.now())) return copy.isPro ? 'pro' : 'not_pro'
    try {
      const answer = await lookupInPolar(sub, email, deps)
      if (read.ok && (answer.status === 'pro' || answer.status === 'not_pro')) {
        await writeCopy(sub, answer.customerId, answer.status === 'pro', deps, { checkedAt: askedAt })
      }
      return answer.status
    } catch (err) {
      notify(deps, {
        key: 'pro-polar-unavailable',
        title: 'Pro accounts: Polar request failed',
        detail: err instanceof PolarApiError ? `Polar answered with status ${err.status}.` : 'Polar could not be reached.',
        fix: 'Check the Polar status page, POLAR_ACCESS_TOKEN and its scopes.',
      })
      return fallback()
    }
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<EntitlementStatus>((resolve) => {
    timer = setTimeout(() => {
      notify(deps, {
        key: 'pro-lookup-timeout',
        title: 'Pro accounts: lookup timed out',
        detail: `The Pro lookup took longer than ${deps.timeoutMs} ms.`,
        fix: 'Check Polar and the database.',
      })
      resolve(fallback())
    }, deps.timeoutMs)
  })
  try {
    const status = await Promise.race([lookup(), timeout])
    // A strict "unavailable" is not kept. The next call may find Polar back.
    if (!(strict && status === 'unavailable')) remember(sub, status, deps.now())
    if (force) rememberForced(forcedKey, status, deps.now())
    return status
  } finally {
    clearTimeout(timer)
  }
}
