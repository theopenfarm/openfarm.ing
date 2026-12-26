import { createHash } from 'node:crypto'
import { log } from '@stacksjs/logging'
import { seeOther, wantsHtml } from './formResponse'
import { requestSessionToken } from './session'
import { opsKvDelete, opsKvGet, opsKvSet } from './sqlite-kv'

/**
 * Asking again who is at the keyboard, before the few actions an unattended
 * browser must not be able to do: ending holiday mode, releasing a legal hold,
 * exporting evidence or the whole account, compiling a predator dossier and
 * changing the disarm PINs.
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

/** Actions a second-factor code is given to, which can still fail once the code is spent. */
export type CodedAction = 'sign_in' | 'confirm' | 'delete_account' | 'disable_two_factor' | 'recovery_codes'

/** One action on one session. At sign-in there is no session yet, so `token` is that one challenge. */
export interface CodedStep { action: CodedAction, token: string }

const stepKey = (step: CodedStep) => `${step.action}:${keyOf(step.token)}`

/**
 * A second-factor code works once. When the action it was given for then
 * fails, asking for another could cost somebody their last recovery code, so
 * the check stands for a retry of that action, on that session, for five
 * minutes. It does not count as a confirmation for anything else, and a retry
 * does not extend it. Call `releaseCheck` once the action is done.
 */
export function holdCheck(step: CodedStep, userId: number): void {
  opsKvSet(NS_STEP_UP, stepKey(step), userId, STEP_UP_SECONDS)
}

/**
 * Somebody who got in with a recovery code has lost their authenticator, and
 * that code may have been the last. For five minutes they can turn two-factor
 * sign-in off or make new codes without being asked for another one.
 */
export function holdAfterRecovery(token: string, userId: number): void {
  for (const action of ['disable_two_factor', 'recovery_codes', 'delete_account'] as const)
    holdCheck({ action, token }, userId)
}

export function checkStands(step: CodedStep, userId: number): boolean {
  return opsKvGet<number>(NS_STEP_UP, stepKey(step)) === userId
}

/** The action is done, so a failure to clear this is noted, never reported as the action failing. */
export function releaseCheck(step: CodedStep): void {
  try {
    opsKvDelete(NS_STEP_UP, stepKey(step))
  }
  catch (error) {
    log.warn(`[step-up] could not clear a held ${step.action} check: ${error instanceof Error ? error.message : String(error)}`)
  }
}
