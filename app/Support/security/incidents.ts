import type { DeterrenceSpecies, ProtectedSpeciesRule, QuietZoneSector } from './deterrence'
import type { AuthorizedPresenceRecord, SensorTriggerSignal, SiteWeatherSnapshot } from './fusion'
import type { SecurityMode } from './modes'
import { randomUUID } from 'node:crypto'
import type { WriteOf } from '@stacksjs/database'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import { dispatch } from '@stacksjs/events'
import { isUniqueViolation } from '@stacksjs/orm'
import { validateOutboundWebhookDns, validateOutboundWebhookUrl } from '../integrations/webhooks'
import { log } from '@stacksjs/logging'
import AuthorizedPresence from '../../Models/AuthorizedPresence'
import PerimeterZone from '../../Models/PerimeterZone'
import SecurityIncident from '../../Models/SecurityIncident'
import SecurityPermit from '../../Models/SecurityPermit'
import SecuritySensor from '../../Models/SecuritySensor'
import { planNonLethalResponse } from './deterrence'
import { HOLDING_FEATURES, isHoldingFeatureEnabled } from './feature-killswitch'
import { fuseSecurityTriggers } from './fusion'
import { isValidSecurityMode, resolveSecurityMode, SECURITY_MODE_LIST } from './modes'
import { recordHoldingAudit } from './holding-audit'
import { requireAppKeyMaterial } from './key-material'
import {
  buildSecurityEvidenceManifest,
  canonicalJson,
  computeIncidentChainHash,
  computeSecurityRetentionExpiry,
  computeZoneDigest,
  incidentPurgeReceipt,
  isIncidentEligibleForPurge,
  parsePrivacyMasks,
  SECURITY_GENESIS_HASH,
  sha256Hex,
} from './privacy'
import type { SystemAbortReason } from '../herding/moves'
import { emitMoveUpdated, STOP_CLEARS } from '../herding/moves'
import { queryFallback } from '../query-fallback'
import { inTransaction } from '../transaction'
import type { TransactionDb } from '../transaction'

const safely = queryFallback('security')

const MAX_INCIDENTS = 120

/** An incident still being worked: not yet resolved, dismissed or purged. */
const OPEN_INCIDENT_STATUSES = ['open', 'verifying', 'escalated'] as const

function safeJsonArray<T = Record<string, unknown>>(raw: unknown): T[] {
  if (!raw)
    return []
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
    return Array.isArray(parsed) ? parsed as T[] : []
  }
  catch {
    return []
  }
}

function signingSecret(): string {
  return requireAppKeyMaterial('openfarming:evidence:v1').toString('hex')
}

function isFutureIso(value: unknown, now: Date): boolean {
  if (!value)
    return false
  const date = new Date(String(value))
  return !Number.isNaN(date.getTime()) && date.getTime() > now.getTime()
}

export interface SecurityOverview {
  mode: SecurityMode
  modes: typeof SECURITY_MODE_LIST
  zone: {
    id: number | null
    name: string
    humanStandoffM: number
    humanStandoffAglM: number
    retentionHours: number
    privacyMaskCount: number
    quietZoneCount: number
    zoneDigestSha256: string
    ruralWatchOptIn: boolean
  }
  sensors: Array<{
    id: number
    name: string
    kind: string
    zoneLabel: string
    status: string
    transport: string
    lastReading: string
    batteryPercent: number
    upsOnBattery: boolean
    lastHeartbeatAt: string
    heardFrom: boolean
  }>
  incidents: Array<{
    id: number
    threatKind: string
    subject: string
    severity: string
    escalationTier: number
    confidence: number
    status: string
    zoneLabel: string
    verificationPlatform: string
    minStandoffM: number
    privacyMasked: boolean
    boundaryCompliant: boolean
    summary: string
    feedbackLabel: string
    retentionExpiresAt: string
    legalHold: boolean
    legalHoldCaseRef: string
    evidenceSha256: string
    purgedAt: string
    createdAt: string
    responseLog: Array<Record<string, unknown>>
  }>
  presences: Array<{
    id: number
    label: string
    kind: string
    identifier: string
    gateScope: string
    validFrom: string
    validUntil: string
    revokedAt: string
  }>
  permit: {
    id: number | null
    soraPermitRef: string
    soraExpiresAt: string
    soraValid: boolean
    nightStrobeVerified: boolean
    gdprSignageVerifiedAt: string
    dpiaCompletedAt: string
    controlRoomProvider: string
    controlRoomConfigured: boolean
    autoEscalateSeconds: number
    protectedSpeciesCount: number
  }
  metrics: {
    sensorsOnline: number
    sensorsTotal: number
    openIncidents: number
    legalHolds: number
    purgedCount: number
    complianceReady: boolean
  }
}

/**
 * How long a pass is kept once it has ended (expired or revoked): as long as
 * the longest incident window a zone can set (`retention_hours` at most 720),
 * so a pass that explains a logged arrival is there while the log is.
 */
export const ENDED_PRESENCE_RETENTION_MS = 720 * 3_600_000

type SensorView = SecurityOverview['sensors'][number]

function sensorView(s: any): SensorView {
  return {
    id: Number(s.id),
    name: String(s.name ?? ''),
    kind: String(s.kind ?? 'thermal_camera'),
    zoneLabel: String(s.zone_label ?? 'Yard'),
    status: String(s.status ?? 'online'),
    transport: String(s.transport ?? 'poe'),
    lastReading: String(s.last_reading ?? ''),
    batteryPercent: Number(s.battery_percent ?? 100),
    upsOnBattery: Boolean(s.ups_on_battery),
    lastHeartbeatAt: String(s.last_heartbeat_at ?? ''),
    // A sensor its edge dock has never reported for shows no status, reading or battery.
    heardFrom: Boolean(s.last_heartbeat_at),
  }
}

/** Online as its dock last reported it; a sensor never heard from is not counted. */
function sensorReportsOnline(sensor: SensorView): boolean {
  return sensor.heardFrom && sensor.status === 'online'
}

/**
 * What the expiry audit and the readiness drill read: a holding's sensors and
 * the dates on its current permit. `SecurityOverview` is one too.
 */
export interface SecurityPosture {
  sensors: SensorView[]
  permit: Pick<SecurityOverview['permit'], 'soraExpiresAt' | 'gdprSignageVerifiedAt'>
}

/**
 * The posture of every holding not deleted that has a sensor or a current
 * permit, read in two queries for the scheduled jobs that audit them all.
 * A holding with neither has nothing to expire or to drill and is left out.
 *
 * Throws when a table cannot be read, so a job reports the outage rather
 * than a quiet night.
 */
