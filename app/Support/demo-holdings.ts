import type { MobKey, PaddockKey } from './content/demo-livestock'
import type { LonLat } from './geospatial/parcel-import'
import type { TransactionDb } from './transaction'
import { randomUUID } from 'node:crypto'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import { DEMO_GROUND } from './content/demo-ground'
import { DEMO_ALARM, DEMO_DRIVES, DEMO_LIVESTOCK_FARM, DEMO_MOBS, DEMO_PADDOCKS, DEMO_PATROLS } from './content/demo-livestock'
import { surveySpec } from './drone/payload-surveys'
import { saveFlightTrack } from './flight-recordings'
import { surveyOf } from './geospatial/field-gates'
import { fromFieldSpace, parcelRepresentativePoint, projectRingToFieldSpace, toFieldSpace } from './geospatial/parcel-import'
import { envelopeFor } from './herding/envelope'
import { envelopeContextForHerd, findSurveyedGate, ring } from './herding/moves/inputs'
import { moveGeoPath, routeFrame, surveyRevision } from './herding/moves/route'
import { corridorClearanceM, planCorridor } from './herding/planner'
import { scoreMoveOutcome } from './herding/welfare-report'
import { pointInRing, vec } from './herding/geometry'
import { sampleDrive, sampleGround, sampleSurvey } from './sample-flights'
import { computeIncidentChainHash, SECURITY_GENESIS_HASH } from './security/privacy'
import { inTransaction } from './transaction'
import { METRES_PER_DEGREE } from './geospatial/great-circle'

/**
 * Fills the demonstration holdings, so that every console page has something
 * to show: a livestock holding, and a sample recording for each flight and
 * drive on a holding nobody runs.
 *
 * Runs on every deploy. It adds what is missing, lays out fields that have no
 * surveyed outline, and changes nothing else that is there. It never touches a
 * holding that belongs to somebody: only those without an owner and those of
 * the demonstration login count.
 */

export const DEMO_LOGIN = 'demo@openfarm.ing'

type Row = Record<string, any>

/** The holdings nobody runs. One left over from a deleted account is not one of them. */
export async function demonstrationHoldings(): Promise<number[]> {
  const rows = await db.unsafe<{ id: unknown }>(`SELECT farms.id FROM farms LEFT JOIN users ON users.id = farms.user_id
    WHERE farms.deleted_at IS NULL AND farms.slug NOT LIKE 'erased-%' AND (farms.user_id IS NULL OR lower(users.email) = ?)
    ORDER BY farms.id`, [DEMO_LOGIN])
  return rows.map(row => Number(row.id))
}

function areaHectares(places: readonly LonLat[]): number {
  const squeeze = Math.cos(places[0]![1] * Math.PI / 180)
  const twice = places.reduce((sum, [lon, lat], i) => {
    const [nextLon, nextLat] = places[(i + 1) % places.length]!
    return sum + (lon - places[0]![0]) * (nextLat - places[0]![1]) - (nextLon - places[0]![0]) * (lat - places[0]![1])
  }, 0)
  return Number((Math.abs(twice) / 2 * squeeze * METRES_PER_DEGREE ** 2 / 10_000).toFixed(2))
}

const paddockSlug = (key: PaddockKey) => `${DEMO_LIVESTOCK_FARM.slug}-${key}`

/** Everything a field row says about where it lies. */
function surveyColumns(places: readonly LonLat[]) {
  const drawn = projectRingToFieldSpace(places)
  return {
    hectares: areaHectares(places),
    latitude: drawn.centroidLat,
    longitude: drawn.centroidLon,
    boundary: JSON.stringify(drawn.normalizedBoundary),
    world_geometry: JSON.stringify({ ring: places, holes: [], bbox: drawn.bbox }),
  }
}

