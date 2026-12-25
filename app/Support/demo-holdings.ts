import type { MobKey, PaddockKey } from './content/demo-livestock'
import type { ArableFieldKey } from './content/demo-arable'
import type { LonLat } from './geospatial/parcel-import'
import type { TransactionDb } from './transaction'
import { randomBytes, randomUUID } from 'node:crypto'
import { makeHash } from '@stacksjs/security'
import { assignRole } from '@stacksjs/auth/rbac'
import emailConfig from '../../config/email'
import teamConfig from '../../config/team'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import { recordHarvestLotEvent, listHarvestLots } from './agronomy/lot-traceability'
import { listFieldSprayLockouts, recordFieldSprayLockout } from './agronomy/phi-rei-lockout'
import { DEMO_ARABLE_FARM, DEMO_ARABLE_FIELDS, DEMO_ARABLE_FLIGHTS, DEMO_ARABLE_TREES, DEMO_UPCOMING_FLIGHTS } from './content/demo-arable'
import { DEMO_GROUND } from './content/demo-ground'
import { DEMO_ALARM, DEMO_DRIVES, DEMO_LIVESTOCK_FARM, DEMO_MOBS, DEMO_PADDOCKS, DEMO_PATROLS } from './content/demo-livestock'
import { surveySpec } from './drone/payload-surveys'
import { completeContractorTicket, createContractorTicket, listContractorTickets } from './fleet/contractor-tickets'
import { analyzeAndRecordFlightBlackbox, listFlightBlackboxRecords } from './fleet/flight-blackbox'
import { computeEasaLuhnMod36CheckChar } from './fleet/remote-id'
import { saveFlightTrack } from './flight-recordings'
import { surveyOf } from './geospatial/field-gates'
import { fromFieldSpace, parcelRepresentativePoint, projectRingToFieldSpace, toFieldSpace } from './geospatial/parcel-import'
import { envelopeFor } from './herding/envelope'
import { envelopeContextForHerd, findSurveyedGate, ring } from './herding/moves/inputs'
import { grantSupportViewRole } from './impersonation'
import { createInboxNotification } from './notifications/inbox'
import { moveGeoPath, routeFrame, surveyRevision } from './herding/moves/route'
import { corridorClearanceM, planCorridor } from './herding/planner'
import { listVeterinaryTreatments, recordVeterinaryTreatment } from './herding/veterinary-withdrawal'
import { scoreMoveOutcome } from './herding/welfare-report'
import { pointInRing, vec } from './herding/geometry'
import { sampleDrive, sampleGround, sampleSurvey } from './sample-flights'
import { computeIncidentChainHash, SECURITY_GENESIS_HASH } from './security/privacy'
import { seedSecurityBaselineForFarm } from './security/seed'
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
export const DEMO_LIVESTOCK_OWNER_EMAIL = 'sonnenau@demo.openfarm.ing'
export const DEMO_ADOPTER_EMAIL = 'adopter@demo.openfarm.ing'

type Row = Record<string, any>

/** Valid full EASA operator registration number with verified Luhn mod 36 check digit. */
function demoOperatorId(base12: string, secret3: string): string {
  const check = computeEasaLuhnMod36CheckChar(`${base12}${secret3}`)
  return `DEU${base12}${check}-${secret3}`
}

/** Valid CTA-2063-A serial number + EASA logbook fields so demo drones appear airworthy. */
function demoDroneLogbook(spec: {
  serial: string
  opBase: string
  opSecret: string
  cycles: number
  hoursSinceInspection: number
  lat: number
  lon: number
}, now: Date) {
  const insuranceExpiry = new Date(now.getTime() + 310 * 86_400_000).toISOString().slice(0, 10)
  return {
    serial_number: spec.serial,
    operator_registration_id: demoOperatorId(spec.opBase, spec.opSecret),
    insurance_expires_at: insuranceExpiry,
    battery_cycles: spec.cycles,
    hours_since_inspection: spec.hoursSinceInspection,
    latitude: spec.lat,
    longitude: spec.lon,
    last_seen_at: new Date(now.getTime() - 25 * 60_000).toISOString(),
  }
}

/** Cryptographically valid incident chain record matching `buddy security:verify-chain`. */
function chainedDemoIncident(params: {
  farmId: number
  fieldId: number | null
  prevHash: string
  threatKind: string
  subject: string
  severity: 'low' | 'medium' | 'high' | 'critical'
  escalationTier: number
  confidence: number
  status: 'open' | 'verifying' | 'resolved'
  zoneLabel: string
  verificationPlatform: string
  summary: string
  atIso: string
  closedAtIso?: string
}) {
  const payload = {
    farmId: params.farmId,
    threatKind: params.threatKind,
    subject: params.subject,
    severity: params.severity,
    zoneLabel: params.zoneLabel,
    triggers: [],
    deterrence: null,
  }
  const evidenceSha = computeIncidentChainHash(params.prevHash, payload, params.atIso)
  const responseLog: Array<Record<string, unknown>> = [
    { at: params.atIso, actor: 'system:fusion', action: 'incident_opened' },
  ]
  if (params.closedAtIso)
    responseLog.push({ at: params.closedAtIso, actor: 'demonstration', action: 'resolve' })
  return {
    row: {
      farm_id: params.farmId,
      field_id: params.fieldId,
      threat_kind: params.threatKind,
      subject: params.subject,
      severity: params.severity,
      escalation_tier: params.escalationTier,
      confidence: params.confidence,
      status: params.status,
      zone_label: params.zoneLabel,
      verification_platform: params.verificationPlatform,
      fused_triggers: '[]',
      response_log: JSON.stringify(responseLog),
      min_standoff_m: 30,
      privacy_masked: true,
      boundary_compliant: true,
      summary: params.summary,
      legal_hold: false,
      prev_hash: params.prevHash,
      evidence_sha256: evidenceSha,
    },
    evidenceSha,
  }
}

