/**
 * Browser helpers for Google's "Sign in with Google" button.
 * The button runs on this site's origin. It gives the page an ID token.
 * Nothing here knows about KoboUp. The caller passes the client ID and the nonce source.
 */

const SCRIPT_SRC = 'https://accounts.google.com/gsi/client'
const SCRIPT_LOAD_TIMEOUT_MS = 8000

type GoogleIdApi = NonNullable<Window['google']>['accounts']['id']
type CredentialHandler = (idToken: string) => void

let loading: Promise<void> | null = null
let initializing: Promise<GoogleIdApi> | null = null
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
 * Loads the script and sets up Google once per page. It returns Google's API.
 * The nonce is fetched once and shared by every button on the page.
 * A failed setup clears the cache so a later call retries.
 */
export function ensureGoogleInitialized(options: {
  clientId: string
  fetchNonce: () => Promise<string>
}): Promise<GoogleIdApi> {
  if (initializing) return initializing
  initializing = (async () => {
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
  initializing.catch(() => {
    initializing = null
  })
  return initializing
}
