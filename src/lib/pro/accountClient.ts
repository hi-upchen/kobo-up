/**
 * Browser-side account state for Pro accounts.
 *
 * The page asks /api/pro/me who is signed in and whether the account has Pro.
 * It keeps { pro, checkedAt } in localStorage for 14 days, so Pro still works offline.
 * It stores no email and no token. The session itself lives in an HttpOnly cookie.
 * Storage, network and clock are injectable for tests.
 */
import { useEffect, useSyncExternalStore } from 'react'
import { invalidateGoogleInitialization } from '@/lib/auth/googleIdentityClient'
import { getProAccountsMode } from '@/lib/pro/accountsFlag'

export const ACCOUNT_STORAGE_KEY = 'kobo_pro_account'
export const ACCOUNT_VALID_MS = 14 * 24 * 60 * 60 * 1000

export type AccountStatus = 'pro' | 'not_pro' | 'needs_support' | 'unavailable'

export interface AccountView {
  /** False until the first answer from the server, or when accounts are off. */
  loaded: boolean
  signedIn: boolean
  maskedEmail: string | null
  status: AccountStatus | null
  pro: boolean
}

export interface AccountDeps {
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
  fetchImpl: typeof fetch
  now: () => number
}

const SIGNED_OUT: AccountView = { loaded: true, signedIn: false, maskedEmail: null, status: null, pro: false }
const INITIAL: AccountView = { loaded: false, signedIn: false, maskedEmail: null, status: null, pro: false }

/**
 * True when the stored answer says Pro and is newer than 14 days.
 * Anyone can edit localStorage, so this only unlocks browser-side exports.
 * That is the same trust level as the stored license key. The server never relies on it.
 */
export function readStoredAccountPro(storage: AccountDeps['storage'], now: number): boolean {
  try {
    const parsed = JSON.parse(storage.getItem(ACCOUNT_STORAGE_KEY) ?? 'null')
    return parsed?.pro === true && typeof parsed.checkedAt === 'number' && now - parsed.checkedAt <= ACCOUNT_VALID_MS
  } catch {
    return false
  }
}

function writeStored(storage: AccountDeps['storage'], value: { pro: boolean; checkedAt: number } | null) {
  try {
    if (value) storage.setItem(ACCOUNT_STORAGE_KEY, JSON.stringify(value))
    else storage.removeItem(ACCOUNT_STORAGE_KEY)
  } catch {
    // Storage blocked: the answer simply does not persist.
  }
}

const STATUSES: AccountStatus[] = ['pro', 'not_pro', 'needs_support', 'unavailable']

/**
 * Asks the server for the account state and updates the stored answer.
 * Returns null when the server cannot be reached, so the caller keeps what it has.
 * A 404 means accounts are off on the server, which counts as signed out.
 * With "fresh" the server asks Polar again instead of trusting its stored copy.
 * The thank-you page uses it while it waits for a payment to show up.
 */
export async function fetchAccount(deps: AccountDeps, { fresh = false }: { fresh?: boolean } = {}): Promise<AccountView | null> {
  let response: Response
  try {
    response = await deps.fetchImpl(fresh ? '/api/pro/me?fresh=1' : '/api/pro/me', { cache: 'no-store' })
  } catch {
    return null
  }
  if (response.status === 404) {
    writeStored(deps.storage, null)
    return SIGNED_OUT
  }
  if (!response.ok) return null
  const body = await response.json().catch(() => null)
  if (!body?.signedIn) {
    writeStored(deps.storage, null)
    return SIGNED_OUT
  }
  const status: AccountStatus = STATUSES.includes(body.status) ? body.status : 'unavailable'
  // "unavailable" says nothing about Pro, so the stored answer stays as it is.
  if (status !== 'unavailable') writeStored(deps.storage, { pro: status === 'pro', checkedAt: deps.now() })
  return {
    loaded: true,
    signedIn: true,
    maskedEmail: typeof body.maskedEmail === 'string' ? body.maskedEmail : null,
    status,
    pro: status === 'pro' || (status === 'unavailable' && readStoredAccountPro(deps.storage, deps.now())),
  }
}

export type SignInResult = { ok: true } | { ok: false; error: string | null }

/** Sends Google's ID token to the server. On failure it carries the server's error name, if any. */
export async function postGoogleCredential(
  credential: string,
  deps: Pick<AccountDeps, 'fetchImpl'>,
): Promise<SignInResult> {
  try {
    const response = await deps.fetchImpl('/api/auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential }),
    })
    if (response.ok) return { ok: true }
    const body = await response.json().catch(() => null)
    return { ok: false, error: typeof body?.error === 'string' ? body.error : null }
  } catch {
    return { ok: false, error: null }
  }
}

/** Gets a one-time nonce for Google. The server keeps the same value in a cookie. */
export async function fetchNonce(fetchImpl: typeof fetch = (input, init) => fetch(input, init)): Promise<string> {
  const response = await fetchImpl('/api/auth/nonce', { cache: 'no-store' })
  const body = await response.json().catch(() => null)
  if (!response.ok || typeof body?.nonce !== 'string') throw new Error('Could not get a sign-in nonce')
  return body.nonce
}

export async function signOutRequest(deps: AccountDeps): Promise<void> {
  try {
    await deps.fetchImpl('/api/auth/signout', { method: 'POST' })
  } catch {
    // The cookie may stay. The next page load shows the real state.
  }
  writeStored(deps.storage, null)
}

// --- React binding -------------------------------------------------------

function browserDeps(): AccountDeps {
  return { storage: window.localStorage, fetchImpl: (input, init) => fetch(input, init), now: Date.now }
}

let view: AccountView = INITIAL
let hydrated = false
let started = false
const listeners = new Set<() => void>()

function setView(next: AccountView) {
  view = next
  listeners.forEach((l) => l())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshot(): AccountView {
  if (!hydrated && typeof window !== 'undefined') {
    hydrated = true
    let storedPro = false
    try {
      storedPro = getProAccountsMode() !== 'off' && readStoredAccountPro(window.localStorage, Date.now())
    } catch {
      // localStorage blocked
    }
    view = { ...INITIAL, pro: storedPro }
  }
  return view
}

/** Asks the server again and updates every component that shows the account. */
export async function refreshAccount(options: { fresh?: boolean } = {}): Promise<void> {
  const next = await fetchAccount(browserDeps(), options)
  setView(next ?? { ...view, loaded: true })
}

/** Finishes a Google sign-in: sends the token, then reloads the account state. */
export async function signInWithCredential(credential: string): Promise<SignInResult> {
  const result = await postGoogleCredential(credential, browserDeps())
  if (result.ok) await refreshAccount()
  return result
}

export async function signOut(): Promise<void> {
  await signOutRequest(browserDeps())
  // The old nonce was used up by the sign-in. The next button needs a new one.
  invalidateGoogleInitialization()
  setView(SIGNED_OUT)
}

/** The account state. The first caller on a page starts the server check. Inert when the flag is off. */
export function useAccount(): AccountView {
  const current = useSyncExternalStore(subscribe, getSnapshot, () => INITIAL)
  useEffect(() => {
    if (started || getProAccountsMode() === 'off') return
    started = true
    refreshAccount()
  }, [])
  return current
}
