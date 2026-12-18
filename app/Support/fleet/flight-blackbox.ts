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

export function analyzeAndRecordFlightBlackbox(input: FlightBlackboxInput, now = new Date()): FlightBlackboxRecord {
  const anomalies: string[] = []
  const telemetryFinite = [
    input.durationMinutes,
    input.maxCellVoltageSagV,
    input.maxMotorTempDeltaC,
    input.rmsVibrationMs2,
    input.rtkFixLossPercent,
    input.minBatteryReservePercent,
  ].every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0)
    && input.durationMinutes > 0 && input.rtkFixLossPercent <= 100 && input.minBatteryReservePercent <= 100
    && Boolean(input.flightId?.trim() && input.missionPurpose?.trim() && input.assetSerial?.trim())
    && Date.parse(input.flownAt ?? '') <= now.getTime()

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
  const flownAt = input.flownAt ?? ''
  const logId = `BBX-${randomBytes(5).toString('hex').toUpperCase()}`

  const core = {
    standard: 'EASA-AMC1-UAS.SPEC.050',
    logId,
    flightId: input.flightId,
    complete: telemetryFinite,
    recordedAt: now.toISOString(),
    farmId: input.farmId,
    assetSerial: input.assetSerial.trim().slice(0, 64),
    missionPurpose: input.missionPurpose.trim().slice(0, 80),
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

  return opsKvTransaction(() => {
    const existing = listFlightBlackboxRecords(input.farmId)
    if (input.flightId && existing.some(e => e.assetSerial === core.assetSerial && e.flightId === input.flightId))
      throw new RangeError('Flight identity already recorded for this aircraft.')
    opsKvSet(NS_BLACKBOX, String(input.farmId), [record, ...existing])
    return record
  })
}

const INSPECTIONS = 'fleet:blackbox-inspections'

export function aircraftGrounded(farmId: number, serial: string): boolean {
  return listFlightBlackboxRecords(farmId).some(record => record.assetSerial === serial && record.groundingRequired
    && !opsKvGet(INSPECTIONS, `${farmId}:${record.logId}`, Date.now(), true))
}

export function releaseGrounding(farmId: number, serial: string, logId: string, inspectorId: number, evidence: string) {
  return opsKvTransaction(() => {
    const record = listFlightBlackboxRecords(farmId).find(r => r.assetSerial === serial && r.logId === logId && r.groundingRequired)
    const key = `${farmId}:${logId}`
    if (!record || !Number.isSafeInteger(inspectorId) || inspectorId <= 0 || !evidence.trim() || opsKvGet(INSPECTIONS, key, Date.now(), true))
      return false
    opsKvSet(INSPECTIONS, key, { inspectorId, evidence, logId, serial, inspectedAt: new Date().toISOString(), digest: record.logEntrySha256 })
    return true
  })
}

export function listFlightBlackboxRecords(farmId: number): FlightBlackboxRecord[] {
  return opsKvGet<FlightBlackboxRecord[]>(NS_BLACKBOX, String(farmId), Date.now(), true) ?? []
}
