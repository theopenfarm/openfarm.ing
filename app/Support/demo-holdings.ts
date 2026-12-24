import type { MobKey, PaddockKey } from './content/demo-livestock'
import type { LonLat } from './geospatial/parcel-import'
import type { TransactionDb } from './transaction'
import { randomUUID } from 'node:crypto'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import { DEMO_ALARM, DEMO_DRIVES, DEMO_LIVESTOCK_FARM, DEMO_MOBS, DEMO_PADDOCKS, DEMO_PATROLS } from './content/demo-livestock'
import { surveySpec } from './drone/payload-surveys'
import { saveFlightTrack } from './flight-recordings'
import { surveyOf } from './geospatial/field-gates'
import { projectRingToFieldSpace, toFieldSpace } from './geospatial/parcel-import'
import { envelopeFor } from './herding/envelope'
import { envelopeContextForHerd, findSurveyedGate, ring } from './herding/moves/inputs'
import { moveGeoPath, routeFrame, surveyRevision } from './herding/moves/route'
import { corridorClearanceM, planCorridor } from './herding/planner'
import { scoreMoveOutcome } from './herding/welfare-report'
import { vec } from './herding/geometry'
import { sampleDrive, sampleGround, sampleSurvey } from './sample-flights'
import { computeIncidentChainHash, SECURITY_GENESIS_HASH } from './security/privacy'
import { inTransaction } from './transaction'

/**
 * Fills the demonstration holdings, so that every console page has something
 * to show: a livestock holding, and a sample recording for each flight and
 * drive on a holding nobody runs.
 *
 * Runs on every deploy. It adds what is missing and changes nothing that is
 * there, and it never touches a holding that belongs to somebody: only those
 * without an owner and those of the demonstration login count.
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
  return Number((Math.abs(twice) / 2 * squeeze * 111_195 ** 2 / 10_000).toFixed(2))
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
      const drawn = projectRingToFieldSpace(paddock.ring)
      paddocks.set(paddock.key, await add('fields', {
        farm_id: farmId,
        name: paddock.name,
        slug: `${DEMO_LIVESTOCK_FARM.slug}-${paddock.key}`,
        crop: paddock.crop,
        hectares: areaHectares(paddock.ring),
        status: 'active',
        latitude: drawn.centroidLat,
        longitude: drawn.centroidLon,
        boundary: JSON.stringify(drawn.normalizedBoundary),
        world_geometry: JSON.stringify({ ring: paddock.ring, holes: [], bbox: drawn.bbox }),
        exclusions: '[]',
        gates: '[]',
      }))
    }
    for (const paddock of DEMO_PADDOCKS.filter(item => item.gates.length > 0)) {
      const { bbox } = projectRingToFieldSpace(paddock.ring)
      const gates = paddock.gates.map((gate) => {
        const [x, y] = toFieldSpace(gate.at, bbox)
        return { toFieldId: paddocks.get(gate.to)!, x: Number(x.toFixed(4)), y: Number(y.toFixed(4)), widthM: 6 }
      })
      await trx.updateTable('fields').set({ gates: JSON.stringify(gates) }).where('id', '=', paddocks.get(paddock.key)!).execute()
    }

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

/** One past drive, planned by the same planner a real one uses. */
async function addDrive(
  trx: TransactionDb,
  add: (table: string, values: Row, createdAt?: string) => Promise<number>,
  on: { farmId: number, droneId: number, mob: Row, from: Row, to: Row },
  drive: typeof DEMO_DRIVES[number],
): Promise<void> {
  const [fromId, toId] = [Number(on.from.id), Number(on.to.id)]
  const frame = routeFrame([on.from, on.to])
  const gate = findSurveyedGate(frame.fields[0]!.gates, frame.fields[1]!.gates, fromId, toId)
  if (!gate || !frame.scale)
    throw new Error(`The demonstration drive from ${on.from.name} to ${on.to.name} has no gate`)
  const opening = vec(gate.x, gate.y)
  const head = Number(on.mob.head_count)
  const corridor = planCorridor({ fromBlock: ring(frame.fields[0]!.boundary), toBlock: ring(frame.fields[1]!.boundary), gate: opening, metresPerUnit: frame.scale, exclusions: [], head })
  const clearance = corridorClearanceM(corridor, [], frame.scale)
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
    corridor: JSON.stringify({ ...corridor, gate: opening, gateWidthM: gate.widthM, assumed: false, hops: 1, metresPerUnit: frame.scale, fieldPath: [fromId, toId], surveyRevision: surveyRevision([on.from, on.to]), clearanceM: Number.isFinite(clearance) ? clearance : null }),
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