/** The holdings nobody runs. One left over from a deleted account is not one of them. */
export async function demonstrationHoldings(): Promise<number[]> {
  const rows = await db.unsafe<{ id: unknown }>(`SELECT farms.id FROM farms LEFT JOIN users ON users.id = farms.user_id
    WHERE farms.deleted_at IS NULL AND farms.slug NOT LIKE 'erased-%'
      AND (farms.user_id IS NULL OR lower(users.email) = ? OR lower(users.email) LIKE '%@demo.openfarm.ing')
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

    const yardSurvey = surveyColumns(DEMO_PADDOCKS[0]!.ring)
    const drone = (callsign: string, payload: string, hours: number, serial: string, opBase: string, cycles: number, sinceInsp: number) => add('drones', {
      farm_id: farmId,
      callsign,
      model: 'Scout Class B',
      payload,
      status: 'docked',
      station: DEMO_PADDOCKS[0]!.name,
      battery_percent: 98,
      flight_hours: hours,
      ...demoDroneLogbook({ serial, opBase, opSecret: 'sn1', cycles, hoursSinceInspection: sinceInsp, lat: yardSurvey.latitude, lon: yardSurvey.longitude }, now),
    })
    const [watcher, herder] = [
      await drone('OF-SONNE-1', 'thermal', 38, 'OFRMA2026000101', 'sonne0000101', 64, 8.5),
      await drone('OF-SONNE-2', 'speaker', 21, 'OFRMA2026000102', 'sonne0000102', 41, 6.0),
    ]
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

    const alarmIncident = chainedDemoIncident({
      farmId,
      fieldId: paddocks.get(DEMO_ALARM.paddock)!,
      prevHash: SECURITY_GENESIS_HASH,
      threatKind: 'intruder',
      subject: DEMO_ALARM.subject,
      severity: 'medium',
      escalationTier: 2,
      confidence: 0.86,
      status: 'resolved',
      zoneLabel: DEMO_ALARM.zone,
      verificationPlatform: 'drone',
      summary: DEMO_ALARM.summary,
      atIso: DEMO_ALARM.at,
      closedAtIso: DEMO_ALARM.closedAt,
    })
    await add('security_incidents', alarmIncident.row, DEMO_ALARM.at)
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

/** Ensures a non-privileged, verified demo account exists (locked password: admins view via audited impersonation). */
async function ensureDemoUserId(trx: TransactionDb, email: string, name: string, stamp: string): Promise<number> {
  const normalized = email.trim().toLowerCase()
  const existing = await trx.selectFrom('users').select(['id', 'email_verified_at']).where('email', '=', normalized).executeTakeFirst() as Row | undefined
  if (existing?.id) {
    if (!existing.email_verified_at)
      await trx.updateTable('users').set({ email_verified_at: stamp, updated_at: stamp } as never).where('id', '=', Number(existing.id)).execute()
    return Number(existing.id)
  }
  const created = await trx.insertInto('users').values({
    name,
    email: normalized,
    password: `!demo-locked-${randomBytes(16).toString('hex')}`,
    email_verified_at: stamp,
    created_at: stamp,
    updated_at: stamp,
  } as never).returning(['id']).executeTakeFirstOrThrow() as Row
  return Number(created.id)
}

/** Ensures a non-privileged demo adopter account exists for seeded orchard tree adoptions. */
async function ensureDemoAdopterId(trx: TransactionDb, stamp: string): Promise<number> {
  return ensureDemoUserId(trx, DEMO_ADOPTER_EMAIL, 'Hannah Weber', stamp)
}

/** Write the arable & heritage orchard demonstration holding, once. Returns whether it was added. */
export async function addArableOrchardHolding(now = new Date()): Promise<boolean> {
  return inTransaction(async (trx) => {
    const existingBySlug = await trx.selectFrom('farms')
      .select(['id'])
      .where('deleted_at', 'is', null)
      .where('slug', '=', DEMO_ARABLE_FARM.slug)
      .executeTakeFirst()
    const existingByName = existingBySlug?.id
      ? existingBySlug
      : await trx.selectFrom('farms')
          .select(['id'])
          .where('deleted_at', 'is', null)
          .where('name', '=', DEMO_ARABLE_FARM.name)
          .where('user_id', 'is', null)
          .executeTakeFirst()
    if (existingByName?.id)
      return false

    const stamp = now.toISOString()
    const add = async (table: string, values: Row, createdAt = stamp): Promise<number> => {
      const row = await trx.insertInto(table as 'farms').values({ uuid: randomUUID(), ...values, created_at: createdAt, updated_at: createdAt } as never).returning(['id']).executeTakeFirstOrThrow()
      return Number(row.id)
    }

    const totalHa = Number(DEMO_ARABLE_FIELDS.reduce((sum, f) => sum + areaHectares(f.ring), 0).toFixed(1))
    const farmId = await add('farms', { ...DEMO_ARABLE_FARM, hectares: totalHa })

    const fieldsByKey = new Map<ArableFieldKey, { id: number, name: string, crop: string, eppoCode: string, hectares: number, latitude: number, longitude: number, ring: readonly LonLat[], bbox: ReturnType<typeof projectRingToFieldSpace>['bbox'] }>()
    for (const field of DEMO_ARABLE_FIELDS) {
      const survey = surveyColumns(field.ring)
      const { bbox } = projectRingToFieldSpace(field.ring)
      const id = await add('fields', {
        farm_id: farmId,
        name: field.name,
        slug: `${DEMO_ARABLE_FARM.slug}-${field.key}`,
        crop: field.crop,
        status: 'active',
        exclusions: '[]',
        gates: '[]',
        ...survey,
      })
      fieldsByKey.set(field.key, { id, name: field.name, crop: field.crop, eppoCode: field.eppoCode, hectares: survey.hectares, latitude: survey.latitude, longitude: survey.longitude, ring: field.ring, bbox })
    }

    const homeField = fieldsByKey.get('oberer')!
    const drones = [
      await add('drones', {
        farm_id: farmId,
        callsign: 'OF-WEIDE-1',
        model: 'Scout Class B',
        payload: 'multispectral',
        status: 'docked',
        station: 'Weidenhof North Dock',
        battery_percent: 96,
        flight_hours: 142.5,
        ...demoDroneLogbook({ serial: 'OFRMA2026000201', opBase: 'weide0000201', opSecret: 'wd1', cycles: 94, hoursSinceInspection: 11.5, lat: homeField.latitude, lon: homeField.longitude }, now),
      }),
      await add('drones', {
        farm_id: farmId,
        callsign: 'OF-WEIDE-2',
        model: 'Scout Class A',
        payload: 'thermal',
        status: 'docked',
        station: 'Weidenhof South Barn',
        battery_percent: 100,
        flight_hours: 68.0,
        ...demoDroneLogbook({ serial: 'OFRMA2026000202', opBase: 'weide0000202', opSecret: 'wd2', cycles: 48, hoursSinceInspection: 7.0, lat: homeField.latitude + 0.002, lon: homeField.longitude - 0.002 }, now),
      }),
    ]

    // Paused / requested so the production scheduler never auto-dispatches jobs on a demo holding.
    for (const [slug, status, days] of [
      ['targeted-weed-control', 'paused', 14],
      ['plant-disease-detection', 'paused', 14],
      ['pest-monitoring', 'paused', 21],
      ['precision-fertilisation', 'paused', 30],
      ['yield-forecasting', 'paused', 30],
      ['wildlife-rescue', 'requested', 14],
    ] as const) {
      await add('farm_capabilities', {
        farm_id: farmId,
        feature_slug: slug,
        status,
        cadence_days: days,
        approved_at: status === 'requested' ? null : stamp,
      })
    }

    const yearStartMs = Date.UTC(now.getUTCFullYear(), 0, 2)
    const flightAt = (daysAgo: number, hourUtc: number, clampCurrentYear = false): string => {
      const rawMs = now.getTime() - daysAgo * 86_400_000
      const targetMs = clampCurrentYear ? Math.max(yearStartMs, rawMs) : rawMs
      const d = new Date(targetMs)
      d.setUTCHours(hourUtc, 15, 0, 0)
      return d.toISOString()
    }

    const missionIdsByKey = new Map<string, { id: number, flownAt: string, fieldKey: ArableFieldKey }>()
    // Oldest first so newer flights get higher ids.
    const sortedFlights = [...DEMO_ARABLE_FLIGHTS].sort((a, b) => b.daysAgo - a.daysAgo)
    for (const flight of sortedFlights) {
      const field = fieldsByKey.get(flight.field)!
      const clamp = flight.key === 'oberer-weed-pre' || flight.key === 'oberer-weed-post' || flight.key === 'kirchweg-pest-pre' || flight.key === 'kirchweg-pest-post'
      const flownAt = flightAt(flight.daysAgo, flight.hourUtc, clamp)
      const missionId = await add('missions', {
        farm_id: farmId,
        field_id: field.id,
        drone_id: drones[flight.droneIndex]!,
        purpose: flight.purpose,
        status: 'complete',
        flown_at: flownAt,
        hectares_covered: field.hectares,
        duration_minutes: flight.minutes,
        summary: flight.summary,
      }, flownAt)
      missionIdsByKey.set(flight.key, { id: missionId, flownAt, fieldKey: flight.field })

      for (const finding of flight.findings) {
        const at = insideOutline(fromFieldSpace([finding.x, finding.y], field.bbox), field.ring)
        const [x, y] = toFieldSpace(at, field.bbox)
        await add('detections', {
          farm_id: farmId,
          mission_id: missionId,
          field_id: field.id,
          kind: finding.kind,
          label: finding.label,
          severity: finding.severity,
          status: finding.status,
          confidence: finding.confidence,
          area_m2: finding.area_m2,
          x: Number(x.toFixed(4)),
          y: Number(y.toFixed(4)),
          latitude: Number(at[1].toFixed(6)),
          longitude: Number(at[0].toFixed(6)),
        }, flownAt)
      }
    }

    // Two upcoming scheduled flights so the flights console shows both upcoming and history.
    for (const up of DEMO_UPCOMING_FLIGHTS) {
      const field = fieldsByKey.get(up.field)!
      const fromDay = new Date(now.getTime() + up.daysAheadFrom * 86_400_000).toISOString().slice(0, 10)
      const untilDay = new Date(now.getTime() + up.daysAheadUntil * 86_400_000).toISOString().slice(0, 10)
      await add('missions', {
        farm_id: farmId,
        field_id: field.id,
        drone_id: drones[up.droneIndex]!,
        purpose: up.purpose,
        status: 'scheduled',
        planned_from: fromDay,
        planned_until: untilDay,
        hectares_covered: 0,
        duration_minutes: 0,
      })
    }

    // Confirmed spot-spray passes so overview treated %, seasons before/after, and sustainability ledger show real reductions.
    const confirmedPasses = [
      {
        missionKey: 'oberer-weed-pre',
        product: 'Atlantis Flex (Spot)',
        bvl: '008256-00',
        rateLPerHa: 0.33,
        share: 0.24,
        bbch: 29,
        targetEppo: 'ALOMY',
        beeClass: 'B4',
        delayDays: 3,
      },
      {
        missionKey: 'kirchweg-pest-pre',
        product: 'Mospilan SG (Headland)',
        bvl: '005655-00',
        rateLPerHa: 0.2,
        share: 0.28,
        bbch: 16,
        targetEppo: 'PSYLC',
        beeClass: 'B4',
        delayDays: 2,
      },
    ] as const

    for (const pass of confirmedPasses) {
      const ref = missionIdsByKey.get(pass.missionKey)
      if (!ref)
        continue
      const field = fieldsByKey.get(ref.fieldKey)!
      const treatedHa = Number((field.hectares * pass.share).toFixed(2))
      const appliedAt = new Date(Math.min(now.getTime() - 2 * 86_400_000, Date.parse(ref.flownAt) + pass.delayDays * 86_400_000)).toISOString()
      const revision = `demo-rev-${farmId}-${pass.missionKey}`
      const mapId = await add('treatment_maps', {
        farm_id: farmId,
        mission_id: ref.id,
        field_id: field.id,
        product: pass.product,
        zones: JSON.stringify([{ x: 0.15, y: 0.2, w: 0.25, h: 0.25, rate: 140 }]),
        treated_hectares: treatedHa,
        field_hectares: field.hectares,
        rate_per_hectare: Math.round(pass.rateLPerHa * 100),
        format: 'isoxml',
        status: 'applied',
        approval_snapshot: JSON.stringify({ revision }),
        notes: 'Targeted section-control prescription generated from drone scouting pass.',
      }, appliedAt)

      const lockoutId = `demo-lock-${farmId}-${mapId}`
      const retainUntil = `${new Date(appliedAt).getUTCFullYear() + 3}-12-31`
      const evidence = {
        entryId: lockoutId,
        mapId,
        revision,
        operatorId: 0,
        appliedAt,
        fieldName: field.name,
        productName: pass.product,
        bvlRegistrationNo: pass.bvl,
        crop: field.crop,
        eppoCode: field.eppoCode,
        targetOrganismEppo: pass.targetEppo,
        growthStageBbch: pass.bbch,
        typeOfUse: 'surface_treatment',
        beeClass: pass.beeClass,
        rateLPerHa: pass.rateLPerHa,
        treatedHectares: treatedHa,
        fieldHectares: field.hectares,
        operatorName: 'M. Lindner',
        operatorCertificateId: 'MV-SKN-2024-1182',
        applicationStartTime: appliedAt.slice(11, 16),
        windSpeedMs: 2.1,
        deltaTC: 4.5,
        waterwayBufferM: 12,
        retainUntil,
        location: { kind: 'coordinates', value: `${field.latitude.toFixed(6)}, ${field.longitude.toFixed(6)}` },
      }
      await trx.insertInto('confirmed_applications').values({
        lockout_id: lockoutId,
        farm_id: farmId,
        field_id: field.id,
        treatment_map_id: mapId,
        applied_at: appliedAt,
        recorded_at: appliedAt,
        operator_id: 0,
        evidence: JSON.stringify(evidence),
      } as never).execute()
    }

    // One ready (prescribed, not yet sprayed) map on Am Bachlauf.
    const bachlaufRef = missionIdsByKey.get('bachlauf-disease')
    if (bachlaufRef) {
      const field = fieldsByKey.get('bachlauf')!
      await add('treatment_maps', {
        farm_id: farmId,
        mission_id: bachlaufRef.id,
        field_id: field.id,
        product: 'Revystar XL (Zone)',
        zones: JSON.stringify([{ x: 0.35, y: 0.3, w: 0.3, h: 0.3, rate: 120 }]),
        treated_hectares: Number((field.hectares * 0.22).toFixed(2)),
        field_hectares: field.hectares,
        rate_per_hectare: 120,
        format: 'isoxml',
        status: 'ready',
        notes: 'Awaiting dry spray window for east brook margin.',
      }, bachlaufRef.flownAt)
    }

    // Two cryptographically valid security incidents (one resolved, one open verifying).
    const firstAt = new Date(now.getTime() - 9 * 86_400_000).toISOString()
    const firstClosed = new Date(now.getTime() - 9 * 86_400_000 + 22 * 60_000).toISOString()
    const inc1 = chainedDemoIncident({
      farmId,
      fieldId: fieldsByKey.get('oberer')!.id,
      prevHash: SECURITY_GENESIS_HASH,
      threatKind: 'intruder',
      subject: 'vehicle',
      severity: 'medium',
      escalationTier: 2,
      confidence: 0.89,
      status: 'resolved',
      zoneLabel: 'North yard gate',
      verificationPlatform: 'drone',
      summary: 'Unscheduled van entered the diesel yard approach after dusk. Driver turned around after floodlight check.',
      atIso: firstAt,
      closedAtIso: firstClosed,
    })
    await add('security_incidents', inc1.row, firstAt)

    const secondAt = new Date(now.getTime() - 4 * 3_600_000).toISOString()
    const inc2 = chainedDemoIncident({
      farmId,
      fieldId: fieldsByKey.get('bachlauf')!.id,
      prevHash: inc1.evidenceSha,
      threatKind: 'theft_fuel',
      subject: 'person',
      severity: 'high',
      escalationTier: 2,
      confidence: 0.84,
      status: 'verifying',
      zoneLabel: 'Diesel tank bay',
      verificationPlatform: 'drone',
      summary: 'Ultrasonic fuel sensor dip coincided with gate contact alert; drone dispatched to 30 m standoff for operator confirmation.',
      atIso: secondAt,
    })
    await add('security_incidents', inc2.row, secondAt)

    return true
  }, sqliteWriteOptions())
}

/** Seeds the orchard tree adoption catalog, updates, adoptions and shipments for `farmId` if it has none. */
async function seedDemoTreesForHolding(farmId: number, now: Date): Promise<number> {
  return inTransaction(async (trx) => {
    const existing = await trx.selectFrom('tree_offerings').select(['id']).where('farm_id', '=', farmId).executeTakeFirst()
    if (existing?.id)
      return 0

    const stamp = now.toISOString()
    const add = async (table: string, values: Row, createdAt = stamp): Promise<number> => {
      const row = await trx.insertInto(table as 'tree_offerings').values({ uuid: randomUUID(), ...values, created_at: createdAt, updated_at: createdAt } as never).returning(['id']).executeTakeFirstOrThrow()
      return Number(row.id)
    }

    const fields = await trx.selectFrom('fields').select(['id', 'name']).where('farm_id', '=', farmId).execute() as Row[]
    const fieldIdByName = new Map(fields.map(f => [String(f.name), Number(f.id)]))
    const adopterId = await ensureDemoAdopterId(trx, stamp)
    const nextYearIso = new Date(now.getTime() + 365 * 86_400_000).toISOString()
    let written = 0

    for (const spec of DEMO_ARABLE_TREES) {
      const takenSlug = await trx.selectFrom('tree_offerings').select(['id']).where('slug', '=', spec.slug).executeTakeFirst()
      if (takenSlug?.id)
        continue
      const targetFieldName = DEMO_ARABLE_FIELDS.find(f => f.key === spec.field)?.name ?? ''
      const offeringId = await add('tree_offerings', {
        farm_id: farmId,
        field_id: fieldIdByName.get(targetFieldName) ?? fields[0]?.id ?? null,
        slug: spec.slug,
        name: spec.name,
        species: spec.species,
        variety: spec.variety,
        tree_code: spec.treeCode,
        region: DEMO_ARABLE_FARM.region,
        story: spec.story,
        planted_year: spec.plantedYear,
        latitude: spec.latitude,
        longitude: spec.longitude,
        annual_price_cents: spec.annualPriceCents,
        currency: 'eur',
        billing_interval: 'year',
        shipments_per_year: spec.shipmentsPerYear,
        harvest_months: spec.harvestMonths,
        box_weight_kg: spec.boxWeightKg,
        box_contents: spec.boxContents,
        capacity: spec.capacity,
        status: 'active',
      })
      written++

      for (const update of spec.updates) {
        const recordedAt = new Date(now.getTime() - update.daysAgo * 86_400_000).toISOString().slice(0, 10)
        await add('tree_updates', {
          tree_offering_id: offeringId,
          farm_id: farmId,
          stage: update.stage,
          title: update.title,
          body: update.body,
          canopy_health_pct: update.canopyHealthPct,
          rainfall_mm: update.rainfallMm,
          recorded_at: recordedAt,
        })
      }

      if (spec.adoption) {
        const startedAt = new Date(now.getTime() - 95 * 86_400_000).toISOString()
        const adoptionId = await add('tree_adoptions', {
          tree_offering_id: offeringId,
          farm_id: farmId,
          user_id: adopterId,
          provider_subscription_id: `local_demo_${spec.slug}`,
          billing_mode: 'local',
          status: 'active',
          tree_nickname: spec.adoption.nickname,
          dedication: spec.adoption.dedication,
          quantity: 1,
          unit_price_cents: spec.annualPriceCents,
          currency: 'eur',
          billing_interval: 'year',
          shipments_per_year: spec.shipmentsPerYear,
          shipping_name: spec.adoption.shippingName,
          shipping_address: spec.adoption.shippingAddress,
          current_period_end: nextYearIso,
          cancel_at_period_end: false,
          started_at: startedAt,
        }, startedAt)

        for (const box of spec.adoption.shipments) {
          await add('tree_shipments', {
            tree_adoption_id: adoptionId,
            tree_offering_id: offeringId,
            farm_id: farmId,
            season_label: box.seasonLabel,
            status: box.status,
            scheduled_for: box.scheduledFor,
            harvested_at: box.status !== 'scheduled' ? new Date(now.getTime() - 28 * 86_400_000).toISOString() : null,
            shipped_at: box.status === 'shipped' || box.status === 'delivered' ? new Date(now.getTime() - 10 * 86_400_000).toISOString() : null,
            delivered_at: box.status === 'delivered' ? new Date(now.getTime() - 6 * 86_400_000).toISOString() : null,
            weight_kg: box.weightKg,
            carrier: box.carrier,
            tracking_code: box.trackingCode || null,
            notes: box.notes,
          })
        }
      }
    }

    return written
  }, sqliteWriteOptions())
}

/**
 * Enriches the rich demonstration holdings (`Weidehof Sonnenau` and `Landgut Weidenhof`)
 * with complete airworthy drone logbooks, security baselines, orchard trees, flight
 * blackbox telemetry, contractor work tickets, harvest lots, spray lockouts, and
 * veterinary records so every dashboard page opens with authentic data. Idempotent.
 */
export async function enrichDemonstrationOperations(now = new Date()): Promise<number> {
  const holdings = await demonstrationHoldings()
  let touched = 0

  for (const farmId of holdings) {
    const farm = await db.selectFrom('farms').select(['id', 'name', 'slug', 'user_id']).where('id', '=', farmId).executeTakeFirst() as Row | undefined
    if (!farm)
      continue
    const isLivestock = farm.slug === DEMO_LIVESTOCK_FARM.slug
    const isArable = farm.slug === DEMO_ARABLE_FARM.slug || farm.name === DEMO_ARABLE_FARM.name
    if (!isLivestock && !isArable)
      continue

    // 0. Attach each rich demo holding to its own non-privileged dummy farmer account
    //    so admins can inspect them as real owners via audited support viewing.
    if (farm.user_id == null) {
      const ownerId = await inTransaction(async (trx) => {
        return isArable
          ? ensureDemoUserId(trx, DEMO_LOGIN, 'Martin Lindner (Demo)', now.toISOString())
          : ensureDemoUserId(trx, DEMO_LIVESTOCK_OWNER_EMAIL, 'Sabine Huber (Demo)', now.toISOString())
      }, sqliteWriteOptions())
      await db.updateTable('farms').set({ user_id: ownerId, updated_at: now.toISOString() } as never).where('id', '=', farmId).execute()
      farm.user_id = ownerId
      touched++
    }

    // 1. Backfill valid EASA drone logbooks on demo drones lacking papers.
    const drones = await db.selectFrom('drones').selectAll().where('farm_id', '=', farmId).orderBy('id', 'asc').execute() as Row[]
    const firstField = await db.selectFrom('fields').select(['id', 'name', 'latitude', 'longitude']).where('farm_id', '=', farmId).orderBy('id', 'asc').executeTakeFirst() as Row | undefined
    for (const [idx, drone] of drones.entries()) {
      if (drone.operator_registration_id && drone.insurance_expires_at && drone.battery_cycles != null && drone.hours_since_inspection != null)
        continue
      const prefix = isLivestock ? 'sonne' : 'weide'
      const serialNum = String(100 + farmId * 10 + idx).padStart(4, '0')
      const logbook = demoDroneLogbook({
        serial: `OFRMA202600${serialNum}`,
        opBase: `${prefix}000${serialNum}`,
        opSecret: `d${idx + 1}x`,
        cycles: 42 + idx * 24,
        hoursSinceInspection: 6.5 + idx * 3,
        lat: Number(firstField?.latitude ?? 52.5),
        lon: Number(firstField?.longitude ?? 11.5),
      }, now)
      await db.updateTable('drones').set({
        model: String(drone.model || 'Scout Class B').includes('Class') ? drone.model : 'Scout Class B',
        ...logbook,
        updated_at: now.toISOString(),
      } as never).where('id', '=', Number(drone.id)).execute()
      touched++
    }

    // 2. Repair legacy Weidehof Sonnenau demo incident hash if it predates system:fusion chaining.
    if (isLivestock) {
      const incidents = await db.selectFrom('security_incidents').selectAll().where('farm_id', '=', farmId).orderBy('id', 'asc').execute() as Row[]
      if (incidents.length === 1) {
        const inc = incidents[0]!
        let logArr: Array<Record<string, unknown>> = []
        try { logArr = JSON.parse(String(inc.response_log ?? '[]')) }
        catch { logArr = [] }
        if (logArr[0]?.actor !== 'system:fusion') {
          const fixed = chainedDemoIncident({
            farmId,
            fieldId: inc.field_id != null ? Number(inc.field_id) : null,
            prevHash: SECURITY_GENESIS_HASH,
            threatKind: String(inc.threat_kind || 'intruder'),
            subject: String(inc.subject || DEMO_ALARM.subject),
            severity: (['low', 'medium', 'high', 'critical'].includes(String(inc.severity)) ? String(inc.severity) : 'medium') as 'medium',
            escalationTier: Number(inc.escalation_tier ?? 2),
            confidence: Number(inc.confidence ?? 0.86),
            status: 'resolved',
            zoneLabel: String(inc.zone_label || DEMO_ALARM.zone),
            verificationPlatform: String(inc.verification_platform || 'drone'),
            summary: String(inc.summary || DEMO_ALARM.summary),
            atIso: DEMO_ALARM.at,
            closedAtIso: DEMO_ALARM.closedAt,
          })
          await db.updateTable('security_incidents').set({
            response_log: fixed.row.response_log,
            prev_hash: fixed.row.prev_hash,
            evidence_sha256: fixed.row.evidence_sha256,
            updated_at: now.toISOString(),
          } as never).where('id', '=', Number(inc.id)).execute()
          touched++
        }
      }
    }

    // 3. Seed security perimeter zone, 7 sensors, authorized passes, and SORA/GDPR permit.
    const secSeed = await seedSecurityBaselineForFarm(farmId, now)
    if (secSeed.zoneCreated || secSeed.sensorsCreated > 0 || secSeed.passesCreated > 0 || secSeed.permitCreated)
      touched++

    // 4. Seed orchard trees, updates, adoptions and shipments on Landgut Weidenhof,
    //    and ensure any seeded confirmed_applications carry full statutory spray evidence.
    if (isArable) {
      touched += await seedDemoTreesForHolding(farmId, now)
      const demoApps = await db.selectFrom('confirmed_applications')
        .selectAll()
        .where('farm_id', '=', farmId)
        .execute() as Row[]
      for (const appRow of demoApps) {
        if (!String(appRow.lockout_id ?? '').startsWith('demo-lock-'))
          continue
        let parsed: Record<string, unknown> = {}
        try { parsed = JSON.parse(String(appRow.evidence ?? '{}')) }
        catch { parsed = {} }
        if (parsed.entryId && parsed.revision && parsed.retainUntil && Number.isFinite(Number(parsed.windSpeedMs)))
          continue
        const mapId = Number(appRow.treatment_map_id)
        const fieldRow = await db.selectFrom('fields').select(['name']).where('id', '=', Number(appRow.field_id)).executeTakeFirst() as Row | undefined
        const revision = `demo-rev-${farmId}-${mapId}`
        const appliedAt = String(appRow.applied_at)
        const retainUntil = `${new Date(appliedAt).getUTCFullYear() + 3}-12-31`
        const updatedEvidence = {
          ...parsed,
          entryId: String(appRow.lockout_id),
          mapId,
          revision,
          operatorId: Number(appRow.operator_id ?? 0),
          appliedAt,
          fieldName: String(parsed.fieldName || fieldRow?.name || 'Field'),
          windSpeedMs: Number.isFinite(Number(parsed.windSpeedMs)) ? Number(parsed.windSpeedMs) : 2.1,
          deltaTC: Number.isFinite(Number(parsed.deltaTC)) ? Number(parsed.deltaTC) : 4.5,
          waterwayBufferM: Number.isFinite(Number(parsed.waterwayBufferM)) ? Number(parsed.waterwayBufferM) : 12,
          retainUntil,
        }
        await db.updateTable('treatment_maps').set({ approval_snapshot: JSON.stringify({ revision }) } as never).where('id', '=', mapId).execute()
        await db.updateTable('confirmed_applications').set({ evidence: JSON.stringify(updatedEvidence) } as never).where('id', '=', Number(appRow.id)).execute()
        touched++
      }
    }

    // 5. Seed flight blackbox records linked to the latest completed flights.
    if (listFlightBlackboxRecords(farmId).length === 0) {
      const recentFlights = await db.selectFrom('missions')
        .select(['id', 'purpose', 'flown_at', 'duration_minutes', 'drone_id'])
        .where('farm_id', '=', farmId)
        .where('status', '=', 'complete')
        .where('flown_at', 'is not', null)
        .orderBy('id', 'desc')
        .limit(3)
        .execute() as Row[]
      const refreshedDrones = await db.selectFrom('drones').select(['id', 'serial_number', 'callsign']).where('farm_id', '=', farmId).execute() as Row[]
      const serialById = new Map(refreshedDrones.map(d => [Number(d.id), String(d.serial_number || d.callsign)]))
      for (const [idx, fl] of recentFlights.entries()) {
        const flownMs = Date.parse(String(fl.flown_at))
        const safeFlownAt = Number.isFinite(flownMs) && flownMs <= now.getTime()
          ? new Date(flownMs).toISOString()
          : new Date(now.getTime() - (idx + 2) * 86_400_000).toISOString()
        analyzeAndRecordFlightBlackbox({
          farmId,
          flightId: `mission-${fl.id}`,
          assetSerial: serialById.get(Number(fl.drone_id)) ?? `OF-DEMO-${farmId}`,
          missionPurpose: String(fl.purpose || 'field-mapping'),
          durationMinutes: Math.max(8, Number(fl.duration_minutes || 15)),
          maxCellVoltageSagV: Number((0.14 + idx * 0.03).toFixed(2)),
          maxMotorTempDeltaC: Number((5.2 + idx * 1.4).toFixed(1)),
          rmsVibrationMs2: Number((12.4 + idx * 2.1).toFixed(1)),
          rtkFixLossPercent: Number((0.8 + idx * 0.6).toFixed(1)),
          minBatteryReservePercent: Math.max(28, 44 - idx * 5),
          flownAt: safeFlownAt,
        }, now)
        touched++
      }
    }

    // 6. Seed contractor work tickets (1 completed & billable, 1 dispatched).
    if (listContractorTickets(farmId).length === 0) {
      const fieldName = String(firstField?.name ?? 'Main block')
      const done = createContractorTicket({
        farmId,
        contractorName: isLivestock ? 'Maschinenring Allgaeu GmbH' : 'Agrarservice Vorpommern eG',
        taskKind: isLivestock ? 'drone_scouting' : 'spot_spraying',
        fieldName,
        plannedHectares: isLivestock ? 14.0 : 18.5,
        rateEurPerHa: isLivestock ? 22.0 : 34.5,
      })
      completeContractorTicket({
        farmId,
        ticketId: done.ticketId,
        actualHectares: isLivestock ? 13.8 : 18.2,
        geofenceDeclared: true,
        windDeclared: true,
        declaredBy: 'demo@openfarm.ing',
        completedAt: new Date(now.getTime() - 6 * 86_400_000).toISOString(),
      })
      createContractorTicket({
        farmId,
        contractorName: isLivestock ? 'Zaunbau Oberbayern' : 'MR Nordost Lohnunternehmen',
        taskKind: isLivestock ? 'fertilizing' : 'drone_scouting',
        fieldName,
        plannedHectares: isLivestock ? 9.5 : 24.0,
        rateEurPerHa: isLivestock ? 28.0 : 19.5,
      })
      touched += 2
    }

    // 7. Seed EU 178/2002 harvest lots & active PHI/REI spray lockout on Landgut Weidenhof.
    if (isArable && firstField?.id) {
      if (listHarvestLots(farmId).length === 0) {
        const lotBaseTime = new Date(now.getTime() - 75 * 86_400_000).toISOString()
        recordHarvestLotEvent({
          farmId,
          lotCode: 'WW-2026-OA01',
          fieldId: Number(firstField.id),
          stage: 'harvest',
          crop: 'Winter wheat',
          variety: 'RGT Reform',
          tonnes: 148.5,
          moisturePct: 13.4,
          timestampIso: lotBaseTime,
        })
        recordHarvestLotEvent({
          farmId,
          lotCode: 'WW-2026-OA01',
          fieldId: Number(firstField.id),
          stage: 'silo_intake',
          crop: 'Winter wheat',
          variety: 'RGT Reform',
          tonnes: 148.5,
          moisturePct: 13.2,
          siloId: 'SILO-NORD-02',
          timestampIso: new Date(now.getTime() - 74 * 86_400_000).toISOString(),
        })
        touched += 2
      }
      if (listFieldSprayLockouts(farmId).length === 0) {
        recordFieldSprayLockout({
          farmId,
          fieldId: Number(firstField.id),
          fieldName: String(firstField.name),
          productName: 'Atlantis Flex (Spot)',
          activeIngredient: 'Mesosulfuron-methyl',
          sprayedAt: new Date(now.getTime() - 3 * 86_400_000).toISOString(),
          reiHours: 24,
          grazingBanDays: 14,
          phiDays: 35,
        })
        touched++
      }
    }

    // 8. Seed a recent TAMG veterinary record on Weidehof Sonnenau.
    if (isLivestock && listVeterinaryTreatments(farmId).length === 0) {
      const herd = await db.selectFrom('herds').select(['id', 'name', 'head_count']).where('farm_id', '=', farmId).orderBy('id', 'asc').executeTakeFirst() as Row | undefined
      if (herd?.id) {
        recordVeterinaryTreatment({
          farmId,
          herdId: Number(herd.id),
          herdName: String(herd.name),
          productName: 'Metacam 20 mg/ml',
          activeSubstances: ['Meloxicam'],
          isAntibiotic: false,
          treatedHeadCount: 2,
          totalHerdHeadCount: Math.max(2, Number(herd.head_count ?? 28)),
          treatmentDays: 2,
          administeredAt: new Date(now.getTime() - 4 * 86_400_000).toISOString(),
          milkWithdrawalDays: 5,
          meatWithdrawalDays: 15,
          vetPrescriptionRef: 'AuA-2026-BY-0412',
        })
        touched++
      }
    }
    // 9. Seed idempotent inbox notifications for the holding's demo owner so
    // the notification bell, drawer, and /dashboard/notifications show live items.
    const ownerId = Number(farm.user_id ?? 0)
    if (Number.isSafeInteger(ownerId) && ownerId > 0)
      touched += await seedDemoNotificationsForHolding(ownerId, farmId, String(farm.name ?? ''))
  }

  return touched
}

async function seedDemoNotificationsForHolding(userId: number, farmId: number, farmName: string): Promise<number> {
  let created = 0
  const before = (await Promise.resolve(
    db.selectFrom('notifications').select(['id']).where('user_id', '=', userId).execute() as Promise<Array<{ id: unknown }>>,
  ).catch(() => [])).length

  if (farmName === DEMO_ARABLE_FARM.name) {
    const highFindings = await Promise.resolve(
      db.selectFrom('detections')
        .select(['id', 'label', 'kind', 'severity', 'field_id'])
        .where('farm_id', '=', farmId)
        .where('status', '=', 'open')
        .where('severity', '=', 'high')
        .orderBy('id', 'asc')
        .limit(2)
        .execute() as Promise<Array<{ id: unknown, label: unknown, kind: unknown, severity: unknown, field_id: unknown }>>,
    ).catch(() => [])
    for (const f of highFindings) {
      await createInboxNotification(userId, {
        type: 'detection.high_severity',
        category: 'findings',
        severity: 'high',
        title: `High-severity finding: ${String(f.label)}`,
        body: `${farmName} · Open ${String(f.kind)} detection awaiting spot-treatment review.`,
        farmId,
        farmName,
        href: `/dashboard/detections?farm=${farmId}#detection-${Number(f.id)}-name`,
        sourceKey: `demo:finding:${farmId}:${Number(f.id)}`,
      })
    }
    await createInboxNotification(userId, {
      type: 'tree.shipment_dispatched',
      category: 'operations',
      severity: 'info',
      title: 'Harvest box dispatched: Boskoop Heritage Apple #04',
      body: `${farmName} · DHL GoGreen parcel en route to subscriber Hannah Weber.`,
      farmId,
      farmName,
      href: `/dashboard/trees?farm=${farmId}`,
      sourceKey: `demo:tree-shipment:${farmId}`,
    })
  }
  else if (farmName === DEMO_LIVESTOCK_FARM.name) {
    await createInboxNotification(userId, {
      type: 'incident.created',
      category: 'security',
      severity: 'high',
      title: 'Night perimeter alert on Weidehof Sonnenau',
      body: `${farmName} · Chained thermal-radar fusion event recorded at the south pasture gate.`,
      farmId,
      farmName,
      href: `/dashboard/security?farm=${farmId}`,
      sourceKey: `demo:security:${farmId}`,
    })
    await createInboxNotification(userId, {
      type: 'herd_move.completed',
      category: 'herding',
      severity: 'info',
      title: 'Herd rotation completed: Jungrinder',
      body: `${farmName} · Welfare score verified and flight track archived for replay.`,
      farmId,
      farmName,
      href: `/dashboard/herding?farm=${farmId}`,
      sourceKey: `demo:herding:${farmId}`,
    })
  }

  const after = (await Promise.resolve(
    db.selectFrom('notifications').select(['id']).where('user_id', '=', userId).execute() as Promise<Array<{ id: unknown }>>,
  ).catch(() => [])).length
  created = Math.max(0, after - before)
  return created
}