export async function securityPostures(): Promise<Map<number, SecurityPosture>> {
  const [sensorRows, permitRows] = await Promise.all([
    db.selectFrom('security_sensors')
      .innerJoin('farms', 'farms.id', '=', 'security_sensors.farm_id')
      .where('farms.deleted_at', 'is', null)
      .select(['security_sensors.id as id', 'security_sensors.farm_id as farm_id', 'security_sensors.name as name', 'security_sensors.kind as kind', 'security_sensors.zone_label as zone_label', 'security_sensors.status as status', 'security_sensors.transport as transport', 'security_sensors.last_reading as last_reading', 'security_sensors.battery_percent as battery_percent', 'security_sensors.ups_on_battery as ups_on_battery', 'security_sensors.last_heartbeat_at as last_heartbeat_at'])
      .orderBy('security_sensors.farm_id', 'asc')
      .orderBy('security_sensors.id', 'asc')
      .execute() as Promise<any[]>,
    db.selectFrom('security_permits')
      .innerJoin('farms', 'farms.id', '=', 'security_permits.farm_id')
      .where('farms.deleted_at', 'is', null)
      .where('security_permits.superseded_by_id', 'is', null)
      .select(['security_permits.id as id', 'security_permits.farm_id as farm_id', 'security_permits.sora_expires_at as sora_expires_at', 'security_permits.gdpr_signage_verified_at as gdpr_signage_verified_at'])
      .orderBy('security_permits.id', 'asc')
      .execute() as Promise<any[]>,
  ])
  const postures = new Map<number, SecurityPosture>()
  const postureOf = (farmId: number) => {
    let posture = postures.get(farmId)
    if (!posture) {
      posture = { sensors: [], permit: { soraExpiresAt: '', gdprSignageVerifiedAt: '' } }
      postures.set(farmId, posture)
    }
    return posture
  }
  for (const row of sensorRows)
    postureOf(Number(row.farm_id)).sensors.push(sensorView(row))
  const permitted = new Set<number>()
  for (const row of permitRows) {
    const farmId = Number(row.farm_id)
    // The oldest current permit, as the console reads it.
    if (permitted.has(farmId))
      continue
    permitted.add(farmId)
    postureOf(farmId).permit = { soraExpiresAt: String(row.sora_expires_at ?? ''), gdprSignageVerifiedAt: String(row.gdpr_signage_verified_at ?? '') }
  }
  return new Map([...postures].sort(([a], [b]) => a - b))
}

/** The figures a holding's row in a summary shows, without loading its incidents. */
export interface SecuritySummary {
  mode: SecurityMode
  openIncidents: number
  sensorsOnline: number
  sensorsTotal: number
}

export async function securitySummaryFor(farmId: number): Promise<SecuritySummary> {
  const [zoneRow, sensorRows, openIncidents] = await Promise.all([
    safely(() => PerimeterZone.where('farm_id', farmId).whereNull('superseded_by_id').orderBy('id', 'asc').first() as unknown as Promise<any>, null),
    safely(() => db.selectFrom('security_sensors').select(['status', 'last_heartbeat_at']).where('farm_id', '=', farmId).execute() as Promise<any[]>, []),
    safely(() => SecurityIncident.where('farm_id', farmId).whereIn('status', [...OPEN_INCIDENT_STATUSES]).count(), 0),
  ])
  return {
    mode: resolveSecurityMode(zoneRow?.security_mode).id,
    openIncidents: Number(openIncidents),
    sensorsOnline: sensorRows.map(sensorView).filter(sensorReportsOnline).length,
    sensorsTotal: sensorRows.length,
  }
}

/** Passes not revoked and not yet expired: the ones in force now or later. */
function presencesInForce(farmId: number, nowIso: string) {
  return db.selectFrom('authorized_presences').selectAll()
    .where('farm_id', '=', farmId)
    .where('revoked_at', 'is', null)
    .where((q: any) => q.where('valid_until', 'is', null).orWhere('valid_until', '>', nowIso))
}

export async function securityOverviewFor(farmId: number, now = new Date()): Promise<SecurityOverview> {
  // The list shows the newest incidents; the metrics count all of them, so a
  // holding with a long history does not see its open or held cases vanish
  // from the totals once newer ones push them off the list.
  const [zoneRow, sensorRows, incidentRows, presenceRows, permitRow, openIncidents, legalHolds, purgedCount] = await Promise.all([
    safely(() => PerimeterZone.where('farm_id', farmId).whereNull('superseded_by_id').orderBy('id', 'asc').first() as unknown as Promise<any>, null),
    safely(() => SecuritySensor.where('farm_id', farmId).orderBy('id', 'asc').get() as unknown as Promise<any[]>, []),
    safely(() => SecurityIncident.where('farm_id', farmId).orderByDesc('id').limit(MAX_INCIDENTS).get() as unknown as Promise<any[]>, []),
    safely(() => presencesInForce(farmId, now.toISOString()).orderBy('id', 'desc').execute() as Promise<any[]>, []),
    safely(() => SecurityPermit.where('farm_id', farmId).whereNull('superseded_by_id').orderBy('id', 'asc').first() as unknown as Promise<any>, null),
    safely(() => SecurityIncident.where('farm_id', farmId).whereIn('status', [...OPEN_INCIDENT_STATUSES]).count(), 0),
    safely(() => SecurityIncident.where('farm_id', farmId).where('legal_hold', true).count(), 0),
    safely(() => SecurityIncident.where('farm_id', farmId).whereNotNull('purged_at').count(), 0),
  ])

  const mode = resolveSecurityMode(zoneRow?.security_mode).id
  const privacyMasks = parsePrivacyMasks(zoneRow?.privacy_masks)
  const quietZones = safeJsonArray<QuietZoneSector>(zoneRow?.quiet_zones)
  const protectedRules = safeJsonArray<ProtectedSpeciesRule>(permitRow?.protected_species_rules)
  const soraValid = isFutureIso(permitRow?.sora_expires_at, now)

  const sensors = sensorRows.map(sensorView)

  const incidents = incidentRows.map(row => ({
    id: Number(row.id),
    threatKind: String(row.threat_kind ?? 'intruder'),
    subject: String(row.subject ?? 'unclassified'),
    severity: String(row.severity ?? 'medium'),
    escalationTier: Number(row.escalation_tier ?? 2),
    confidence: Number(row.confidence ?? 0),
    status: String(row.status ?? 'open'),
    zoneLabel: String(row.zone_label ?? 'Yard'),
    verificationPlatform: String(row.verification_platform ?? 'fixed_only'),
    minStandoffM: Number(row.min_standoff_m ?? 0),
    privacyMasked: row.privacy_masked !== false && row.privacy_masked !== 0,
    boundaryCompliant: row.boundary_compliant !== false && row.boundary_compliant !== 0,
    summary: String(row.summary ?? ''),
    feedbackLabel: String(row.feedback_label ?? ''),
    retentionExpiresAt: String(row.retention_expires_at ?? ''),
    legalHold: Boolean(row.legal_hold),
    legalHoldCaseRef: String(row.legal_hold_case_ref ?? ''),
    evidenceSha256: String(row.evidence_sha256 ?? ''),
    purgedAt: String(row.purged_at ?? ''),
    createdAt: String(row.created_at ?? ''),
    responseLog: safeJsonArray<Record<string, unknown>>(row.response_log),
  }))

  const presences = presenceRows.map(p => ({
    id: Number(p.id),
    label: String(p.label ?? ''),
    kind: String(p.kind ?? 'delivery_pass'),
    identifier: String(p.identifier ?? ''),
    gateScope: String(p.gate_scope ?? 'All gates'),
    validFrom: String(p.valid_from ?? ''),
    validUntil: String(p.valid_until ?? ''),
    revokedAt: String(p.revoked_at ?? ''),
  }))

  const gdprSignageVerifiedAt = String(permitRow?.gdpr_signage_verified_at ?? '')
  const dpiaCompletedAt = String(permitRow?.dpia_completed_at ?? '')
  const zoneDigest = String(zoneRow?.zone_digest_sha256 ?? '')
  const complianceReady = Boolean(soraValid && permitRow?.night_strobe_verified && gdprSignageVerifiedAt && zoneDigest)

  return {
    mode,
    modes: SECURITY_MODE_LIST,
    zone: {
      id: zoneRow?.id ? Number(zoneRow.id) : null,
      name: String(zoneRow?.name ?? 'Main holding perimeter'),
      humanStandoffM: Number(zoneRow?.human_standoff_m ?? 30),
      humanStandoffAglM: Number(zoneRow?.human_standoff_agl_m ?? 35),
      retentionHours: Number(zoneRow?.retention_hours ?? 72),
      privacyMaskCount: privacyMasks.length,
      quietZoneCount: quietZones.length,
      zoneDigestSha256: zoneDigest,
      ruralWatchOptIn: Boolean(zoneRow?.rural_watch_opt_in),
    },
    sensors,
    incidents,
    presences,
    permit: {
      id: permitRow?.id ? Number(permitRow.id) : null,
      soraPermitRef: String(permitRow?.sora_permit_ref ?? ''),
      soraExpiresAt: String(permitRow?.sora_expires_at ?? ''),
      soraValid,
      nightStrobeVerified: Boolean(permitRow?.night_strobe_verified),
      gdprSignageVerifiedAt,
      dpiaCompletedAt,
      controlRoomProvider: String(permitRow?.control_room_provider ?? ''),
      controlRoomConfigured: Boolean(permitRow?.control_room_webhook_url),
      autoEscalateSeconds: Number(permitRow?.auto_escalate_seconds ?? 90),
      protectedSpeciesCount: protectedRules.length,
    },
    metrics: {
      sensorsOnline: sensors.filter(sensorReportsOnline).length,
      sensorsTotal: sensors.length,
      openIncidents: Number(openIncidents),
      legalHolds: Number(legalHolds),
      purgedCount: Number(purgedCount),
      complianceReady,
    },
  }
}

