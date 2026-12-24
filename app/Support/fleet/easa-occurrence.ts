import { randomBytes } from 'node:crypto'
import { recordHoldingAudit } from '../security/holding-audit'
import { canonicalJson, sha256Hex } from '../security/privacy'
import { opsKvGet, opsKvList, opsKvSet, opsKvTransaction } from '../sqlite-kv'

/**
 * Mandatory Aviation Occurrence Reporting Tracker under:
 * - Regulation (EU) No 376/2014 (Art. 4 mandatory 72-hour ECCAIRS 2 reporting)
 * - Implementing Regulation (EU) 2019/947 Art. 19(2) (UAS occurrence reporting)
 *
 * Persists tamper-evident, SHA-256 sealed aviation occurrences per holding in
 * SQLite (`ops_kv`), computes exact 72-hour statutory authority deadlines,
 * classifies mandatory vs voluntary reports, and flags automatic airframe
 * grounding on safety-critical events.
 */

export const EASA_OCCURRENCE_KINDS = [
  'fatal_or_serious_injury',
  'manned_aircraft_collision_or_airprox',
  'flyaway_or_loss_of_containment',
  'ground_impact_populated_area',
  'c2_or_fts_failure',
  'battery_thermal_runaway',
  'airspace_incursion',
  'minor_technical_defect',
] as const
export type EasaOccurrenceKind = typeof EASA_OCCURRENCE_KINDS[number]

const MANDATORY_72H_KINDS = new Set<EasaOccurrenceKind>([
  'fatal_or_serious_injury',
  'manned_aircraft_collision_or_airprox',
  'flyaway_or_loss_of_containment',
  'ground_impact_populated_area',
  'c2_or_fts_failure',
  'battery_thermal_runaway',
  'airspace_incursion',
])

const GROUNDING_KINDS = new Set<EasaOccurrenceKind>([
  'fatal_or_serious_injury',
  'manned_aircraft_collision_or_airprox',
  'flyaway_or_loss_of_containment',
  'ground_impact_populated_area',
  'c2_or_fts_failure',
  'battery_thermal_runaway',
])

export interface EasaOccurrenceRecord {
  occurrenceId: string
  farmId: number
  assetSerial: string
  kind: EasaOccurrenceKind
  occurredAt: string
  becameAwareAt: string
  recordedAt: string
  summary: string
  locationDescription: string
  mandatory72hReport: boolean
  reportingDeadlineAt: string | null
  groundingRequired: boolean
  reportedToAuthorityAt: string | null
  eccairsReference: string | null
  correctiveAction: string | null
  groundingReleasedAt?: string | null
  groundingReleasedBy?: string | null
  groundingReleaseEvidence?: string | null
  recordedBy: string
  recordSha256: string
}

export const NS_EASA_OCCURRENCES = 'fleet:easa_occurrences'
const REPORT_WINDOW_MS = 72 * 3_600_000

export function recordEasaOccurrence(input: {
  farmId: number
  assetSerial: string
  kind: EasaOccurrenceKind
  occurredAtIso: string
  becameAwareAtIso?: string
  summary: string
  locationDescription?: string
  recordedBy: string
  now?: Date
}): EasaOccurrenceRecord {
  const now = input.now ?? new Date()
  if (!EASA_OCCURRENCE_KINDS.includes(input.kind))
    throw new RangeError(`Unsupported occurrence kind "${String(input.kind)}".`)
  const occurredMs = Date.parse(input.occurredAtIso)
  const awareMs = input.becameAwareAtIso ? Date.parse(input.becameAwareAtIso) : occurredMs
  if (!Number.isFinite(occurredMs) || !Number.isFinite(awareMs) || occurredMs > now.getTime() || awareMs > now.getTime())
    throw new RangeError('Occurrence and awareness timestamps must be valid ISO timestamps not in the future.')
  const assetSerial = input.assetSerial.trim().slice(0, 64)
  const summary = input.summary.trim().slice(0, 1000)
  if (!assetSerial || summary.length < 10)
    throw new RangeError('Asset serial and a summary of at least 10 characters are required.')

  const mandatory72hReport = MANDATORY_72H_KINDS.has(input.kind)
  const groundingRequired = GROUNDING_KINDS.has(input.kind)
  const occurrenceId = `OCC-${randomBytes(5).toString('hex').toUpperCase()}`
  const core = {
    occurrenceId,
    farmId: input.farmId,
    assetSerial,
    kind: input.kind,
    occurredAt: new Date(occurredMs).toISOString(),
    becameAwareAt: new Date(awareMs).toISOString(),
    recordedAt: now.toISOString(),
    summary,
    locationDescription: (input.locationDescription ?? '').trim().slice(0, 240),
    mandatory72hReport,
    reportingDeadlineAt: mandatory72hReport ? new Date(awareMs + REPORT_WINDOW_MS).toISOString() : null,
    groundingRequired,
    reportedToAuthorityAt: null,
    eccairsReference: null,
    correctiveAction: null,
    recordedBy: input.recordedBy.trim().slice(0, 120),
  }
  const record: EasaOccurrenceRecord = {
    ...core,
    recordSha256: sha256Hex(canonicalJson(core)),
  }

  opsKvSet(NS_EASA_OCCURRENCES, `${input.farmId}:${occurrenceId}`, record, null)
  recordHoldingAudit(input.farmId, {
    actor: record.recordedBy,
    action: 'aviation.occurrence_recorded',
    target: `${assetSerial}:${occurrenceId}`,
    outcome: groundingRequired ? 'warn' : 'allow',
    metadata: { kind: input.kind, mandatory72hReport, reportingDeadlineAt: record.reportingDeadlineAt },
  })
  return record
}

