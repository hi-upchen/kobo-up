/**
 * @jest-environment jsdom
 */
import { act } from 'react-dom/test-utils'
import { createRoot, type Root } from 'react-dom/client'
import { ProCheckoutButton, POLAR_CHECKOUT_URL } from '@/components/ProCheckoutButton'

jest.mock('@/utils/gtm', () => ({ pushToDataLayer: jest.fn() }))
const mockAccount = jest.fn()
jest.mock('@/lib/pro/accountClient', () => ({
  useAccount: () => mockAccount(),
  refreshAccount: jest.fn().mockResolvedValue(undefined),
}))
const mockGo = jest.fn()
jest.mock('@/lib/pro/goToCheckout', () => ({ goToCheckout: (url: string) => mockGo(url) }))
const mockFetch = jest.fn()
const answer = (body: unknown, status = 200) => mockFetch.mockResolvedValue({ status, json: async () => body })

describe('ProCheckoutButton', () => {
  let container: HTMLDivElement
  let root: Root

  const render = async (flag: string | undefined, signedIn: boolean) => {
    if (flag === undefined) delete process.env.NEXT_PUBLIC_PRO_ACCOUNTS
    else process.env.NEXT_PUBLIC_PRO_ACCOUNTS = flag
    mockAccount.mockReturnValue({ loaded: true, signedIn, status: signedIn ? 'not_pro' : null, pro: false, maskedEmail: null })
    await act(async () => root.render(<ProCheckoutButton location="test" />))
  }

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    mockFetch.mockReset()
    global.fetch = mockFetch as unknown as typeof fetch
    mockGo.mockReset()
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    delete process.env.NEXT_PUBLIC_PRO_ACCOUNTS
  })

  it.each([
    ['off', true],
    ['signin', true],
    [undefined, true],
    ['checkout', false],
  ])('keeps the Polar link for flag %s, signed in %s', async (flag, signedIn) => {
    await render(flag, signedIn)
    const link = container.querySelector('a')
    expect(link?.getAttribute('href')).toBe(POLAR_CHECKOUT_URL)
    expect(container.querySelector('button')).toBeNull()
  })

  it('starts an account checkout in the same tab when signed in with the checkout flag', async () => {
    answer({ status: 'redirect', url: 'https://sandbox.polar.sh/c/1' })
    await render('checkout', true)
    expect(container.querySelector('a')).toBeNull()
    await act(async () => container.querySelector('button')!.click())
    expect(mockFetch).toHaveBeenCalledWith('/api/pro/checkout', { method: 'POST' })
    expect(mockGo).toHaveBeenCalledWith('https://sandbox.polar.sh/c/1')
  })

  it('tells the buyer nothing was charged when checkout cannot start', async () => {
    answer({ status: 'try_later' }, 503)
    await render('checkout', true)
    await act(async () => container.querySelector('button')!.click())
    expect(mockGo).not.toHaveBeenCalled()
    expect(container.textContent).toContain('Nothing was charged')
    expect(container.querySelector('button')?.disabled).toBe(false)
  })

  it('shows the support message for a linked email', async () => {
    answer({ status: 'needs_support' }, 409)
    await render('checkout', true)
    await act(async () => container.querySelector('button')!.click())
    expect(container.textContent).toContain('linked to another Google account')
  })
})
