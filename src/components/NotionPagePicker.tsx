'use client'

/**
 * Reusable dialog for picking a single Notion page to act as the export
 * destination. The caller supplies the already-fetched page list (via
 * `fetchNotionPages()`) and handles what happens once a page is chosen, so
 * this same component backs both the single-book and the bulk export flow.
 *
 * The dialog also asks what to export: everything, text highlights only or
 * handwritten notes only. The choice starts fresh each time the dialog opens.
 * With no option open, the page rows are disabled, so no export can start.
 */
import React, { useState } from 'react'
import clsx from 'clsx'
import { Dialog, DialogTitle, DialogDescription, DialogBody } from '@/components/dialog'
import { Badge } from '@/components/badge'
import { UpgradeDialog } from '@/components/UpgradeDialog'
import type { NotionPage } from '@/services/notionExportService'
import {
  defaultExportContent,
  exportContentOptions,
  closedOptionText,
  type ExportContentOptionState,
  type NotionExportContent,
} from '@/utils/notionExportContent'

interface NotionPagePickerProps {
  isOpen: boolean
  pages: NotionPage[]
  /** Shown under the title. A function lets it change with the choice, e.g. how many books are skipped. */
  description: string | ((content: NotionExportContent | null) => string)
  /** Sub-label for each open option. The bulk sub-labels are the default. */
  optionDetails?: Record<NotionExportContent, string>
  /** False for free users once Pro limits are active. With handwriting present, the two handwriting options then open the upgrade dialog. */
  canExportHandwriting: boolean
  /** False when there is no handwriting. Handwritten notes only is then disabled, and Everything needs no Pro. */
  hasHandwriting?: boolean
  /** False when there is no text. Text highlights only is then disabled. */
  hasText?: boolean
  /** True in the bulk dialog. The closed-option texts then speak of the selected books. */
  bulk?: boolean
  onSelect: (pageId: string, content: NotionExportContent) => void
  onCancel: () => void
}

/**
 * Renders the "What to export" choice and a searchable list of the user's
 * Notion pages. It reports the chosen page's ID and the choice via `onSelect`.
 */
export function NotionPagePicker({
  isOpen,
  pages,
  description,
  optionDetails,
  canExportHandwriting,
  hasHandwriting,
  hasText,
  bulk = false,
  onSelect,
  onCancel,
}: NotionPagePickerProps) {
  const [search, setSearch] = useState('')
  // The last option the user picked.
  const [chosen, setChosen] = useState<NotionExportContent | null>(null)
  // The Pro option clicked while the upgrade dialog is open. It becomes the choice only if a key unlocks it there.
  const [wantedPro, setWantedPro] = useState<NotionExportContent | null>(null)
  const options = exportContentOptions({ canExportHandwriting, hasHandwriting, hasText, bulk, details: optionDetails })
  // The choice follows the licence. A key can unlock a Pro option. A revoked key, or one removed in another tab, can lock it again.
  // A locked choice falls back to the default. Text is then the only open option, and it is also the default.
  const isOpenOption = (id: NotionExportContent | null) => options.some((o) => o.id === id && o.state === 'available')
  const content = isOpenOption(chosen) ? chosen : defaultExportContent(options)

  const filtered = search ? pages.filter((p) => p.title.toLowerCase().includes(search.toLowerCase())) : pages

  const handleClose = () => {
    setSearch('')
    setChosen(null)
    setWantedPro(null)
    onCancel()
  }

  const handleSelect = (pageId: string) => {
    if (!content) return
    setSearch('')
    setChosen(null)
    onSelect(pageId, content)
  }

  const handleOptionClick = (id: NotionExportContent, state: ExportContentOptionState) => {
    if (state !== 'pro') {
      setChosen(id)
      return
    }
    // A Pro option opens the upgrade dialog. The shown choice is kept as the user's pick,
    // so a key that arrives later, e.g. from another tab, does not move it.
    setChosen(content)
    setWantedPro(id)
  }

  // The upgrade dialog closes itself once a key works. Without a key the click is forgotten.
  const handleUpgradeClose = () => {
    if (isOpenOption(wantedPro)) setChosen(wantedPro)
    setWantedPro(null)
  }

  return (
    <Dialog size="sm" open={isOpen} onClose={handleClose}>
      <DialogTitle>Choose a Notion page</DialogTitle>
      <DialogDescription>{typeof description === 'function' ? description(content) : description}</DialogDescription>
      <DialogBody>
        <p id="notion-export-content-label" className="mb-2 text-sm font-semibold text-gray-900 dark:text-white">
          What to export
        </p>
        <div role="radiogroup" aria-labelledby="notion-export-content-label" className="mb-4 space-y-1.5">
          {options.map((option) => {
            const selected = option.id === content
            return (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={option.state === 'no_handwriting' || option.state === 'no_text'}
                onClick={() => handleOptionClick(option.id, option.state)}
                className={clsx(
                  'w-full text-left rounded-lg border px-3 py-2 flex items-start gap-2.5 transition disabled:cursor-not-allowed disabled:opacity-50',
                  selected
                    ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40'
                    : 'border-gray-200 dark:border-zinc-700 enabled:hover:bg-gray-100 dark:enabled:hover:bg-zinc-700'
                )}
              >
                <span
                  aria-hidden="true"
                  className={clsx(
                    'mt-0.5 h-4 w-4 shrink-0 rounded-full',
                    selected ? 'border-[5px] border-indigo-600' : 'border border-gray-400 dark:border-zinc-500'
                  )}
                />
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5 text-sm font-medium text-gray-900 dark:text-white">
                    <span data-option-label>{option.label}</span>
                    {option.state === 'pro' && (
                      <Badge color="amber" className="text-[10px]/4 font-bold">
                        PRO
                      </Badge>
                    )}
                  </span>
                  <span className="block text-xs text-gray-500 dark:text-zinc-400">{option.detail}</span>
                </span>
              </button>
            )
          })}
        </div>
        {!content && (
          <p className="-mt-2 mb-4 text-xs text-gray-500 dark:text-zinc-400">{closedOptionText(bulk).nothingOpen}</p>
        )}
        <input
          type="text"
          placeholder="Search pages..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full rounded-lg bg-gray-100 dark:bg-zinc-700 px-3 py-2 text-sm text-gray-900 dark:text-white placeholder-gray-400 outline-none focus:ring-1 focus:ring-gray-400 dark:focus:ring-zinc-500 mb-3"
          autoFocus
        />
        <div className="max-h-64 overflow-y-auto space-y-1">
          {filtered.map((page) => (
            <button
              key={page.id}
              type="button"
              disabled={!content}
              onClick={() => handleSelect(page.id)}
              className="w-full text-left rounded-lg px-3 py-2.5 enabled:hover:bg-gray-100 dark:enabled:hover:bg-zinc-700 transition flex items-center gap-2 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <svg className="h-4 w-4 text-gray-400 shrink-0" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z" />
              </svg>
              <span className="text-sm truncate text-gray-900 dark:text-white">{page.title}</span>
            </button>
          ))}
          {filtered.length === 0 && <p className="text-sm text-gray-500 dark:text-zinc-400 text-center py-4">No pages found</p>}
        </div>
        <button
          type="button"
          onClick={handleClose}
          className="mt-4 w-full text-sm text-gray-400 hover:text-gray-900 dark:hover:text-white transition"
        >
          Cancel
        </button>
        {/* Rendered inside this dialog so it stacks on top without closing the picker. */}
        <UpgradeDialog limit={wantedPro ? 'handwriting' : null} onClose={handleUpgradeClose} />
      </DialogBody>
    </Dialog>
  )
}
