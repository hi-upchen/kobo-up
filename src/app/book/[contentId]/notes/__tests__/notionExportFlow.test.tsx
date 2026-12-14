/**
 * @jest-environment jsdom
 */
/**
 * Proves the single-book Notion export flow for a free user.
 * With handwriting, the page dialog opens at once and its PRO options are the only upgrade prompt.
 * With no handwriting, Everything is the default and the page title has no suffix.
 *
 * The real notes page and the real export service run.
 * The book data, the Notion page list, the licence and `fetch` are mocked.
 * The notes list is replaced by one button, since only its Notion export callback matters here.
 */
import { act } from 'react-dom/test-utils'
import { createRoot, type Root } from 'react-dom/client'
import type { IBookChapter, IBookHighlightNAnnotation } from '@/types/kobo'
import NotesPage from '../page'
import { KoboService } from '@/services/koboService'

// The router must be one object. The page reloads the book whenever it changes.
const mockRouter = { push: jest.fn() }
jest.mock('next/navigation', () => ({
  useParams: () => ({ contentId: 'book-1' }),
  useRouter: () => mockRouter,
  useSearchParams: () => ({ get: () => null }),
}))
jest.mock('@/services/koboService', () => ({
  KoboService: {
    isDatabaseInitialized: () => true,
    loadBookDetails: jest.fn(async () => ({ contentId: 'book-1', bookTitle: 'Walden' })),
    loadBookAnnotations: jest.fn(async () => []),
    loadBookChaptersWithNotes: jest.fn(),
  },
}))
jest.mock('@/services/notionExportService', () => ({
  ...jest.requireActual('@/services/notionExportService'),
  fetchNotionPages: jest.fn(async () => [{ id: 'page-1', title: 'Reading Notes', lastEdited: '' }]),
}))
jest.mock('@/services/markupService', () => ({ getMarkupFilesByIds: jest.fn(async () => new Map()) }))
jest.mock('@/lib/pro/licenseClient', () => ({ useHasProLicense: () => false }))
// Pro limits are in force, whatever the test clock says.
jest.mock('@/lib/pro/limits', () => ({
  ...jest.requireActual('@/lib/pro/limits'),
  canExportHandwriting: (hasProLicense: boolean) => hasProLicense,
}))
jest.mock('@/components/LicenseEntry', () => ({ LicenseEntry: () => null }))
jest.mock('@/components/DonationCard', () => ({ DonationCard: () => null }))
jest.mock('@/components/ExportFeedbackQuestion', () => ({ ExportFeedbackQuestion: () => null }))
jest.mock('../components/NotesHeader', () => ({ NotesHeader: () => null }))
jest.mock('../components/NotesSection', () => ({
  NotesSection: ({ book, bookChapters, onExportNotion }: {
    book: unknown
    bookChapters: unknown
    onExportNotion: (book: unknown, chapters: unknown) => void
  }) =>
    bookChapters ? (
      <button type="button" onClick={() => onExportNotion(book, bookChapters)}>
        Notion export
      </button>
    ) : null,
}))

const note = (bookmarkId: string, type: string): IBookHighlightNAnnotation => ({
  annotation: null,
  bookmarkId,
  startContainerPath: '',
  startOffset: 0,
  chapterProgress: 0,
  contentId: 'ch-1',
  dateCreated: '',
  hidden: 'false',
  text: type === 'markup' ? '' : `Text ${bookmarkId}`,
  type,
  volumeId: 'book-1',
})

const chapterWith = (notes: IBookHighlightNAnnotation[]): IBookChapter[] => [
  {
    contentId: 'ch-1',
    contentType: 899,
    bookId: 'book-1',
    bookTitle: 'Walden',
    title: 'Economy',
    chapterIdBookmarked: 'ch-1',
    volumeIndex: 0,
    depth: 1,
    notes,
  },
]

const buttonByText = (text: string) =>
  Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === text)
const option = (label: string) =>
  Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="radio"]')).find((b) =>
    b.textContent?.startsWith(label)
  )!
const limitEvents = () =>
  (window.dataLayer ?? []).filter((e: { event?: string }) => e.event === 'pro_limit_shown')

describe('single-book Notion export for a free user', () => {
  let container: HTMLDivElement
  let root: Root

  async function click(el: Element | undefined) {
    await act(async () => {
      el!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
  }
  async function openPageDialog(chapters: IBookChapter[]) {
    ;(KoboService.loadBookChaptersWithNotes as jest.Mock).mockResolvedValue(chapters)
    await act(async () => {
      root.render(<NotesPage />)
    })
    await click(buttonByText('Notion export'))
  }

  beforeEach(() => {
    window.dataLayer = []
    // jsdom has no fetch. Each test sets the answer it needs.
    global.fetch = jest.fn()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })
  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    jest.restoreAllMocks()
  })

  it('opens the page dialog with no upgrade prompt first, and a PRO option prompts once', async () => {
    await openPageDialog(chapterWith([note('t1', 'highlight'), note('h1', 'markup')]))

    expect(document.body.textContent).toContain('Choose a Notion page')
    expect(document.body.textContent).not.toContain('Handwritten-note export is a Pro feature')
    expect(limitEvents()).toHaveLength(0)
    expect(option('Text highlights only').getAttribute('aria-checked')).toBe('true')

    await click(option('Everything'))

    expect(document.body.textContent).toContain('Handwritten-note export is a Pro feature')
    expect(limitEvents()).toEqual([{ event: 'pro_limit_shown', limit: 'handwriting' }])
  })

  it('exports Everything with the plain title for a book with no handwriting', async () => {
    const fetchSpy = (global.fetch as jest.Mock).mockResolvedValue({ ok: false, status: 500, json: async () => ({}) })
    await openPageDialog(chapterWith([note('t1', 'highlight')]))

    expect(option('Everything').getAttribute('aria-checked')).toBe('true')
    expect(document.body.textContent).not.toContain('PRO')

    await click(buttonByText('Reading Notes'))

    const exportCall = fetchSpy.mock.calls.find(([url]: unknown[]) => url === '/api/notion/export')!
    const payload = JSON.parse((exportCall[1] as RequestInit).body as string)
    expect(payload.bookTitle).toBe('Walden')
    expect(payload.chapters[0].notes.map((n: IBookHighlightNAnnotation) => n.bookmarkId)).toEqual(['t1'])
    expect(limitEvents()).toHaveLength(0)
  })

  it('shows no error for a book with only handwriting, and starts no export', async () => {
    await openPageDialog(chapterWith([note('h1', 'markup')]))

    expect(option('Text highlights only').disabled).toBe(true)
    expect(document.body.textContent).toContain('This book has only handwritten notes. Exporting them needs Pro.')
    await click(buttonByText('Reading Notes'))

    expect(global.fetch).not.toHaveBeenCalled()
    expect(document.body.textContent).not.toContain('This book has no text highlights to export.')
    expect(document.body.textContent).toContain('Choose a Notion page')
  })
})
