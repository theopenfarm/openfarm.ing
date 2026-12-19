import type { DeterrenceSpecies, ProtectedSpeciesRule, QuietZoneSector } from './deterrence'
import type { AuthorizedPresenceRecord, SensorTriggerSignal, SiteWeatherSnapshot } from './fusion'
import type { SecurityMode } from './modes'
import { randomUUID } from 'node:crypto'
import { db } from '@stacksjs/database'
import { dispatch } from '@stacksjs/events'
import { validateOutboundWebhookDns, validateOutboundWebhookUrl } from '../integrations/webhooks'
import { log } from '@stacksjs/logging'
import AuthorizedPresence from '../../Models/AuthorizedPresence'
import FarmCapability from '../../Models/FarmCapability'
import PerimeterZone from '../../Models/PerimeterZone'
import SecurityIncident from '../../Models/SecurityIncident'
import SecurityPermit from '../../Models/SecurityPermit'
import SecuritySensor from '../../Models/SecuritySensor'
import { planNonLethalResponse } from './deterrence'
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
  isIncidentEligibleForPurge,
  parsePrivacyMasks,
  SECURITY_GENESIS_HASH,
  sha256Hex,
} from './privacy'

const MAX_INCIDENTS = 120

async function safely<T, F>(run: () => T, fallback: F): Promise<Awaited<T> | F> {
  try {
    return await run()
  }
  catch (error) {
    log.warn(`[security] query fallback: ${error instanceof Error ? error.message : String(error)}`)
    return fallback
  }
}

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

export async function securityOverviewFor(farmId: number, now = new Date()): Promise<SecurityOverview> {
  const [zoneRow, sensorRows, incidentRows, presenceRows, permitRow] = await Promise.all([
    safely(() => PerimeterZone.where('farm_id', farmId).whereNull('superseded_by_id').orderBy('id', 'asc').first() as unknown as Promise<any>, null),
    safely(() => SecuritySensor.where('farm_id', farmId).orderBy('id', 'asc').get() as unknown as Promise<any[]>, []),
    safely(() => SecurityIncident.where('farm_id', farmId).orderByDesc('id').limit(MAX_INCIDENTS).get() as unknown as Promise<any[]>, []),
    safely(() => AuthorizedPresence.where('farm_id', farmId).orderByDesc('id').get() as unknown as Promise<any[]>, []),
    safely(() => SecurityPermit.where('farm_id', farmId).whereNull('superseded_by_id').orderBy('id', 'asc').first() as unknown as Promise<any>, null),
  ])

  const mode = resolveSecurityMode(zoneRow?.security_mode).id
  const privacyMasks = parsePrivacyMasks(zoneRow?.privacy_masks)
  const quietZones = safeJsonArray<QuietZoneSector>(zoneRow?.quiet_zones)
  const protectedRules = safeJsonArray<ProtectedSpeciesRule>(permitRow?.protected_species_rules)
  const soraValid = isFutureIso(permitRow?.sora_expires_at, now)

  const sensors = sensorRows.map(s => ({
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
  }))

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
      sensorsOnline: sensors.filter(s => s.status === 'online').length,
      sensorsTotal: sensors.length,
      openIncidents: incidents.filter(i => i.status === 'open' || i.status === 'verifying' || i.status === 'escalated').length,
      legalHolds: incidents.filter(i => i.legalHold).length,
      purgedCount: incidents.filter(i => Boolean(i.purgedAt)).length,
      complianceReady,
    },
  }
}

