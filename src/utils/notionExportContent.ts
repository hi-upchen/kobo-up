/**
 * The "What to export" choice on the Notion export.
 *
 * A handwritten note is a note with `type === 'markup'`. Every other note is a text highlight.
 * A typed note sits on its highlight, so it stays with the text.
 * Both export flows use these pure functions, so the single-book and bulk results match.
 */
import type { IBook, IBookChapter, IBookHighlightNAnnotation } from '@/types/kobo'

export type NotionExportContent = 'all' | 'text' | 'handwriting'

/** `pro` needs a Pro license. `no_handwriting` means the book has nothing to export in that mode. */
export type ExportContentOptionState = 'available' | 'pro' | 'no_handwriting'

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

/** True when a note belongs in the export for this choice. */
function matches(note: IBookHighlightNAnnotation, content: NotionExportContent): boolean {
  if (content === 'all') return true
  return content === 'handwriting' ? isHandwriting(note) : !isHandwriting(note)
}

/**
 * Returns the chapters to export for this choice.
 * A chapter with no notes left is dropped, heading included.
 * The input is not changed.
 */
export function filterChaptersForExport(chapters: IBookChapter[], content: NotionExportContent): IBookChapter[] {
  if (content === 'all') return chapters
  return chapters
    .map((chapter) => ({ ...chapter, notes: chapter.notes.filter((note) => matches(note, content)) }))
    .filter((chapter) => chapter.notes.length > 0)
}

/** Notion page title. The two filtered modes get a suffix, so two exports of one book are easy to tell apart. */
export function exportPageTitle(bookTitle: string, content: NotionExportContent): string {
  return bookTitle + MODES[content].titleSuffix
}

/**
 * True when the handwriting options need Pro.
 * A free user with no handwriting to export has nothing to lock, so Everything stays open.
 */
export function handwritingLocked(canExportHandwriting: boolean, hasHandwriting = true): boolean {
  return !canExportHandwriting && hasHandwriting
}

/** Everything is the default. With the handwriting options locked, text is the only open choice. */
export function defaultExportContent(locked: boolean): NotionExportContent {
  return locked ? 'text' : 'all'
}

/**
 * Returns the three options in display order, each with its state and sub-label.
 * `details` gives the sub-labels of open options. The bulk sub-labels are the default.
 */
export function exportContentOptions({
  canExportHandwriting,
  hasHandwriting = true,
  details,
}: {
  canExportHandwriting: boolean
  hasHandwriting?: boolean
  details?: Record<NotionExportContent, string>
}): ExportContentOption[] {
  return (Object.keys(MODES) as NotionExportContent[]).map((id) => {
    if (id !== 'text' && handwritingLocked(canExportHandwriting, hasHandwriting)) {
      return { id, label: MODES[id].label, state: 'pro', detail: 'Upgrade to export handwriting.' }
    }
    if (id === 'handwriting' && !hasHandwriting) {
      return { id, label: MODES[id].label, state: 'no_handwriting', detail: 'This book has no handwritten notes.' }
    }
    return { id, label: MODES[id].label, state: 'available', detail: details?.[id] ?? MODES[id].bulkDetail }
  })
}

/** True when any chapter holds a handwritten note. */
export function hasHandwritingNotes(chapters: IBookChapter[]): boolean {
  return chapters.some((chapter) => chapter.notes.some(isHandwriting))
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

/** Dialog description for a bulk export, with how many books are exported and skipped. */
export function bulkExportDescription(books: IBook[], content: NotionExportContent): string {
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
