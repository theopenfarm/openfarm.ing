import { randomBytes } from 'node:crypto'
import { canonicalJson, sha256Hex } from '../security/privacy'
import { opsKvGet, opsKvSet } from '../sqlite-kv'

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
  flownAt?: string
}

export interface FlightBlackboxRecord extends FlightBlackboxInput {
  logId: string
  flownAt: string
  groundingRequired: boolean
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
  ].every(v => typeof v === 'number' && Number.isFinite(v))

  if (!telemetryFinite)
    anomalies.push('Corrupted or non-finite post-flight blackbox telemetry: grounding aircraft fail-closed pending manual inspection.')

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
  const flownAt = input.flownAt || now.toISOString()
  const logId = `BBX-${randomBytes(5).toString('hex').toUpperCase()}`

  const core = {
    standard: 'EASA-AMC1-UAS.SPEC.050',
    logId,
    farmId: input.farmId,
    assetSerial: input.assetSerial.trim().slice(0, 64),
    missionPurpose: input.missionPurpose.trim().slice(0, 80),
    durationMinutes: Math.max(0, input.durationMinutes),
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

  const existing = listFlightBlackboxRecords(input.farmId)
  existing.unshift(record)
  opsKvSet(NS_BLACKBOX, String(input.farmId), existing.slice(0, 100))
  return record
}

export function listFlightBlackboxRecords(farmId: number): FlightBlackboxRecord[] {
  return opsKvGet<FlightBlackboxRecord[]>(NS_BLACKBOX, String(farmId)) ?? []
}
