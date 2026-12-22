import type { ProtectedSpeciesRule, QuietZoneSector } from './deterrence'
import type { SecurityMode } from './modes'
import { db } from '@stacksjs/database'
import PerimeterZone from '../../Models/PerimeterZone'
import SecurityIncident from '../../Models/SecurityIncident'
import SecurityPermit from '../../Models/SecurityPermit'
import SecuritySensor from '../../Models/SecuritySensor'
import { queryFallback } from '../query-fallback'
import { DURESS_THREAT, isFutureIso, OPEN_INCIDENT_STATUSES, safeJsonArray } from './incident-record'
import { resolveSecurityMode, SECURITY_MODE_LIST } from './modes'
import { parsePrivacyMasks } from './privacy'

const safely = queryFallback('security')

const MAX_INCIDENTS = 120

/** The incidents the console may show and count: all but a silent coercion alarm. */
function shownIncidents(farmId: number) {
  return SecurityIncident.where('farm_id', farmId).where('threat_kind', '!=', DURESS_THREAT)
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
    safely(() => shownIncidents(farmId).whereIn('status', [...OPEN_INCIDENT_STATUSES]).count(), 0),
  ])
  return {
    mode: resolveSecurityMode(zoneRow?.security_mode).id,
    openIncidents: Number(openIncidents),
    sensorsOnline: sensorRows.map(sensorView).filter(sensorReportsOnline).length,
    sensorsTotal: sensorRows.length,
  }
}

/** Passes not revoked and not yet expired: the ones in force now or later. */
export function presencesInForce(farmId: number, nowIso: string) {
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
    safely(() => shownIncidents(farmId).orderByDesc('id').limit(MAX_INCIDENTS).get() as unknown as Promise<any[]>, []),
    safely(() => presencesInForce(farmId, now.toISOString()).orderBy('id', 'desc').execute() as Promise<any[]>, []),
    safely(() => SecurityPermit.where('farm_id', farmId).whereNull('superseded_by_id').orderBy('id', 'asc').first() as unknown as Promise<any>, null),
    safely(() => shownIncidents(farmId).whereIn('status', [...OPEN_INCIDENT_STATUSES]).count(), 0),
    safely(() => shownIncidents(farmId).where('legal_hold', true).count(), 0),
    safely(() => shownIncidents(farmId).whereNotNull('purged_at').count(), 0),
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
