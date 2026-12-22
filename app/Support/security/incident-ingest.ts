import type { WriteOf } from '@stacksjs/database'
import type { TransactionDb } from '../transaction'
import type { DeterrenceSpecies, ProtectedSpeciesRule, QuietZoneSector } from './deterrence'
import type { AuthorizedPresenceRecord, SensorTriggerSignal, SiteWeatherSnapshot } from './fusion'
import { sqliteWriteOptions } from '@stacksjs/database'
import { dispatch } from '@stacksjs/events'
import { randomUUID } from 'node:crypto'
import PerimeterZone from '../../Models/PerimeterZone'
import SecurityIncident from '../../Models/SecurityIncident'
import SecurityPermit from '../../Models/SecurityPermit'
import { civilHour } from '../herding/weather'
import { inTransaction } from '../transaction'
import { planNonLethalResponse } from './deterrence'
import { HOLDING_FEATURES, isHoldingFeatureEnabled } from './feature-killswitch'
import { fuseSecurityTriggers } from './fusion'
import { isFutureIso, safeJsonArray } from './incident-record'
import { resolveSecurityMode } from './modes'
import { computeIncidentChainHash, computeSecurityRetentionExpiry, SECURITY_GENESIS_HASH } from './privacy'
import { presencesInForce } from './security-overview'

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
        localHour: input.weather?.localHour ?? civilHour(now),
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
