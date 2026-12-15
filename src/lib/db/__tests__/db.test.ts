describe('db module', () => {
  const original = process.env.DATABASE_URL

  afterEach(() => {
    if (original === undefined) delete process.env.DATABASE_URL
    else process.env.DATABASE_URL = original
    jest.resetModules()
  })

  it('imports without DATABASE_URL and without connecting', async () => {
    delete process.env.DATABASE_URL
    await expect(import('../index')).resolves.toHaveProperty('sql')
  })

  it('throws a clear error when used without DATABASE_URL', async () => {
    delete process.env.DATABASE_URL
    const { sql } = await import('../index')
    expect(() => sql`select 1`).toThrow('DATABASE_URL is not set')
    expect(() => sql.end()).toThrow('DATABASE_URL is not set')
  })

  it('does not throw for incidental property probes', async () => {
    delete process.env.DATABASE_URL
    const { sql } = await import('../index')
    const probe = sql as unknown as Record<string | symbol, unknown>
    expect(probe.then).toBeUndefined()
    expect(probe[Symbol.toPrimitive]).toBeUndefined()
    expect(probe[Symbol.for('nodejs.util.inspect.custom')]).toBeUndefined()
  })
})
