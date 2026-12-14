/**
 * Tests for the Notion export client service, focused on the error-recovery
 * paths added to fix dead-end failure states: an expired/revoked Notion
 * token surfacing as a typed error the UI can react to (instead of a
 * generic message with no way forward), and a stalled export stream being
 * reported as a timeout rather than silently hanging.
 *
 * Chapters in these tests intentionally contain no `type: 'markup'` notes so
 * `exportBookToNotion` skips the IndexedDB/image-compositing steps entirely
 * and only exercises the fetch-driven parts of the flow being tested here.
 */
import { runBulkNotionExport } from '../notionBulkExportService'
import {
  fetchNotionPages,
  exportBookToNotion,
  NotionReauthRequiredError,
} from '../notionExportService'
import type { IBook, IBookChapter, IBookHighlightNAnnotation } from '@/types/kobo'
import { getMarkupFilesByIds } from '@/services/markupService'

// Handwriting images live in IndexedDB. The tests below return no stored files,
// so a handwriting export sends the notes without uploading any image.
jest.mock('@/services/markupService', () => ({
  getMarkupFilesByIds: jest.fn(async () => new Map()),
}))

const makeChapter = (overrides: Partial<IBookChapter> = {}): IBookChapter => ({
  contentId: 'chapter-1',
  contentType: 899,
  bookId: 'book-1',
  bookTitle: 'Test Book',
  title: 'Chapter 1',
  chapterIdBookmarked: 'chapter-1',
  volumeIndex: 0,
  depth: 1,
  notes: [],
  ...overrides,
})

const book: IBook = { contentId: 'book-1', bookTitle: 'Test Book', author: 'Jane Doe' }

/** Encodes a list of SSE event payloads the same way the export route does. */
function sseBody(events: Array<Record<string, unknown>>): string {
  return events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')
}

/**
 * Builds a minimal fetch Response stand-in whose `body.getReader()` streams
 * the given SSE text in one chunk, matching the shape `exportBookToNotion`
 * consumes (`res.body.getReader().read()` in a loop).
 */
function makeStreamResponse(text: string) {
  const encoder = new TextEncoder()
  let delivered = false
  return {
    ok: true,
    status: 200,
    body: {
      getReader: () => ({
        read: async () => {
          if (!delivered) {
            delivered = true
            return { done: false, value: encoder.encode(text) }
          }
          return { done: true, value: undefined }
        },
      }),
    },
  }
}

describe('fetchNotionPages', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('returns the page list on success', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ pages: [{ id: '1', title: 'Notes', lastEdited: '' }] }),
    } as Response)

    const pages = await fetchNotionPages()

    expect(pages).toEqual([{ id: '1', title: 'Notes', lastEdited: '' }])
  })

  it('throws NotionReauthRequiredError on a 401 reauth_required response', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ error: 'Notion connection expired. Please reconnect.', code: 'reauth_required' }),
    } as Response)

    await expect(fetchNotionPages()).rejects.toBeInstanceOf(NotionReauthRequiredError)
  })

  it('throws a generic Error for other failures (not a reauth prompt)', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({ error: 'Failed to fetch pages: boom' }),
    } as Response)

    await expect(fetchNotionPages()).rejects.toThrow('Failed to fetch Notion pages')
    await expect(fetchNotionPages()).rejects.not.toBeInstanceOf(NotionReauthRequiredError)
  })
})

describe('exportBookToNotion', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('surfaces errorCode "reauth_required" when the export call itself is rejected with 401', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ error: 'Notion connection expired', code: 'reauth_required' }),
    } as Response)

    const result = await exportBookToNotion(book, [makeChapter()], 'parent-page-id')

    expect(result).toEqual({
      success: false,
      error: 'Notion connection expired',
      errorCode: 'reauth_required',
    })
  })

  it('surfaces errorCode "reauth_required" when the token expires mid-stream', async () => {
    const body = sseBody([
      {
        stage: 'done',
        success: false,
        error: 'Your Notion connection has expired. Please reconnect and try again.',
        code: 'reauth_required',
      },
    ])
    jest.spyOn(global, 'fetch').mockResolvedValue(makeStreamResponse(body) as unknown as Response)

    const result = await exportBookToNotion(book, [makeChapter()], 'parent-page-id')

    expect(result.success).toBe(false)
    expect(result.errorCode).toBe('reauth_required')
    expect(result.error).toMatch(/expired/)
  })

  it('reports a timeout-style error when the stream ends without a final "done" event', async () => {
    // Simulates a Vercel function timeout: progress events arrive but the
    // connection closes before the server can send its final result.
    const body = sseBody([{ stage: 'Adding content to page', current: 1, total: 10 }])
    jest.spyOn(global, 'fetch').mockResolvedValue(makeStreamResponse(body) as unknown as Response)

    const result = await exportBookToNotion(book, [makeChapter()], 'parent-page-id')

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/interrupted before completion/)
  })

  it('returns success with pageUrl when the export completes normally', async () => {
    const body = sseBody([
      { stage: 'done', success: true, pageUrl: 'https://notion.so/abc123' },
    ])
    jest.spyOn(global, 'fetch').mockResolvedValue(makeStreamResponse(body) as unknown as Response)

    const result = await exportBookToNotion(book, [makeChapter()], 'parent-page-id')

    expect(result).toEqual({ success: true, pageUrl: 'https://notion.so/abc123', imagesFailed: undefined })
  })
})