async function setPaddockGates(trx: TransactionDb, paddocks: ReadonlyMap<PaddockKey, number>): Promise<void> {
  for (const paddock of DEMO_PADDOCKS.filter(item => item.gates.length > 0)) {
    const { bbox } = projectRingToFieldSpace(paddock.ring)
    const gates = paddock.gates.map((gate) => {
      const [x, y] = toFieldSpace(gate.at, bbox)
      return { toFieldId: paddocks.get(gate.to)!, x: Number(x.toFixed(4)), y: Number(y.toFixed(4)), widthM: 6 }
    })
    await trx.updateTable('fields').set({ gates: JSON.stringify(gates) }).where('id', '=', paddocks.get(paddock.key)!).execute()
  }
}

/** Write the livestock holding, once. Returns whether it was added. */
export async function addLivestockHolding(now = new Date()): Promise<boolean> {
  return inTransaction(async (trx) => {
    if (await trx.selectFrom('farms').select(['id']).where('slug', '=', DEMO_LIVESTOCK_FARM.slug).executeTakeFirst())
      return false
    const stamp = now.toISOString()
    const add = async (table: string, values: Row, createdAt = stamp): Promise<number> => {
      const row = await trx.insertInto(table as 'farms').values({ uuid: randomUUID(), ...values, created_at: createdAt, updated_at: createdAt } as never).returning(['id']).executeTakeFirstOrThrow()
      return Number(row.id)
    }

    const farmId = await add('farms', { ...DEMO_LIVESTOCK_FARM, hectares: Number(DEMO_PADDOCKS.reduce((sum, paddock) => sum + areaHectares(paddock.ring), 0).toFixed(1)) })
    const paddocks = new Map<PaddockKey, number>()
    for (const paddock of DEMO_PADDOCKS) {
      paddocks.set(paddock.key, await add('fields', {
        farm_id: farmId,
        name: paddock.name,
        slug: paddockSlug(paddock.key),
        crop: paddock.crop,
        status: 'active',
        exclusions: '[]',
        gates: '[]',
        ...surveyColumns(paddock.ring),
      }))
    }
    await setPaddockGates(trx, paddocks)

    const drone = (callsign: string, payload: string, hours: number) => add('drones', { farm_id: farmId, callsign, model: 'Scout', payload, status: 'docked', station: DEMO_PADDOCKS[0]!.name, battery_percent: 100, flight_hours: hours })
    const [watcher, herder] = [await drone('OF-SONNE-1', 'thermal', 38), await drone('OF-SONNE-2', 'speaker', 21)]
    // Paused: an active one would have the scheduler book flights and drives here that nobody will ever fly.
    for (const [slug, days] of [['automated-herding', 14], ['livestock-and-fences', 7], ['field-mapping', 90], ['intruder-detection', 1]] as const)
      await add('farm_capabilities', { farm_id: farmId, feature_slug: slug, status: 'paused', cadence_days: days, approved_at: '2026-05-12T09:00:00.000Z' })

    const mobs = new Map<MobKey, Row>()
    for (const mob of DEMO_MOBS) {
      const row = {
        farm_id: farmId,
        field_id: paddocks.get(mob.on)!,
        name: mob.name,
        slug: `${DEMO_LIVESTOCK_FARM.slug}-${mob.key}`,
        species: mob.species,
        mob_class: mob.mobClass,
        head_count: mob.head,
        expected_head: mob.head,
        pressure_profile: mob.profile,
        has_young_at_foot: mob.youngAtFoot,
        observed_flight_zone_m: mob.flightZoneM,
        calm_moves_completed: mob.calmMoves,
        status: 'grazing',
      }
      mobs.set(mob.key, { ...row, id: await add('herds', row) })
    }

    const fields = new Map((await trx.selectFrom('fields').selectAll().where('farm_id', '=', farmId).execute() as Row[]).map(field => [Number(field.id), field]))
    const addPatrol = async (patrol: typeof DEMO_PATROLS[number]) => {
      const fieldId = paddocks.get(patrol.paddock)!
      const missionId = await add('missions', {
        farm_id: farmId,
        field_id: fieldId,
        drone_id: watcher,
        purpose: patrol.purpose,
        status: 'complete',
        flown_at: patrol.flownAt,
        hectares_covered: areaHectares(DEMO_PADDOCKS.find(paddock => paddock.key === patrol.paddock)!.ring),
        duration_minutes: patrol.minutes,
        summary: patrol.summary,
      }, patrol.flownAt)
      for (const finding of patrol.findings)
        await add('detections', { farm_id: farmId, mission_id: missionId, field_id: fieldId, area_m2: 0, ...finding }, patrol.flownAt)
    }
    // In the order they happened: lists show the newest record first.
    const flights = [
      ...DEMO_PATROLS.map(patrol => ({ at: patrol.flownAt, write: () => addPatrol(patrol) })),
      ...DEMO_DRIVES.map(drive => ({ at: drive.startedAt, write: () => addDrive(trx, add, { farmId, droneId: herder, mob: mobs.get(drive.mob)!, from: fields.get(paddocks.get(drive.from)!)!, to: fields.get(paddocks.get(drive.to)!)! }, drive) })),
    ].sort((a, b) => a.at.localeCompare(b.at))
    for (const flight of flights)
      await flight.write()

    const evidence = { farmId, threatKind: 'intruder', subject: DEMO_ALARM.subject, zoneLabel: DEMO_ALARM.zone, demonstration: true }
    await add('security_incidents', {
      farm_id: farmId,
      field_id: paddocks.get(DEMO_ALARM.paddock)!,
      threat_kind: 'intruder',
      subject: DEMO_ALARM.subject,
      severity: 'medium',
      escalation_tier: 2,
      confidence: 0.86,
      status: 'resolved',
      zone_label: DEMO_ALARM.zone,
      verification_platform: 'drone',
      fused_triggers: '[]',
      response_log: JSON.stringify([{ at: DEMO_ALARM.closedAt, actor: 'demonstration', action: 'resolve' }]),
      min_standoff_m: 30,
      privacy_masked: true,
      boundary_compliant: true,
      summary: DEMO_ALARM.summary,
      legal_hold: false,
      prev_hash: SECURITY_GENESIS_HASH,
      evidence_sha256: computeIncidentChainHash(SECURITY_GENESIS_HASH, evidence, DEMO_ALARM.at),
    }, DEMO_ALARM.at)
    return true
  }, sqliteWriteOptions())
}

