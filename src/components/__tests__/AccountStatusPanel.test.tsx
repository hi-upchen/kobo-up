import { renderToStaticMarkup } from 'react-dom/server'
import { AccountStatusPanel } from '@/components/AccountStatusPanel'
import type { AccountView } from '@/lib/pro/accountClient'

jest.mock('@/components/GoogleSignInButton', () => ({ GoogleSignInButton: () => <div>GOOGLE-BUTTON</div> }))
const mockAccount = jest.fn<AccountView, []>()
jest.mock('@/lib/pro/accountClient', () => ({ useAccount: () => mockAccount(), signOut: jest.fn() }))

const view = (o: Partial<AccountView>): AccountView => ({
  loaded: true, signedIn: true, maskedEmail: 'r•••@x.com', status: 'not_pro', pro: false, ...o,
})

describe('AccountStatusPanel', () => {
  it('shows the Google button when signed out, with wording per variant', () => {
    mockAccount.mockReturnValue(view({ signedIn: false, maskedEmail: null, status: null }))
    const dialog = renderToStaticMarkup(<AccountStatusPanel variant="dialog" />)
    expect(dialog).toContain('GOOGLE-BUTTON')
    expect(dialog).toContain('Already bought it? Sign in with Google using your purchase email.')
    expect(renderToStaticMarkup(<AccountStatusPanel variant="page" />)).toContain('Pro unlocks on every device.')
  })

  it('shows who is signed in on the dialog, and the missing purchase on the page', () => {
    mockAccount.mockReturnValue(view({}))
    expect(renderToStaticMarkup(<AccountStatusPanel variant="dialog" />)).toContain('Signed in as r•••@x.com')
    const page = renderToStaticMarkup(<AccountStatusPanel variant="page" />)
    expect(page).toContain('We found no Pro purchase for r•••@x.com.')
    expect(page).toContain('Contact us')
  })

  it('tells a Pro account that Pro is active', () => {
    mockAccount.mockReturnValue(view({ status: 'pro', pro: true }))
    expect(renderToStaticMarkup(<AccountStatusPanel variant="page" />)).toContain('Pro is active on this account.')
  })

  it('explains a purchase linked to another account and offers sign out', () => {
    mockAccount.mockReturnValue(view({ status: 'needs_support' }))
    const html = renderToStaticMarkup(<AccountStatusPanel variant="page" />)
    expect(html).toContain('linked to another Google account')
    expect(html).toContain('Sign out')
  })

  it('says it could not check when the status is unavailable', () => {
    mockAccount.mockReturnValue(view({ status: 'unavailable' }))
    expect(renderToStaticMarkup(<AccountStatusPanel variant="dialog" />)).toContain('could not check your purchase')
  })
})
