import type { FarmPostRecord, FarmProfileRecord } from './profiles'
import { cleanLine } from './fields'
import { addDays, FARM_TIME_ZONE } from './hours'
import { addressLines } from './present'
import { farmUrl } from './sharing'

/** A farm's events as a calendar file (RFC 5545), which every phone and computer can open. */

const escapeText = (value: string): string => value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n')

/** A line holds at most 75 bytes and goes on in the next one, which begins with a space. */
function fold(line: string): string {
  const parts: string[] = []
  let part = ''
  let size = 0
  for (const letter of line) {
    const bytes = new TextEncoder().encode(letter).length
    if (size + bytes > 74) {
      parts.push(part)
      part = ''
      size = 0
    }
    part += letter
    size += bytes
  }
  return [...parts, part].join('\r\n ')
}

/** A time on the farm's clock as a moment, with summer time. */
export function farmMoment(date: string, time: string): Date {
  const wall = Date.parse(`${date}T${time}:00Z`)
  const offset = (at: number): number => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: FARM_TIME_ZONE }).formatToParts(new Date(at)).map(part => [part.type, part.value]))
    return Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:00Z`) - at
  }
  // Asked again at the moment found, which may be on the other side of a change of the clock.
  return new Date(wall - offset(wall - offset(wall)))
}

const stamp = (moment: Date): string => moment.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')
const day = (date: string): string => date.replace(/-/g, '')

/** When the event is, as calendar lines: with times when the farm gave any, and the whole day otherwise. */
function when(event: Pick<FarmPostRecord, 'happensOn' | 'startsAt' | 'endsAt'>): string[] {
  if (!event.startsAt)
    return [`DTSTART;VALUE=DATE:${day(event.happensOn)}`, `DTEND;VALUE=DATE:${day(addDays(event.happensOn, 1))}`]
  return [`DTSTART:${stamp(farmMoment(event.happensOn, event.startsAt))}`, ...(event.endsAt ? [`DTEND:${stamp(farmMoment(event.happensOn, event.endsAt))}`] : [])]
}

export function buildCalendar(farm: Pick<FarmProfileRecord, 'slug' | 'name' | 'street' | 'postalCode' | 'town' | 'region'>, events: readonly FarmPostRecord[]): string {
  const place = addressLines(farm).join(', ')
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Open Farming//Farm events//EN',
    'CALSCALE:GREGORIAN',
    `X-WR-CALNAME:${escapeText(farm.name)}`,
    ...events.flatMap(event => [
      'BEGIN:VEVENT',
      `UID:farm-post-${event.id}@openfarm.ing`,
      `DTSTAMP:${stamp(new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(event.createdAt) ? event.createdAt : `${event.createdAt.replace(' ', 'T')}Z`))}`,
      ...when(event),
      `SUMMARY:${escapeText(cleanLine(`${event.title}, ${farm.name}`, 300))}`,
      `DESCRIPTION:${escapeText(event.body)}`,
      ...(place ? [`LOCATION:${escapeText([farm.name, place].join(', '))}`] : []),
      `URL:${farmUrl(farm.slug)}#post-${event.id}`,
      'END:VEVENT',
    ]),
    'END:VCALENDAR',
    '',
  ].map(fold).join('\r\n')
}