/**
 * Set the mode on a holding's current zone and announce it. A query-builder
 * update skips the model observer, so `perimeterzone:updated` (the realtime
 * stream and signed webhooks) is dispatched here, with the mode it replaced.
 */
async function updateZoneMode(zone: any, farmId: number, mode: string, ruralWatchOptIn?: boolean): Promise<void> {
  const patch: Record<string, unknown> = { security_mode: mode, updated_at: new Date().toISOString() }
  if (typeof ruralWatchOptIn === 'boolean')
    patch.rural_watch_opt_in = ruralWatchOptIn
  await PerimeterZone.where('id', Number(zone.id)).where('farm_id', farmId).update(patch as any)
  const fresh = await PerimeterZone.where('id', Number(zone.id)).where('farm_id', farmId).first() as any
  if (!fresh)
    return
  const row = typeof fresh.toJSON === 'function' ? fresh.toJSON() : { ...fresh }
  const previous = zone.security_mode === undefined || zone.security_mode === null ? null : String(zone.security_mode)
  void Promise.resolve(dispatch('perimeterzone:updated', {
    ...row,
    previous_security_mode: previous,
    mode_changed: previous !== mode,
  })).catch(() => {})
}

/** The mode a holding is in now. Throws when it cannot be read: nobody should act on a guess. */
export async function currentSecurityMode(farmId: number): Promise<SecurityMode> {
  const zone = await PerimeterZone.where('farm_id', farmId).whereNull('superseded_by_id').orderBy('id', 'asc').first() as any
  return resolveSecurityMode(zone?.security_mode).id
}

export async function setSecurityMode(farmId: number, mode: string, ruralWatchOptIn?: boolean) {
  if (!isValidSecurityMode(mode))
    return { ok: false as const, status: 422, error: 'Unsupported security operating mode.' }

  const existing = await PerimeterZone.where('farm_id', farmId).whereNull('superseded_by_id').orderBy('id', 'asc').first() as any
  if (existing?.id) {
    await updateZoneMode(existing, farmId, mode, ruralWatchOptIn)
    return { ok: true as const, mode }
  }

  const defaultBoundary = [[0.08, 0.08], [0.92, 0.08], [0.92, 0.92], [0.08, 0.92]]
  const digest = computeZoneDigest({ propertyBoundary: defaultBoundary, privacyMasks: [], quietZones: [] })
  try {
    await PerimeterZone.create({
      farm_id: farmId,
      name: 'Holding perimeter',
      security_mode: mode,
      property_boundary: JSON.stringify(defaultBoundary),
      privacy_masks: '[]',
      quiet_zones: '[]',
      human_standoff_m: 30,
      human_standoff_agl_m: 35,
      retention_hours: 72,
      zone_digest_sha256: digest,
      rural_watch_opt_in: Boolean(ruralWatchOptIn),
    } as any)
  }
  catch (error) {
    // Only a zone created by a concurrent request (the one current zone per
    // holding is unique) is settled here, by setting the mode on that zone.
    // Any other failure is a failure, not a mode that was set.
    if (!isUniqueViolation(error))
      throw error
    const raced = await PerimeterZone.where('farm_id', farmId).whereNull('superseded_by_id').orderBy('id', 'asc').first() as any
    if (!raced?.id)
      throw error
    await updateZoneMode(raced, farmId, mode, ruralWatchOptIn)
  }

  return { ok: true as const, mode }
}

