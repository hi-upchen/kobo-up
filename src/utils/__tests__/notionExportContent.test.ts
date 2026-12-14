/**
 * Tests for the "What to export" choice on the Notion export.
 * The filter, title, option states and bulk counts are pure, so no mocks are needed.
 */
import {
  booksHaveHandwriting,
  booksHaveText,
  countLibraryNotes,
  bulkExportDescription,
  countBulkExport,
  defaultExportContent,
  exportContentOptions,
  exportPageTitle,
  filterChaptersForExport,
  handwritingLocked,
  hasHandwritingNotes,
  hasTextNotes,
  singleBookOptionDetails,
} from '../notionExportContent'
import type { IBook, IBookChapter, IBookHighlightNAnnotation } from '@/types/kobo'

const note = (bookmarkId: string, overrides: Partial<IBookHighlightNAnnotation> = {}): IBookHighlightNAnnotation => ({
  annotation: null,
  bookmarkId,
  startContainerPath: '',
  startOffset: 0,
  chapterProgress: 0,
  contentId: 'c',
  dateCreated: '',
  hidden: 'false',
  text: `Text ${bookmarkId}`,
  type: 'highlight',
  volumeId: 'book-1',
  ...overrides,
})

const markup = (bookmarkId: string) => note(bookmarkId, { type: 'markup', text: '' })

const chapter = (title: string, notes: IBookHighlightNAnnotation[]): IBookChapter => ({
  contentId: title,
  contentType: 899,
  bookId: 'book-1',
  bookTitle: 'Walden',
  title,
  chapterIdBookmarked: title,
  volumeIndex: 0,
  depth: 1,
  notes,
})

const ids = (chapters: IBookChapter[]) => chapters.map((c) => [c.title, c.notes.map((n) => n.bookmarkId)])

// Same shape as the approved mockup: mixed, text only, handwriting only.
const walden = [
  chapter('Economy', [note('t1', { annotation: 'Typed note' }), markup('h1')]),
  chapter('Where I Lived', [note('t2'), note('t3')]),
  chapter('Solitude', [markup('h2')]),
]

describe('filterChaptersForExport', () => {
  it('keeps every chapter and note for Everything', () => {
    expect(filterChaptersForExport(walden, 'all')).toBe(walden)
  })

  it('keeps text highlights with their typed notes and drops handwriting-only chapters', () => {
    const result = filterChaptersForExport(walden, 'text')
    expect(ids(result)).toEqual([
      ['Economy', ['t1']],
      ['Where I Lived', ['t2', 't3']],
    ])
    expect(result[0].notes[0].annotation).toBe('Typed note')
  })

  it('keeps only handwriting and drops text-only chapters', () => {
    expect(ids(filterChaptersForExport(walden, 'handwriting'))).toEqual([
      ['Economy', ['h1']],
      ['Solitude', ['h2']],
    ])
  })

  it('returns no chapters when nothing matches', () => {
    expect(filterChaptersForExport([chapter('A', [note('t1')])], 'handwriting')).toEqual([])
    expect(filterChaptersForExport([chapter('A', [markup('h1')])], 'text')).toEqual([])
  })

  it('does not change the chapters it receives', () => {
    filterChaptersForExport(walden, 'text')
    expect(walden[0].notes).toHaveLength(2)
  })
})

describe('exportPageTitle', () => {
  it('adds a suffix with a spaced em dash for the filtered modes only', () => {
    expect(exportPageTitle('Walden', 'all', walden)).toBe('Walden')
    expect(exportPageTitle('Walden', 'text', walden)).toBe('Walden — Highlights')
    expect(exportPageTitle('Walden', 'handwriting', walden)).toBe('Walden — Handwriting')
  })

  it('keeps the plain title when the choice leaves nothing of this book out', () => {
    const textOnly = [chapter('A', [note('t1', { annotation: 'Typed' })])]
    const handwritingOnly = [chapter('A', [markup('h1')])]
    expect(exportPageTitle('Walden', 'text', textOnly)).toBe('Walden')
    expect(exportPageTitle('Walden', 'handwriting', handwritingOnly)).toBe('Walden')
    expect(exportPageTitle('Walden', 'all', textOnly)).toBe('Walden')
  })
})

describe('handwritingLocked and defaultExportContent', () => {
  it('locks handwriting only for a free user with handwriting present', () => {
    expect(handwritingLocked(true, true)).toBe(false)
    expect(handwritingLocked(true, false)).toBe(false)
    expect(handwritingLocked(false, true)).toBe(true)
    expect(handwritingLocked(false, false)).toBe(false)
    expect(handwritingLocked(false)).toBe(true)
  })

  const defaultFor = (args: Parameters<typeof exportContentOptions>[0]) => defaultExportContent(exportContentOptions(args))

  it('is Everything when open, then text, and never handwriting only', () => {
    expect(defaultFor({ canExportHandwriting: true })).toBe('all')
    expect(defaultFor({ canExportHandwriting: false, hasHandwriting: false })).toBe('all')
    expect(defaultFor({ canExportHandwriting: false, hasHandwriting: true })).toBe('text')
    expect(defaultFor({ canExportHandwriting: true, hasText: false })).toBe('all')
  })

  it('is null for a free user with only handwriting', () => {
    expect(defaultFor({ canExportHandwriting: false, hasHandwriting: true, hasText: false })).toBeNull()
  })
})

