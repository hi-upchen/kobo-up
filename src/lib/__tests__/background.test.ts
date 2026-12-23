jest.mock('@vercel/functions', () => ({ waitUntil: jest.fn() }))
import { waitUntil } from '@vercel/functions'
import { runInBackground } from '../background'

describe('runInBackground', () => {
  beforeEach(() => jest.mocked(waitUntil).mockReset())

  it('hands the work to waitUntil', async () => {
    runInBackground(Promise.resolve('done'))
    expect(waitUntil).toHaveBeenCalledTimes(1)
    await expect(jest.mocked(waitUntil).mock.calls[0][0]).resolves.toBe('done')
  })

  it('swallows a rejected promise', async () => {
    runInBackground(Promise.reject(new Error('telegram down')))
    await expect(jest.mocked(waitUntil).mock.calls[0][0]).resolves.toBeUndefined()
  })

  it('does not throw when there is no request context', () => {
    jest.mocked(waitUntil).mockImplementation(() => {
      throw new Error('no context')
    })
    expect(() => runInBackground(Promise.resolve())).not.toThrow()
  })
})
