import type { IBook, IBookChapter } from '@/types/kobo'
import { getMarkupFilesByIds } from '@/services/markupService'
import { compositeMarkupImage } from '@/utils/imageCompositor'
import { concurrentMap } from '@/utils/concurrentMap'
import {
  exportPageTitle,
  filterChaptersForExport,
  isHandwriting,
  nothingToExportMessage,
  type NotionExportContent,
} from '@/utils/notionExportContent'

/** Error code for a book with nothing to export in the chosen mode. The bulk export skips such a book. */
export const NOTHING_TO_EXPORT = 'nothing_to_export'

export interface NotionConnectionStatus {
  connected: boolean
}

export interface NotionPage {
  id: string
  title: string
  lastEdited: string
}

export interface NotionExportResult {
  success: boolean
  pageUrl?: string
  error?: string
  /** Set when the failure is caused by an expired/revoked Notion token, so the UI can offer a reconnect action instead of a dead-end message. */
  errorCode?: string
  /** Count of markup images that failed to upload and were replaced with a text placeholder. Undefined when all images succeeded (or there were none). */
  imagesFailed?: number
}

/**
 * Thrown by {@link fetchNotionPages} when the server reports the stored
 * Notion token is no longer valid (`code: 'reauth_required'`). Callers use
 * this to distinguish "user needs to reconnect" from a generic network/API
 * failure so they can offer a one-click reconnect action.
 */
export class NotionReauthRequiredError extends Error {
  constructor() {
    super('Notion connection expired')
    this.name = 'NotionReauthRequiredError'
  }
}

/**
 * Check if the user is connected to Notion via OAuth.
 */
export async function checkNotionConnection(): Promise<NotionConnectionStatus> {
  const res = await fetch('/api/notion/status')
  if (!res.ok) {
    return { connected: false }
  }
  return res.json()
}

/**
 * Disconnect the current Notion integration.
 */
export async function disconnectNotion(): Promise<void> {
  const res = await fetch('/api/notion/disconnect', { method: 'POST' })
  if (!res.ok) {
    throw new Error('Failed to disconnect from Notion')
  }
}

/**
 * Fetch the user's available Notion pages for export targeting.
 *
 * @throws {NotionReauthRequiredError} If the server reports the stored Notion
 *   token has expired or been revoked — callers should offer a reconnect
 *   action rather than a generic error.
 * @throws {Error} For any other failure to fetch pages.
 */
export async function fetchNotionPages(): Promise<NotionPage[]> {
  const res = await fetch('/api/notion/pages')
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    if (res.status === 401 && body.code === 'reauth_required') {
      throw new NotionReauthRequiredError()
    }
    throw new Error('Failed to fetch Notion pages')
  }
  const data = await res.json()
  return data.pages as NotionPage[]
}

const UPLOAD_MAX_RETRIES = 3
const UPLOAD_BASE_DELAY_MS = 1000
const UPLOAD_MAX_DELAY_MS = 30_000
const UPLOAD_CONCURRENCY = 6

/**
 * Compute retry delay: use Retry-After header if available, otherwise exponential backoff.
 * Clamped to UPLOAD_MAX_DELAY_MS to prevent unbounded waits.
 */
function computeRetryDelay(attempt: number, retryAfterHeader: string | null): number {
  let delayMs: number
  if (retryAfterHeader) {
    const parsed = parseFloat(retryAfterHeader)
    delayMs = Number.isFinite(parsed) ? parsed * 1000 : UPLOAD_BASE_DELAY_MS * Math.pow(2, attempt)
  } else {
    delayMs = UPLOAD_BASE_DELAY_MS * Math.pow(2, attempt)
  }
  return Math.min(delayMs, UPLOAD_MAX_DELAY_MS)
}

/**
 * Upload a single image to Notion via the server-side upload endpoint.
 * Retries up to 3 times with exponential backoff; respects Retry-After on 429.
 * Returns the Notion fileUploadId or null on failure.
 */
async function uploadImageToNotion(blob: Blob, filename: string): Promise<string | null> {
  for (let attempt = 0; attempt <= UPLOAD_MAX_RETRIES; attempt++) {
    try {
      const formData = new FormData()
      formData.append('file', blob, filename)
      const res = await fetch('/api/notion/upload-image', {
        method: 'POST',
        body: formData,
      })

      if (res.ok) {
        const data = await res.json()
        return data.fileUploadId ?? null
      }

      // Retry on 429 or 5xx; give up on other errors
      if (res.status !== 429 && res.status < 500) {
        return null
      }

      if (attempt < UPLOAD_MAX_RETRIES) {
        const delayMs = computeRetryDelay(attempt, res.headers.get('Retry-After'))
        await new Promise((r) => setTimeout(r, delayMs))
      }
    } catch {
      // Network error — retry with backoff
      if (attempt < UPLOAD_MAX_RETRIES) {
        const delayMs = computeRetryDelay(attempt, null)
        await new Promise((r) => setTimeout(r, delayMs))
      }
    }
  }
  return null
}

