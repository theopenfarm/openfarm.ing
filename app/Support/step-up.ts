import { createHash } from 'node:crypto'
import { seeOther, wantsHtml } from './formResponse'
import { requestSessionToken } from './session'
import { opsKvGet, opsKvSet } from './sqlite-kv'

/**
 * Asking again who is at the keyboard, before the few actions an unattended
 * browser must not be able to do: ending holiday mode, releasing a legal hold,
 * exporting evidence and changing the disarm PINs.
 *
 * What counts is a password or second-factor check on this very session within
 * the last five minutes: at sign-in, or at `POST /api/auth/confirm` since. A
 * session that was only refreshed does not count. The emergency halt and
 * arming never ask.
 */
const NS_STEP_UP = 'auth:step_up'
export const STEP_UP_SECONDS = 300

const keyOf = (token: string) => createHash('sha256').update(token).digest('hex')

/**
 * Note that the holder of this session just proved who they are. Call it
 * outside a database transaction: the operational store may share its file.
 */
export function noteCredentialCheck(token: string, userId: number): void {
  opsKvSet(NS_STEP_UP, keyOf(token), userId, STEP_UP_SECONDS)
}

export function recentlyConfirmed(request: { headers?: Headers }, userId: number): boolean {
  const token = requestSessionToken(request)
  return token !== null && opsKvGet<number>(NS_STEP_UP, keyOf(token)) === userId
}

/**
 * Null when the person may go on. Otherwise the answer to send: a form goes to
 * the page that asks for the password or code and comes back to `page`, any
 * other client gets a 403 that names the endpoint.
 */
export function requireRecentConfirmation(request: unknown, userId: number, page: string, headers: HeadersInit): Response | null {
  if (recentlyConfirmed(request as { headers?: Headers }, userId))
    return null
  if (wantsHtml(request))
    return seeOther(`/account/confirm?next=${encodeURIComponent(page)}`, request)
  return Response.json({
    ok: false,
    code: 'step_up_required',
    message: 'Confirm your password or authenticator code first: POST /api/auth/confirm, then send this again within five minutes.',
  }, { status: 403, headers })
}