export async function ingestSecurityTriggers(
  farmId: number,
  input: {
    signals: SensorTriggerSignal[]
    weather?: SiteWeatherSnapshot
    fieldId?: number | null
  },
  now = new Date(),
) {
  if (!Array.isArray(input.signals) || input.signals.length === 0)
    return { ok: false as const, status: 422, error: 'At least one sensor trigger signal is required.' }

  // Only a signal that carries an identifier can match a pass, and only a pass
  // in force can match: read just those, not every pass the holding ever had.
  const nowIso = now.toISOString()
  const carriesIdentifier = input.signals.some(signal => Boolean(signal?.matchedIdentifier?.trim()))
  const [zoneRow, presenceRows, permitRow] = await Promise.all([
    PerimeterZone.where('farm_id', farmId).whereNull('superseded_by_id').orderBy('id', 'asc').first() as unknown as Promise<any>,
    carriesIdentifier
      ? presencesInForce(farmId, nowIso).where((q: any) => q.where('valid_from', 'is', null).orWhere('valid_from', '<=', nowIso)).execute() as Promise<any[]>
      : Promise.resolve([] as any[]),
    SecurityPermit.where('farm_id', farmId).whereNull('superseded_by_id').orderBy('id', 'asc').first() as unknown as Promise<any>,
  ])

  const presences: AuthorizedPresenceRecord[] = presenceRows.map(p => ({
    id: Number(p.id),
    label: String(p.label ?? ''),
    kind: p.kind,
    identifier: String(p.identifier ?? ''),
    gateScope: String(p.gate_scope ?? ''),
    validFrom: p.valid_from ? String(p.valid_from) : null,
    validUntil: p.valid_until ? String(p.valid_until) : null,
    revokedAt: p.revoked_at ? String(p.revoked_at) : null,
  }))

  const mode = resolveSecurityMode(zoneRow?.security_mode).id
  const compliance = {
    soraPermitValid: isFutureIso(permitRow?.sora_expires_at, now),
    nightStrobeVerified: Boolean(permitRow?.night_strobe_verified),
    gdprSignageVerified: Boolean(permitRow?.gdpr_signage_verified_at),
    privacyMaskDigestValid: Boolean(zoneRow?.zone_digest_sha256),
  }

  const decision = fuseSecurityTriggers({
    signals: input.signals,
    mode,
    presences,
    weather: input.weather,
    compliance,
    now,
  })

  const speciesMap: Record<string, DeterrenceSpecies> = {
    wolf: 'wolf',
    wild_boar: 'wild_boar',
    fox: 'fox',
    stray_dog: 'stray_dog',
    badger: 'badger',
    corvid_flock: 'corvid_flock',
    raptor: 'raptor',
  }
  const targetSpecies: DeterrenceSpecies = decision.threatKind === 'predator'
    ? (speciesMap[decision.subject] ?? 'wolf')
    : 'human'

  const deterrence = !decision.suppressed && (decision.threatKind === 'predator' || decision.threatKind === 'intruder')
    ? planNonLethalResponse({
        species: targetSpecies,
        quietMaternityMode: mode === 'lambing_calving',
        localHour: input.weather?.localHour ?? now.getUTCHours(),
        windSpeedMs: input.weather?.windSpeedMs,
        humanStandoffM: Number(zoneRow?.human_standoff_m ?? 30),
        humanStandoffAglM: Number(zoneRow?.human_standoff_agl_m ?? 35),
        quietZones: safeJsonArray<QuietZoneSector>(zoneRow?.quiet_zones),
        protectedRules: safeJsonArray<ProtectedSpeciesRule>(permitRow?.protected_species_rules),
        month: now.getUTCMonth() + 1,
        activeDeterrencePaused: !isHoldingFeatureEnabled(HOLDING_FEATURES.activeDeterrence, farmId).enabled,
      })
    : null

  const retentionHours = decision.suppressed ? 24 : Number(zoneRow?.retention_hours ?? 72)
  const retentionExpiresAt = computeSecurityRetentionExpiry(now, retentionHours)

  const boundedSignals = input.signals.slice(0, 32)
  const recordPayload = {
    farmId,
    threatKind: decision.threatKind,
    subject: decision.subject,
    severity: decision.severity,
    zoneLabel: boundedSignals[0]!.zoneLabel.slice(0, 120),
    triggers: boundedSignals,
    deterrence: deterrence ? { cue: deterrence.selectedCue, standoffM: deterrence.minHorizontalStandoffM, observationOnly: deterrence.observationOnly } : null,
  }

  const writeChainedIncident = async (trx: TransactionDb) => {
    const latestIncident = await trx.selectFrom('security_incidents')
      .select(['evidence_sha256'])
      .where('farm_id', '=', farmId)
      .orderBy('id', 'desc')
      .limit(1)
      .executeTakeFirst()
    const prevHash = String(latestIncident?.evidence_sha256 || SECURITY_GENESIS_HASH)
    const evidenceSha256 = computeIncidentChainHash(prevHash, recordPayload, now.toISOString())

    const values: WriteOf<'security_incidents'> = {
      uuid: randomUUID(),
      farm_id: farmId,
      field_id: input.fieldId ?? null,
      threat_kind: decision.threatKind,
      subject: decision.subject,
      severity: decision.severity,
      escalation_tier: decision.escalationTier,
      confidence: decision.fusedConfidence,
      status: decision.suppressed ? 'suppressed' : 'open',
      zone_label: boundedSignals[0]!.zoneLabel.slice(0, 120),
      verification_platform: decision.verificationPlatform,
      fused_triggers: JSON.stringify(boundedSignals),
      response_log: JSON.stringify([
        {
          at: now.toISOString(),
          actor: 'system:fusion',
          action: decision.suppressed ? 'suppressed' : 'classified',
          note: decision.suppressionReason ?? decision.platformReason,
        },
        ...(deterrence
          ? [{
              at: now.toISOString(),
              actor: 'system:deterrence',
              action: deterrence.selectedCue,
              note: deterrence.complianceNotes.join(' '),
            }]
          : []),
      ]),
      min_standoff_m: deterrence?.minHorizontalStandoffM ?? Number(zoneRow?.human_standoff_m ?? 30),
      privacy_masked: true,
      boundary_compliant: true,
      summary: decision.summary.slice(0, 600),
      retention_expires_at: retentionExpiresAt,
      legal_hold: false,
      prev_hash: prevHash,
      evidence_sha256: evidenceSha256,
    }

    const inserted = await trx.insertInto('security_incidents')
      .values({ ...values, created_at: now.toISOString(), updated_at: now.toISOString() })
      .returningAll()
      .executeTakeFirst()
    // Rolls the transaction back: an incident must never be written outside it.
    if (!inserted)
      throw new Error('security incident insert returned no row')
    return inserted
  }

  // The prev_hash read and the insert share one transaction so concurrent
  // ingests cannot fork the hash chain.
  const inserted = await inTransaction(writeChainedIncident, sqliteWriteOptions())
  // Announce and return the model row, the payload the model's own observer
  // sends for every other incident write, rather than the query builder's
  // row: listeners forward it to holding streams and signed webhooks.
  const incident = await SecurityIncident.find(Number(inserted.id))
  if (!incident)
    throw new Error(`security incident ${String(inserted.id)} was committed but cannot be read back`)
  void Promise.resolve(dispatch('securityincident:created', incident)).catch(() => {})

  return {
    ok: true as const,
    incident,
    decision,
    deterrence,
  }
}

export type IncidentResponseActionKind
  = | 'acknowledge'
    | 'dismiss'
    | 'floodlights'
    | 'siren'
    | 'verify_drone'
    | 'verify_rover'
    | 'escalate_control_room'
    | 'resolve'

const VALID_RESPONSE_ACTIONS = new Set<IncidentResponseActionKind>([
  'acknowledge',
  'dismiss',
  'floodlights',
  'siren',
  'verify_drone',
  'verify_rover',
  'escalate_control_room',
  'resolve',
])

type IncidentStatus = 'open' | 'verifying' | 'escalated' | 'resolved' | 'dismissed' | 'suppressed'

/**
 * What a response may do from each status. A closed incident (resolved or
 * dismissed) takes no further response, so nothing dispatches a drone or
 * sounds a siren for it; an escalated one is resolved, not dismissed.
 */
