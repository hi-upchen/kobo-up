import { exportJWK, generateKeyPair, SignJWT, type JWTPayload } from 'jose'
import { GoogleTokenError, verifyGoogleIdToken } from '../googleIdToken'

const CLIENT_ID = 'client-123.apps.googleusercontent.com'
const NONCE = 'nonce-abc'
const ISSUER = 'https://accounts.google.com'

let keys: Awaited<ReturnType<typeof generateKeyPair>>
let otherKeys: Awaited<ReturnType<typeof generateKeyPair>>

beforeAll(async () => {
  keys = await generateKeyPair('RS256')
  otherKeys = await generateKeyPair('RS256')
})

interface Overrides {
  claims?: JWTPayload
  issuer?: string
  audience?: string
  expiresIn?: string | number
  privateKey?: CryptoKey
  alg?: string
}

async function makeToken(o: Overrides = {}) {
  return new SignJWT({ email: 'a@example.com', email_verified: true, nonce: NONCE, ...o.claims })
    .setProtectedHeader({ alg: o.alg ?? 'RS256' })
    .setSubject('sub-1')
    .setIssuer(o.issuer ?? ISSUER)
    .setAudience(o.audience ?? CLIENT_ID)
    .setIssuedAt()
    .setExpirationTime(o.expiresIn ?? '5m')
    .sign(o.privateKey ?? keys.privateKey)
}

const getKey = async () => keys.publicKey
const verify = (token: string, expectedNonce = NONCE) =>
  verifyGoogleIdToken(token, { clientId: CLIENT_ID, expectedNonce, getKey })

describe('verifyGoogleIdToken', () => {
  it('returns the sub and email for a valid token', async () => {
    await expect(verify(await makeToken())).resolves.toEqual({ sub: 'sub-1', email: 'a@example.com' })
  })

  it('accepts the bare accounts.google.com issuer', async () => {
    await expect(verify(await makeToken({ issuer: 'accounts.google.com' }))).resolves.toBeTruthy()
  })

  it('rejects an expired token', async () => {
    const token = await makeToken({ expiresIn: Math.floor(Date.now() / 1000) - 60 })
    await expect(verify(token)).rejects.toThrow(GoogleTokenError)
  })

  it('allows a few seconds of clock drift but not a minute', async () => {
    const now = Math.floor(Date.now() / 1000)
    await expect(verify(await makeToken({ expiresIn: now - 2 }))).resolves.toBeTruthy()
    await expect(verify(await makeToken({ expiresIn: now - 60 }))).rejects.toThrow(GoogleTokenError)
  })

  it('rejects an unsigned token with alg none', async () => {
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
    const unsigned = `${b64({ alg: 'none' })}.${b64({
      sub: 'sub-1', iss: ISSUER, aud: CLIENT_ID, email: 'a@example.com', email_verified: true, nonce: NONCE,
      exp: Math.floor(Date.now() / 1000) + 300,
    })}.`
    await expect(verify(unsigned)).rejects.toThrow(GoogleTokenError)
  })

  it('rejects the wrong audience', async () => {
    await expect(verify(await makeToken({ audience: 'someone-else' }))).rejects.toThrow(GoogleTokenError)
  })

  it('rejects the wrong issuer', async () => {
    await expect(verify(await makeToken({ issuer: 'https://evil.example.com' }))).rejects.toThrow(GoogleTokenError)
  })

  it('rejects an unverified email', async () => {
    await expect(verify(await makeToken({ claims: { email_verified: false } }))).rejects.toThrow('Email is not verified')
  })

  it('rejects a string "true" for email_verified', async () => {
    await expect(verify(await makeToken({ claims: { email_verified: 'true' } }))).rejects.toThrow('Email is not verified')
  })

  it('rejects a nonce mismatch and a missing nonce', async () => {
    await expect(verify(await makeToken(), 'other')).rejects.toThrow('Nonce does not match')
    await expect(verify(await makeToken({ claims: { nonce: undefined } }))).rejects.toThrow('Nonce does not match')
  })

  it('rejects an empty expected nonce', async () => {
    await expect(verify(await makeToken(), '')).rejects.toThrow('Nonce is missing')
  })

  it('rejects a token signed with another key', async () => {
    await expect(verify(await makeToken({ privateKey: otherKeys.privateKey }))).rejects.toThrow(GoogleTokenError)
  })

  it('rejects algorithms other than RS256', async () => {
    const jwk = await exportJWK(keys.publicKey)
    // An HS256 token that uses the public key material as the HMAC secret.
    const forged = await new SignJWT({ email: 'a@example.com', email_verified: true, nonce: NONCE })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('sub-1')
      .setIssuer(ISSUER)
      .setAudience(CLIENT_ID)
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode(String(jwk.n)))
    await expect(verify(forged)).rejects.toThrow(GoogleTokenError)
  })

  it('rejects garbage and does not echo the token in the error', async () => {
    const error = await verify('not.a.jwt-secret-value').catch((e) => e)
    expect(error).toBeInstanceOf(GoogleTokenError)
    expect(error.message).not.toContain('jwt-secret-value')
  })

  it('rejects an unset client ID', async () => {
    await expect(
      verifyGoogleIdToken(await makeToken(), { clientId: '', expectedNonce: NONCE, getKey }),
    ).rejects.toThrow('not configured')
  })
})