describe('exportContentOptions', () => {
  const states = (opts: ReturnType<typeof exportContentOptions>) =>
    Object.fromEntries(opts.map((o) => [o.id, o.state]))

  it('opens all three options for Pro', () => {
    expect(states(exportContentOptions({ canExportHandwriting: true, hasHandwriting: true }))).toEqual({
      all: 'available',
      text: 'available',
      handwriting: 'available',
    })
  })

  it('locks the two handwriting options for free users', () => {
    expect(states(exportContentOptions({ canExportHandwriting: false, hasHandwriting: true }))).toEqual({
      all: 'pro',
      text: 'available',
      handwriting: 'pro',
    })
  })

  it('disables Handwritten notes only for a book with no handwriting', () => {
    expect(states(exportContentOptions({ canExportHandwriting: true, hasHandwriting: false }))).toEqual({
      all: 'available',
      text: 'available',
      handwriting: 'no_handwriting',
    })
  })

  it('opens Everything for a free user with no handwriting and disables Handwritten notes only', () => {
    expect(states(exportContentOptions({ canExportHandwriting: false, hasHandwriting: false }))).toEqual({
      all: 'available',
      text: 'available',
      handwriting: 'no_handwriting',
    })
  })

  it('gives each closed option the reason as its sub-label', () => {
    const free = exportContentOptions({ canExportHandwriting: false, hasHandwriting: true })
    expect(free.map((o) => o.detail)).toEqual([
      'Upgrade to export handwriting.',
      'Highlights and typed notes. No images.',
      'Upgrade to export handwriting.',
    ])
    const noHandwriting = exportContentOptions({ canExportHandwriting: true, hasHandwriting: false })
    expect(noHandwriting[2].detail).toBe('This book has no handwritten notes.')
  })

  it('uses the single-book sub-labels when given', () => {
    const details = singleBookOptionDetails(walden)
    const options = exportContentOptions({ canExportHandwriting: true, hasHandwriting: true, details })
    expect(options.map((o) => o.detail)).toEqual([details.all, details.text, details.handwriting])
  })

  it('lists the options in the approved order with the approved labels', () => {
    expect(exportContentOptions({ canExportHandwriting: true, hasHandwriting: true }).map((o) => o.label)).toEqual([
      'Everything',
      'Text highlights only',
      'Handwritten notes only',
    ])
  })
})

describe('countBulkExport', () => {
  const book = (contentId: string, text: number, handwriting?: number): IBook => ({
    contentId,
    // The library list counts handwriting inside totalHighlights.
    totalHighlights: text + (handwriting ?? 0),
    totalNotes: 0,
    totalHandwriting: handwriting,
  })
  const library = [book('mixed', 2, 1), book('text', 3, 0), book('hw', 0, 2)]

  it('exports every book for Everything', () => {
    expect(countBulkExport(library, 'all')).toEqual({ exported: 3, skipped: 0 })
  })

  it('skips books with only handwriting for Text highlights only', () => {
    expect(countBulkExport(library, 'text')).toEqual({ exported: 2, skipped: 1 })
  })

  it('skips books with no handwriting for Handwritten notes only', () => {
    expect(countBulkExport(library, 'handwriting')).toEqual({ exported: 2, skipped: 1 })
  })

  it('counts typed notes as text', () => {
    const typedOnly: IBook = { contentId: 'x', totalHighlights: 0, totalNotes: 2, totalHandwriting: 0 }
    expect(countBulkExport([typedOnly], 'text')).toEqual({ exported: 1, skipped: 0 })
  })

  it('counts a book with unknown handwriting as exported', () => {
    expect(countBulkExport([book('unknown', 0)], 'handwriting')).toEqual({ exported: 1, skipped: 0 })
  })
})

describe('bulkExportDescription', () => {
  const book = (contentId: string, text: number, handwriting: number): IBook => ({
    contentId,
    totalHighlights: text + handwriting,
    totalNotes: 0,
    totalHandwriting: handwriting,
  })

  it('matches the approved wording', () => {
    const library = [book('a', 1, 1), book('b', 1, 0), book('c', 0, 1)]
    expect(bulkExportDescription(library, 'all')).toBe('3 books will be exported as sub-pages under the page you choose.')
    expect(bulkExportDescription(library, 'text')).toBe(
      '2 books will be exported. 1 book has only handwriting and is skipped.'
    )
    expect(bulkExportDescription([...library, book('d', 2, 0)], 'handwriting')).toBe(
      '2 books will be exported. 2 books have no handwriting and are skipped.'
    )
  })
})

