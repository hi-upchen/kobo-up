/**
 * @jest-environment jsdom
 */
import { act } from 'react-dom/test-utils'
import { createRoot, type Root } from 'react-dom/client'
import { UpgradeDialog } from '@/components/UpgradeDialog'

jest.mock('@/components/LicenseEntry', () => ({ LicenseEntry: () => <div>LICENSE-ENTRY</div> }))
jest.mock('@/components/AccountStatusPanel', () => ({ AccountStatusPanel: () => <div>ACCOUNT-PANEL</div> }))
jest.mock('@/utils/gtm', () => ({ pushToDataLayer: jest.fn() }))
const mockLicense = jest.fn(() => false)
const mockStored = jest.fn(() => false)
jest.mock('@/lib/pro/licenseClient', () => ({
  useHasProLicense: () => mockLicense(),
  useHasStoredLicense: () => mockStored(),
}))

describe('UpgradeDialog with the accounts flag', () => {
  let container: HTMLDivElement
  let root: Root
  const onClose = jest.fn()

  const open = async (flag: string | undefined) => {
    if (flag === undefined) delete process.env.NEXT_PUBLIC_PRO_ACCOUNTS
    else process.env.NEXT_PUBLIC_PRO_ACCOUNTS = flag
    await act(async () => {
      root.render(<UpgradeDialog limit="bulk" onClose={onClose} />)
    })
    return document.body.textContent ?? ''
  }

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    mockLicense.mockReturnValue(false)
    mockStored.mockReturnValue(false)
    onClose.mockClear()
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    delete process.env.NEXT_PUBLIC_PRO_ACCOUNTS
  })

  it('keeps the license key copy and key box when the flag is off', async () => {
    const text = await open('off')
    expect(text).toContain('Enter the key from your Polar email.')
    expect(text).toContain('LICENSE-ENTRY')
    expect(text).not.toContain('ACCOUNT-PANEL')
  })

  it('shows the account panel and hides the key box for a browser without a key', async () => {
    const text = await open('signin')
    expect(text).toContain('ACCOUNT-PANEL')
    expect(text).not.toContain('LICENSE-ENTRY')
    expect(text).not.toContain('Polar email')
    expect(text).toContain('See what Pro includes')
    expect(text).toContain('Get Pro')
  })

  it('keeps the key box for a browser that holds a key', async () => {
    mockStored.mockReturnValue(true)
    const text = await open('checkout')
    expect(text).toContain('LICENSE-ENTRY')
    expect(text).toContain('ACCOUNT-PANEL')
  })

  it('closes itself once Pro is active', async () => {
    mockLicense.mockReturnValue(true)
    await open('signin')
    expect(onClose).toHaveBeenCalled()
  })

  it('opens both /pro links in a new tab with the flag on', async () => {
    await open('signin')
    const links = Array.from(document.body.querySelectorAll('a[href="/pro"]'))
    expect(links).toHaveLength(2)
    for (const link of links) {
      expect(link.getAttribute('target')).toBe('_blank')
      expect(link.getAttribute('rel')).toBe('noopener')
    }
  })
})