/** The way through the gate from one paddock to the next, as the planner lays it. */
function driveCorridor(from: Row, to: Row, head: number): string {
  const frame = routeFrame([from, to])
  const gate = findSurveyedGate(frame.fields[0]!.gates, frame.fields[1]!.gates, Number(from.id), Number(to.id))
  if (!gate || !frame.scale)
    throw new Error(`The demonstration drive from ${from.name} to ${to.name} has no gate`)
  const opening = vec(gate.x, gate.y)
  const corridor = planCorridor({ fromBlock: ring(frame.fields[0]!.boundary), toBlock: ring(frame.fields[1]!.boundary), gate: opening, metresPerUnit: frame.scale, exclusions: [], head })
  const clearance = corridorClearanceM(corridor, [], frame.scale)
  return JSON.stringify({ ...corridor, gate: opening, gateWidthM: gate.widthM, assumed: false, hops: 1, metresPerUnit: frame.scale, fieldPath: [Number(from.id), Number(to.id)], surveyRevision: surveyRevision([from, to]), clearanceM: Number.isFinite(clearance) ? clearance : null })
}

/** One past drive, planned by the same planner a real one uses. */
async function addDrive(
  trx: TransactionDb,
  add: (table: string, values: Row, createdAt?: string) => Promise<number>,
  on: { farmId: number, droneId: number, mob: Row, from: Row, to: Row },
  drive: typeof DEMO_DRIVES[number],
): Promise<void> {
  const [fromId, toId] = [Number(on.from.id), Number(on.to.id)]
  const head = Number(on.mob.head_count)
  const envelope = envelopeFor(String(on.mob.pressure_profile), envelopeContextForHerd(on.mob, { tempC: 9, windMs: 2.4 } as never))
  const outcome = {
    closestApproachM: Number((envelope.minStandoffM * 1.12).toFixed(1)),
    peakMobSpeedMs: Number((envelope.maxMobSpeedMs * 0.78).toFixed(2)),
    peakReceivedSplDb: Number((envelope.maxReceivedSplDb - 4).toFixed(1)),
    peakAltitudeM: Number((envelope.minAltitudeM + 8).toFixed(1)),
    peakDistress: drive.distress,
    easeOffs: drive.easeOffs,
    driveMinutes: drive.minutes,
  }
  const scored = scoreMoveOutcome({
    status: 'complete',
    headBefore: head,
    headAfter: head,
    stragglers: 0,
    ...outcome,
    envelope: { minStandoffM: envelope.minStandoffM, maxMobSpeedMs: envelope.maxMobSpeedMs, maxReceivedSplDb: envelope.maxReceivedSplDb, maxAltitudeM: envelope.maxAltitudeM, maxDriveMinutes: envelope.maxDriveMinutes },
  })
  const endedAt = new Date(Date.parse(drive.startedAt) + drive.minutes * 60_000).toISOString()
  const missionId = await add('missions', {
    farm_id: on.farmId,
    field_id: fromId,
    drone_id: on.droneId,
    purpose: 'automated-herding',
    status: drive.stopped ? 'failed' : 'complete',
    flown_at: drive.startedAt,
    hectares_covered: 0,
    duration_minutes: drive.minutes,
  }, drive.startedAt)
  await add('herd_moves', {
    farm_id: on.farmId,
    herd_id: Number(on.mob.id),
    mission_id: missionId,
    from_field_id: fromId,
    to_field_id: toId,
    reason: 'rotation',
    status: drive.stopped ? 'aborted' : 'complete',
    abort_reason: drive.stopped ? 'stopped_manually' : null,
    corridor: driveCorridor(on.from, on.to, head),
    exclusions: '[]',
    min_standoff_m: envelope.minStandoffM,
    max_mob_speed_ms: envelope.maxMobSpeedMs,
    max_drive_minutes: envelope.maxDriveMinutes,
    rest_after_minutes: envelope.restAfterMinutes,
    min_altitude_m: envelope.minAltitudeM,
    max_altitude_m: envelope.maxAltitudeM,
    max_distress_ratio: envelope.maxDistressRatio,
    max_received_spl_db: envelope.maxReceivedSplDb,
    max_drone_speed_ms: envelope.maxApproachSpeedMs,
    max_ease_offs: envelope.maxEaseOffs,
    envelope_snapshot: JSON.stringify(envelope),
    peak_mob_speed_ms: outcome.peakMobSpeedMs,
    drive_minutes: drive.minutes,
    closest_approach_m: outcome.closestApproachM,
    peak_altitude_m: outcome.peakAltitudeM,
    peak_distress: drive.distress,
    peak_received_spl_db: outcome.peakReceivedSplDb,
    ease_offs: drive.easeOffs,
    head_before: head,
    head_after: head,
    head_stragglers: 0,
    authorised_at: drive.startedAt,
    started_at: drive.startedAt,
    completed_at: endedAt,
    stockmanship_score: drive.stopped ? null : scored.stockmanshipScore,
    score_breakdown: drive.stopped ? null : JSON.stringify(scored.scoreBreakdown),
    battery_end_pct: drive.battery,
    summary: 'Route planned through the recorded gate, with no recorded hazards along the corridor.',
  }, drive.startedAt)
  await trx.insertInto('herd_counts').values({ farm_id: on.farmId, herd_id: Number(on.mob.id), counted_at: endedAt, head, expected: head, source: 'drive', created_at: endedAt, updated_at: endedAt }).execute()
}

