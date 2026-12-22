import type { BriefingReadings, FarmProfile, HerdingMoveItem, NativeFleetSummary } from './openfarm-client'
import { activeProfile, checkHerdingMove, enqueueOfflineMutation, fetchFarmFleetSummary, flushOfflineMutations, HttpRejectionError, isSampleProfile, profileFarmBody } from './openfarm-client'

/** The server read the request and said no, so sending it again changes nothing. */
export function isRefused(error: unknown): boolean {
  return error instanceof HttpRejectionError && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429
}

/** Say what went wrong: signed out, not allowed, refused, server trouble or no connection. */
export function nativeErrorText(error: unknown, what: string): string {
  if (!(error instanceof HttpRejectionError))
    return `${what}: no connection to the server.`
  if (error.status === 401)
    return isSampleProfile(activeProfile()) ? `${what}: sign in under Settings first.` : `${what}: your sign-in has ended. Sign in again under Settings.`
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
    enqueueOfflineMutation(path, { ...body, ...profileFarmBody(profile) }, profile)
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

/** A mode that is not known might be a watching one, so leaving it asks too. */
export function disarmsPerimeter(from: string | undefined, to: string): boolean {
  return (!from || WATCHING_MODES.includes(from)) && !WATCHING_MODES.includes(to)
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

/** What a screen shows belongs to one sign-in and one holding. */
const holdingKey = (profile: FarmProfile): string => `${profile.id} ${profile.farmId ?? ''} ${isSampleProfile(profile) ? 'sample' : 'live'}`

export interface HoldingLoad {
  profile: FarmProfile
  /** False once a later load has started: its answer counts, and this one is dropped. */
  current: () => boolean
  failed: () => void
}

/**
 * Loads for whichever holding is open. When that is another one than last
 * time, `clear` runs first, so rows of the old holding never stay on screen.
 */
export function holdingLoader(clear: () => void): { begin: () => HoldingLoad, outdated: () => boolean } {
  let shown = holdingKey(activeProfile())
  let latest = 0
  let failed = false
  return {
    begin() {
      const profile = activeProfile()
      if (holdingKey(profile) !== shown) {
        shown = holdingKey(profile)
        clear()
      }
      failed = false
      const mine = ++latest
      const current = () => mine === latest
      return {
        profile,
        current,
        failed: () => {
          failed = current() || failed
        },
      }
    },
    outdated: () => failed || holdingKey(activeProfile()) !== shown,
  }
}

/**
 * Run `reload` when a tab comes back into view. Tabs stay mounted, so a
 * holding switched on another tab would otherwise leave the old rows here.
 */
export function onScreenShown(reload: () => void): () => void {
  const stop = (globalThis as Record<string, any>).craft?.navigation?.onAppear?.(reload)
  return typeof stop === 'function' ? stop : () => {}
}

/** Long enough to read the welfare notes before the second tap. */
export const HERDING_CONFIRM_MS = 30_000

/** What to read before authorising or starting a drive. */
export async function herdingNotes(profile: FarmProfile, move: HerdingMoveItem): Promise<string> {
  const check = await checkHerdingMove(profile, move).catch(() => null)
  if (!check)
    return 'The conditions could not be checked now. The server checks them again before it accepts.'
  const lines = [
    check.blockReasons.length > 0 ? `The server would refuse this now: ${check.blockReasons.join(' ')}` : '',
    check.warnings.length > 0 ? `Take note: ${check.warnings.join(' ')}` : '',
  ].filter(Boolean)
  return lines.join(' ') || 'No welfare notes for the conditions now.'
}

/** What the server said when it accepted a step of a drive. */
export function herdingDoneText(move: HerdingMoveItem, action: string, warnings: string[]): string {
  const done = ({ authorise: 'authorised', start: 'started', abort: 'aborted' } as Record<string, string>)[action] ?? action
  return `Move #${move.id} ${done}.${warnings.length > 0 ? ` Take note: ${warnings.join(' ')}` : ''}`
}

/** The aircraft that may fly now. Empty when the list could not be loaded, and then the serial is typed. */
export async function aircraftToFly(profile: FarmProfile): Promise<NativeFleetSummary['assets']> {
  const summary = await fetchFarmFleetSummary(profile).catch(() => null)
  return (summary?.assets ?? []).filter(asset => asset.dispatchPermitted && asset.serial)
}

/** "Last checked 06:42", or that it never was. */
export function lastCheckedText(clock: string): string {
  return clock ? `Last checked ${clock}.` : 'Not checked yet.'
}

export function clockNow(): string {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

/** The weather a spray decision needs, as the briefing asks for it. */
export const BRIEFING_INPUTS = [
  { key: 'ambientTempC', label: 'Temperature (°C)' },
  { key: 'relativeHumidityPct', label: 'Humidity (%)' },
  { key: 'windSpeedMs', label: 'Wind (m/s)' },
  { key: 'gustSpeedMs', label: 'Gusts (m/s)' },
  { key: 'rainMmH', label: 'Rain (mm/h)' },
  { key: 'visibilityM', label: 'Visibility (m)' },
  { key: 'dewPointC', label: 'Dew point (°C)' },
] as const

/** Read the typed weather. Blank fields are left out; one that is not a number is named. */
export function readBriefingInputs(typed: Record<string, string>, inversion: boolean | null): { ok: true, readings: BriefingReadings } | { ok: false, message: string } {
  const readings: BriefingReadings = inversion === null ? {} : { inversionPresent: inversion }
  for (const { key, label } of BRIEFING_INPUTS) {
    const text = (typed[key] ?? '').trim().replace(',', '.')
    if (!text)
      continue
    const value = Number(text)
    if (!Number.isFinite(value))
      return { ok: false, message: `${label} is not a number.` }
    readings[key] = value
  }
  return { ok: true, readings }
}