export function markEasaOccurrenceReported(input: {
  farmId: number
  occurrenceId: string
  eccairsReference: string
  correctiveAction?: string
  actor: string
  now?: Date
}): EasaOccurrenceRecord | null {
  const now = input.now ?? new Date()
  const ref = input.eccairsReference.trim().slice(0, 120)
  if (!ref)
    throw new RangeError('An ECCAIRS 2 / LBA authority reference is required.')
  const key = `${input.farmId}:${input.occurrenceId.trim()}`
  const updated = opsKvTransaction(() => {
    const existing = opsKvGet<EasaOccurrenceRecord>(NS_EASA_OCCURRENCES, key, now.getTime(), true)
    if (!existing)
      return null
    const { recordSha256: _prev, ...rest } = existing
    const nextCore = {
      ...rest,
      reportedToAuthorityAt: now.toISOString(),
      eccairsReference: ref,
      correctiveAction: input.correctiveAction?.trim().slice(0, 1000) || existing.correctiveAction,
    }
    const next: EasaOccurrenceRecord = { ...nextCore, recordSha256: sha256Hex(canonicalJson(nextCore)) }
    opsKvSet(NS_EASA_OCCURRENCES, key, next, null)
    return next
  })
  if (updated) {
    recordHoldingAudit(input.farmId, {
      actor: input.actor,
      action: 'aviation.occurrence_reported_eccairs',
      target: updated.occurrenceId,
      outcome: 'allow',
      metadata: { eccairsReference: ref },
    })
  }
  return updated
}

export function listEasaOccurrences(farmId: number, now = new Date()): Array<EasaOccurrenceRecord & { overdue72h: boolean, hoursUntilDeadline: number | null }> {
  const nowMs = now.getTime()
  return opsKvList<EasaOccurrenceRecord>(NS_EASA_OCCURRENCES, nowMs, true, `${farmId}:`)
    .map((row) => {
      const r = row.value
      const deadlineMs = r.reportingDeadlineAt ? Date.parse(r.reportingDeadlineAt) : Number.NaN
      const unreportedMandatory = r.mandatory72hReport && !r.reportedToAuthorityAt
      const hoursUntilDeadline = unreportedMandatory && Number.isFinite(deadlineMs)
        ? Number(((deadlineMs - nowMs) / 3_600_000).toFixed(1))
        : null
      const overdue72h = unreportedMandatory && Number.isFinite(deadlineMs) && deadlineMs < nowMs
      return { ...r, overdue72h, hoursUntilDeadline }
    })
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || b.occurrenceId.localeCompare(a.occurrenceId))
}

export function openGroundingOccurrenceSerials(farmId: number, now = new Date()): string[] {
  return [...new Set(
    listEasaOccurrences(farmId, now)
      .filter(occ => occ.groundingRequired && !occ.groundingReleasedAt)
      .map(occ => occ.assetSerial),
  )]
}

export function hasOpenGroundingOccurrence(farmId: number, assetSerial: string, now = new Date()): boolean {
  const clean = assetSerial.trim()
  if (!clean)
    return false
  return openGroundingOccurrenceSerials(farmId, now).includes(clean)
}