/** The place itself when it lies in the outline, else the nearest one on the way to its middle that does. */
function insideOutline(at: LonLat, outline: readonly LonLat[]): LonLat {
  const middle = parcelRepresentativePoint(outline)
  for (let step = 0; step < 50; step++) {
    const place: LonLat = [at[0] + (middle[0] - at[0]) * step / 50, at[1] + (middle[1] - at[1]) * step / 50]
    if (pointInRing(vec(place[0], place[1]), ring(outline)))
      return place
  }
  return middle
}

/** Lay one field out on the ground, and bring what refers to its place or its size along. */
async function layOutField(trx: TransactionDb, field: Row, places: readonly LonLat[]): Promise<void> {
  const id = Number(field.id)
  const survey = surveyColumns(places)
  const { bbox } = projectRingToFieldSpace(places)
  await trx.updateTable('fields').set(survey).where('id', '=', id).execute()
  const findings = await trx.selectFrom('detections').select(['id', 'x', 'y']).where('field_id', '=', id).execute() as Row[]
  for (const finding of findings.filter(row => row.x != null && row.y != null)) {
    const at = insideOutline(fromFieldSpace([Number(finding.x), Number(finding.y)], bbox), places)
    const [x, y] = toFieldSpace(at, bbox)
    await trx.updateTable('detections').set({ x: Number(x.toFixed(4)), y: Number(y.toFixed(4)), latitude: Number(at[1].toFixed(6)), longitude: Number(at[0].toFixed(6)) }).where('id', '=', Number(finding.id)).execute()
  }
  for (const flight of await trx.selectFrom('missions').select(['id', 'hectares_covered']).where('field_id', '=', id).execute() as Row[]) {
    if (Number(flight.hectares_covered) > survey.hectares)
      await trx.updateTable('missions').set({ hectares_covered: survey.hectares }).where('id', '=', Number(flight.id)).execute()
    await trx.deleteFrom('flight_tracks').where('mission_id', '=', Number(flight.id)).where('source', '=', 'sample').execute()
  }
  for (const map of await trx.selectFrom('treatment_maps').select(['id', 'treated_hectares', 'field_hectares']).where('field_id', '=', id).execute() as Row[]) {
    const share = Number(map.field_hectares) > 0 ? Math.min(1, Number(map.treated_hectares) / Number(map.field_hectares)) : 0
    await trx.updateTable('treatment_maps').set({ field_hectares: survey.hectares, treated_hectares: Number((share * survey.hectares).toFixed(2)) }).where('id', '=', Number(map.id)).execute()
  }
}

