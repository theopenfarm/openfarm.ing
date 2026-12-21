import { randomBytes } from 'node:crypto'
import { canonicalJson, sha256Hex } from '../security/privacy'
import { opsKvGet, opsKvSet, opsKvTransaction } from '../sqlite-kv'

/**
 * Post-Flight Black-Box Telemetry Anomaly Analyzer & EASA AMC1 UAS.SPEC.050
 * Cryptographically Sealed Logbook (persisted in SQLite).
 */

export interface FlightBlackboxInput {
  farmId: number
  assetSerial: string
  missionPurpose: string
  durationMinutes: number
  maxCellVoltageSagV: number
  maxMotorTempDeltaC: number
  rmsVibrationMs2: number
  rtkFixLossPercent: number
  minBatteryReservePercent: number
  flightId?: string
  flownAt?: string
}

export interface FlightBlackboxRecord extends FlightBlackboxInput {
  logId: string
  flownAt: string
  groundingRequired: boolean
  complete: boolean
  anomalies: string[]
  logEntrySha256: string
}

const NS_BLACKBOX = 'fleet:blackbox'
export const FLEET_BLACKBOX_NS = NS_BLACKBOX

export class DuplicateFlightError extends RangeError {
  constructor(message = 'Flight identity already recorded for this aircraft.') {
    super(message)
    this.name = 'DuplicateFlightError'
  }
}

export function analyzeAndRecordFlightBlackbox(input: FlightBlackboxInput, now = new Date()): FlightBlackboxRecord {
  const anomalies: string[] = []
  const safeSerial = typeof input.assetSerial === 'string' ? input.assetSerial.trim().slice(0, 64) : ''
  const safePurpose = typeof input.missionPurpose === 'string' ? input.missionPurpose.trim().slice(0, 80) : ''
  const safeFlightId = typeof input.flightId === 'string' ? input.flightId.trim().slice(0, 80) : undefined
  const safeFlownAt = typeof input.flownAt === 'string' ? input.flownAt.trim() : ''
  const flownAtMs = Date.parse(safeFlownAt)
  const telemetryFinite = [
    input.durationMinutes,
    input.maxCellVoltageSagV,
    input.maxMotorTempDeltaC,
    input.rmsVibrationMs2,
    input.rtkFixLossPercent,
    input.minBatteryReservePercent,
  ].every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0)
    && input.durationMinutes > 0 && input.rtkFixLossPercent <= 100 && input.minBatteryReservePercent <= 100
    && Boolean(safeFlightId && safePurpose && safeSerial)
    && Number.isFinite(flownAtMs) && flownAtMs <= now.getTime()

  if (!telemetryFinite)
    anomalies.push('Missing identity, time or complete telemetry: grounding aircraft fail-closed pending manual inspection.')

  if (input.maxCellVoltageSagV > 0.35)
    anomalies.push(`Battery cell voltage sag (${input.maxCellVoltageSagV} V > 0.35 V): quarantine pack for internal-resistance test.`)
  if (input.maxMotorTempDeltaC > 14)
    anomalies.push(`Motor/ESC thermal asymmetry (${input.maxMotorTempDeltaC} C > 14 C): inspect motor bearing and propeller balance.`)
  if (input.rmsVibrationMs2 > 35)
    anomalies.push(`High airframe RMS vibration (${input.rmsVibrationMs2} m/s^2 > 35 m/s^2): ground aircraft and inspect frame/props.`)
  if (input.rtkFixLossPercent > 15)
    anomalies.push(`RTK Fix dropout (${input.rtkFixLossPercent}% > 15%): audit GNSS antenna cable and NTRIP mountpoint.`)
  if (input.minBatteryReservePercent < 20)
    anomalies.push(`Landed below 20% safety reserve (${input.minBatteryReservePercent}%): review wind/mission-split sizing.`)

  const groundingRequired = !telemetryFinite || input.maxCellVoltageSagV > 0.35 || input.maxMotorTempDeltaC > 14 || input.rmsVibrationMs2 > 35
  const flownAt = safeFlownAt
  const logId = `BBX-${randomBytes(5).toString('hex').toUpperCase()}`

  const core = {
    standard: 'EASA-AMC1-UAS.SPEC.050',
    logId,
    flightId: safeFlightId,
    complete: telemetryFinite,
    recordedAt: now.toISOString(),
    farmId: input.farmId,
    assetSerial: safeSerial,
    missionPurpose: safePurpose,
    durationMinutes: input.durationMinutes,
    maxCellVoltageSagV: input.maxCellVoltageSagV,
    maxMotorTempDeltaC: input.maxMotorTempDeltaC,
    rmsVibrationMs2: input.rmsVibrationMs2,
    rtkFixLossPercent: input.rtkFixLossPercent,
    minBatteryReservePercent: input.minBatteryReservePercent,
    flownAt,
    groundingRequired,
    anomalies,
  }

  const record: FlightBlackboxRecord = {
    ...core,
    logEntrySha256: sha256Hex(canonicalJson(core)),
  }

  const MAX_BLACKBOX_RECORDS = 500
  return opsKvTransaction(() => {
    const existing = listFlightBlackboxRecords(input.farmId)
    if (safeFlightId && existing.some(e => e.assetSerial === core.assetSerial && e.flightId === safeFlightId))
      throw new DuplicateFlightError('Flight identity already recorded for this aircraft.')
    // Retain all uninspected grounded records plus the newest non-grounded records up to MAX_BLACKBOX_RECORDS.
    const combined = [record, ...existing]
    let bounded = combined
    if (combined.length > MAX_BLACKBOX_RECORDS) {
      const groundedOpen = combined.filter(r => r.groundingRequired && !opsKvGet(INSPECTIONS, `${input.farmId}:${r.logId}`, Date.now(), true))
      const others = combined.filter(r => !groundedOpen.includes(r))
      const keepOthers = Math.max(0, MAX_BLACKBOX_RECORDS - groundedOpen.length)
      bounded = [...groundedOpen, ...(keepOthers > 0 ? others.slice(0, keepOthers) : [])]
    }
    opsKvSet(NS_BLACKBOX, String(input.farmId), bounded)
    return record
  })
}

