/**
 * @jest-environment jsdom
 */
/**
 * Proves the "What to export" choice in the Notion page dialog.
 * Pro users start with Everything. Free users start with Text highlights only,
 * and a Pro option opens the upgrade dialog without being selected.
 * A book with no handwriting cannot pick Handwritten notes only.
 */
import { act } from 'react-dom/test-utils'
import { createRoot, type Root } from 'react-dom/client'
import { NotionPagePicker } from '../NotionPagePicker'
import { useHasProLicense } from '@/lib/pro/licenseClient'
import type { NotionExportContent } from '@/utils/notionExportContent'

// The upgrade dialog reads the licence itself. Tests flip this to simulate a key activation.
// Like the real hook, this one re-reads the licence on a storage event, e.g. a key added in another tab.
let mockHasLicense = false
jest.mock('@/lib/pro/licenseClient', () => {
  const { useSyncExternalStore } = jest.requireActual('react')
  const subscribe = (listener: () => void) => {
    window.addEventListener('storage', listener)
    return () => window.removeEventListener('storage', listener)
  }
  return { useHasProLicense: () => useSyncExternalStore(subscribe, () => mockHasLicense) }
})
jest.mock('@/components/LicenseEntry', () => ({ LicenseEntry: () => null }))

const PAGES = [{ id: 'page-1', title: 'Reading Notes', lastEdited: '' }]

function option(label: string): HTMLButtonElement {
  return Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="radio"]')).find((b) =>
    b.textContent?.startsWith(label)
  )!
}

const checked = () =>
  Array.from(document.body.querySelectorAll('[role="radio"][aria-checked="true"]')).map(
    (b) => b.querySelector('[data-option-label]')?.textContent
  )