/**
 * Put the demonstration holdings on real farmland: fields that only had a
 * position somewhere in the country, and the livestock holding from before it
 * had an outline drawn from the photo. Returns how many fields moved.
 */
export async function layOutDemonstrationFields(): Promise<number> {
  const holdings = await demonstrationHoldings()
  return inTransaction(async (trx) => {
    let moved = 0
    for (const farmId of holdings) {
      const farm = await trx.selectFrom('farms').select(['name', 'slug', 'hectares']).where('id', '=', farmId).executeTakeFirst() as Row | undefined
      const livestock = farm?.slug === DEMO_LIVESTOCK_FARM.slug
      const ground = farm ? DEMO_GROUND[String(farm.name)] : undefined
      if (!livestock && !ground)
        continue
      const fields = await trx.selectFrom('fields').selectAll().where('farm_id', '=', farmId).execute() as Row[]
      let here = 0
      for (const field of fields) {
        const places = livestock ? DEMO_PADDOCKS.find(paddock => paddockSlug(paddock.key) === field.slug)?.ring : ground![String(field.name)]
        const survey = surveyOf(field)
        // An outline somebody imported stays; the livestock holding has nobody who could.
        if (!places || (survey && (!livestock || JSON.stringify(survey.ring) === JSON.stringify(places))))
          continue
        await layOutField(trx, field, places)
        here++
      }
      if (here === 0)
        continue
      moved += here
      const sizes = await trx.selectFrom('fields').select(['hectares']).where('farm_id', '=', farmId).execute() as Row[]
      const sum = sizes.reduce((total, row) => total + Number(row.hectares), 0)
      await trx.updateTable('farms').set({ hectares: Number((livestock ? sum : Math.max(sum, Number(farm!.hectares))).toFixed(1)) }).where('id', '=', farmId).execute()
      if (livestock)
        await relayDrives(trx, farmId, fields)
    }
    return moved
  }, sqliteWriteOptions())
}

