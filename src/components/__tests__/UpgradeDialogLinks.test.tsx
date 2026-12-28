/**
 * @jest-environment jsdom
 */
import { act } from 'react-dom/test-utils'
import { createRoot, type Root } from 'react-dom/client'
import { UpgradeDialog } from '@/components/UpgradeDialog'

jest.mock('@/components/LicenseEntry', () => ({ LicenseEntry: () => null }))
jest.mock('@/utils/gtm', () => ({ pushToDataLayer: jest.fn() }))

describe('UpgradeDialog links', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it('opens both /pro links in a new tab without handing over window.opener', async () => {
    await act(async () => {
      root.render(<UpgradeDialog limit="bulk" onClose={() => {}} />)
    })
    const links = Array.from(document.body.querySelectorAll('a[href="/pro"]'))
    expect(links.map((a) => a.textContent)).toEqual(
      expect.arrayContaining(['See what Pro includes', 'Get Pro']),
    )
    for (const link of links) {
      expect(link.getAttribute('target')).toBe('_blank')
      expect(link.getAttribute('rel')).toBe('noopener')
    }
  })
})
