/** Signing in and out, renewing a session, and the one way every request to a farm is sent. */

import { currentToken, FarmProfile, keepRefreshToken, keepToken, loadProfiles, parseFarmUrl, refreshTokenOf, saveFarmProfile, secureStorage, tokensInTransit, updateStoredProfile } from './profiles'

const renewals = new Map<string, Promise<string>>()

/** A new token for a sign-in whose token ran out, or '' when it has really ended. */
async function renewSession(profile: FarmProfile, refused: string): Promise<string> {
  const latest = currentToken(profile)
  if (latest && latest !== refused)
    return latest
  const running = renewals.get(profile.id)
  if (running)
    return await running
  const renewal = (async () => {
    const refreshToken = refreshTokenOf(profile.id)
    if (!refreshToken)
      return ''
    const res = await fetchWithTimeout(`${parseFarmUrl(profile.url)}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({ refresh_token: refreshToken }),
    })
    const body = await res.json().catch(() => ({})) as { token?: string, refresh_token?: string }
    if (res.ok && body.token) {
      const { token } = body
      // A holding being removed is no longer stored, and nothing of it may be stored again.
      if (loadProfiles().profiles.some(p => p.id === profile.id)) {
        keepRefreshToken(profile.id, body.refresh_token ?? '')
        if (secureStorage())
          tokensInTransit.set(profile.id, token)
        updateStoredProfile(profile.id, stored => ({ ...stored, token }))
        await keepToken(profile.id, token)
      }
      return token
    }
    if (res.status !== 401)
      throw new HttpRejectionError(res.status, 'The sign-in could not be renewed just now.')
    // Another window may have used it a moment before this one.
    const other = currentToken(profile)
    if (other && other !== refused)
      return other
    keepRefreshToken(profile.id, '')
    return ''
  })()
  renewals.set(profile.id, renewal)
  try {
    return await renewal
  }
  finally {
    renewals.delete(profile.id)
  }
}

/**
 * One request to the profile's server with its sign-in. A token that ran out
 * is renewed once and the request sent again.
 */
export async function farmFetch(profile: FarmProfile, path: string, init: { method?: string, body?: unknown, headers?: Record<string, string>, signal?: AbortSignal } = {}): Promise<Response> {
  const origin = parseFarmUrl(profile.url)
  const { body, headers, ...rest } = init
  const send = (token: string) => fetchWithTimeout(`${origin}${path}`, {
    ...rest,
    headers: {
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const token = currentToken(profile)
  const res = await send(token)
  if (res.status !== 401 || !token)
    return res
  const renewed = await renewSession(profile, token)
  return renewed ? await send(renewed) : res
}

export class HttpRejectionError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'HttpRejectionError'
    this.status = status
  }
}

/** The apps need a signed-in person. An API key is for machines, and the apps' own pages refuse it. */
export function signInEndedText(profile: FarmProfile): string {
  return profile.token.startsWith('of_live_')
    ? 'An API key does not open the apps. Sign in with your email and password under Settings.'
    : 'Your sign-in has ended. Sign in again under Settings.'
}

const NATIVE_FETCH_TIMEOUT_MS = 15_000

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = NATIVE_FETCH_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const external = init.signal
  const onExternalAbort = () => controller.abort()
  if (external) {
    if (external.aborted)
      controller.abort()
    else
      external.addEventListener('abort', onExternalAbort, { once: true })
  }
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  }
  finally {
    clearTimeout(timer)
    if (external)
      external.removeEventListener('abort', onExternalAbort)
  }
}

/** A password the server accepted for an account that also needs a code. */
export interface SecondFactorChallenge {
  url: string
  token: string
  email: string
  name?: string
}

export type SignInResult = { profile: FarmProfile, message: string } | { challenge: SecondFactorChallenge }

interface SessionReply { token?: string, refresh_token?: string, message?: string, requires_two_factor?: boolean, challenge_token?: string, password_change_required?: boolean }

async function postSignIn(url: string, path: string, body: Record<string, string>): Promise<{ res: Response, reply: SessionReply }> {
  const res = await fetchWithTimeout(`${url}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => {
    throw new Error(`Could not reach ${url}. Check the server address and your connection.`)
  })
  return { res, reply: await res.json().catch(() => ({})) as SessionReply }
}

function keepSession(url: string, email: string, reply: SessionReply, name?: string): { profile: FarmProfile, message: string } {
  if (reply.password_change_required)
    throw new Error(`Your password was chosen for you. Sign in at ${url} to choose your own, then sign in here with it.`)
  const profile = saveFarmProfile({
    url,
    token: reply.token!,
    refreshToken: reply.refresh_token,
    farm: email,
    name: name?.trim() || email.split('@')[0] || 'My Farm',
  })
  return { profile, message: `Signed in to ${profile.name}.` }
}

/** Sign in with a password. An account with a second factor comes back as a challenge to answer. */
export async function signInToOpenFarming(
  hostUrl: string,
  email: string,
  password: string,
  displayName?: string,
): Promise<SignInResult> {
  const url = parseFarmUrl(hostUrl)
  const address = email.trim().toLowerCase()
  const { res, reply } = await postSignIn(url, '/api/auth/sign-in', { email: address, password })
  if (reply.requires_two_factor && reply.challenge_token)
    return { challenge: { url, token: reply.challenge_token, email: address, name: displayName } }
  if (!res.ok || !reply.token)
    throw new HttpRejectionError(res.status, reply.message || 'Sign-in failed. Check your email, password and server address.')
  return keepSession(url, address, reply, displayName)
}

/** Finish a sign-in with a code from the authenticator app, or a recovery code. */
export async function answerSecondFactor(challenge: SecondFactorChallenge, code: string): Promise<{ profile: FarmProfile, message: string }> {
  const { res, reply } = await postSignIn(challenge.url, '/api/auth/two-factor', { challenge_token: challenge.token, code: code.trim() })
  if (!res.ok || !reply.token)
    throw new HttpRejectionError(res.status, reply.message || 'The code was not accepted.')
  return keepSession(challenge.url, challenge.email, reply, challenge.name)
}

const CONFLICT_TRIES = 3

const CONFLICT_WAIT_MS = 250

/**
 * Send a request that a passing conflict must not lose. The server answers
 * 409 both when a drive changed state at that very moment and when the step
 * can never apply, so ask again: after a passing change the next answer
 * stands, and a final refusal is simply refused again. `send` gets the number
 * of the try, because a repeated idempotency key replays the first answer.
 */
export async function sendThroughConflict(send: (attempt: number) => Promise<Response>): Promise<Response> {
  let res = await send(0)
  for (let attempt = 1; res.status === 409 && attempt < CONFLICT_TRIES; attempt++) {
    await new Promise(resolve => setTimeout(resolve, CONFLICT_WAIT_MS))
    res = await send(attempt)
  }
  return res
}
