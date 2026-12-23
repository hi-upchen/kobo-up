/**
 * @jest-environment jsdom
 */
import { act } from 'react-dom/test-utils'
import { createRoot, type Root } from 'react-dom/client'
import { ProThanks, POLL_INTERVAL_MS, POLL_LIMIT_MS } from '@/components/ProThanks'

jest.mock('@/components/AccountStatusPanel', () => ({ AccountStatusPanel: () => <div>ACCOUNT-PANEL</div> }))
const mockAccount = jest.fn()
const mockRefresh = jest.fn().mockResolvedValue(undefined)
jest.mock('@/lib/pro/accountClient', () => ({
  useAccount: () => mockAccount(),
  refreshAccount: (...args: unknown[]) => mockRefresh(...args),
}))

const view = (o: Record<string, unknown>) => ({ loaded: true, signedIn: true, status: 'not_pro', pro: false, maskedEmail: 'r•••@x.com', ...o })

describe('ProThanks', () => {
  let container: HTMLDivElement
  let root: Root
  const render = async () => act(async () => root.render(<ProThanks />))

  beforeEach(() => {
    jest.useFakeTimers()
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    mockRefresh.mockClear()
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    jest.useRealTimers()
  })

  it('shows the confirming screen and asks again every 2 seconds with a fresh read', async () => {
    mockAccount.mockReturnValue(view({}))
    await render()
    expect(container.textContent).toContain('Confirming your purchase')
    await act(async () => jest.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3))
    expect(mockRefresh).toHaveBeenCalledTimes(3)
    expect(mockRefresh).toHaveBeenCalledWith({ fresh: true })
  })

  it('skips a tick while the previous request is still running', async () => {
    mockAccount.mockReturnValue(view({}))
    let finish: () => void = () => {}
    mockRefresh.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)))
    await render()
    await act(async () => jest.advanceTimersByTime(POLL_INTERVAL_MS * 3))
    expect(mockRefresh).toHaveBeenCalledTimes(1)
    mockRefresh.mockResolvedValue(undefined)
    await act(async () => finish())
    await act(async () => jest.advanceTimersByTime(POLL_INTERVAL_MS))
    expect(mockRefresh).toHaveBeenCalledTimes(2)
  })

  it('shows the success screen and stops asking once Pro appears', async () => {
    mockAccount.mockReturnValue(view({}))
    await render()
    mockAccount.mockReturnValue(view({ status: 'pro', pro: true }))
    await render()
    expect(container.textContent).toContain('Pro is active on this account.')
    mockRefresh.mockClear()
    await act(async () => jest.advanceTimersByTime(POLL_LIMIT_MS))
    expect(mockRefresh).not.toHaveBeenCalled()
  })

  it('gives up after 30 seconds and says the payment went through', async () => {
    mockAccount.mockReturnValue(view({}))
    await render()
    await act(async () => jest.advanceTimersByTime(POLL_LIMIT_MS + POLL_INTERVAL_MS))
    expect(container.textContent).toContain('Still confirming')
    expect(container.textContent).toContain('Your payment went through')
    const calls = mockRefresh.mock.calls.length
    await act(async () => jest.advanceTimersByTime(POLL_LIMIT_MS))
    expect(mockRefresh).toHaveBeenCalledTimes(calls)
  })

  it('asks a signed-out visitor to sign in and does not poll', async () => {
    mockAccount.mockReturnValue(view({ signedIn: false, status: null }))
    await render()
    expect(container.textContent).toContain('ACCOUNT-PANEL')
    await act(async () => jest.advanceTimersByTime(POLL_LIMIT_MS))
    expect(mockRefresh).not.toHaveBeenCalled()
  })

  it('shows the support message instead of waiting when the email is linked elsewhere', async () => {
    mockAccount.mockReturnValue(view({ status: 'needs_support' }))
    await render()
    expect(container.textContent).toContain('ACCOUNT-PANEL')
    await act(async () => jest.advanceTimersByTime(POLL_LIMIT_MS))
    expect(mockRefresh).not.toHaveBeenCalled()
  })
})