export function releaseOccurrenceGrounding(input: {
  farmId: number
  occurrenceId: string
  inspector: string
  evidence: string
  now?: Date
}): EasaOccurrenceRecord | null {
  const now = input.now ?? new Date()
  const inspector = input.inspector.trim().slice(0, 120)
  const evidence = input.evidence.trim().slice(0, 1000)
  if (!inspector || evidence.length < 12)
    throw new RangeError('An inspector identity and at least 12 characters of corrective inspection evidence are required to release an occurrence grounding hold.')
  const key = `${input.farmId}:${input.occurrenceId.trim()}`
  const updated = opsKvTransaction(() => {
    const existing = opsKvGet<EasaOccurrenceRecord>(NS_EASA_OCCURRENCES, key, now.getTime(), true)
    if (!existing)
      return null
    const { recordSha256: _prev, ...rest } = existing
    const nextCore = {
      ...rest,
      groundingReleasedAt: now.toISOString(),
      groundingReleasedBy: inspector,
      groundingReleaseEvidence: evidence,
    }
    const next: EasaOccurrenceRecord = { ...nextCore, recordSha256: sha256Hex(canonicalJson(nextCore)) }
    opsKvSet(NS_EASA_OCCURRENCES, key, next, null)
    return next
  })
  if (updated) {
    recordHoldingAudit(input.farmId, {
      actor: inspector,
      action: 'aviation.occurrence_grounding_released',
      target: updated.occurrenceId,
      outcome: 'allow',
      metadata: { assetSerial: updated.assetSerial },
    })
  }
  return updated
}

export function summarizeEasaOccurrences(farmId: number, now = new Date()) {
  const items = listEasaOccurrences(farmId, now)
  return {
    total: items.length,
    mandatoryCount: items.filter(i => i.mandatory72hReport).length,
    unreportedMandatoryCount: items.filter(i => i.mandatory72hReport && !i.reportedToAuthorityAt).length,
    overdue72hCount: items.filter(i => i.overdue72h).length,
    groundingCount: items.filter(i => i.groundingRequired && !i.groundingReleasedAt).length,
  }
}

const ADREP_EVENT_MAP: Record<EasaOccurrenceKind, { adrepCode: string, severityClass: string }> = {
  fatal_or_serious_injury: { adrepCode: 'INJ-SER', severityClass: 'ACCIDENT' },
  manned_aircraft_collision_or_airprox: { adrepCode: 'MAC-AIRPROX', severityClass: 'SERIOUS_INCIDENT' },
  ground_impact_populated_area: { adrepCode: 'GCOL-UAS', severityClass: 'SERIOUS_INCIDENT' },
  flyaway_or_loss_of_containment: { adrepCode: 'LOC-UAS', severityClass: 'INCIDENT' },
  c2_or_fts_failure: { adrepCode: 'SCF-C2', severityClass: 'INCIDENT' },
  airspace_incursion: { adrepCode: 'ATM-INCUR', severityClass: 'INCIDENT' },
  battery_thermal_runaway: { adrepCode: 'F-NI-BATT', severityClass: 'SERIOUS_INCIDENT' },
  minor_technical_defect: { adrepCode: 'SCF-NP', severityClass: 'OCCURRENCE_WITHOUT_SAFETY_EFFECT' },
}

/**
 * Build an ECCAIRS 2 / E5X-structured JSON export for LBA and EU Regulation
 * (EU) 376/2014 mandatory occurrence reporting portals.
 */
export function buildEccairs2OccurrenceExport(farmId: number, now = new Date()) {
  const occurrences = listEasaOccurrences(farmId, now)
  const core = {
    schema: 'ECCAIRS2-E5X-UAS-JSON-v1' as const,
    regulation: 'Regulation (EU) No 376/2014 & Implementing Regulation (EU) 2019/947 Art. 19(2)',
    farmId,
    exportedAt: now.toISOString(),
    reportingEntities: occurrences.map(occ => ({
      localOccurrenceId: occ.occurrenceId,
      eccairsReference: occ.eccairsReference ?? null,
      aircraftSerial: occ.assetSerial,
      occurrenceClass: ADREP_EVENT_MAP[occ.kind].severityClass,
      adrepEventType: ADREP_EVENT_MAP[occ.kind].adrepCode,
      uasCategoryKind: occ.kind,
      utcOccurredAt: occ.occurredAt,
      utcBecameAwareAt: occ.becameAwareAt,
      statutory72hDeadlineUtc: occ.reportingDeadlineAt,
      mandatoryReport: occ.mandatory72hReport,
      reportedToAuthorityAt: occ.reportedToAuthorityAt ?? null,
      overdue72h: occ.overdue72h,
      locationNarrative: occ.locationDescription ?? '',
      narrativeSummary: occ.summary,
      correctiveAction: occ.correctiveAction ?? '',
      airframeGroundingRequired: occ.groundingRequired,
      groundingReleasedAt: occ.groundingReleasedAt ?? null,
      groundingReleasedBy: occ.groundingReleasedBy ?? null,
      groundingReleaseEvidence: occ.groundingReleaseEvidence ?? '',
      recordSha256: occ.recordSha256,
    })),
  }
  return {
    ...core,
    exportSha256: sha256Hex(canonicalJson(core)),
  }
}