/** Collects every personal admin email configured in `config/team.ts` and `config/email.ts`. */
export function configuredAdminEmails(): Array<{ name: string, email: string }> {
  const domain = String(emailConfig.domain || 'openfarm.ing').trim().toLowerCase()
  const seen = new Set<string>()
  const out: Array<{ name: string, email: string }> = []
  const push = (rawEmail: string, rawName?: string) => {
    const email = rawEmail.includes('@') ? rawEmail.trim().toLowerCase() : `${rawEmail.trim().toLowerCase()}@${domain}`
    if (!email || email.startsWith('hello@') || seen.has(email))
      return
    seen.add(email)
    const local = email.split('@')[0] || 'Admin'
    const name = rawName?.trim() || `${local.charAt(0).toUpperCase()}${local.slice(1)}`
    out.push({ name, email })
  }

  for (const [key, addr] of Object.entries(teamConfig.members ?? {})) {
    if (typeof addr === 'string')
      push(addr, `${key.charAt(0).toUpperCase()}${key.slice(1)}`)
  }
  for (const entry of emailConfig.mailboxes ?? []) {
    const addr = typeof entry === 'string' ? entry : entry.email
    if (typeof addr === 'string')
      push(addr)
  }
  return out
}

/**
 * Local-development helper: ensures every configured team admin has a verified
 * account with the `admin` RBAC role so they can sign in and inspect every
 * demonstration holding immediately. Never run in production.
 */
