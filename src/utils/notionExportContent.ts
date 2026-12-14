/**
 * The "What to export" choice on the Notion export.
 *
 * A handwritten note is a note with `type === 'markup'`. Every other note is a text highlight.
 * A typed note sits on its highlight, so it stays with the text.
 * Both export flows use these pure functions, so the single-book and bulk results match.
 */
import type { IBook, IBookChapter, IBookHighlightNAnnotation } from '@/types/kobo'

export type NotionExportContent = 'all' | 'text' | 'handwriting'

/** `pro` needs a Pro license. `no_handwriting` and `no_text` mean the book has nothing to export in that mode. */
export type ExportContentOptionState = 'available' | 'pro' | 'no_handwriting' | 'no_text'

export interface ExportContentOption {
  id: NotionExportContent
  label: string
  state: ExportContentOptionState
  /** Sub-label under the option. */
  detail: string
}

/** Label, page-title suffix and bulk sub-label for each mode, in display order. */
const MODES: Record<NotionExportContent, { label: string; titleSuffix: string; bulkDetail: string }> = {
  all: { label: 'Everything', titleSuffix: '', bulkDetail: 'Highlights and handwriting, one page per book.' },
  text: { label: 'Text highlights only', titleSuffix: ' — Highlights', bulkDetail: 'Highlights and typed notes. No images.' },
  handwriting: { label: 'Handwritten notes only', titleSuffix: ' — Handwriting', bulkDetail: 'Handwriting images only.' },
}

export const isHandwriting = (note: IBookHighlightNAnnotation) => note.type === 'markup'

/**
 * Returns the chapters to export for this choice.
 * A chapter with no notes left is dropped, heading included.
 * The input is not changed.
 */
export function filterChaptersForExport(chapters: IBookChapter[], content: NotionExportContent): IBookChapter[] {
  if (content === 'all') return chapters
  const wantHandwriting = content === 'handwriting'
  return chapters
    .map((chapter) => ({ ...chapter, notes: chapter.notes.filter((note) => isHandwriting(note) === wantHandwriting) }))
    .filter((chapter) => chapter.notes.length > 0)
}

/**
 * Notion page title for one book.
 * A filtered mode adds a suffix only when it leaves notes of this book out.
 * Otherwise the page equals an Everything export, so it keeps the plain title.
 */
export function exportPageTitle(bookTitle: string, content: NotionExportContent, chapters: IBookChapter[]): string {
  const noteCount = (list: IBookChapter[]) => list.reduce((sum, chapter) => sum + chapter.notes.length, 0)
  const leavesOut = noteCount(filterChaptersForExport(chapters, content)) < noteCount(chapters)
  return leavesOut ? bookTitle + MODES[content].titleSuffix : bookTitle
}

/**
 * True when the handwriting options need Pro.
 * A free user with no handwriting to export has nothing to lock, so Everything stays open.
 */
export function handwritingLocked(canExportHandwriting: boolean, hasHandwriting = true): boolean {
  return !canExportHandwriting && hasHandwriting
}

/**
 * Returns the three options in display order, each with its state and sub-label.
 * A mode with nothing to export is disabled. With handwriting present, a free user needs Pro for the two handwriting modes.
 * `details` gives the sub-labels of open options. The bulk sub-labels are the default.
 */
export function exportContentOptions({
  canExportHandwriting,
  hasHandwriting = true,
  hasText = true,
  bulk = false,
  details,
}: {
  canExportHandwriting: boolean
  hasHandwriting?: boolean
  hasText?: boolean
  /** True in the bulk dialog. The closed-option texts then speak of the selected books. */
  bulk?: boolean
  details?: Record<NotionExportContent, string>
}): ExportContentOption[] {
  const text = closedOptionText(bulk)
  return (Object.keys(MODES) as NotionExportContent[]).map((id) => {
    const label = MODES[id].label
    if (id === 'text' && !hasText) {
      return { id, label, state: 'no_text', detail: text.noText }
    }
    if (id !== 'text' && handwritingLocked(canExportHandwriting, hasHandwriting)) {
      return { id, label, state: 'pro', detail: 'Upgrade to export handwriting.' }
    }
    if (id === 'handwriting' && !hasHandwriting) {
      return { id, label, state: 'no_handwriting', detail: text.noHandwriting }
    }
    return { id, label, state: 'available', detail: details?.[id] ?? MODES[id].bulkDetail }
  })
}

/**
 * The choice used when the user has not picked an open option.
 * Everything comes first, then text. Handwriting only is never a default.
 * Null means no option is open, e.g. a free user on a book with only handwriting.
 */
