import { Auth, authCookieName } from '@stacksjs/auth'

/**
 * Who is signed in, for a server-rendered page or action.
 *
 * Uses `authCookieName()` from `@stacksjs/auth` so cookie reading always stays
 * in lockstep with `authCookie()` and `logoutCookie()`.
 */
export interface SignedInFarmer {
  id: number
  name: string
  email: string
  emailVerified: boolean
}

/**
 * The signed-in farmer, from a request that carries the login cookie.
 *
 * Never falls back to ambient `globalThis.requestContext` when a request object
 * is passed, preventing stale render context from leaking across requests.
 */
export async function userFromRequest(request: { headers?: Headers } | null | undefined): Promise<SignedInFarmer | null> {
  if (!request)
    return currentUser()

  const header = request.headers?.get?.('cookie') ?? ''
  const token = readCookie(header, authCookieName())

  if (!token)
    return null

  return resolve(token)
}

/** Pull one cookie out of a Cookie header safely (last match wins). */
function readCookie(header: string, name: string): string | null {
  let found: string | null = null

  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index === -1)
      continue

    const key = part.slice(0, index).trim()
    if (key !== name)
      continue

    try {
      const value = decodeURIComponent(part.slice(index + 1).trim())
      if (value.length > 0)
        found = value
    }
    catch {
      return null
    }
  }

  return found
}

async function resolve(token: string): Promise<SignedInFarmer | null> {
  try {
    const user = await Auth.getUserFromToken(token)
    if (!user?.id)
      return null

    return {
      id: Number(user.id),
      name: String((user as { name?: unknown }).name ?? ''),
      email: String((user as { email?: unknown }).email ?? ''),
      emailVerified: Boolean((user as { email_verified_at?: unknown }).email_verified_at),
    }
  }
  catch {
    return null
  }
}

export async function currentUser(): Promise<SignedInFarmer | null> {
  const context = (globalThis as { requestContext?: { cookie?: (name: string) => string | null } }).requestContext
  const token = context?.cookie?.(authCookieName())

  if (!token)
    return null

  return resolve(token)
}
