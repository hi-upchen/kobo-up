import { waitUntil } from '@vercel/functions'

/**
 * Lets a promise finish after the response was sent, without ever failing the request.
 * On Vercel, waitUntil keeps the function alive until the promise settles.
 * Elsewhere it does nothing, and the promise simply runs on.
 * Errors from the promise are swallowed.
 */
export function runInBackground(work: PromiseLike<unknown>): void {
  const safe = Promise.resolve(work).catch(() => {})
  try {
    waitUntil(safe)
  } catch {
    // No request context, for example in a script or a test. The promise still runs.
  }
}
