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
import type { NotionExportContent } from '@/utils/notionExportContent'

jest.mock('@/lib/pro/licenseClient', () => ({ useHasProLicense: () => false }))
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

  async function renderPicker(props: { canExportHandwriting: boolean; hasHandwriting?: boolean }) {
    await act(async () => {
      root.render(
        <NotionPagePicker
          isOpen
          pages={PAGES}
          description={(content: NotionExportContent) => `Description for ${content}`}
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
})