describe('exportBookToNotion content choice', () => {
  afterEach(() => {
    jest.restoreAllMocks()
    ;(getMarkupFilesByIds as jest.Mock).mockClear()
  })

  const note = (bookmarkId: string, type: string, annotation: string | null = null): IBookHighlightNAnnotation => ({
    annotation,
    bookmarkId,
    startContainerPath: '',
    startOffset: 0,
    chapterProgress: 0,
    contentId: 'chapter-1',
    dateCreated: '',
    hidden: 'false',
    text: type === 'markup' ? '' : `Text ${bookmarkId}`,
    type,
    volumeId: 'book-1',
  })

  const mixedChapters = [
    makeChapter({ title: 'Mixed', notes: [note('t1', 'highlight', 'Typed'), note('h1', 'markup')] }),
    makeChapter({ title: 'Handwriting', notes: [note('h2', 'markup')] }),
  ]

  /** Runs one export and returns the JSON body sent to the export route. */
  async function exportAndReadPayload(content?: 'all' | 'text' | 'handwriting') {
    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(
        makeStreamResponse(sseBody([{ stage: 'done', success: true, pageUrl: 'https://notion.so/x' }])) as unknown as Response
      )
    await exportBookToNotion(book, mixedChapters, 'parent-page-id', undefined, content ? { content } : undefined)
    const exportCall = fetchSpy.mock.calls.find(([url]: unknown[]) => url === '/api/notion/export')!
    return JSON.parse((exportCall[1] as RequestInit).body as string)
  }

  const payloadNotes = (payload: { chapters: IBookChapter[] }) =>
    payload.chapters.map((c) => [c.title, c.notes.map((n) => n.bookmarkId)])

  it('sends everything with the plain title by default', async () => {
    const payload = await exportAndReadPayload()
    expect(payload.bookTitle).toBe('Test Book')
    expect(payloadNotes(payload)).toEqual([
      ['Mixed', ['t1', 'h1']],
      ['Handwriting', ['h2']],
    ])
    expect(getMarkupFilesByIds).toHaveBeenCalledWith(['h1', 'h2'])
  })

  it('sends text highlights with typed notes, loads no images and adds the Highlights suffix', async () => {
    const payload = await exportAndReadPayload('text')
    expect(payload.bookTitle).toBe('Test Book — Highlights')
    expect(payloadNotes(payload)).toEqual([['Mixed', ['t1']]])
    expect(payload.chapters[0].notes[0].annotation).toBe('Typed')
    expect(payload.imageUploads).toEqual({})
    expect(getMarkupFilesByIds).not.toHaveBeenCalled()
  })

  it('sends only handwriting and adds the Handwriting suffix', async () => {
    const payload = await exportAndReadPayload('handwriting')
    expect(payload.bookTitle).toBe('Test Book — Handwriting')
    expect(payloadNotes(payload)).toEqual([
      ['Mixed', ['h1']],
      ['Handwriting', ['h2']],
    ])
    expect(getMarkupFilesByIds).toHaveBeenCalledWith(['h1', 'h2'])
  })

  it('calls no API and reports nothing_to_export when nothing matches', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch')
    const textOnly = [makeChapter({ notes: [note('t1', 'highlight')] })]

    const result = await exportBookToNotion(book, textOnly, 'parent-page-id', undefined, { content: 'handwriting' })

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(result).toEqual({
      success: false,
      error: 'This book has no handwritten notes to export.',
      errorCode: 'nothing_to_export',
    })
  })

  it('adds a suffix per book, only to books the choice leaves notes out of', async () => {
    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockImplementation(async () =>
        makeStreamResponse(sseBody([{ stage: 'done', success: true, pageUrl: 'https://notion.so/x' }])) as unknown as Response
      )
    const chaptersByBook: Record<string, IBookChapter[]> = {
      mixed: mixedChapters,
      textOnly: [makeChapter({ notes: [note('t9', 'highlight', 'Typed')] })],
    }
    const books: IBook[] = [
      { contentId: 'mixed', bookTitle: 'Mixed Book' },
      { contentId: 'textOnly', bookTitle: 'Text Book' },
    ]

    // A free bulk run exports every book as text only.
    await runBulkNotionExport(books, 'parent-page-id', () => false, {
      loadChapters: async (contentId) => chaptersByBook[contentId],
      exportBook: (book, chapters, pageId, onProgress) => exportBookToNotion(book, chapters, pageId, onProgress, { content: 'text' }),
    })

    const titles = fetchSpy.mock.calls
      .filter(([url]: unknown[]) => url === '/api/notion/export')
      .map(([, init]: unknown[]) => JSON.parse((init as RequestInit).body as string).bookTitle)
    expect(titles).toEqual(['Mixed Book — Highlights', 'Text Book'])
  })
})
