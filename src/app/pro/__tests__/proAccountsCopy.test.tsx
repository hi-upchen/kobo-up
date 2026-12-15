import { renderToStaticMarkup } from 'react-dom/server'
import ProPage from '../page'

jest.mock('@/components/LicenseEntry', () => ({ LicenseEntry: () => <div>LICENSE-ENTRY</div> }))
jest.mock('@/components/ProCheckoutButton', () => ({ ProCheckoutButton: () => null }))
jest.mock('@/components/GoogleSignInButton', () => ({ GoogleSignInButton: () => <div>GOOGLE-BUTTON</div> }))
const mockStored = jest.fn(() => false)
jest.mock('@/lib/pro/licenseClient', () => ({ useHasStoredLicense: () => mockStored() }))

const render = (flag: string | undefined) => {
  if (flag === undefined) delete process.env.NEXT_PUBLIC_PRO_ACCOUNTS
  else process.env.NEXT_PUBLIC_PRO_ACCOUNTS = flag
  return renderToStaticMarkup(<ProPage />)
}

afterEach(() => {
  delete process.env.NEXT_PUBLIC_PRO_ACCOUNTS
  mockStored.mockReturnValue(false)
})

describe('Pro page with the accounts flag', () => {
  it('shows the license key copy and key box when the flag is off or unset', () => {
    for (const flag of [undefined, 'off']) {
      const html = render(flag)
      expect(html).toContain('Already have a key?')
      expect(html).toContain('LICENSE-ENTRY')
      expect(html).toContain('Polar emails you a license key')
      expect(html).not.toContain('GOOGLE-BUTTON')
      expect(html).not.toContain('Sign in with Google')
    }
  })

  it('renders the same HTML for an unset flag and for "off"', () => {
    expect(render('off')).toBe(render(undefined))
  })

  it.each(['signin', 'checkout'])('shows sign-in copy and no key box for flag "%s"', (flag) => {
    const html = render(flag)
    expect(html).toContain('Already bought it?')
    expect(html).toContain('GOOGLE-BUTTON')
    expect(html).toContain('Sign in with Google using your purchase email. Pro unlocks on every device.')
    expect(html).toContain('There is no device limit.')
    expect(html).not.toContain('LICENSE-ENTRY')
    expect(html).not.toContain('Already have a key?')
    expect(html).not.toContain('Polar emails you a license key')
  })

  it('keeps the key box for a browser that holds a license key', () => {
    mockStored.mockReturnValue(true)
    const html = render('signin')
    expect(html).toContain('LICENSE-ENTRY')
    expect(html).toContain('GOOGLE-BUTTON')
  })
})
