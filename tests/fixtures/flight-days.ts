import assert from 'node:assert/strict'
import process from 'node:process'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { isoToWallDay } from '../../app/Support/local-time'
import { formatDay, formatDayRange } from '../../app/Support/translations'
import { holding, read, submit, visitor } from '../support/console-visitor'
import { renderPage, visibleText } from '../support/render-page'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

const today = isoToWallDay(new Date().toISOString())
const inDays = (days: number) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
const owner = await visitor('owner@example.test')
const farm = await holding(owner, 'Hillside', [{ name: 'Top Ten', hectares: 12.5 }, { name: 'Low Meadow', hectares: 7 }])
const [topTen, lowMeadow] = farm.fields as [number, number]
const book = async (field: number, days: Record<string, string>, purpose = 'targeted-weed-control') => {
  const response = await submit('/api/dashboard/flight', { farm_id: farm.id, field_id: field, purpose, ...days }, { token: owner.token })
  assert.equal(response.status, 303)
  return String(response.headers.get('location'))
}
type MissionRow = Record<string, unknown>
const missions = async () => await db.selectFrom('missions').select(['id', 'field_id', 'status', 'flown_at', 'planned_from', 'planned_until']).where('farm_id', '=', farm.id).orderBy('id', 'asc').execute() as MissionRow[]

// A day that cannot be flown is refused, not dropped: nothing is booked.
for (const days of <Record<string, string>[]>[
  { planned_from: inDays(-1) },
  { planned_from: '2027-02-30' },
  { planned_from: 'next week' },
  { planned_until: inDays(3) },
  { planned_from: inDays(5), planned_until: inDays(4) },
  { planned_from: inDays(400) },
])
  assert.match(await book(topTen, days), /e=date/, JSON.stringify(days))
assert.deepEqual(await missions(), [])

assert.match(await book(topTen, { planned_from: inDays(5), planned_until: inDays(9) }), /ok=scheduled/)
assert.match(await book(lowMeadow, { planned_from: '', planned_until: '' }), /ok=scheduled/)
const [dated, open] = await missions()
assert.deepEqual([dated!.planned_from, dated!.planned_until], [inDays(5), inDays(9)])
assert.deepEqual([open!.planned_from ?? null, open!.planned_until ?? null], [null, null])
// The wish is kept beside the schedule, not in the column the cadence and dispatch read.
assert.equal(dated!.flown_at ?? null, open!.flown_at ?? null)

const window = formatDayRange(inDays(5), inDays(9), 'en')
const page = visibleText(await renderPage('dashboard/flights', { token: owner.token }))
assert(page.includes(window), 'the flights page shows the window')
assert(page.includes('{t:flights.dateNotSet}'), 'and says when no date was given')
const overview = visibleText(await renderPage('dashboard', { token: owner.token }))
assert(overview.includes(window) && overview.includes('{t:flights.dateNotSet}'), 'so does the overview')

const calendar = await read(`/api/calendar/holding.ics?farm=${farm.id}`, owner.token)
assert.equal(calendar.status, 200)
const ics = await calendar.text()
assert.equal(ics.match(/BEGIN:VEVENT/g)?.length, 1, 'a flight without a day is not put on today')
assert(ics.includes(`DTSTART;VALUE=DATE:${inDays(5).replaceAll('-', '')}`))
assert(ics.includes(`DTEND;VALUE=DATE:${inDays(10).replaceAll('-', '')}`), 'an all-day event ends the day after its last')

const native = await (await read(`/api/native/dashboard?farm=${farm.id}`, owner.token)).json() as { flights?: { plannedFrom: string }[] }
assert(JSON.stringify(native).includes(`"plannedFrom":"${inDays(5)}"`), 'the native app gets the day too')

// Booking the same field and purpose again adds the day to the flight already waiting.
assert.match(await book(lowMeadow, { planned_from: inDays(12) }), /ok=dated/)
assert.match(await book(lowMeadow, {}), /ok=already/)
const after = await missions()
assert.equal(after.length, 2)
assert.deepEqual([after[1]!.planned_from, after[1]!.planned_until ?? null], [inDays(12), null], 'and asking without a day does not clear it')
assert(visibleText(await renderPage('dashboard/flights', { token: owner.token })).includes(formatDay(inDays(12), 'en')))

console.log(JSON.stringify({ oracle: 'flight-days' }))
