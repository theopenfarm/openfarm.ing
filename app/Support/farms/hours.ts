import type { SiteLocale } from '../translations'
import type { OpeningHours, SpecialDay } from './fields'
import { fillPlaceholders, formatDay, formatDayRange, pageLocale, translationsFor } from '../translations'
import { dayHoursText } from './fields'
import { weekdayNames } from './present'

/** When a farm is open: its usual week, the days that differ, and what that means right now. */

/** The farms listed here are in Germany, Austria and the Netherlands, which share a clock. */
export const FARM_TIME_ZONE = 'Europe/Berlin'

export interface FarmHours { hours: OpeningHours | null, specialDays: readonly SpecialDay[] }

type Spans = readonly (readonly [string, string])[]

/** The calendar day and the time where the farms are. */
export function farmClock(now: Date): { date: string, time: string } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: FARM_TIME_ZONE }).formatToParts(now).map(part => [part.type, part.value]))
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` }
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

/** 0 for Monday to 6 for Sunday. */
export function weekdayOf(date: string): number {
  return (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7
}

/** What is different about a day, if anything is. */
export function specialOn(farm: Pick<FarmHours, 'specialDays'>, date: string): SpecialDay | null {
  return farm.specialDays.find(day => day.from <= date && date <= day.until) ?? null
}

/** The hours of one calendar day; empty when closed, null when the farm does not say. */
function hoursOn(farm: FarmHours, date: string): Spans | null {
  return specialOn(farm, date)?.hours ?? farm.hours?.[weekdayOf(date)] ?? null
}

export interface OpeningState {
  open: boolean
  /** Open: until when. */
  until: string
  /** Closed: when it opens next, within a few months. */
  next: { date: string, time: string, inDays: number } | null
}

/** Long enough for a farm shop that is shut all winter. */
const LOOK_AHEAD_DAYS = 200

/** Whether a farm is open right now and what comes next, by the hours it gave. Null when it gave none. */
export function openingState(farm: FarmHours, now = new Date()): OpeningState | null {
  const { date, time } = farmClock(now)
  const today = hoursOn(farm, date)
  if (!today && !farm.hours)
    return null
  const current = today?.find(([from, until]) => from <= time && time < until)
  if (current)
    return { open: true, until: current[1], next: null }
  for (let inDays = 0; inDays <= LOOK_AHEAD_DAYS; inDays++) {
    const day = addDays(date, inDays)
    const opens = hoursOn(farm, day)?.find(([from]) => inDays > 0 || from > time)
    if (opens)
      return { open: false, until: '', next: { date: day, time: opens[0], inDays } }
  }
  return { open: false, until: '', next: null }
}

export function isOpenNow(farm: FarmHours, now = new Date()): boolean {
  return openingState(farm, now)?.open ?? false
}

/** "9:00" for "09:00". */
const clock = (time: string): string => time.replace(/^0(?=\d:)/, '')

/** "Open until 18:00" or "Closed, opens tomorrow at 9:00". */
export function openingText(state: OpeningState, locale: SiteLocale = pageLocale()): string {
  const copy = translationsFor(locale).farms
  if (state.open)
    return fillPlaceholders(copy.openUntil, { time: clock(state.until) })
  if (!state.next)
    return copy.closedNow
  const { date, inDays } = state.next
  const time = clock(state.next.time)
  if (inDays === 0)
    return fillPlaceholders(copy.opensToday, { time })
  if (inDays === 1)
    return fillPlaceholders(copy.opensTomorrow, { time })
  return fillPlaceholders(copy.opensOn, { day: inDays < 7 ? weekdayNames(locale)[weekdayOf(date)]! : formatDay(date, locale), time })
}

export interface HoursRow { day: string, times: string, today: boolean, special: boolean }

/**
 * The week as rows to print, Monday first; a closed day has no times. A
 * weekday whose next date is a special day shows the hours of that date.
 */
export function hoursRows(farm: FarmHours, now = new Date(), locale: SiteLocale = pageLocale()): HoursRow[] {
  if (!farm.hours)
    return []
  const { date } = farmClock(now)
  const today = weekdayOf(date)
  return weekdayNames(locale).map((day, index) => {
    const on = addDays(date, (index - today + 7) % 7)
    const times = dayHoursText(hoursOn(farm, on) ?? [])
    // A day that is closed every week is not different for being in a break.
    return { day, times, today: index === today, special: times !== dayHoursText(farm.hours![index] ?? []) }
  })
}

/** The special days that are not over, as lines to print. */
export function specialRows(farm: Pick<FarmHours, 'specialDays'>, now = new Date(), locale: SiteLocale = pageLocale()): { days: string, times: string, note: string }[] {
  const { date } = farmClock(now)
  return farm.specialDays.filter(day => day.until >= date).map(day => ({
    days: formatDayRange(day.from, day.until, locale),
    times: dayHoursText(day.hours),
    note: day.note,
  }))
}