const INSPECTIONS = 'fleet:blackbox-inspections'
const MAX_INSPECTION_EVIDENCE_CHARS = 1000
/** Enough to say what was checked ("props replaced, motors run up"), not a bare "ok". */
const MIN_INSPECTION_EVIDENCE_CHARS = 12

export type GroundingReleaseRefusal = 'no_such_hold' | 'no_inspector' | 'evidence_too_short' | 'evidence_too_long' | 'already_released'

export function aircraftGrounded(farmId: number, serial: string): boolean {
  return listFlightBlackboxRecords(farmId).some(record => record.assetSerial === serial && record.groundingRequired
    && !opsKvGet(INSPECTIONS, `${farmId}:${record.logId}`, Date.now(), true))
}

/**
 * Release an aircraft held after a flight, on a named inspector's written
 * account of what they checked. Evidence that is too short is refused, and
 * evidence too long to keep whole is refused rather than cut.
 */
export function releaseGrounding(
  farmId: number,
  serial: string,
  logId: string,
  inspector: { id: number, label: string },
  evidence: string,
): { ok: true } | { ok: false, reason: GroundingReleaseRefusal } {
  const cleanEvidence = String(evidence ?? '').trim()
  const label = String(inspector?.label ?? '').trim().slice(0, 160)
  if (!Number.isSafeInteger(inspector?.id) || inspector.id <= 0 || !label)
    return { ok: false, reason: 'no_inspector' }
  if (cleanEvidence.length < MIN_INSPECTION_EVIDENCE_CHARS)
    return { ok: false, reason: 'evidence_too_short' }
  if (cleanEvidence.length > MAX_INSPECTION_EVIDENCE_CHARS)
    return { ok: false, reason: 'evidence_too_long' }
  return opsKvTransaction(() => {
    const record = listFlightBlackboxRecords(farmId).find(r => r.assetSerial === serial && r.logId === logId && r.groundingRequired)
    if (!record)
      return { ok: false as const, reason: 'no_such_hold' as const }
    const key = `${farmId}:${logId}`
    if (opsKvGet(INSPECTIONS, key, Date.now(), true))
      return { ok: false as const, reason: 'already_released' as const }
    opsKvSet(INSPECTIONS, key, { inspectorId: inspector.id, inspector: label, evidence: cleanEvidence, logId, serial, inspectedAt: new Date().toISOString(), digest: record.logEntrySha256 })
    return { ok: true as const }
  })
}

export function listFlightBlackboxRecords(farmId: number): FlightBlackboxRecord[] {
  return opsKvGet<FlightBlackboxRecord[]>(NS_BLACKBOX, String(farmId), Date.now(), true) ?? []
}