export function defaultExportContent(options: ExportContentOption[]): NotionExportContent | null {
  return options.find((o) => o.state === 'available' && o.id !== 'handwriting')?.id ?? null
}

/** Texts for closed options and for the line shown when no option is open. The bulk dialog speaks of the selected books. */
export function closedOptionText(bulk: boolean): { noText: string; noHandwriting: string; nothingOpen: string } {
  return bulk
    ? {
        noText: 'None of the selected books have text highlights.',
        noHandwriting: 'None of the selected books have handwritten notes.',
        nothingOpen: 'The selected books have only handwritten notes. Exporting them needs Pro.',
      }
    : {
        noText: 'This book has no text highlights.',
        noHandwriting: 'This book has no handwritten notes.',
        nothingOpen: 'This book has only handwritten notes. Exporting them needs Pro.',
      }
}

/** True when any chapter holds a handwritten note. */
export function hasHandwritingNotes(chapters: IBookChapter[]): boolean {
  return chapters.some((chapter) => chapter.notes.some(isHandwriting))
}

/** True when any chapter holds a text highlight or typed note. */
export function hasTextNotes(chapters: IBookChapter[]): boolean {
  return chapters.some((chapter) => chapter.notes.some((note) => !isHandwriting(note)))
}

/** Per-book counts kept on the library list. Handwriting is part of `totalHighlights`. */
export type LibraryNoteCounts = Required<Pick<IBook, 'totalHighlights' | 'totalNotes' | 'totalHandwriting'>>

/**
 * Builds the library list counts for one book.
 * The library list and the bulk pre-count both rely on this one definition.
 */
export function countLibraryNotes(notes: IBookHighlightNAnnotation[]): LibraryNoteCounts {
  const handwriting = notes.filter(isHandwriting).length
  const typed = notes.filter((note) => !isHandwriting(note) && !!note.annotation).length
  return { totalHighlights: notes.length - typed, totalNotes: typed, totalHandwriting: handwriting }
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

/** Sub-labels for the options in the single-book dialog, with this book's counts. */
export function singleBookOptionDetails(chapters: IBookChapter[]): Record<NotionExportContent, string> {
  const notes = chapters.flatMap((chapter) => chapter.notes)
  const handwriting = notes.filter(isHandwriting).length
  const highlights = plural(notes.length - handwriting, 'highlight')
  return {
    all: handwriting
      ? `${highlights} and ${plural(handwriting, 'handwritten note')}.`
      : `${highlights}. No handwriting in this book.`,
    text: `${highlights} and your typed notes. No images.`,
    handwriting: `${plural(handwriting, 'handwritten note')}, as images.`,
  }
}

/**
 * Counts the books a bulk export will create pages for, and the books it will skip.
 * It uses the counts from the library list, so it reads no chapters.
 * A book with no handwriting count is counted as exported. The export itself still skips it if nothing matches.
 */
export function countBulkExport(books: IBook[], content: NotionExportContent): { exported: number; skipped: number } {
  let skipped = 0
  for (const book of books) {
    if (content === 'all' || book.totalHandwriting === undefined) continue
    const handwriting = book.totalHandwriting
    const text = (book.totalHighlights ?? 0) + (book.totalNotes ?? 0) - handwriting
    if ((content === 'text' ? text : handwriting) === 0) skipped++
  }
  return { exported: books.length - skipped, skipped }
}

/** True when any book may hold handwriting. A book with an unknown count counts as having some. */
export function booksHaveHandwriting(books: IBook[]): boolean {
  return countBulkExport(books, 'handwriting').exported > 0
}

/** True when any book may hold text. A book with an unknown count counts as having some. */
export function booksHaveText(books: IBook[]): boolean {
  return countBulkExport(books, 'text').exported > 0
}

/** Dialog description for a bulk export, with how many books are exported and skipped. Null content means no option is open. */
export function bulkExportDescription(books: IBook[], content: NotionExportContent | null): string {
  if (!content) return 'No books can be exported yet.'
  const { exported, skipped } = countBulkExport(books, content)
  const willExport = `${plural(exported, 'book')} will be exported`
  if (skipped === 0) return `${willExport} as sub-pages under the page you choose.`
  const has = skipped === 1 ? 'has' : 'have'
  const reason = content === 'text' ? 'only handwriting' : 'no handwriting'
  return `${willExport}. ${plural(skipped, 'book')} ${has} ${reason} and ${skipped === 1 ? 'is' : 'are'} skipped.`
}

/** Shown for a book with nothing to export in this mode. */
export function nothingToExportMessage(content: NotionExportContent): string {
  return content === 'handwriting'
    ? 'This book has no handwritten notes to export.'
    : 'This book has no text highlights to export.'
}
