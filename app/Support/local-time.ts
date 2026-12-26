import { config } from '@stacksjs/config'

/**
 * Dates and times as a farmer enters them: on the wall clock of the app's
 * zone (`config/app.ts`), which is where the holdings are. A browser's date
 * and datetime-local inputs send no zone, so the server reads them here.
 */

function appZone(): string {
  return config.app?.timezone || 'UTC'
}

/** The zone's offset from UTC, in ms, at `utcMs`. */
function offsetAt(utcMs: number, timeZone: string): number {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(utcMs)).map(part => [part.type, part.value]))
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second))
  return asUtc - Math.floor(utcMs / 1000) * 1000
}

const WALL_TIME = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?$/

/**
 * The UTC instant of a wall-clock date (`2026-06-01`, read as `time` that
 * day, midnight by default) or date and time (`2026-06-01T14:00`) in the
 * app's zone, or null when it is not one. In the hour a clock skips, the
 * time is read with the offset before the change.
 */
export function wallTimeToIso(value: string, time: { hour: number, minute: number, second: number } = { hour: 0, minute: 0, second: 0 }, timeZone = appZone()): string | null {
  const match = WALL_TIME.exec(value.trim())
  if (!match)
    return null
  const [, y, mo, d, h, mi, s] = match
  const fields = [Number(y), Number(mo) - 1, Number(d), h === undefined ? time.hour : Number(h), mi === undefined ? time.minute : Number(mi), s === undefined ? time.second : Number(s)] as const
  const wall = Date.UTC(...fields)
  const check = new Date(wall)
  if (check.getUTCFullYear() !== fields[0] || check.getUTCMonth() !== fields[1] || check.getUTCDate() !== fields[2] || fields[3] > 23 || fields[4] > 59 || fields[5] > 59)
    return null
  // Read the offset at the first guess, then again at the result, so a
  // date on the other side of a daylight-saving change gets its own.
  let utc = wall - offsetAt(wall, timeZone)
  utc = wall - offsetAt(utc, timeZone)
  return new Date(utc).toISOString()
}

/** A time a form or client sent: a datetime-local value is read on the holding's clock, anything else is left for validation. */
export function enteredTime(value: unknown): unknown {
  return typeof value === 'string' ? wallTimeToIso(value) ?? value : value
}

/** The app-zone calendar day of an instant (`YYYY-MM-DD`), for a date input; empty when it is not one. */
export function isoToWallDay(value: string | null | undefined, timeZone = appZone()): string {
  const ms = Date.parse(String(value ?? ''))
  if (!Number.isFinite(ms))
    return ''
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms))
}

/** The app-zone calendar month of an instant, 1 to 12, for a season or a closed period. */
export function wallMonth(at: Date, timeZone = appZone()): number {
  return Number(isoToWallDay(at.toISOString(), timeZone).slice(5, 7))
}

/** The app-zone wall time of an instant (`YYYY-MM-DDTHH:mm`), for a datetime-local input; empty when it is not one. */
export function isoToWallMinute(value: string | null | undefined, timeZone = appZone()): string {
  const ms = Date.parse(String(value ?? ''))
  if (!Number.isFinite(ms))
    return ''
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(ms)).map(part => [part.type, part.value]))
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`
}