async function relayDrives(trx: TransactionDb, farmId: number, fields: readonly Row[]): Promise<void> {
  const ids = new Map(DEMO_PADDOCKS.map(paddock => [paddock.key, Number(fields.find(field => field.slug === paddockSlug(paddock.key))?.id)]))
  await setPaddockGates(trx, ids)
  const laid = new Map((await trx.selectFrom('fields').selectAll().where('farm_id', '=', farmId).execute() as Row[]).map(field => [Number(field.id), field]))
  for (const move of await trx.selectFrom('herd_moves').select(['id', 'mission_id', 'from_field_id', 'to_field_id', 'head_before']).where('farm_id', '=', farmId).execute() as Row[]) {
    const corridor = driveCorridor(laid.get(Number(move.from_field_id))!, laid.get(Number(move.to_field_id))!, Number(move.head_before))
    await trx.updateTable('herd_moves').set({ corridor }).where('id', '=', Number(move.id)).execute()
    await trx.deleteFrom('flight_tracks').where('mission_id', '=', Number(move.mission_id)).where('source', '=', 'sample').execute()
  }
}

/** Give each flight and drive of the demonstration holdings a sample recording where it has none. Returns how many were added. */
export async function addSampleRecordings(): Promise<number> {
  let added = 0
  for (const farmId of await demonstrationHoldings()) {
    const flights = await db.unsafe<Row>(`SELECT missions.*, drones.payload AS drone_payload FROM missions
      LEFT JOIN drones ON drones.id = missions.drone_id
      LEFT JOIN flight_tracks ON flight_tracks.mission_id = missions.id
      WHERE missions.farm_id = ? AND missions.flown_at IS NOT NULL AND missions.status IN ('complete', 'failed')
        AND flight_tracks.id IS NULL AND drones.device_key_hash IS NULL
      ORDER BY missions.id`, [farmId])
    for (const flight of flights) {
      const startedAt = new Date(String(flight.flown_at)).toISOString()
      const minutes = Number(flight.duration_minutes)
      let track = null
      if (flight.purpose === 'automated-herding') {
        const move = await db.selectFrom('herd_moves').selectAll().where('mission_id', '=', Number(flight.id)).where('farm_id', '=', farmId).executeTakeFirst() as Row | undefined
        const way = move ? (await moveGeoPath(move))?.corridor.map(([lat, lon]): LonLat => [lon, lat]) : undefined
        // A drive that was stopped ends halfway.
        const walked = way && move!.status === 'aborted' ? way.slice(0, Math.max(2, Math.ceil(way.length / 2))) : way
        track = walked ? sampleDrive(walked, minutes, Number(move!.closest_approach_m), Number(move!.peak_altitude_m), startedAt) : null
      }
      else {
        const field = await db.selectFrom('fields').selectAll().where('id', '=', Number(flight.field_id)).executeTakeFirst() as Row | undefined
        const ground = field ? surveyOf(field) ?? sampleGround(field) : null
        const spec = surveySpec(String(flight.drone_payload ?? ''))
        track = ground ? sampleSurvey(ground, spec.lineSpacingM > 0 ? spec : surveySpec('rgb'), minutes, startedAt) : null
      }
      if (track && (await saveFlightTrack(farmId, Number(flight.id), track, 'sample')).stored)
        added++
    }
  }
  return added
}
