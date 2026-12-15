import { renderToStaticMarkup } from 'react-dom/server'
import { useHasProLicense } from '../licenseClient'

const mockAccountPro = jest.fn(() => false)
jest.mock('@/lib/pro/accountClient', () => ({ useAccount: () => ({ pro: mockAccountPro() }) }))
jest.mock('@/utils/gtm', () => ({ pushToDataLayer: jest.fn() }))

function Probe() {
  return <span>{String(useHasProLicense())}</span>
}

describe('useHasProLicense with an account', () => {
  it('is false with no license and no Pro account', () => {
    mockAccountPro.mockReturnValue(false)
    expect(renderToStaticMarkup(<Probe />)).toBe('<span>false</span>')
  })

  it('is true when the account has Pro, with no stored license', () => {
    mockAccountPro.mockReturnValue(true)
    expect(renderToStaticMarkup(<Probe />)).toBe('<span>true</span>')
  })
})
