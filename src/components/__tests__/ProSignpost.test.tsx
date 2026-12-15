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
import { activateInBrowser, useHasProLicense } from '@/lib/pro/licenseClient'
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
      expect(link?.getAttribute('rel')).toBe('noopener')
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

  const submitKey = async () => {
    const input = document.querySelector('input') as HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    await act(async () => {
      setter.call(input, 'KNUP-12345678-1234-1234-1234-123456789012')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
  }

  const portalLinks = () =>
    Array.from(document.querySelectorAll('a')).filter((a) => a.getAttribute('href') === POLAR_CUSTOMER_PORTAL_URL)

  it('shows one portal link when the device limit error shows', async () => {
    ;(activateInBrowser as jest.Mock).mockResolvedValue({ ok: false, code: 'limit_reached' })
    act(() => root.render(<LicenseEntry />))
    await submitKey()
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('Free a device')
    expect(portalLinks()).toHaveLength(1)
    expect(document.body.textContent).not.toContain('Lost your key?')
  })

  it('keeps the lost-key pointer for an invalid key', async () => {
    ;(activateInBrowser as jest.Mock).mockResolvedValue({ ok: false, code: 'invalid' })
    act(() => root.render(<LicenseEntry />))
    await submitKey()
    expect(document.querySelector('[role="alert"]')).not.toBeNull()
    expect(document.body.textContent).toContain('Lost your key?')
    expect(portalLinks()).toHaveLength(1)
  })
})