export async function seedLocalAdminAccounts(password: string, now = new Date()): Promise<{ created: number, updated: number, admins: string[] }> {
  const stamp = now.toISOString()
  const passwordHash = await makeHash(password)
  const admins = configuredAdminEmails()
  let created = 0
  let updated = 0

  await db.unsafe('INSERT OR IGNORE INTO roles(name, guard_name, created_at, updated_at) VALUES (\'admin\', \'web\', ?, ?)', [stamp, stamp])

  for (const admin of admins) {
    const existing = await db.selectFrom('users').select(['id', 'email_verified_at']).where('email', '=', admin.email).executeTakeFirst() as Row | undefined
    let userId: number
    if (existing?.id) {
      userId = Number(existing.id)
      if (!existing.email_verified_at) {
        await db.updateTable('users').set({ email_verified_at: stamp, updated_at: stamp } as never).where('id', '=', userId).execute()
        updated++
      }
    }
    else {
      const row = await db.insertInto('users').values({
        name: admin.name,
        email: admin.email,
        password: passwordHash,
        email_verified_at: stamp,
        created_at: stamp,
        updated_at: stamp,
      } as never).returning(['id']).executeTakeFirstOrThrow() as Row
      userId = Number(row.id)
      created++
    }
    await assignRole({ id: userId }, 'admin')
    await grantSupportViewRole(userId, now)

    // Seed idempotent inbox notifications pointing admins directly at active demo findings & security alerts.
    const demoHoldings = await Promise.resolve(
      db.selectFrom('farms')
        .select(['id', 'name'])
        .where('deleted_at', 'is', null)
        .where('name', 'in', [DEMO_ARABLE_FARM.name, DEMO_LIVESTOCK_FARM.name])
        .execute() as Promise<Array<{ id: unknown, name: unknown }>>,
    ).catch(() => [])
    for (const dh of demoHoldings)
      await seedDemoNotificationsForHolding(userId, Number(dh.id), String(dh.name))
  }

  return { created, updated, admins: admins.map(a => a.email) }
}
