import { readProAccountsMode } from '../accountsFlag'

describe('readProAccountsMode', () => {
  it('defaults to off', () => {
    expect(readProAccountsMode(undefined)).toBe('off')
    expect(readProAccountsMode('')).toBe('off')
  })

  it('accepts signin and checkout, ignoring case and spaces', () => {
    expect(readProAccountsMode('signin')).toBe('signin')
    expect(readProAccountsMode(' Checkout ')).toBe('checkout')
  })

  it('treats unknown values as off', () => {
    expect(readProAccountsMode('on')).toBe('off')
    expect(readProAccountsMode('true')).toBe('off')
  })
})