export async function setSecurityMode(farmId: number, mode: string, ruralWatchOptIn?: boolean) {
  if (!isValidSecurityMode(mode))
    return { ok: false as const, status: 422, error: 'Unsupported security operating mode.' }

  const existing = await PerimeterZone.where('farm_id', farmId).whereNull('superseded_by_id').orderBy('id', 'asc').first() as any
  if (existing?.id) {
    const patch: Record<string, unknown> = { security_mode: mode }
    if (typeof ruralWatchOptIn === 'boolean')
      patch.rural_watch_opt_in = ruralWatchOptIn
    await PerimeterZone.where('id', Number(existing.id)).where('farm_id', farmId).update(patch as any)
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
  catch {
    const raced = await PerimeterZone.where('farm_id', farmId).whereNull('superseded_by_id').orderBy('id', 'asc').first() as any
    if (raced?.id) {
      const patch: Record<string, unknown> = { security_mode: mode }
      if (typeof ruralWatchOptIn === 'boolean')
        patch.rural_watch_opt_in = ruralWatchOptIn
      await PerimeterZone.where('id', Number(raced.id)).where('farm_id', farmId).update(patch as any)
    }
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

  const [zoneRow, presenceRows, permitRow] = await Promise.all([
    PerimeterZone.where('farm_id', farmId).whereNull('superseded_by_id').orderBy('id', 'asc').first() as unknown as Promise<any>,
    AuthorizedPresence.where('farm_id', farmId).get() as unknown as Promise<any[]>,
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

  const writeChainedIncident = async (trx?: any) => {
    const canUseTrx = Boolean(trx && typeof trx.selectFrom === 'function' && typeof trx.insertInto === 'function')
    const latestIncident = canUseTrx
      ? await trx.selectFrom('security_incidents')
          .select(['evidence_sha256'])
          .where('farm_id', '=', farmId)
          .orderBy('id', 'desc')
          .limit(1)
          .executeTakeFirst()
      : await SecurityIncident.where('farm_id', farmId).orderByDesc('id').first() as any
    const prevHash = String(latestIncident?.evidence_sha256 || SECURITY_GENESIS_HASH)
    const evidenceSha256 = computeIncidentChainHash(prevHash, recordPayload, now.toISOString())

    const values = {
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

    if (canUseTrx) {
      const inserted = await trx.insertInto('security_incidents')
        .values({ ...values, created_at: now.toISOString(), updated_at: now.toISOString() })
        .returningAll()
        .executeTakeFirst()
      if (inserted)
        return { row: inserted, viaTrx: true }
    }
    const created = await SecurityIncident.create(values as any)
    return { row: created, viaTrx: false }
  }

  // Wrap prev_hash read + insert inside a transaction passing `trx` so concurrent ingests cannot fork the hash chain.
  const writeResult = typeof (db as any).transaction === 'function'
    ? await (db as any).transaction(async (trx: any) => writeChainedIncident(trx))
    : await writeChainedIncident()
  const incident = writeResult.row

  if (writeResult.viaTrx && incident) {
    void Promise.resolve(dispatch('securityincident:created', incident)).catch(() => {})
  }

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

  const row = await SecurityIncident.where('id', incidentId).whereIn('farm_id', farmIds).first() as any
  if (!row?.id)
    return { ok: false as const, status: 404, error: 'Security incident not found.' }

  const logEntries = safeJsonArray<Record<string, unknown>>(row.response_log)
  const note = String(options.note ?? '').trim().slice(0, 240)
  const feedbackLabel = String(options.feedbackLabel ?? '').trim().slice(0, 120)

  logEntries.push({
    at: now.toISOString(),
    actor: `user:${actorId}`,
    action,
    ...(feedbackLabel ? { feedbackLabel } : {}),
    ...(note ? { note } : {}),
  })

  let nextStatus = String(row.status ?? 'open')
  let nextPlatform = String(row.verification_platform ?? 'fixed_only')
  if (action === 'dismiss')
    nextStatus = 'dismissed'
  else if (action === 'resolve')
    nextStatus = 'resolved'
  else if (action === 'escalate_control_room')
    nextStatus = 'escalated'
  else if (action === 'verify_drone') {
    nextStatus = 'verifying'
    nextPlatform = 'drone'
  }
  else if (action === 'verify_rover') {
    nextStatus = 'verifying'
    nextPlatform = 'ofr1_rover'
  }

  await SecurityIncident.where('id', Number(row.id)).where('farm_id', Number(row.farm_id)).update({
    status: nextStatus,
    verification_platform: nextPlatform,
    response_log: JSON.stringify(logEntries.slice(-100)),
    ...(feedbackLabel ? { feedback_label: feedbackLabel } : {}),
  } as any)

  return { ok: true as const, status: nextStatus, action, id: Number(row.id) }
}

export async function setIncidentLegalHold(
  farmIds: number[],
  incidentId: number,
  legalHold: boolean,
  caseRef: string,
  actorId: number,
  now = new Date(),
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

  const updatedRow = typeof (db as any).updateTable === 'function'
    ? await (db as any).updateTable('security_incidents')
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
    : (await SecurityIncident.where('id', Number(row.id)).where('farm_id', Number(row.farm_id)).whereNull('purged_at').update({
        legal_hold: legalHold,
        legal_hold_case_ref: legalHold ? cleanRef : '',
        legal_hold_by: legalHold ? actorId : null,
        response_log: JSON.stringify(logEntries.slice(-100)),
      } as any), { id: Number(row.id) })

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
      actor: `user:${actorId}`,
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

  return { ok: true as const, manifest }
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

  return { ok: true as const, id: Number(row.id) }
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
    catch {
      const raced = await SecurityPermit.where('farm_id', farmId).whereNull('superseded_by_id').orderBy('id', 'asc').first() as any
      if (raced?.id)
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

    const deletionReceiptHash = computeIncidentChainHash(
      String(row.evidence_sha256 || SECURITY_GENESIS_HASH),
      { event: 'gdpr.retention_purged', incidentId: Number(row.id), farmId: Number(row.farm_id) },
      nowIso,
    )

    // Preserve `evidence_sha256` intact so the next incident's `prev_hash` chain remains valid.
    // Atomic WHERE legal_hold = false AND purged_at IS NULL prevents TOCTOU race with concurrent setIncidentLegalHold.
    if (typeof (db as any).updateTable === 'function') {
      const claimed = await (db as any).updateTable('security_incidents')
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
    else {
      await SecurityIncident.where('id', Number(row.id)).where('farm_id', Number(row.farm_id)).where('legal_hold', false).whereNull('purged_at').update({
        fused_triggers: '[]',
        summary: 'Retention window elapsed; media and raw trigger data purged under GDPR Art. 6(1)(f).',
        purged_at: nowIso,
        purge_receipt_sha256: deletionReceiptHash,
      } as any)
      purged++
    }
  }

  return { purged, skippedLegalHold }
}

/**
 * Heartbeat watchdog: detects stale/offline perimeter sensors, UPS mains cuts,
 * and simultaneous multi-sensor comms drops during armed windows (possible jamming).
 */
export async function checkSensorHeartbeats(now = new Date(), staleMinutes = 15): Promise<{ flaggedOffline: number, jammingAlerts: number }> {
  const cutoffMs = now.getTime() - staleMinutes * 60_000
  const sensors = await safely(
    () => SecuritySensor.where('status', 'online').get() as unknown as Promise<any[]>,
    [],
  )
  const droppedByFarm = new Map<number, any[]>()
  const staleSensorIds: number[] = []

  for (const sensor of sensors) {
    const rawHb = sensor.last_heartbeat_at ? String(sensor.last_heartbeat_at).trim() : ''
    let isStale = false
    if (rawHb) {
      const seen = Date.parse(rawHb)
      isStale = !Number.isFinite(seen) || seen <= cutoffMs
    }
    else {
      const createdAt = sensor.created_at ? Date.parse(String(sensor.created_at)) : Number.NaN
      isStale = Number.isFinite(createdAt) && createdAt <= cutoffMs
    }
    if (!isStale)
      continue

    staleSensorIds.push(Number(sensor.id))
    const farmId = Number(sensor.farm_id)
    droppedByFarm.set(farmId, [...(droppedByFarm.get(farmId) ?? []), sensor])
  }

  if (staleSensorIds.length > 0) {
    for (let i = 0; i < staleSensorIds.length; i += 200) {
      const chunk = staleSensorIds.slice(i, i + 200)
      await SecuritySensor.whereIn('id', chunk).update({ status: 'offline' } as any)
    }
  }

  const flaggedOffline = staleSensorIds.length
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
  reason = 'Emergency fleet halt triggered by farmer.',
  now = new Date(),
) {
  if (farmIds.length === 0)
    return { ok: false as const, status: 403, error: 'No holding in scope.' }

  const cleanReason = reason.trim().slice(0, 300) || 'Emergency fleet halt triggered by farmer.'
  const haltedAt = now.toISOString()

  const runHalt = async (runner: typeof db) => {
    const abortedMoves = await runner.updateTable('herd_moves')
      .set({
        status: 'aborted',
        abort_reason: cleanReason,
        completed_at: haltedAt,
      })
      .where('farm_id', 'in', farmIds)
      .where('status', 'in', ['planned', 'authorised', 'flying'])
      .returning(['id'])
      .execute()

    await runner.updateTable('herds')
      .set({ field_id: null })
      .where('farm_id', 'in', farmIds)
      .where('status', '=', 'moving')
      .execute()

    const cancelledFlights = await runner.updateTable('missions')
      .set({
        status: 'cancelled', updated_at: new Date().toISOString(),
        cancellation_reason: cleanReason,
      })
      .where('farm_id', 'in', farmIds)
      .where('status', 'in', ['scheduled', 'flying'])
      .returning(['id'])
      .execute()

    const pausedCapabilities = await runner.updateTable('farm_capabilities')
      .set({ status: 'paused' })
      .where('farm_id', 'in', farmIds)
      .where('status', '=', 'active')
      .returning(['id'])
      .execute()

    return { abortedMoves, cancelledFlights, pausedCapabilities }
  }

  const { abortedMoves, cancelledFlights, pausedCapabilities } = typeof (db as any).transaction === 'function'
    ? await (db as any).transaction(async (trx: typeof db) => runHalt(trx))
    : await runHalt(db)

  // Keep FarmCapability import referenced for model metadata registration
  void FarmCapability

  log.warn(`[security:emergency-halt] user=${actorId} farms=${farmIds.join(',')} abortedMoves=${abortedMoves.length} cancelledFlights=${cancelledFlights.length} pausedCapabilities=${pausedCapabilities.length}`)

  return {
    ok: true as const,
    abortedMoves: abortedMoves.length,
    cancelledFlights: cancelledFlights.length,
    pausedCapabilities: pausedCapabilities.length,
    haltedAt,
  }
}