const RESPONSES_FROM: Record<IncidentStatus, ReadonlySet<IncidentResponseActionKind>> = {
  open: new Set(['acknowledge', 'dismiss', 'floodlights', 'siren', 'verify_drone', 'verify_rover', 'escalate_control_room', 'resolve']),
  suppressed: new Set(['acknowledge', 'dismiss', 'floodlights', 'siren', 'verify_drone', 'verify_rover', 'escalate_control_room', 'resolve']),
  verifying: new Set(['acknowledge', 'dismiss', 'floodlights', 'siren', 'verify_drone', 'verify_rover', 'escalate_control_room', 'resolve']),
  escalated: new Set(['acknowledge', 'floodlights', 'siren', 'verify_drone', 'verify_rover', 'resolve']),
  resolved: new Set(),
  dismissed: new Set(),
}

/** Why an incident was dismissed; the night's false alarms are reviewed by these. */
export const INCIDENT_DISMISS_REASONS = ['wildlife', 'livestock', 'weather', 'known_person', 'sensor_fault', 'other'] as const

export function incidentResponseAllowed(status: string, action: string): boolean {
  const allowed = RESPONSES_FROM[status as IncidentStatus]
  return Boolean(allowed?.has(action as IncidentResponseActionKind))
}

function statusAfter(action: IncidentResponseActionKind, status: string, platform: string): { status: string, platform: string } {
  switch (action) {
    case 'dismiss': return { status: 'dismissed', platform }
    case 'resolve': return { status: 'resolved', platform }
    case 'escalate_control_room': return { status: 'escalated', platform }
    case 'verify_drone': return { status: status === 'escalated' ? status : 'verifying', platform: 'drone' }
    case 'verify_rover': return { status: status === 'escalated' ? status : 'verifying', platform: 'ofr1_rover' }
    default: return { status, platform }
  }
}

export async function respondToIncident(
  farmIds: number[],
  incidentId: number,
  action: string,
  actorId: number,
  options: { feedbackLabel?: string, note?: string } = {},
  now = new Date(),
) {
  if (!VALID_RESPONSE_ACTIONS.has(action as IncidentResponseActionKind))
    return { ok: false as const, status: 422, error: 'Unsupported incident response action.' }
  if (farmIds.length === 0)
    return { ok: false as const, status: 403, error: 'No holding in scope.' }

  const note = String(options.note ?? '').trim().slice(0, 240)
  const feedbackLabel = String(options.feedbackLabel ?? '').trim().slice(0, 120)
  if (action === 'dismiss' && !(INCIDENT_DISMISS_REASONS as readonly string[]).includes(feedbackLabel))
    return { ok: false as const, status: 422, error: `A dismissal needs a reason: ${INCIDENT_DISMISS_REASONS.join(', ')}.` }

  // Read, check the transition, then write only if nobody wrote in between:
  // a concurrent response is retried on the fresh row, so no log entry is lost.
  for (let attempt = 0; attempt < 4; attempt++) {
    const row = await db.selectFrom('security_incidents')
      .select(['id', 'farm_id', 'status', 'verification_platform', 'response_log', 'purged_at', 'updated_at'])
      .where('id', '=', incidentId)
      .where('farm_id', 'in', farmIds)
      .executeTakeFirst() as { id: number, farm_id: number, status: string | null, verification_platform: string | null, response_log: string | null, purged_at: string | null, updated_at: string | null } | undefined
    if (!row?.id)
      return { ok: false as const, status: 404, error: 'Security incident not found.' }
    if (row.purged_at)
      return { ok: false as const, status: 409, error: 'This incident was purged under the retention policy.' }
    const currentStatus = String(row.status ?? 'open')
    if (!incidentResponseAllowed(currentStatus, action))
      return { ok: false as const, status: 409, error: `A ${currentStatus} incident does not take the ${action} response.` }

    const logEntries = safeJsonArray<Record<string, unknown>>(row.response_log)
    logEntries.push({
      at: now.toISOString(),
      actor: `user:${actorId}`,
      action,
      ...(feedbackLabel ? { feedbackLabel } : {}),
      ...(note ? { note } : {}),
    })
    const next = statusAfter(action as IncidentResponseActionKind, currentStatus, String(row.verification_platform ?? 'fixed_only'))
    // Later than the last change even within one millisecond. A row never changed has none.
    const lastChange = Date.parse(String(row.updated_at ?? ''))
    const stamp = new Date(lastChange >= now.getTime() ? lastChange + 1 : now).toISOString()

    let query = db.updateTable('security_incidents')
      .set({
        status: next.status,
        verification_platform: next.platform,
        response_log: JSON.stringify(logEntries.slice(-100)),
        updated_at: stamp,
        ...(feedbackLabel ? { feedback_label: feedbackLabel } : {}),
      } as never)
      .where('id', '=', Number(row.id))
      .where('farm_id', '=', Number(row.farm_id))
      .where('status', '=', currentStatus)
      .where('purged_at', 'is', null)
    query = row.updated_at === null ? query.where('updated_at', 'is', null) : query.where('updated_at', '=', row.updated_at)
    const written = await query.returning(['id']).executeTakeFirst()
    if (written) {
      // A direct update skips the model observer, so the realtime fan-out is told here.
      const fresh = await SecurityIncident.find(Number(row.id))
      if (fresh)
        void Promise.resolve(dispatch('securityincident:updated', fresh)).catch(() => {})
      return { ok: true as const, status: next.status, action, id: Number(row.id), farmId: Number(row.farm_id) }
    }
  }
  return { ok: false as const, status: 409, error: 'The incident changed while responding. Reload and try again.' }
}

export async function setIncidentLegalHold(
  farmIds: number[],
  incidentId: number,
  legalHold: boolean,
  caseRef: string,
  actorId: number,
  now = new Date(),
  from: { actor?: string, ip?: string | null } = {},
) {
  if (farmIds.length === 0)
    return { ok: false as const, status: 403, error: 'No holding in scope.' }

  const cleanRef = caseRef.trim().slice(0, 120)
  if (legalHold && cleanRef.length < 3)
    return { ok: false as const, status: 422, error: 'A police or insurer case reference (3+ characters) is required to lock evidence.' }

  const row = await SecurityIncident.where('id', incidentId).whereIn('farm_id', farmIds).first() as any
  if (!row?.id)
    return { ok: false as const, status: 404, error: 'Security incident not found.' }
  if (row.purged_at)
    return { ok: false as const, status: 409, error: 'Cannot lock an incident whose retention media was already purged.' }

  const logEntries = safeJsonArray<Record<string, unknown>>(row.response_log)
  logEntries.push({
    at: now.toISOString(),
    actor: `user:${actorId}`,
    action: legalHold ? 'legal_hold_locked' : 'legal_hold_released',
    caseRef: cleanRef,
  })

  const updatedRow = await db.updateTable('security_incidents')
    .set({
      legal_hold: legalHold,
      legal_hold_case_ref: legalHold ? cleanRef : '',
      legal_hold_by: legalHold ? actorId : null,
      response_log: JSON.stringify(logEntries.slice(-100)),
      updated_at: now.toISOString(),
    })
    .where('id', '=', Number(row.id))
    .where('farm_id', '=', Number(row.farm_id))
    .where('purged_at', 'is', null)
    .returning(['id'])
    .executeTakeFirst()

  if (!updatedRow)
    return { ok: false as const, status: 409, error: 'Cannot update legal hold because incident media was concurrently purged.' }

  void Promise.resolve(dispatch('securityincident:updated', {
    ...row,
    legal_hold: legalHold,
    legal_hold_case_ref: legalHold ? cleanRef : '',
    legal_hold_by: legalHold ? actorId : null,
    updated_at: now.toISOString(),
  })).catch(() => {})

  try {
    recordHoldingAudit(Number(row.farm_id), {
      actor: from.actor || `user:${actorId}`,
      ip: from.ip,
      action: legalHold ? 'security.incident_legal_hold_locked' : 'security.incident_legal_hold_released',
      target: `incident:${row.id}`,
      metadata: { caseRef: legalHold ? cleanRef : '' },
    })
  }
  catch {}

  return { ok: true as const, id: Number(row.id), legalHold, caseRef: legalHold ? cleanRef : '' }
}

