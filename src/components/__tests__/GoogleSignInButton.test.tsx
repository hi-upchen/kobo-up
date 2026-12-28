/**
 * @jest-environment jsdom
 */
import { act } from 'react-dom/test-utils'
import { createRoot, type Root } from 'react-dom/client'
import { GoogleSignInButton } from '@/components/GoogleSignInButton'
import { invalidateGoogleInitialization } from '@/lib/auth/googleIdentityClient'

const mockSignIn = jest.fn()
let nonceCount = 0
jest.mock('@/lib/pro/accountClient', () => ({
  fetchNonce: async () => `nonce-${++nonceCount}`,
  signInWithCredential: (...args: unknown[]) => mockSignIn(...args),
}))

describe('GoogleSignInButton', () => {
  let container: HTMLDivElement
  let root: Root
  const initialize = jest.fn()
  const renderButton = jest.fn()
  const clientEnv = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID

  const flush = () => act(async () => { await Promise.resolve() })
  const mount = async () => {
    await act(async () => {
      root.render(<GoogleSignInButton />)
    })
    await flush()
  }
  /** What Google does when the user picks an account: it calls the latest callback. */
  const pickAccount = async (credential = 'cred') => {
    const config = initialize.mock.calls[initialize.mock.calls.length - 1][0]
    await act(async () => {
      config.callback({ credential })
    })
    await flush()
  }

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID = 'client'
    nonceCount = 0
    initialize.mockClear()
    renderButton.mockClear()
    mockSignIn.mockReset()
    invalidateGoogleInitialization()
    ;(window as unknown as { google: unknown }).google = { accounts: { id: { initialize, renderButton } } }
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID = clientEnv
  })

  it('renews the nonce every 8 minutes while mounted and stops after unmount', async () => {
    jest.useFakeTimers()
    try {
      await mount()
      expect(initialize).toHaveBeenCalledTimes(1)
      await act(async () => {
        jest.advanceTimersByTime(8 * 60 * 1000)
      })
      await flush()
      expect(initialize).toHaveBeenCalledTimes(2)
      expect(initialize.mock.calls[1][0].nonce).toBe('nonce-2')
      act(() => root.unmount())
      await act(async () => {
        jest.advanceTimersByTime(30 * 60 * 1000)
      })
      expect(initialize).toHaveBeenCalledTimes(2)
      root = createRoot(container)
    } finally {
      jest.useRealTimers()
    }
  })

  it('draws the button with a nonce', async () => {
    await mount()
    expect(initialize).toHaveBeenCalledWith(expect.objectContaining({ nonce: 'nonce-1' }))
    expect(renderButton).toHaveBeenCalledTimes(1)
  })

  it('gets a fresh nonce for a second sign-in on the same page (sign in, sign out, sign in)', async () => {
    mockSignIn.mockResolvedValue({ ok: true })
    await mount()
    await pickAccount()
    expect(mockSignIn).toHaveBeenCalledWith('cred')
    // Sign-out shows the button again without a page reload.
    act(() => root.unmount())
    root = createRoot(container)
    await mount()
    expect(initialize).toHaveBeenCalledTimes(2)
    expect(initialize.mock.calls[1][0].nonce).toBe('nonce-2')
  })

  it('on a nonce mismatch renews the nonce, redraws the button and asks the user to press it again', async () => {
    mockSignIn.mockResolvedValueOnce({ ok: false, error: 'nonce_mismatch' }).mockResolvedValueOnce({ ok: true })
    await mount()
    await pickAccount('first')
    expect(container.textContent).toContain('press the button again')
    expect(initialize).toHaveBeenCalledTimes(2)
    expect(initialize.mock.calls[1][0].nonce).toBe('nonce-2')
    expect(renderButton).toHaveBeenCalledTimes(2)

    await pickAccount('second')
    expect(mockSignIn).toHaveBeenLastCalledWith('second')
    expect(container.textContent).not.toContain('press the button again')
  })

  it('treats a missing nonce like a mismatch, and other failures with a plain message', async () => {
    mockSignIn.mockResolvedValueOnce({ ok: false, error: 'nonce_missing' }).mockResolvedValueOnce({ ok: false, error: 'invalid_token' })
    await mount()
    await pickAccount()
    expect(container.textContent).toContain('press the button again')
    await pickAccount()
    expect(container.textContent).toContain('Sign-in failed. Please try again.')
    expect(initialize).toHaveBeenCalledTimes(3)
  })
})
