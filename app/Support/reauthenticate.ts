import {
  confirmUserPassword,
  getTwoFactorState,
  verifyTwoFactorLoginCode,
  verifyTwoFactorRecoveryCode,
} from '@stacksjs/auth'
import { log } from '@stacksjs/logging'
import { lockedForSeconds } from './auth-throttle'
import type { CodedStep } from './step-up'
import { checkStands, holdCheck } from './step-up'

/**
 * Checking that it is the account holder at the keyboard, for actions a
 * signed-in browser alone must not be able to do.
 *
 * A lockout is its own answer: the right password during one is not wrong, it
 * is not looked at, and the person is told to wait.
 */
export type CredentialCheck
  = | { ok: true }
    | { ok: false, reason: 'missing' | 'wrong' }
    | { ok: false, reason: 'locked', retryAfter: number }

/** An authenticator code, or one of the recovery codes shown when two-factor sign-in was turned on. */
const AUTHENTICATOR_CODE = /^\d{6,8}$/
const RECOVERY_CODE = /^[0-9a-f]{8}(?:-?[0-9a-f]{8}){3}$/i

export function readSecondFactorCode(request: { get: (key: string) => unknown }): string {
  return String(request.get('code') ?? '').replace(/\s+/g, '')
}

export function isSecondFactorCode(code: string): boolean {
  return AUTHENTICATOR_CODE.test(code) || RECOVERY_CODE.test(code)
}

export function isRecoveryCode(code: string): boolean {
  return RECOVERY_CODE.test(code)
}

async function check(lockKey: string, verify: () => Promise<boolean>): Promise<CredentialCheck> {
  const locked = async (): Promise<CredentialCheck | null> => {
    const retryAfter = await lockedForSeconds(lockKey)
    return retryAfter > 0 ? { ok: false, reason: 'locked', retryAfter } : null
  }
  const before = await locked()
  if (before)
    return before
  if (await verify())
    return { ok: true }
  // The attempt that used up the last try says so, rather than inviting another.
  return await locked() ?? { ok: false, reason: 'wrong' }
}

/** The account's current password. Throws when it cannot be checked. */
export async function checkPassword(userId: number, password: string): Promise<CredentialCheck> {
  if (!password)
    return { ok: false, reason: 'missing' }
  return check(`confirm-password:${userId}`, () => confirmUserPassword(userId, password))
}

/**
 * A current authenticator code (each works once) or an unused recovery code
 * (which it spends). Throws when it cannot be checked. When `step` failed
 * after an accepted code, its retry passes without looking at, or spending,
 * another one.
 */
export async function checkSecondFactor(userId: number, code: string, step: CodedStep): Promise<CredentialCheck> {
  if (checkStands(step, userId))
    return { ok: true }
  if (!isSecondFactorCode(code))
    return { ok: false, reason: 'missing' }
  const result = await check(`2fa:${userId}`, () => AUTHENTICATOR_CODE.test(code)
    ? verifyTwoFactorLoginCode(userId, code)
    : verifyTwoFactorRecoveryCode(userId, code))
  if (result.ok) {
    try {
      holdCheck(step, userId)
    }
    catch (error) {
      // The code was right, so the action goes on; only a retry would need a new one.
      log.warn(`[reauthenticate] could not hold the ${step.action} check: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return result
}

/** The strongest proof the account has: its second factor when two-factor sign-in is on, else its password. */
export async function checkAccountHolder(userId: number, request: { get: (key: string) => unknown }, step: CodedStep): Promise<CredentialCheck> {
  const { enabled } = await getTwoFactorState(userId)
  return enabled
    ? checkSecondFactor(userId, readSecondFactorCode(request), step)
    : checkPassword(userId, String(request.get('password') ?? ''))
}