export async function exportIncidentEvidence(farmIds: number[], incidentId: number, actorId: number, now = new Date()) {
  if (farmIds.length === 0)
    return { ok: false as const, status: 403, error: 'No holding in scope.' }

  const row = await SecurityIncident.where('id', incidentId).whereIn('farm_id', farmIds).first() as any
  if (!row?.id)
    return { ok: false as const, status: 404, error: 'Security incident not found.' }

  const triggersText = String(row.fused_triggers ?? '[]')
  const responseText = String(row.response_log ?? '[]')
  const standoffReport = canonicalJson({
    minStandoffM: Number(row.min_standoff_m ?? 0),
    privacyMasked: Boolean(row.privacy_masked),
    boundaryCompliant: Boolean(row.boundary_compliant),
    verificationPlatform: String(row.verification_platform ?? 'fixed_only'),
    observationOnlyHumanPolicy: true,
  })

  const manifest = buildSecurityEvidenceManifest(
    [
      { path: 'triggers.json', sha256: sha256Hex(triggersText), byteLength: Buffer.byteLength(triggersText, 'utf8'), contentType: 'application/json' },
      { path: 'response-log.json', sha256: sha256Hex(responseText), byteLength: Buffer.byteLength(responseText, 'utf8'), contentType: 'application/json' },
      { path: 'compliance-standoff.json', sha256: sha256Hex(standoffReport), byteLength: Buffer.byteLength(standoffReport, 'utf8'), contentType: 'application/json' },
    ],
    {
      incidentId: Number(row.id),
      farmId: Number(row.farm_id),
      threatKind: String(row.threat_kind ?? ''),
      subject: String(row.subject ?? ''),
      severity: String(row.severity ?? ''),
      zoneLabel: String(row.zone_label ?? ''),
      legalHold: Boolean(row.legal_hold),
      legalHoldCaseRef: String(row.legal_hold_case_ref ?? ''),
      retentionExpiresAt: String(row.retention_expires_at ?? ''),
      exportedByUserId: actorId,
      recordChainHash: String(row.evidence_sha256 ?? ''),
    },
    {
      prevHash: String(row.prev_hash || SECURITY_GENESIS_HASH),
      signingSecret: signingSecret(),
      now,
    },
  )

  return { ok: true as const, manifest, farmId: Number(row.farm_id) }
}

export async function createDeliveryPass(
  farmId: number,
  input: {
    label: string
    kind?: 'staff_fob' | 'farm_vehicle' | 'guardian_dog' | 'delivery_pass' | 'contractor_pass'
    identifier: string
    gateScope?: string
    validHours?: number
  },
  now = new Date(),
) {
  const label = input.label.trim().slice(0, 160)
  const identifier = input.identifier.trim().slice(0, 120)
  if (label.length < 2 || identifier.length < 2)
    return { ok: false as const, status: 422, error: 'Label and identifier (plate, fob, or pass code) are required.' }

  const kind = input.kind && ['staff_fob', 'farm_vehicle', 'guardian_dog', 'delivery_pass', 'contractor_pass'].includes(input.kind)
    ? input.kind
    : 'delivery_pass'

  const hours = input.validHours != null && Number.isFinite(input.validHours)
    ? Math.min(24 * 365, Math.max(1, Math.round(input.validHours)))
    : (kind === 'delivery_pass' || kind === 'contractor_pass' ? 4 : null)

  const created = await AuthorizedPresence.create({
    farm_id: farmId,
    label,
    kind,
    identifier,
    gate_scope: String(input.gateScope ?? 'All gates').trim().slice(0, 120) || 'All gates',
    valid_from: now.toISOString(),
    valid_until: hours ? new Date(now.getTime() + hours * 3_600_000).toISOString() : null,
  } as any)

  return { ok: true as const, presence: created }
}

export async function revokeDeliveryPass(farmIds: number[], passId: number, now = new Date()) {
  if (farmIds.length === 0)
    return { ok: false as const, status: 403, error: 'No holding in scope.' }

  const row = await AuthorizedPresence.where('id', passId).whereIn('farm_id', farmIds).first() as any
  if (!row?.id)
    return { ok: false as const, status: 404, error: 'Authorized presence record not found.' }

  await AuthorizedPresence.where('id', Number(row.id)).where('farm_id', Number(row.farm_id)).update({
    revoked_at: now.toISOString(),
  } as any)

  return { ok: true as const, id: Number(row.id), farmId: Number(row.farm_id), label: String(row.label ?? '') }
}

/**
 * Delete passes that ended (expired or revoked) longer ago than
 * `ENDED_PRESENCE_RETENTION_MS`. A pass names a person, a vehicle plate or a
 * fob, so it is not kept once nothing can need it.
 */
export async function purgeEndedPresences(now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - ENDED_PRESENCE_RETENTION_MS).toISOString()
  const revoked = await db.deleteFrom('authorized_presences')
    .where('revoked_at', 'is not', null).where('revoked_at', '<=', cutoff)
    .returning(['id']).execute()
  const expired = await db.deleteFrom('authorized_presences')
    .where('valid_until', 'is not', null).where('valid_until', '<=', cutoff)
    .returning(['id']).execute()
  return revoked.length + expired.length
}