describe('singleBookOptionDetails', () => {
  it('states the counts for a book with handwriting', () => {
    expect(singleBookOptionDetails(walden)).toEqual({
      all: '3 highlights and 2 handwritten notes.',
      text: '3 highlights and your typed notes. No images.',
      handwriting: '2 handwritten notes, as images.',
    })
  })

  it('says when a book has no handwriting', () => {
    expect(singleBookOptionDetails([chapter('A', [note('t1')])]).all).toBe('1 highlight. No handwriting in this book.')
  })
})

describe('hasHandwritingNotes', () => {
  it('finds handwriting in any chapter', () => {
    expect(hasHandwritingNotes(walden)).toBe(true)
    expect(hasHandwritingNotes([chapter('A', [note('t1')])])).toBe(false)
  })
})

describe('booksHaveHandwriting', () => {
  it('is false only when every book counts no handwriting', () => {
    expect(booksHaveHandwriting([{ contentId: 'a', totalHandwriting: 0 }, { contentId: 'b', totalHandwriting: 0 }])).toBe(false)
    expect(booksHaveHandwriting([{ contentId: 'a', totalHandwriting: 0 }, { contentId: 'b', totalHandwriting: 2 }])).toBe(true)
    expect(booksHaveHandwriting([{ contentId: 'a' }])).toBe(true)
  })
})

describe('a book with only handwriting', () => {
  const states = (opts: ReturnType<typeof exportContentOptions>) => Object.fromEntries(opts.map((o) => [o.id, o.state]))

  it('disables Text highlights only for Pro and keeps the other two open', () => {
    const options = exportContentOptions({ canExportHandwriting: true, hasHandwriting: true, hasText: false })
    expect(states(options)).toEqual({ all: 'available', text: 'no_text', handwriting: 'available' })
    expect(options[1].detail).toBe('This book has no text highlights.')
  })

  it('disables Text highlights only for a free user and keeps the Pro lock on the other two', () => {
    const options = exportContentOptions({ canExportHandwriting: false, hasHandwriting: true, hasText: false })
    expect(states(options)).toEqual({ all: 'pro', text: 'no_text', handwriting: 'pro' })
  })

  it('finds no text in handwriting-only chapters', () => {
    expect(hasTextNotes([chapter('A', [markup('h1')])])).toBe(false)
    expect(hasTextNotes(walden)).toBe(true)
  })

  it('finds no text in a bulk selection of handwriting-only books, and counts unknown books as text', () => {
    const hwOnly: IBook = { contentId: 'a', totalHighlights: 2, totalNotes: 0, totalHandwriting: 2 }
    expect(booksHaveText([hwOnly])).toBe(false)
    expect(booksHaveText([hwOnly, { contentId: 'b', totalHighlights: 0, totalNotes: 1, totalHandwriting: 0 }])).toBe(true)
    expect(booksHaveText([hwOnly, { contentId: 'c' }])).toBe(true)
  })
})

describe('countLibraryNotes', () => {
  it('builds counts that the bulk pre-count reads back as the real text and handwriting numbers', () => {
    const notes = [note('t1'), note('t2', { annotation: 'Typed' }), note('t3', { annotation: '' }), markup('h1'), markup('h2')]
    const counts = countLibraryNotes(notes)
    expect(counts).toEqual({ totalHighlights: 4, totalNotes: 1, totalHandwriting: 2 })

    const book: IBook = { contentId: 'x', ...counts }
    expect(countBulkExport([book], 'text')).toEqual({ exported: 1, skipped: 0 })
    expect(countBulkExport([{ contentId: 'y', ...countLibraryNotes([markup('h1')]) }], 'text')).toEqual({ exported: 0, skipped: 1 })
    expect(countBulkExport([{ contentId: 'z', ...countLibraryNotes([note('t1')]) }], 'handwriting')).toEqual({ exported: 0, skipped: 1 })
  })
})

describe('bulk wording', () => {
  it('speaks of the selected books for closed options in the bulk dialog', () => {
    const noHandwriting = exportContentOptions({ canExportHandwriting: true, hasHandwriting: false, bulk: true })
    expect(noHandwriting[2].detail).toBe('None of the selected books have handwritten notes.')
    const noText = exportContentOptions({ canExportHandwriting: true, hasText: false, bulk: true })
    expect(noText[1].detail).toBe('None of the selected books have text highlights.')
  })

  it('says no books can be exported while no option is open', () => {
    expect(bulkExportDescription([{ contentId: 'a' }], null)).toBe('No books can be exported yet.')
  })
})
