import assert from 'node:assert/strict'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { sweepUnownedStatutoryRecords } from '../../app/Jobs/RunRetentionSweep'
import { detachedHoldingIds, ownedHoldingIds, purgeDetachedHoldings } from '../../app/Support/account-erasure/detached'
import { eraseAccount } from '../../app/Support/account-erasure/erase'
import { analyzeAndRecordFlightBlackbox, FLEET_BLACKBOX_NS } from '../../app/Support/fleet/flight-blackbox'
import { recordVeterinaryTreatment, VETERINARY_TREATMENTS_NS } from '../../app/Support/herding/veterinary-withdrawal'
import { ingestSecurityTriggers, setIncidentLegalHold } from '../../app/Support/security/incidents'
import { opsKvRows } from '../../app/Support/sqlite-kv'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
await injectGlobalAutoImports()

/**
 * Records a law keeps outlive the account: erasure detaches the holding and
 * keeps them. Moving the clock through each legal period, every record goes
 * on the day its minimum ends, a legal hold stays until it is released, the
 * holding goes with its last record, and a holding with an owner is never
 * touched.
 */
async function insert(table: string, values: Record<string, unknown>): Promise<number> {
  const row = await db.insertInto(table).values(values).returningAll().executeTakeFirst() as { id?: number } | undefined
  assert(row?.id, `${table} row created`)
  return Number(row.id)
}

async function holding(owner: number, tag: string) {
  const farm = await insert('farms', { user_id: owner, name: `Holding ${tag}`, slug: `holding-${tag}`, region: 'Bavaria', segment: 'arable' })
  const field = await insert('fields', { farm_id: farm, name: `Field ${tag}`, slug: `field-${tag}`, crop: 'wheat', hectares: 10, status: 'active' })
  const mission = await insert('missions', { farm_id: farm, field_id: field, purpose: 'targeted-weed-control', status: 'complete', flown_at: '2026-05-01 06:00:00', hectares_covered: 10 })
  return { farm, field, mission }
}

async function application(h: { farm: number, field: number, mission: number }, operator: number, kind: 'spray' | 'nitrogen', appliedAt: string): Promise<number> {
  const map = await insert('treatment_maps', { mission_id: h.mission, field_id: h.field, product: 'Product', format: 'isoxml', status: 'applied', approval_snapshot: '{}' })
  const lockout = kind === 'nitrogen' ? `N:${map}` : `lock-${map}`
  return insert('confirmed_applications', { lockout_id: lockout, farm_id: h.farm, field_id: h.field, treatment_map_id: map, applied_at: appliedAt, recorded_at: appliedAt, operator_id: operator, evidence: '{}' })
}

const flightLog = (farmId: number, flightId: string) => analyzeAndRecordFlightBlackbox({
  farmId,
  assetSerial: 'SN-1',
  missionPurpose: 'scouting',
  durationMinutes: 20,
  maxCellVoltageSagV: 0.1,
  maxMotorTempDeltaC: 4,
  rmsVibrationMs2: 10,
  rtkFixLossPercent: 1,
  minBatteryReservePercent: 40,
  flightId,
  flownAt: '2026-06-01T08:00:00.000Z',
})
const treatment = (farmId: number) => recordVeterinaryTreatment({ farmId, herdId: 1, productName: 'Product', activeSubstance: 'oxytetracycline', treatedHeadCount: 1, totalHerdHeadCount: 10, treatmentDays: 3, milkWithdrawalDays: 5, meatWithdrawalDays: 28, administeredAt: '2026-05-01T08:00:00.000Z' })
const kvOf = (namespace: string, farmId: number) => opsKvRows(namespace).filter(row => row.key.split(':')[0] === String(farmId)).length

const a = await insert('users', { name: 'Farmer a', email: 'farmer-a@example.test', password: 'x', email_verified_at: '2026-01-01 00:00:00' })
const b = await insert('users', { name: 'Farmer b', email: 'farmer-b@example.test', password: 'x', email_verified_at: '2026-01-01 00:00:00' })
const kept = await holding(a, 'a')
const live = await holding(b, 'b')

const spray = await application(kept, a, 'spray', '2026-06-01T08:00:00.000Z') // kept until 2029-12-31
const nitrogen = await application(kept, a, 'nitrogen', '2026-03-01T08:00:00.000Z') // kept until 2033-12-31
await application(live, b, 'spray', '2020-06-01T08:00:00.000Z')
const incident = await ingestSecurityTriggers(kept.farm, { signals: [{ sensorName: 'Gate', kind: 'gate_contact', zoneLabel: 'Yard', subject: 'human', confidence: 0.9 }] }, new Date('2026-06-01T02:00:00Z'))
assert(incident.ok)
assert((await setIncidentLegalHold([kept.farm], Number(incident.incident.id), true, 'POL-1', a)).ok)
for (const farm of [kept.farm, live.farm]) {
  flightLog(farm, `F-${farm}`)
  treatment(farm)
}

