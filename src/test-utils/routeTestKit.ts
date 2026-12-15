import { NextRequest } from 'next/server'

export const SECRET = 's'.repeat(40)
export const HOST = 'kobo.test'

export function request(
  path: string,
  { method = 'GET', origin = `https://${HOST}`, host = HOST, cookies = {}, body }: {
    method?: string
    origin?: string | null
    host?: string
    cookies?: Record<string, string>
    body?: unknown
  } = {},
): NextRequest {
  const headers: Record<string, string> = { host }
  if (origin) headers.origin = origin
  const cookie = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ')
  if (cookie) headers.cookie = cookie
  return new NextRequest(`https://${HOST}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  })
}

export function setFlag(value: string | undefined) {
  if (value === undefined) delete process.env.NEXT_PUBLIC_PRO_ACCOUNTS
  else process.env.NEXT_PUBLIC_PRO_ACCOUNTS = value
}

/** Reads the Set-Cookie header of one cookie from a response. */
export function setCookieOf(response: Response, name: string): string | undefined {
  return response.headers.getSetCookie().find((c) => c.startsWith(`${name}=`))
}
