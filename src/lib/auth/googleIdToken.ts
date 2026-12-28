import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose'
import { timingSafeEqual } from 'crypto'

const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs'
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com']

export interface GoogleIdentity {
  sub: string
  email: string
}

export interface VerifyGoogleIdTokenOptions {
  /** The OAuth client ID the token must be issued for. */
  clientId: string
  /** The nonce the server handed out. The token must carry the same one. */
  expectedNonce: string
  /** Where the signing keys come from. Tests pass a local key. Default is Google's key set. */
  getKey?: JWTVerifyGetKey
}

export type GoogleTokenErrorCode = 'invalid_token' | 'nonce_mismatch'

export class GoogleTokenError extends Error {
  constructor(
    message: string,
    /** "nonce_mismatch" lets the caller ask the user to try again. Everything else is "invalid_token". */
    public readonly code: GoogleTokenErrorCode = 'invalid_token',
  ) {
    super(message)
    this.name = 'GoogleTokenError'
  }
}

let googleKeys: JWTVerifyGetKey | undefined

// Creates the remote key set on first use, so importing this module does no work.
function defaultGetKey(): JWTVerifyGetKey {
  googleKeys ??= createRemoteJWKSet(new URL(GOOGLE_JWKS_URL))
  return googleKeys
}

function sameString(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

/**
 * Verifies a Google ID token and returns the stable account ID and verified email.
 * It checks the signature, issuer, audience, expiry, email_verified and nonce.
 *
 * Only RS256 is accepted. Accepting other algorithms would let an attacker
 * sign a token with a key they choose. Error messages never include the token.
 */
export async function verifyGoogleIdToken(
  idToken: string,
  { clientId, expectedNonce, getKey = defaultGetKey() }: VerifyGoogleIdTokenOptions,
): Promise<GoogleIdentity> {
  if (!clientId) throw new GoogleTokenError('Google client ID is not configured')
  if (!expectedNonce) throw new GoogleTokenError('Nonce is missing')

  let payload
  try {
    ;({ payload } = await jwtVerify(idToken, getKey, {
      algorithms: ['RS256'],
      issuer: GOOGLE_ISSUERS,
      audience: clientId,
      // Allows a few seconds of clock difference between Google and this server.
      clockTolerance: 5,
    }))
  } catch (err) {
    const reason = (err as { code?: string }).code ?? 'unknown'
    throw new GoogleTokenError(`Token rejected: ${reason}`)
  }

  if (payload.email_verified !== true) throw new GoogleTokenError('Email is not verified')
  if (typeof payload.nonce !== 'string' || !sameString(payload.nonce, expectedNonce)) {
    throw new GoogleTokenError('Nonce does not match', 'nonce_mismatch')
  }
  if (typeof payload.sub !== 'string' || !payload.sub) throw new GoogleTokenError('Subject is missing')
  if (typeof payload.email !== 'string' || !payload.email) throw new GoogleTokenError('Email is missing')

  return { sub: payload.sub, email: payload.email }
}
