import { renderToStaticMarkup } from 'react-dom/server'
import ThanksPage from '../page'

jest.mock('@/components/ProThanks', () => ({ ProThanks: () => <div>THANKS-BODY</div> }))
jest.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND')
  },
}))

afterEach(() => {
  delete process.env.NEXT_PUBLIC_PRO_ACCOUNTS
})

describe('/pro/thanks', () => {
  it.each([undefined, 'off', 'signin'])('is not found when the flag is %s', (flag) => {
    if (flag) process.env.NEXT_PUBLIC_PRO_ACCOUNTS = flag
    expect(() => renderToStaticMarkup(<ThanksPage />)).toThrow('NEXT_NOT_FOUND')
  })

  it('renders when the flag is checkout', () => {
    process.env.NEXT_PUBLIC_PRO_ACCOUNTS = 'checkout'
    expect(renderToStaticMarkup(<ThanksPage />)).toContain('THANKS-BODY')
  })
})
