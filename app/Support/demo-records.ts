import type { TransactionDb } from './transaction'
import { randomUUID } from 'node:crypto'
import { sqliteWriteOptions } from '@stacksjs/database'
import { DEMO_FARM } from './content/demo-field'
import { DEMO_GROUND } from './content/demo-ground'
import { DEMO_CAPABILITIES, DEMO_CROP_BEFORE, DEMO_CROPS, DEMO_FINDINGS, DEMO_PURPOSES } from './content/demo-records'
import { demonstrationHoldings } from './demo-holdings'
import { inTransaction } from './transaction'

type Row = Record<string, any>

/** The harvest the fields' present crops stand for. */
const LAST_HARVEST = 2026
const DAYLIGHT_UTC = { from: 6, until: 16 }

/** The same moment by daylight: a survey needs light, so a flight at night moves to a morning hour of its day. */
export function byDaylight(flownAt: string, id: number): string {
  const at = new Date(flownAt)
  if (at.getUTCHours() >= DAYLIGHT_UTC.from && at.getUTCHours() < DAYLIGHT_UTC.until)
    return flownAt
  at.setUTCHours(DAYLIGHT_UTC.from + id % 6)
  return at.toISOString()
}

async function tidyFlights(trx: TransactionDb, farmId: number): Promise<number> {
  let changed = 0
  // A flight with a recording of its own really took place, and stays as it was.
  const recorded = new Set((await trx.selectFrom('flight_tracks').select(['mission_id']).where('farm_id', '=', farmId).where('source', '!=', 'sample').execute() as Row[]).map(row => Number(row.mission_id)))
  const flights = await trx.selectFrom('missions').select(['id', 'purpose', 'flown_at']).where('farm_id', '=', farmId).where('flown_at', 'is not', null).execute() as Row[]
  for (const flight of flights.filter(row => !recorded.has(Number(row.id)))) {
    const id = Number(flight.id)
    const purpose = DEMO_PURPOSES[String(flight.purpose)] ?? String(flight.purpose)
    const flownAt = byDaylight(String(flight.flown_at), id)
    if (purpose === flight.purpose && flownAt === flight.flown_at)
      continue
    await trx.updateTable('missions').set({ purpose, flown_at: flownAt }).where('id', '=', id).execute()
    // The sample recording carries the old time; the next step writes a new one.
    await trx.deleteFrom('flight_tracks').where('mission_id', '=', id).where('source', '=', 'sample').execute()
    changed++
  }
  return changed
}

async function tidyFindings(trx: TransactionDb, farmId: number, fields: readonly Row[]): Promise<number> {
  let changed = 0
  for (const field of fields) {
    for (const [label, instead] of Object.entries(DEMO_FINDINGS[String(field.crop)] ?? {})) {
      const wrong = await trx.selectFrom('detections').select(['id']).where('field_id', '=', Number(field.id)).where('label', '=', label).execute() as Row[]
      if (wrong.length > 0)
        await trx.updateTable('detections').set({ label: instead }).where('id', 'in', wrong.map(row => Number(row.id))).execute()
      changed += wrong.length
    }
  }
  // Nobody ever worked through these: show what a list looks like once some of it is done.
  const findings = await trx.selectFrom('detections').select(['id', 'status']).where('farm_id', '=', farmId).orderBy('id', 'asc').execute() as Row[]
  if (findings.length >= 6 && findings.every(row => row.status === 'open')) {
    const every = (rest: number) => findings.filter((_, i) => i % 6 === rest).map(row => Number(row.id))
    for (const [status, ids] of [['treated', [...every(0), ...every(3)]], ['dismissed', every(5)]] as const)
      await trx.updateTable('detections').set({ status }).where('id', 'in', ids).execute()
    changed += findings.length
  }
  return changed
}

/** Three harvests of a field, with the figures a little different from year to year and field to field. */
function seasonsOf(field: Row): Row[] {
  const rows: Row[] = []
  let crop = String(field.crop)
  for (let back = 0; back < 3 && DEMO_CROPS[crop]; back++) {
    const vary = (value: number, step: number) => Number((value * (1 + ((Number(field.id) * 7 + back * 5) % 9 - 4) * step)).toFixed(value < 100 ? 1 : 0))
    const usual = DEMO_CROPS[crop]!
    rows.push({ ...usual, year: LAST_HARVEST - back, crop, yield_t_ha: vary(usual.yield_t_ha!, 0.02), price_eur_t: vary(usual.price_eur_t!, 0.015) })
    crop = DEMO_CROP_BEFORE[crop] ?? ''
  }
  return rows
}

/**
 * Bring the records of the arable demonstration holdings in order: flights
 * under a capability that exists and by daylight, findings that occur in the
 * crop, a crop history and capabilities. Runs on every deploy and changes
 * nothing the second time. Returns how many records it touched.
 */
export async function tidyDemonstrationRecords(now = new Date()): Promise<number> {
  const holdings = await demonstrationHoldings()
  const arable = new Set([...Object.keys(DEMO_GROUND), DEMO_FARM.name])
  return inTransaction(async (trx) => {
    let changed = 0
    for (const farmId of holdings) {
      const farm = await trx.selectFrom('farms').select(['name']).where('id', '=', farmId).executeTakeFirst() as Row | undefined
      if (!farm || !arable.has(String(farm.name)))
        continue
      const fields = await trx.selectFrom('fields').select(['id', 'crop']).where('farm_id', '=', farmId).execute() as Row[]
      // The findings of the field report are quoted in the copy, so that holding keeps its flights and findings.
      if (farm.name !== DEMO_FARM.name)
        changed += await tidyFlights(trx, farmId) + await tidyFindings(trx, farmId, fields)

      const stamp = now.toISOString()
      if (!await trx.selectFrom('field_seasons').select(['id']).where('farm_id', '=', farmId).executeTakeFirst()) {
        for (const field of fields) {
          for (const season of seasonsOf(field)) {
            await trx.insertInto('field_seasons').values({ ...season, farm_id: farmId, field_id: Number(field.id), created_at: stamp, updated_at: stamp } as never).execute()
            changed++
          }
        }
      }
      if (!await trx.selectFrom('farm_capabilities').select(['id']).where('farm_id', '=', farmId).executeTakeFirst()) {
        // Paused: an active one would have the scheduler book flights nobody will ever fly.
        for (const [slug, days] of DEMO_CAPABILITIES) {
          await trx.insertInto('farm_capabilities').values({ uuid: randomUUID(), farm_id: farmId, feature_slug: slug, status: 'paused', cadence_days: days, approved_at: stamp, created_at: stamp, updated_at: stamp } as never).execute()
          changed++
        }
      }
    }
    return changed
  }, sqliteWriteOptions())
}
