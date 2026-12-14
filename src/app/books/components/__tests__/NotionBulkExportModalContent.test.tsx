/**
 * @jest-environment jsdom
 */
/**
 * Proves the bulk Notion export passes the "What to export" choice to each book's export.
 * A free user may pick Everything when the library counts show no handwriting.
 * A book whose loaded chapters still hold handwriting then exports as text only.
 *
 * The real modal and bulk loop run. The Notion calls, book chapters and licence are mocked.
 */
import { act } from 'react-dom/test-utils'
import { createRoot, type Root } from 'react-dom/client'
import type { IBook, IBookChapter, IBookHighlightNAnnotation } from '@/types/kobo'
import { NotionBulkExportModal } from '../NotionBulkExportModal'
import { exportBookToNotion } from '@/services/notionExportService'
import { KoboService } from '@/services/koboService'
import { useHasProLicense } from '@/lib/pro/licenseClient'

jest.mock('@/services/notionExportService', () => ({
  ...jest.requireActual('@/services/notionExportService'),
  checkNotionConnection: jest.fn(async () => ({ connected: true })),
  fetchNotionPages: jest.fn(async () => [{ id: 'page-1', title: 'Reading Notes', lastEdited: '' }]),
  exportBookToNotion: jest.fn(async () => ({ success: true, pageUrl: 'https://www.notion.so/x' })),
}))
jest.mock('@/services/koboService', () => ({
  KoboService: { loadBookChaptersWithNotes: jest.fn() },
}))
jest.mock('@/lib/pro/licenseClient', () => ({ useHasProLicense: jest.fn() }))
// Pro limits are in force, whatever the test clock says.
jest.mock('@/lib/pro/limits', () => ({
  ...jest.requireActual('@/lib/pro/limits'),
  canExportHandwriting: (hasProLicense: boolean) => hasProLicense,
}))
jest.mock('@/components/LicenseEntry', () => ({ LicenseEntry: () => null }))
jest.mock('@/components/DonationCard', () => ({ DonationCard: () => null }))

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

const chapters = (notes: IBookHighlightNAnnotation[]): IBookChapter[] => [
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

const book = (totalHandwriting: number): IBook => ({
  contentId: 'book-1',
  bookTitle: 'Walden',
  totalHighlights: 1 + totalHandwriting,
  totalNotes: 0,
  totalHandwriting,
})

const option = (label: string) =>
  Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="radio"]')).find((b) =>
    b.textContent?.startsWith(label)
  )!
const pageButton = () =>
  Array.from(document.body.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === 'Reading Notes')!

