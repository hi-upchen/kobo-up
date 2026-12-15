/**
 * @jest-environment jsdom
 */
/**
 * Checks the upgrade dialog links and the lost-key pointer.
 * The /pro links must open in a new tab so the open book stays on screen.
 * The pointer must show without an error and hide once Pro is active.
 */
import { act } from 'react-dom/test-utils'
import { createRoot, type Root } from 'react-dom/client'
import { UpgradeDialog } from '@/components/UpgradeDialog'
import { LicenseEntry } from '@/components/LicenseEntry'
import { useHasProLicense } from '@/lib/pro/licenseClient'
import { POLAR_CUSTOMER_PORTAL_URL } from '@/lib/pro/polarConfig'

jest.mock('@/lib/pro/licenseClient', () => ({
  useHasProLicense: jest.fn(),
  activateInBrowser: jest.fn(),
  removeLicenseFromBrowser: jest.fn(),
}))

describe('upgrade dialog links and lost-key pointer', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    window.dataLayer = []
    ;(useHasProLicense as jest.Mock).mockReturnValue(false)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  const findLink = (text: string) =>
    Array.from(document.querySelectorAll('a')).find((a) => a.textContent?.includes(text))

  it('opens Get Pro and See what Pro includes in a new tab', () => {
    act(() => root.render(<UpgradeDialog limit="handwriting" onClose={() => {}} />))
    for (const text of ['Get Pro', 'See what Pro includes']) {
      const link = findLink(text)
      expect(link?.getAttribute('href')).toBe('/pro')
      expect(link?.getAttribute('target')).toBe('_blank')
      expect(link?.getAttribute('rel')).toBe('noopener noreferrer')
    }
  })

  it('shows the lost-key pointer in the dialog with no error', () => {
    act(() => root.render(<UpgradeDialog limit="bulk" onClose={() => {}} />))
    const link = findLink('Get it back from Polar')
    expect(link?.getAttribute('href')).toBe(POLAR_CUSTOMER_PORTAL_URL)
    expect(link?.getAttribute('target')).toBe('_blank')
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer')
    expect(document.body.textContent).toContain('Lost your key?')
    expect(document.querySelector('[role="alert"]')).toBeNull()
  })

  it('hides the lost-key pointer when Pro is active', () => {
    ;(useHasProLicense as jest.Mock).mockReturnValue(true)
    act(() => root.render(<LicenseEntry />))
    expect(container.textContent).toContain('Pro is active')
    expect(container.textContent).not.toContain('Lost your key?')
  })
})
