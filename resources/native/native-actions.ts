import type { FarmProfile } from './openfarm-client'
import { enqueueOfflineMutation, flushOfflineMutations, HttpRejectionError } from './openfarm-client'

/** The server read the request and said no, so sending it again changes nothing. */
export function isRefused(error: unknown): boolean {
  return error instanceof HttpRejectionError && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429
}

/** Say what went wrong: signed out, not allowed, refused, server trouble or no connection. */
export function nativeErrorText(error: unknown, what: string): string {
  if (!(error instanceof HttpRejectionError))
    return `${what}: no connection to the server.`
  if (error.status === 401)
    return `${what}: your sign-in has ended. Sign in again under Settings.`
  if (error.status === 403)
    return `${what}: your role on this holding does not allow it.`
  if (error.status === 429)
    return `${what}: too many requests. Try again in a minute.`
  if (error.status >= 500)
    return `${what}: the server had a problem (HTTP ${error.status}).`
  return `${what}: ${error.message}`
}

/**
 * Send a change, or keep it on this device until there is a connection. A
 * change the server refuses is thrown, never kept.
 */
export async function sendOrQueue(profile: FarmProfile, path: string, body: Record<string, unknown>, send: () => Promise<unknown>): Promise<'sent' | 'queued'> {
  try {
    await send()
    return 'sent'
  }
  catch (error) {
    if (isRefused(error))
      throw error
    enqueueOfflineMutation(path, body, profile)
    return 'queued'
  }
}

/** What to say about changes kept offline that the server then refused. */
export function refusedText(count: number): string {
  return `${count} ${count === 1 ? 'change' : 'changes'} saved offline could not be applied. Check them on the web console.`
}

/** Send what was kept while offline. Returns a sentence when the server refused some of it. */
export async function sendQueued(profile: FarmProfile): Promise<string> {
  const result = await flushOfflineMutations(profile).catch(() => null)
  return result?.dropped ? refusedText(result.dropped) : ''
}

/** Modes that watch the perimeter. Leaving one for a quieter mode takes a second tap. */
const WATCHING_MODES = ['night_armed', 'away_holiday']

export function disarmsPerimeter(from: string | undefined, to: string): boolean {
  return Boolean(from) && WATCHING_MODES.includes(from!) && !WATCHING_MODES.includes(to)
}

export const CONFIRM_WINDOW_MS = 10_000

/**
 * Ask for a second tap before something that cannot be taken back. `show`
 * receives the key waiting for its second tap, or '' once it is confirmed,
 * replaced or timed out.
 */
export function secondTap(show: (key: string) => void, windowMs = CONFIRM_WINDOW_MS): { confirmed: (key: string) => boolean, clear: () => void } {
  let waiting = ''
  let timer: ReturnType<typeof setTimeout> | null = null
  const set = (key: string) => {
    if (timer !== null)
      clearTimeout(timer)
    timer = null
    waiting = key
    show(key)
  }
  return {
    confirmed(key) {
      if (waiting === key) {
        set('')
        return true
      }
      set(key)
      timer = setTimeout(() => set(''), windowMs)
      return false
    },
    clear: () => set(''),
  }
}