describe('NotionBulkExportModal content choice', () => {
  let container: HTMLDivElement
  let root: Root

  async function click(el: Element) {
    await act(async () => {
      el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
  }
  async function renderModal(books: IBook[]) {
    await act(async () => {
      root.render(<NotionBulkExportModal books={books} scope="all_books" onClose={() => {}} />)
    })
  }
  const exportedContent = () => (exportBookToNotion as jest.Mock).mock.calls.map((call) => call[4])

  beforeEach(() => {
    window.dataLayer = []
    ;(exportBookToNotion as jest.Mock).mockClear()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })
  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it('sends the chosen content to each book export', async () => {
    ;(useHasProLicense as jest.Mock).mockReturnValue(true)
    ;(KoboService.loadBookChaptersWithNotes as jest.Mock).mockResolvedValue(chapters([note('h1', 'markup')]))
    await renderModal([book(1)])

    await click(option('Handwritten notes only'))
    await click(pageButton())

    expect(exportedContent()).toEqual([{ content: 'handwriting' }])
  })

  it('lets a free user export Everything when no book has handwriting', async () => {
    ;(useHasProLicense as jest.Mock).mockReturnValue(false)
    ;(KoboService.loadBookChaptersWithNotes as jest.Mock).mockResolvedValue(chapters([note('t1', 'highlight')]))
    await renderModal([book(0)])

    expect(option('Everything').getAttribute('aria-checked')).toBe('true')
    expect(document.body.textContent).not.toContain('PRO')
    await click(pageButton())

    expect(exportedContent()).toEqual([{ content: 'all' }])
  })

  it('exports text only for a free user when the loaded chapters hold handwriting the counts missed', async () => {
    ;(useHasProLicense as jest.Mock).mockReturnValue(false)
    ;(KoboService.loadBookChaptersWithNotes as jest.Mock).mockResolvedValue(
      chapters([note('t1', 'highlight'), note('h1', 'markup')])
    )
    await renderModal([book(0)])

    await click(pageButton())

    expect(exportedContent()).toEqual([{ content: 'text' }])
    expect(document.body.textContent).toContain('1 of 1 book exported successfully.')
    expect(document.body.textContent).toContain('Walden: Exported without handwriting. Handwriting needs Pro.')
  })

  it('keeps the Pro lock for a free user when a book has handwriting', async () => {
    ;(useHasProLicense as jest.Mock).mockReturnValue(false)
    await renderModal([book(0), book(2)])

    expect(option('Text highlights only').getAttribute('aria-checked')).toBe('true')
    expect(option('Everything').textContent).toContain('PRO')
    expect(option('Handwritten notes only').textContent).toContain('PRO')
  })

  it('disables Text highlights only when no selected book has text', async () => {
    const hwOnly: IBook = { contentId: 'book-1', bookTitle: 'Walden', totalHighlights: 2, totalNotes: 0, totalHandwriting: 2 }

    ;(useHasProLicense as jest.Mock).mockReturnValue(true)
    await renderModal([hwOnly])
    expect(option('Text highlights only').disabled).toBe(true)
    expect(option('Everything').getAttribute('aria-checked')).toBe('true')

    ;(useHasProLicense as jest.Mock).mockReturnValue(false)
    await renderModal([{ ...hwOnly, contentId: 'book-2' }])
    expect(option('Text highlights only').disabled).toBe(true)
    expect(option('Everything').textContent).toContain('PRO')
    expect(pageButton().disabled).toBe(true)
  })

  it('uses the selected-books wording in each closed state', async () => {
    const textOnly = (id: string): IBook => ({ contentId: id, bookTitle: id, totalHighlights: 1, totalNotes: 0, totalHandwriting: 0 })
    const hwOnly = (id: string): IBook => ({ contentId: id, bookTitle: id, totalHighlights: 1, totalNotes: 0, totalHandwriting: 1 })

    ;(useHasProLicense as jest.Mock).mockReturnValue(true)
    await renderModal([textOnly('a'), textOnly('b')])
    expect(option('Handwritten notes only').textContent).toContain('None of the selected books have handwritten notes.')

    await renderModal([hwOnly('c'), hwOnly('d')])
    expect(option('Text highlights only').textContent).toContain('None of the selected books have text highlights.')

    ;(useHasProLicense as jest.Mock).mockReturnValue(false)
    await renderModal([hwOnly('e'), hwOnly('f')])
    expect(document.body.textContent).toContain('The selected books have only handwritten notes. Exporting them needs Pro.')
    expect(document.body.textContent).toContain('No books can be exported yet.')
    expect(document.body.textContent).not.toContain('will be exported')
  })

  it('counts skipped and not exported books apart in the summary', async () => {
    ;(useHasProLicense as jest.Mock).mockReturnValue(true)
    ;(KoboService.loadBookChaptersWithNotes as jest.Mock).mockResolvedValue(chapters([note('t1', 'highlight')]))
    ;(exportBookToNotion as jest.Mock)
      .mockResolvedValueOnce({ success: false, error: 'This book has no handwritten notes to export.', errorCode: 'nothing_to_export' })
      .mockResolvedValueOnce({ success: false, error: 'Notion connection expired', errorCode: 'reauth_required' })
    const books = ['A', 'B', 'C'].map((title): IBook => ({ contentId: title, bookTitle: `Book ${title}` }))
    await renderModal(books)

    await click(pageButton())

    expect(document.body.textContent).toContain(
      '0 of 3 books exported successfully. 1 failed. 1 skipped with nothing to export. 1 not exported.'
    )
    expect(document.body.textContent).toContain('Book A: Skipped. This book has no handwritten notes to export.')
    expect(document.body.textContent).not.toContain('Book C:')
  })
})
