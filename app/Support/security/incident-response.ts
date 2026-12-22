import type { IncidentRow } from './incident-record'
import { db } from '@stacksjs/database'
import { dispatch } from '@stacksjs/events'
import { log } from '@stacksjs/logging'
import SecurityIncident from '../../Models/SecurityIncident'
import { canEscalateIncident } from '../notifications/escalation'
import { recordHoldingAudit } from './holding-audit'
import { amendIncident, DURESS_THREAT } from './incident-record'
import { requireAppKeyMaterial } from './key-material'
import { buildSecurityEvidenceManifest, canonicalJson, SECURITY_GENESIS_HASH, sha256Hex } from './privacy'

function signingSecret(): string {
  return requireAppKeyMaterial('openfarming:evidence:v1').toString('hex')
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

  if (action === 'escalate_control_room') {
    const row = await db.selectFrom('security_incidents').select(['farm_id']).where('id', '=', incidentId).where('farm_id', 'in', farmIds).executeTakeFirst()
    // An incident marked escalated says somebody outside was told.
    if (row && !await canEscalateIncident(Number(row.farm_id)))
      return { ok: false as const, status: 409, code: 'no_control_room' as const, error: 'Nobody would be told: this holding has no control room and no webhook for escalated incidents.' }
  }

  let status = ''
  const result = await amendIncident(farmIds, incidentId, (row) => {
    if (row.purged_at)
      return { ok: false, status: 409, error: 'This incident was purged under the retention policy.' }
    const currentStatus = String(row.status ?? 'open')
    if (!incidentResponseAllowed(currentStatus, action))
      return { ok: false, status: 409, error: `A ${currentStatus} incident does not take the ${action} response.` }
    const next = statusAfter(action as IncidentResponseActionKind, currentStatus, String(row.verification_platform ?? 'fixed_only'))
    status = next.status
    return {
      entry: { actor: `user:${actorId}`, action, ...(feedbackLabel ? { feedbackLabel } : {}), ...(note ? { note } : {}) },
      set: { status: next.status, verification_platform: next.platform, ...(feedbackLabel ? { feedback_label: feedbackLabel } : {}) },
    }
  }, now)
  if (!result.ok)
    return result
  await announceIncidentUpdate(result.before)
  return { ok: true as const, status, action, id: Number(result.before.id), farmId: Number(result.before.farm_id) }
}

/** A direct update skips the model observer, so the listeners are told here, with the status it replaced. */
async function announceIncidentUpdate(before: IncidentRow): Promise<void> {
  const fresh = await SecurityIncident.find(Number(before.id)) as any
  if (!fresh)
    return
  const row = typeof fresh.toJSON === 'function' ? fresh.toJSON() : { ...fresh }
  void Promise.resolve(dispatch('securityincident:updated', { ...row, previous_status: before.status })).catch(() => {})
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

  const result = await amendIncident(farmIds, incidentId, row => row.purged_at
    ? { ok: false, status: 409, error: 'Cannot lock an incident whose retention media was already purged.' }
    : {
        entry: { actor: `user:${actorId}`, action: legalHold ? 'legal_hold_locked' : 'legal_hold_released', caseRef: cleanRef },
        set: { legal_hold: legalHold, legal_hold_case_ref: legalHold ? cleanRef : '', legal_hold_by: legalHold ? actorId : null },
      }, now)
  if (!result.ok)
    return result
  const row = result.before
  await announceIncidentUpdate(row)

  // The console shows this log, and a coercion alarm must leave no trace there.
  if (row.threat_kind !== DURESS_THREAT) {
    try {
      recordHoldingAudit(Number(row.farm_id), {
        actor: from.actor || `user:${actorId}`,
        ip: from.ip,
        action: legalHold ? 'security.incident_legal_hold_locked' : 'security.incident_legal_hold_released',
        target: `incident:${row.id}`,
        metadata: { caseRef: legalHold ? cleanRef : '' },
      })
    }
    catch (error) {
      log.error(`[security] the legal hold on incident ${row.id} changed but was not written to the audit trail: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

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