describe('NotionPagePicker what to export', () => {
  let container: HTMLDivElement
  let root: Root
  let onSelect: jest.Mock

  async function renderPicker(props: {
    canExportHandwriting: boolean
    hasHandwriting?: boolean
    hasText?: boolean
    bulk?: boolean
  }) {
    await act(async () => {
      root.render(
        <NotionPagePicker
          isOpen
          pages={PAGES}
          description={(content: NotionExportContent | null) => `Description for ${content}`}
          onSelect={onSelect}
          onCancel={() => {}}
          {...props}
        />
      )
    })
  }
  async function click(el: Element) {
    await act(async () => {
      el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
  }

  beforeEach(() => {
    window.dataLayer = []
    mockHasLicense = false
    onSelect = jest.fn()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })
  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it('shows three options with Everything selected for Pro, and passes the choice on', async () => {
    await renderPicker({ canExportHandwriting: true })
    expect(document.body.querySelectorAll('[role="radio"]')).toHaveLength(3)
    expect(checked()).toEqual(['Everything'])
    expect(document.body.textContent).toContain('Description for all')
    expect(document.body.textContent).not.toContain('PRO')

    await click(option('Handwritten notes only'))
    expect(checked()).toEqual(['Handwritten notes only'])
    expect(document.body.textContent).toContain('Description for handwriting')

    await click(Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent === 'Reading Notes')!)
    expect(onSelect).toHaveBeenCalledWith('page-1', 'handwriting')
  })

  it('starts free users on Text highlights only and opens the upgrade dialog for a Pro option', async () => {
    await renderPicker({ canExportHandwriting: false })
    expect(checked()).toEqual(['Text highlights only'])
    expect(option('Everything').textContent).toContain('PRO')
    expect(option('Handwritten notes only').textContent).toContain('PRO')
    expect(option('Text highlights only').textContent).not.toContain('PRO')
    expect(option('Everything').textContent).toContain('Upgrade to export handwriting.')

    await click(option('Everything'))
    expect(checked()).toEqual(['Text highlights only'])
    expect(document.body.textContent).toContain('Handwritten-note export is a Pro feature')
    expect(window.dataLayer).toContainEqual({ event: 'pro_limit_shown', limit: 'handwriting' })
  })

  it('disables Handwritten notes only for a book with no handwriting', async () => {
    await renderPicker({ canExportHandwriting: true, hasHandwriting: false })
    const hw = option('Handwritten notes only')
    expect(hw.disabled).toBe(true)
    expect(hw.textContent).toContain('This book has no handwritten notes.')

    await click(hw)
    expect(checked()).toEqual(['Everything'])
  })

  it('exports text only when the licence turns invalid while the dialog is open', async () => {
    await renderPicker({ canExportHandwriting: true })
    expect(checked()).toEqual(['Everything'])

    await renderPicker({ canExportHandwriting: false })
    expect(checked()).toEqual(['Text highlights only'])

    await click(Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent === 'Reading Notes')!)
    expect(onSelect).toHaveBeenCalledWith('page-1', 'text')
  })

  it('opens Everything by default for a free user with no handwriting', async () => {
    await renderPicker({ canExportHandwriting: false, hasHandwriting: false })
    expect(checked()).toEqual(['Everything'])
    expect(document.body.textContent).not.toContain('PRO')
    expect(option('Handwritten notes only').disabled).toBe(true)
    expect(option('Handwritten notes only').textContent).toContain('This book has no handwritten notes.')

    await click(option('Text highlights only'))
    expect(checked()).toEqual(['Text highlights only'])
    await click(option('Everything'))
    expect(document.body.textContent).not.toContain('Handwritten-note export is a Pro feature')

    await click(Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent === 'Reading Notes')!)
    expect(onSelect).toHaveBeenCalledWith('page-1', 'all')
  })

  it('keeps Everything when the licence ends and there is no handwriting', async () => {
    await renderPicker({ canExportHandwriting: true, hasHandwriting: false })
    await renderPicker({ canExportHandwriting: false, hasHandwriting: false })
    expect(checked()).toEqual(['Everything'])
  })

  const pageRow = () => Array.from(document.body.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === 'Reading Notes')!
  const upgradeOpen = () => document.body.textContent!.includes('Handwritten-note export is a Pro feature')
  /** Simulates a successful key entry: the licence store turns Pro, and the caller passes the new flag down. */
  async function activateKey(props: { hasHandwriting?: boolean; hasText?: boolean } = {}) {
    mockHasLicense = true
    await renderPicker({ canExportHandwriting: true, ...props })
  }

  it('selects the clicked Pro option after a key is activated', async () => {
    await renderPicker({ canExportHandwriting: false })
    await click(option('Everything'))
    expect(upgradeOpen()).toBe(true)

    await activateKey()

    expect(upgradeOpen()).toBe(false)
    expect(checked()).toEqual(['Everything'])
    await click(pageRow())
    expect(onSelect).toHaveBeenCalledWith('page-1', 'all')
  })

  it('keeps the selection when the upgrade dialog closes without a key', async () => {
    await renderPicker({ canExportHandwriting: false })
    await click(option('Handwritten notes only'))
    await click(Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent === 'Close')!)

    expect(upgradeOpen()).toBe(false)
    expect(checked()).toEqual(['Text highlights only'])
  })

  it('selects nothing and disables the page rows for a free user on a handwriting-only book', async () => {
    await renderPicker({ canExportHandwriting: false, hasText: false })

    expect(checked()).toEqual([])
    expect(option('Text highlights only').disabled).toBe(true)
    expect(option('Text highlights only').textContent).toContain('This book has no text highlights.')
    expect(option('Text highlights only').textContent).not.toContain('PRO')
    expect(document.body.textContent).toContain('This book has only handwritten notes. Exporting them needs Pro.')
    expect(pageRow().disabled).toBe(true)
    await click(pageRow())
    expect(onSelect).not.toHaveBeenCalled()

    await click(option('Handwritten notes only'))
    await activateKey({ hasText: false })

    expect(checked()).toEqual(['Handwritten notes only'])
    expect(pageRow().disabled).toBe(false)
    expect(document.body.textContent).not.toContain('Exporting them needs Pro.')
  })

  it('starts Pro on Everything for a handwriting-only book with Text highlights only disabled', async () => {
    await renderPicker({ canExportHandwriting: true, hasText: false })
    expect(checked()).toEqual(['Everything'])
    expect(option('Text highlights only').disabled).toBe(true)
  })

  it('forgets a Pro click once the upgrade dialog closes without a key, even if a key arrives later', async () => {
    /** Passes the live licence down, as the real callers do. */
    function LivePicker() {
      return (
        <NotionPagePicker
          isOpen
          pages={PAGES}
          description="Description"
          canExportHandwriting={useHasProLicense()}
          onSelect={onSelect}
          onCancel={() => {}}
        />
      )
    }
    await act(async () => {
      root.render(<LivePicker />)
    })
    await click(option('Everything'))
    await click(Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent === 'Close')!)
    expect(upgradeOpen()).toBe(false)

    // A key is added in another tab.
    mockHasLicense = true
    await act(async () => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'kobo_pro_license' }))
    })

    expect(option('Everything').textContent).not.toContain('PRO')
    expect(checked()).toEqual(['Text highlights only'])
    await click(pageRow())
    expect(onSelect).toHaveBeenCalledWith('page-1', 'text')
  })

  it('uses the selected-books wording in the bulk dialog', async () => {
    await renderPicker({ canExportHandwriting: true, hasHandwriting: false, bulk: true })
    expect(option('Handwritten notes only').textContent).toContain('None of the selected books have handwritten notes.')

    await renderPicker({ canExportHandwriting: true, hasText: false, bulk: true })
    expect(option('Text highlights only').textContent).toContain('None of the selected books have text highlights.')

    await renderPicker({ canExportHandwriting: false, hasText: false, bulk: true })
    expect(document.body.textContent).toContain('The selected books have only handwritten notes. Exporting them needs Pro.')
    expect(document.body.textContent).toContain('Description for null')
  })
})