/**
 * Export a book (with chapters and markup images) to a Notion page.
 * Images are uploaded individually first, then bookData is sent as JSON.
 *
 * `content` picks what goes on the page. It defaults to everything.
 * The filter runs here, before any upload, so the server only sees what it builds.
 * A filtered book with no notes left returns `nothing_to_export` and calls no API.
 */
export async function exportBookToNotion(
  book: IBook,
  allChapters: IBookChapter[],
  parentPageId: string,
  onProgress?: (stage: string, current: number, total: number) => void,
  options: { content?: NotionExportContent } = {}
): Promise<NotionExportResult> {
  const content = options.content ?? 'all'
  const chapters = filterChaptersForExport(allChapters, content)
  if (content !== 'all' && chapters.length === 0) {
    return { success: false, error: nothingToExportMessage(content), errorCode: NOTHING_TO_EXPORT }
  }

  // 1. Collect all markup bookmarkIds.
  const markupIds = chapters.flatMap((chapter) => chapter.notes.filter(isHandwriting).map((note) => note.bookmarkId))

  // 2. Load markup files from IndexedDB
  onProgress?.('Loading annotations...', 0, 1)
  const markupFiles = markupIds.length > 0
    ? await getMarkupFilesByIds(markupIds)
    : new Map()

  // 3. Composite each markup image, tracking progress
  const composited = new Map<string, Blob>()
  const markupEntries = Array.from(markupFiles.entries())
  const imageTotal = markupEntries.length

  for (let i = 0; i < markupEntries.length; i++) {
    const [bookmarkId, file] = markupEntries[i]
    onProgress?.('Processing images', i + 1, imageTotal)
    try {
      const blob = await compositeMarkupImage(file.jpg, file.svg)
      composited.set(bookmarkId, blob)
    } catch (err) {
      console.warn(`Failed to composite markup image for ${bookmarkId}:`, err)
    }
  }

  // 4. Upload images to Notion with sliding window concurrency
  const imageUploads: Record<string, string> = {}
  const compositedEntries = Array.from(composited.entries())
  const totalUploads = compositedEntries.length
  let uploadedCount = 0

  const uploadResults = await concurrentMap(
    compositedEntries,
    UPLOAD_CONCURRENCY,
    async ([bookmarkId, blob]) => {
      const fileUploadId = await uploadImageToNotion(blob, `${bookmarkId}.jpg`)
      const current = ++uploadedCount
      onProgress?.('Uploading images', current, totalUploads)
      return { bookmarkId, fileUploadId }
    }
  )
  // Count uploads that failed (bad token, rate-limited past retry budget,
  // network error, etc.) so a successful export can still tell the user some
  // images were skipped, instead of silently shipping a page with fewer
  // images than the source book — the export route falls back to a text
  // placeholder per skipped image, so the page itself still succeeds.
  let imagesFailedCount = 0
  for (const { bookmarkId, fileUploadId } of uploadResults) {
    if (fileUploadId) {
      imageUploads[bookmarkId] = fileUploadId
    } else {
      imagesFailedCount++
    }
  }

  // 5. Send JSON bookData with imageUploads map to export API
  onProgress?.('Sending to Notion...', 0, 1)

  const bookData = {
    bookTitle: exportPageTitle(book.bookTitle ?? book.title ?? 'Untitled', content, allChapters),
    author: book.author ?? 'Unknown',
    chapters,
    parentPageId,
    imageUploads,
  }

  const res = await fetch('/api/notion/export', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(bookData),
  })

  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    return {
      success: false,
      error: body.error ?? `Export failed (${res.status})`,
      errorCode: body.code,
    }
  }

  // Read SSE stream
  const reader = res.body?.getReader()
  if (!reader) {
    return { success: false, error: 'No response stream' }
  }

  const decoder = new TextDecoder()
  let buffer = ''
  let doneEventReceived = false
  let receivedAnyEvents = false
  let result: NotionExportResult = { success: false, error: 'No response from server' }

  while (true) {
    const { done, value } = await reader.read()
    if (done) break

    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() || ''

    for (const line of lines) {
      if (!line.startsWith('data: ')) continue
      try {
        const data = JSON.parse(line.slice(6))
        receivedAnyEvents = true
        if (data.stage === 'done') {
          doneEventReceived = true
          result = data.success
            ? {
                success: true,
                pageUrl: data.pageUrl,
                imagesFailed: imagesFailedCount > 0 ? imagesFailedCount : undefined,
              }
            : { success: false, error: data.error, errorCode: data.code }
        } else {
          onProgress?.(data.stage, data.current ?? 0, data.total ?? 0)
        }
      } catch {
        // skip malformed lines
      }
    }
  }

  // If the stream closed without a final 'done' event, the server was interrupted
  // (most likely a Vercel function timeout). Report a helpful error.
  if (!doneEventReceived) {
    if (receivedAnyEvents) {
      return {
        success: false,
        error: 'Export was interrupted before completion (likely a server timeout due to book size). A partial page may have been created in Notion — please check your workspace.',
      }
    }
    return {
      success: false,
      error: 'No response from server. Please try again.',
    }
  }

  return result
}