const receipt = await eraseAccount({ id: a, email: 'farmer-a@example.test', emailVerified: true })
assert.equal(receipt.holdingsDetached, 1, 'erasure detached the holding with kept records')
assert.deepEqual(await detachedHoldingIds(), [kept.farm])
assert((await ownedHoldingIds()).has(String(live.farm)) && !(await ownedHoldingIds()).has(String(kept.farm)), 'the detached holding is nobody\'s')

const liveSnapshot = async () => JSON.stringify({
  farm: await db.selectFrom('farms').selectAll().where('id', '=', live.farm).execute(),
  applications: await db.selectFrom('confirmed_applications').selectAll().where('farm_id', '=', live.farm).execute(),
  maps: await db.selectFrom('treatment_maps').selectAll().where('field_id', '=', live.field).execute(),
  kv: [kvOf(FLEET_BLACKBOX_NS, live.farm), kvOf(VETERINARY_TREATMENTS_NS, live.farm)],
})
const liveBefore = await liveSnapshot()
const applications = async () => (await db.selectFrom('confirmed_applications').select(['id']).where('farm_id', '=', kept.farm).orderBy('id').execute()).map(r => Number(r.id))
async function sweep(day: string) {
  const now = new Date(day)
  const purge = await purgeDetachedHoldings(now)
  sweepUnownedStatutoryRecords(await ownedHoldingIds(), now.getTime())
  return purge
}

// Inside every period nothing goes.
await sweep('2029-05-31T12:00:00.000Z')
assert.deepEqual(await applications(), [spray, nitrogen].sort((x, y) => x - y), 'both records are inside their retention')
assert.equal(kvOf(FLEET_BLACKBOX_NS, kept.farm), 1, 'the flight log is inside its three years')

// The flight log's three years end with the flight's own date; the spray record's run from the end of its year.
await sweep('2029-06-03T12:00:00.000Z')
assert.equal(kvOf(FLEET_BLACKBOX_NS, kept.farm), 0, 'the flight log goes when its three years end')
await sweep('2029-12-31T12:00:00.000Z')
assert.deepEqual(await applications(), [spray, nitrogen].sort((x, y) => x - y), 'the spray record stays to the last day of its third year')
const day1 = await sweep('2030-01-02T12:00:00.000Z')
assert.deepEqual(await applications(), [nitrogen], 'the spray record goes when its three years end')
assert.equal(day1.erased.confirmed_applications, 1)
assert.equal(day1.erased.treatment_maps, 1, 'and its map, which nothing kept names any more')
assert.equal(kvOf(VETERINARY_TREATMENTS_NS, kept.farm), 1, 'the treatment record has five years')
assert(await db.selectFrom('farms').select(['id']).where('id', '=', kept.farm).executeTakeFirst(), 'the holding stays while it keeps records')
assert(await db.selectFrom('missions').select(['id']).where('id', '=', kept.mission).executeTakeFirst(), 'and the flight the fertiliser record stands on')

// A second run the same day changes nothing.
const again = await sweep('2030-01-02T12:00:00.000Z')
assert.deepEqual(again.erased, {}, 'rerunning finds nothing left to do')

// After every period, a legal hold still keeps its incident and the holding.
await sweep('2034-01-02T12:00:00.000Z')
assert.deepEqual(await applications(), [], 'the fertiliser record goes after its seven years')
assert.equal(kvOf(VETERINARY_TREATMENTS_NS, kept.farm), 0, 'and the treatment record after its five')
assert.equal((await db.selectFrom('security_incidents').select(['id']).where('farm_id', '=', kept.farm).where('legal_hold', '=', true).execute()).length, 1, 'the incident under legal hold stays until somebody releases it')
assert(await db.selectFrom('farms').select(['id']).where('id', '=', kept.farm).executeTakeFirst(), 'so the holding stays too')

// Released, nothing is left to keep, and the holding goes with every row.
await db.updateTable('security_incidents').set({ legal_hold: false }).where('farm_id', '=', kept.farm).execute()
const last = await sweep('2034-01-03T12:00:00.000Z')
assert.equal(last.deleted, 1, 'the holding is deleted')
for (const table of ['farms', 'fields', 'missions', 'security_incidents', 'confirmed_applications'])
  assert.equal((await db.selectFrom(table).select(['id']).where(table === 'farms' ? 'id' : 'farm_id', '=', kept.farm).execute()).length, 0, `nothing of it is left in ${table}`)
assert.deepEqual(await detachedHoldingIds(), [])

// The holding with an owner was never touched, old as its records are.
assert.equal(await liveSnapshot(), liveBefore, 'a holding with an owner keeps its records past their minimum')

console.log(JSON.stringify({ oracle: 'detached-holdings', deleted: last.deleted }))
await log.flush()
