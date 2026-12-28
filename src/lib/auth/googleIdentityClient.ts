/**
 * Browser helpers for Google's "Sign in with Google" button.
 * The button runs on this site's origin. It gives the page an ID token.
 * Nothing here knows about KoboUp. The caller passes the client ID and the nonce source.
 */

const SCRIPT_SRC = 'https://accounts.google.com/gsi/client'
const SCRIPT_LOAD_TIMEOUT_MS = 8000
/** The server keeps a nonce for 10 minutes. The page renews it well before that. */
export const NONCE_MAX_AGE_MS = 8 * 60 * 1000

type GoogleIdApi = NonNullable<Window['google']>['accounts']['id']
type CredentialHandler = (idToken: string) => void

let loading: Promise<void> | null = null
let initializing: Promise<GoogleIdApi> | null = null
let initializedAt = 0
const handlers: CredentialHandler[] = []

/**
 * Tells whether the page runs inside an app's built-in browser.
 * Google refuses sign-in there.
 */
export function isInAppBrowser(userAgent: string): boolean {
  return (
    /\bLine\//.test(userAgent) ||
    /FBAN|FBAV/.test(userAgent) ||
    /Instagram/.test(userAgent) ||
    /Barcelona/.test(userAgent) ||
    /MicroMessenger/.test(userAgent) ||
    /KAKAOTALK/i.test(userAgent) ||
    /musical_ly|BytedanceWebview|TikTok/.test(userAgent) ||
    /Twitter for/.test(userAgent) ||
    /; wv\)/.test(userAgent)
  )
}

/** Loads the Google script once per page. A failed or stalled load can be retried. */
function loadGoogleIdentity(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve()
  if (loading) return loading
  loading = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = SCRIPT_SRC
    script.async = true
    const fail = (message: string) => {
      clearTimeout(timer)
      script.remove()
      loading = null
      reject(new Error(message))
    }
    const timer = setTimeout(() => fail('Google Identity script timed out'), SCRIPT_LOAD_TIMEOUT_MS)
    script.onload = () => {
      clearTimeout(timer)
      resolve()
    }
    script.onerror = () => fail('Google Identity script failed to load')
    document.head.appendChild(script)
  })
  return loading
}

/**
 * Adds a handler for Google's ID tokens and returns a function that removes it.
 * Google has one page-wide setup, so the newest handler gets each token.
 */
export function registerGoogleCredentialHandler(handler: CredentialHandler): () => void {
  handlers.push(handler)
  return () => {
    const index = handlers.lastIndexOf(handler)
    if (index !== -1) handlers.splice(index, 1)
  }
}

/**
 * Forgets the current Google setup, so the next call fetches a new nonce.
 * Call it after every sign-in attempt and after sign-out. The server clears the
 * nonce cookie after an attempt, so the old nonce can never work again.
 */
export function invalidateGoogleInitialization(): void {
  initializing = null
}

/**
 * Loads the script and sets up Google with a fresh nonce. It returns Google's API.
 * Buttons on the same page share one setup. The setup is renewed when it is older
 * than 8 minutes or after invalidateGoogleInitialization. A failed setup is not cached.
 */
export function ensureGoogleInitialized(options: {
  clientId: string
  fetchNonce: () => Promise<string>
  now?: () => number
}): Promise<GoogleIdApi> {
  const now = options.now ?? Date.now
  if (initializing && now() - initializedAt < NONCE_MAX_AGE_MS) return initializing
  const attempt = (async () => {
    await loadGoogleIdentity()
    const api = window.google?.accounts.id
    if (!api) throw new Error('Google Identity is missing after load')
    const nonce = await options.fetchNonce()
    api.initialize({
      client_id: options.clientId,
      nonce,
      callback: ({ credential }) => handlers[handlers.length - 1]?.(credential),
    })
    return api
  })()
  initializing = attempt
  initializedAt = now()
  attempt.catch(() => {
    if (initializing === attempt) initializing = null
  })
  return attempt
}
