import { log } from '@stacksjs/logging'
import { opsKvSet, opsKvTake } from './sqlite-kv'

/**
 * Where somebody was headed when they had to create an account first. The link
 * that confirms their address may be opened hours later in another browser, so
 * the page is kept here, as long as that link works.
 */
const NS_TARGET = 'auth:sign_up_target'
const KEPT_SECONDS = 24 * 60 * 60

export function rememberSignUpTarget(userId: number, page: string): void {
  if (!page || page.length > 500)
    return
  try {
    opsKvSet(NS_TARGET, String(userId), page, KEPT_SECONDS)
  }
  catch (error) {
    log.warn(`[sign-up] the page a new account came from was not kept: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** The page to go on to, once; '' when there is none. */
export function takeSignUpTarget(userId: number): string {
  try {
    return opsKvTake<string>(NS_TARGET, String(userId)) ?? ''
  }
  catch {
    return ''
  }
}