export async function updateSecurityPermit(
  farmId: number,
  input: {
    soraPermitRef?: string
    soraExpiresAt?: string
    nightStrobeVerified?: boolean
    gdprSignageVerified?: boolean
    dpiaCompleted?: boolean
    controlRoomProvider?: string
    controlRoomWebhookUrl?: string
    autoEscalateSeconds?: number
  },
  now = new Date(),
) {
  const webhook = String(input.controlRoomWebhookUrl ?? '').trim()
  if (webhook) {
    const check = validateOutboundWebhookUrl(webhook)
    if (!check.safe)
      return { ok: false as const, status: 422, error: check.reason ?? 'Control-room webhook URL is invalid.' }
    const dnsCheck = await validateOutboundWebhookDns(webhook)
    if (!dnsCheck.safe)
      return { ok: false as const, status: 422, error: dnsCheck.reason ?? 'Control-room webhook URL failed DNS safety verification.' }
  }

  const existing = await SecurityPermit.where('farm_id', farmId).whereNull('superseded_by_id').orderBy('id', 'asc').first() as any
  const patch: Record<string, unknown> = {
    farm_id: farmId,
    sora_permit_ref: String(input.soraPermitRef ?? existing?.sora_permit_ref ?? '').trim().slice(0, 120),
    sora_expires_at: String(input.soraExpiresAt ?? existing?.sora_expires_at ?? '').trim().slice(0, 40) || null,
    night_strobe_verified: typeof input.nightStrobeVerified === 'boolean' ? input.nightStrobeVerified : Boolean(existing?.night_strobe_verified),
    gdpr_signage_verified_at: input.gdprSignageVerified ? now.toISOString() : (existing?.gdpr_signage_verified_at ?? null),
    dpia_completed_at: input.dpiaCompleted ? now.toISOString() : (existing?.dpia_completed_at ?? null),
    control_room_provider: String(input.controlRoomProvider ?? existing?.control_room_provider ?? '').trim().slice(0, 160),
    control_room_webhook_url: input.controlRoomWebhookUrl !== undefined ? webhook : String(existing?.control_room_webhook_url ?? ''),
    auto_escalate_seconds: Math.min(600, Math.max(30, Math.round(Number(input.autoEscalateSeconds ?? existing?.auto_escalate_seconds ?? 90)))),
  }

  if (existing?.id) {
    await SecurityPermit.where('id', Number(existing.id)).where('farm_id', farmId).update(patch as any)
  }
  else {
    try {
      await SecurityPermit.create(patch as any)
    }
    catch (error) {
      // Only a permit saved by a concurrent request is settled here. Any other
      // failure is a failure, not a permit that was saved.
      const raced = await SecurityPermit.where('farm_id', farmId).whereNull('superseded_by_id').orderBy('id', 'asc').first() as any
      if (!raced?.id)
        throw error
      await SecurityPermit.where('id', Number(raced.id)).where('farm_id', farmId).update(patch as any)
    }
  }

  return { ok: true as const }
}

/**
 * GDPR retention job: automatically purges expired security incidents that are
 * NOT under an active Legal Hold, writing cryptographic deletion receipts.
 */
export async function purgeExpiredIncidents(now = new Date()): Promise<{ purged: number, skippedLegalHold: number }> {
  const nowIso = now.toISOString()
  const skippedRows = await safely(
    () => SecurityIncident.whereNull('purged_at').where('legal_hold', true).whereNotNull('retention_expires_at').where('retention_expires_at', '>', '').where('retention_expires_at', '<=', nowIso).limit(200).get() as unknown as Promise<any[]>,
    [],
  )
  const rows = await safely(
    () => SecurityIncident.whereNull('purged_at').where('legal_hold', false).whereNotNull('retention_expires_at').where('retention_expires_at', '>', '').where('retention_expires_at', '<=', nowIso).limit(200).get() as unknown as Promise<any[]>,
    [],
  )
  let purged = 0
  const skippedLegalHold = skippedRows.length

  for (const row of rows) {
    if (Boolean(row.legal_hold) || !isIncidentEligibleForPurge(row, now))
      continue

    const deletionReceiptHash = incidentPurgeReceipt(String(row.evidence_sha256 ?? ''), 'gdpr.retention_purged', Number(row.id), Number(row.farm_id), nowIso)

    // Preserve `evidence_sha256` intact so the next incident's `prev_hash` chain remains valid.
    // Atomic WHERE legal_hold = false AND purged_at IS NULL prevents TOCTOU race with concurrent setIncidentLegalHold.
    const claimed = await db.updateTable('security_incidents')
      .set({
        fused_triggers: '[]',
        summary: 'Retention window elapsed; media and raw trigger data purged under GDPR Art. 6(1)(f).',
        purged_at: nowIso,
        purge_receipt_sha256: deletionReceiptHash,
        updated_at: nowIso,
      })
      .where('id', '=', Number(row.id))
      .where('farm_id', '=', Number(row.farm_id))
      .where('legal_hold', '=', false)
      .where('purged_at', 'is', null)
      .returning(['id'])
      .executeTakeFirst()
    if (claimed) {
      purged++
      void Promise.resolve(dispatch('securityincident:updated', { ...row, purged_at: nowIso, updated_at: nowIso })).catch(() => {})
    }
  }

  return { purged, skippedLegalHold }
}

/**
 * Record heartbeats an edge dock reported for its holding's sensors. A sensor
 * of another holding is ignored and listed as unknown. A sensor the watchdog
 * flagged offline comes back online; one marked tampered or in maintenance
 * keeps that status until someone clears it.
 */
export async function recordSensorHeartbeats(
  farmId: number,
  beats: Array<{ sensorId: number, reading?: string, batteryPercent?: number, upsOnBattery?: boolean }>,
  now = new Date(),
): Promise<{ recorded: number, backOnline: number, unknown: number[] }> {
  const nowIso = now.toISOString()
  const ids = [...new Set(beats.map(b => b.sensorId))]
  const owned = ids.length === 0
    ? []
    : await db.selectFrom('security_sensors').select(['id', 'status']).where('farm_id', '=', farmId).where('id', 'in', ids).execute() as Array<{ id: number, status: string | null }>
  const statusById = new Map(owned.map(row => [Number(row.id), String(row.status ?? 'online')]))
  let recorded = 0
  let backOnline = 0
  for (const beat of beats) {
    const status = statusById.get(beat.sensorId)
    if (status === undefined)
      continue
    const values: Record<string, unknown> = { last_heartbeat_at: nowIso, updated_at: nowIso }
    if (status === 'offline')
      values.status = 'online'
    if (beat.reading !== undefined)
      values.last_reading = beat.reading
    if (beat.batteryPercent !== undefined)
      values.battery_percent = beat.batteryPercent
    if (beat.upsOnBattery !== undefined)
      values.ups_on_battery = beat.upsOnBattery ? 1 : 0
    await db.updateTable('security_sensors').set(values as any).where('id', '=', beat.sensorId).where('farm_id', '=', farmId).execute()
    recorded++
    if (status === 'offline') {
      backOnline++
      statusById.set(beat.sensorId, 'online')
    }
  }
  return { recorded, backOnline, unknown: ids.filter(id => !statusById.has(id)) }
}

/**
 * Flag sensors offline once their last heartbeat is older than the cutoff,
 * and raise a possible-jamming incident when two or more sensors of a holding
 * drop in the same run outside its working-day mode. A sensor that has never
 * reported is awaiting its first contact, not offline: it is left alone.
 */
export async function checkSensorHeartbeats(now = new Date(), staleMinutes = 15): Promise<{ flaggedOffline: number, jammingAlerts: number }> {
  const cutoff = new Date(now.getTime() - staleMinutes * 60_000).toISOString()
  // One conditional update: a heartbeat that lands while the watchdog runs
  // moves last_heartbeat_at past the cutoff, and that sensor stays online.
  const droppedRows = await db.updateTable('security_sensors')
    .set({ status: 'offline', updated_at: now.toISOString() } as any)
    .where('status', '=', 'online')
    .where('last_heartbeat_at', 'is not', null)
    .where('last_heartbeat_at', '<=', cutoff)
    .returning(['id', 'farm_id', 'name', 'kind', 'zone_label'])
    .execute() as Array<{ id: number, farm_id: number, name: string | null, kind: string, zone_label: string | null }>

  const droppedByFarm = new Map<number, any[]>()
  for (const sensor of droppedRows) {
    const farmId = Number(sensor.farm_id)
    droppedByFarm.set(farmId, [...(droppedByFarm.get(farmId) ?? []), sensor])
  }

  const flaggedOffline = droppedRows.length
  const jammingFarmIds = [...droppedByFarm.entries()].filter(([, list]) => list.length >= 2).map(([fid]) => fid)
  const zoneByFarm = new Map<number, any>()
  if (jammingFarmIds.length > 0) {
    const zones = await safely(
      () => PerimeterZone.whereIn('farm_id', jammingFarmIds).whereNull('superseded_by_id').get() as unknown as Promise<any[]>,
      [],
    )
    for (const z of zones) {
      if (!zoneByFarm.has(Number(z.farm_id)))
        zoneByFarm.set(Number(z.farm_id), z)
    }
  }

  let jammingAlerts = 0
  for (const farmId of jammingFarmIds) {
    const dropped = droppedByFarm.get(farmId) ?? []
    const zone = zoneByFarm.get(farmId) ?? null
    const mode = resolveSecurityMode(zone?.security_mode).id
    if (mode === 'working_day')
      continue

    await ingestSecurityTriggers(farmId, {
      signals: dropped.slice(0, 4).map(s => ({
        sensorId: Number(s.id),
        sensorName: String(s.name ?? 'Sensor'),
        kind: s.kind,
        zoneLabel: String(s.zone_label ?? 'Perimeter'),
        subject: 'comms_loss_possible_jamming',
        confidence: 0.94,
      })),
    }, now)
    jammingAlerts++
  }

  return { flaggedOffline, jammingAlerts }
}

/**
 * Privacy-preserving anonymised Rural Watch advisory for neighbouring farms
 * (zero imagery, zero exact coordinates, district-level direction & threat class only).
 */
export function buildCooperativeAdvisory(incident: {
  threatKind: string
  subject: string
  severity: string
  createdAt: string
}, regionLabel = 'Local district') {
  return {
    region: regionLabel,
    threatClass: incident.threatKind,
    subject: incident.subject,
    severity: incident.severity,
    observedWindow: incident.createdAt.slice(0, 16),
    containsPersonalData: false,
    advisory: incident.threatKind === 'predator'
      ? `Verified ${incident.subject.replace(/_/g, ' ')} activity reported in ${regionLabel}. Consider elevated night sensitivity on outlying pastures.`
      : `Verified ${incident.threatKind.replace(/_/g, ' ')} alert reported in ${regionLabel}. Verify yard gates and machinery security.`,
  }
}

/**
 * Fleet-wide Emergency Halt ("Kill Switch"): atomically aborts all active
 * herding moves, cancels scheduled flights, and pauses active capabilities
 * across all holdings owned by the caller.
 */
export async function emergencyHaltHolding(
  farmIds: number[],
  actorId: number,
  reason: string = 'emergency_halt' satisfies SystemAbortReason,
  now = new Date(),
) {
  if (farmIds.length === 0)
    return { ok: false as const, status: 403, error: 'No holding in scope.' }

  const cleanReason = reason.trim().slice(0, 300) || 'emergency_halt'
  const haltedAt = now.toISOString()

  // Every live move stops as a stop from the console would: aborted, its
  // outcome left unknown, and a drive already in the air holds its herd for a
  // recount and marks its flight failed. Then the remaining flights are
  // stopped and the standing schedules paused, all in one transaction.
  const runHalt = async (runner: TransactionDb) => {
    const live = await runner.selectFrom('herd_moves')
      .select(['id', 'farm_id', 'herd_id', 'status', 'mission_id', 'started_at'])
      .where('farm_id', 'in', farmIds)
      .where('status', 'in', ['planned', 'authorised', 'flying'])
      .execute() as Array<{ id: number, farm_id: number, herd_id: number, status: string, mission_id: number | null, started_at: string | null }>

    const stopPatch: Record<string, unknown> = { status: 'aborted', abort_reason: cleanReason, completed_at: haltedAt, updated_at: haltedAt }
    for (const key of STOP_CLEARS)
      stopPatch[key] = null
    const abortedMoves = live.length === 0
      ? []
      : await runner.updateTable('herd_moves')
        .set(stopPatch as any)
        .where('id', 'in', live.map(move => Number(move.id)))
        .where('status', 'in', ['planned', 'authorised', 'flying'])
        .returning(['id'])
        .execute()

    const airborne = live.filter(move => move.status === 'flying')
    const airborneHerds = airborne.map(move => Number(move.herd_id))
    if (airborneHerds.length > 0) {
      await runner.updateTable('herds')
        .set({ field_id: null })
        .where('farm_id', 'in', farmIds)
        .where('id', 'in', airborneHerds)
        .where('status', '=', 'moving')
        .execute()
    }

    let stoppedInFlight = 0
    for (const move of airborne) {
      if (!move.mission_id)
        continue
      const failed = await runner.updateTable('missions')
        .set({ status: 'failed', flown_at: move.started_at, cancellation_reason: cleanReason, updated_at: haltedAt })
        .where('id', '=', Number(move.mission_id))
        .where('farm_id', '=', Number(move.farm_id))
        .where('status', '=', 'flying')
        .returning(['id'])
        .executeTakeFirst()
      if (failed)
        stoppedInFlight++
    }

    // Any other flight in the air is stopped short, so it failed; one not yet
    // flown is cancelled.
    const failedFlights = await runner.updateTable('missions')
      .set({ status: 'failed', updated_at: haltedAt, cancellation_reason: cleanReason })
      .where('farm_id', 'in', farmIds)
      .where('status', '=', 'flying')
      .returning(['id'])
      .execute()
    const cancelledFlights = await runner.updateTable('missions')
      .set({ status: 'cancelled', updated_at: haltedAt, cancellation_reason: cleanReason })
      .where('farm_id', 'in', farmIds)
      .where('status', '=', 'scheduled')
      .returning(['id'])
      .execute()

    const pausedCapabilities = await runner.updateTable('farm_capabilities')
      .set({ status: 'paused', updated_at: haltedAt })
      .where('farm_id', 'in', farmIds)
      .where('status', '=', 'active')
      .returning(['id'])
      .execute()

    return { abortedMoves, stoppedFlights: stoppedInFlight + failedFlights.length + cancelledFlights.length, pausedCapabilities }
  }

  const { abortedMoves, stoppedFlights, pausedCapabilities } = await inTransaction(runHalt, sqliteWriteOptions())

  // After the commit, each stopped move is announced as any stop is, so its
  // alert and the holding's webhooks fire.
  if (abortedMoves.length > 0) {
    const stopped = await db.selectFrom('herd_moves').selectAll()
      .where('id', 'in', abortedMoves.map(row => Number(row.id)))
      .execute()
    for (const move of stopped)
      emitMoveUpdated(move)
  }

  log.warn(`[security:emergency-halt] user=${actorId} farms=${farmIds.join(',')} abortedMoves=${abortedMoves.length} stoppedFlights=${stoppedFlights} pausedCapabilities=${pausedCapabilities.length}`)

  return {
    ok: true as const,
    abortedMoves: abortedMoves.length,
    cancelledFlights: stoppedFlights,
    pausedCapabilities: pausedCapabilities.length,
    haltedAt,
  }
}
