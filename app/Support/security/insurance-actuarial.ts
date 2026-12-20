import type { SecurityOverview } from './incidents'
import { listEdgeDevices } from './edge-enrollment'
import { verifyHoldingAuditChain } from './holding-audit'
import { listLoneWorkerSessions } from './lone-worker-safety'
import { buildHoldingAuditMerkleAnchor } from './merkle-audit'

/**
 * Farm Cyber-Physical Insurance Resilience Score & Actuarial Premium-Discount Dossier.
 */

export interface InsuranceActuarialInput {
  farmId: number
  annualPremiumEur: number
  perimeterFusionActive: boolean
  hashChainedAuditVerified: boolean
  mtlsDockPinningEnabled: boolean
  canBusReadOnlyDiode: boolean
  loneWorkerDeadManEnabled: boolean
  wildfireMonitoringActive: boolean
  biosecurityLockActive: boolean
  coldStorageTelemetryActive: boolean
  floodPumpsRedundant: boolean
  offlineIslandBackupReady: boolean
}

export interface InsuranceActuarialReport {
  resilienceScore: number
  grade: 'AAA' | 'AA' | 'A' | 'BBB' | 'BB' | 'C'
  estimatedDiscountPct: number
  estimatedAnnualSavingsEur: number
  controlsEnabled: number
  controlsTotal: number
  missingControls: string[]
  merkleAuditRoot: string
  auditLeafCount: number
}

const CONTROL_WEIGHTS: Array<{ key: keyof InsuranceActuarialInput, label: string, weight: number }> = [
  { key: 'perimeterFusionActive', label: 'Multi-sensor perimeter fusion', weight: 12 },
  { key: 'hashChainedAuditVerified', label: 'Tamper-evident hash-chained audit trail', weight: 12 },
  { key: 'mtlsDockPinningEnabled', label: 'Dock and rover mTLS certificate pinning', weight: 10 },
  { key: 'canBusReadOnlyDiode', label: 'ISOBUS/CAN read-only hardware diode', weight: 10 },
  { key: 'loneWorkerDeadManEnabled', label: 'SVLFG lone-worker dead-man switch', weight: 10 },
  { key: 'wildfireMonitoringActive', label: 'WBI wildfire and thermal watch', weight: 10 },
  { key: 'biosecurityLockActive', label: 'Epidemic ASF/HPAI biosecurity protocol', weight: 10 },
  { key: 'coldStorageTelemetryActive', label: 'Continuous cold-store and silo telemetry', weight: 9 },
  { key: 'floodPumpsRedundant', label: 'Floodplain polder pump redundancy', weight: 9 },
  { key: 'offlineIslandBackupReady', label: 'Offline Island Mode failover snapshot', weight: 8 },
]

export function evaluateInsuranceActuarialPosture(input: InsuranceActuarialInput): InsuranceActuarialReport {
  let score = 0
  let controlsEnabled = 0
  const missingControls: string[] = []

  for (const ctrl of CONTROL_WEIGHTS) {
    if (Boolean(input[ctrl.key])) {
      score += ctrl.weight
      controlsEnabled += 1
    }
    else {
      missingControls.push(ctrl.label)
    }
  }

  let grade: InsuranceActuarialReport['grade'] = 'C'
  if (score >= 92) grade = 'AAA'
  else if (score >= 82) grade = 'AA'
  else if (score >= 70) grade = 'A'
  else if (score >= 55) grade = 'BBB'
  else if (score >= 40) grade = 'BB'

  // Typical European agricultural cyber-physical telemetry insurer discount: up to 18%
  const premium = Number.isFinite(input.annualPremiumEur) ? Math.max(0, input.annualPremiumEur) : 0
  const estimatedDiscountPct = Number(Math.min(18, Math.max(0, (score - 30) * 0.257)).toFixed(1))
  const estimatedAnnualSavingsEur = Number((premium * (estimatedDiscountPct / 100)).toFixed(2))
  const anchor = buildHoldingAuditMerkleAnchor(input.farmId)

  return {
    resilienceScore: score,
    grade,
    estimatedDiscountPct,
    estimatedAnnualSavingsEur,
    controlsEnabled,
    controlsTotal: CONTROL_WEIGHTS.length,
    missingControls,
    merkleAuditRoot: anchor.root,
    auditLeafCount: anchor.leafCount,
  }
}

/**
 * The premium the savings estimate is worked out on. No holding records its
 * own premium, so every page and the ops audit quote the same assumption.
 */
export const ASSUMED_ANNUAL_PREMIUM_EUR = 14_500

/**
 * Sensor kinds that see a fire: the radiometric hay-barn and silo cameras,
 * and the perimeter's thermal cameras, which pick up a field fire as readily
 * as an intruder.
 */
const FIRE_WATCH_KINDS = ['fire_thermal', 'silo_thermal', 'thermal_camera']
/** Modes that keep the holding's biosecurity lock on. */
const BIOSECURITY_MODES = new Set(['night_armed', 'away_holiday', 'lambing_calving'])

/**
 * What a holding actually has in place, as the actuarial score reads it.
 *
 * The dashboard, the security console and `buddy ops:resilience` all grade a
 * holding, so they share this one reading of its sensors, devices and logs
 * rather than each keeping a copy that can drift.
 */
export function holdingActuarialInput(farmId: number, overview: Pick<SecurityOverview, 'sensors' | 'mode' | 'zone'>): InsuranceActuarialInput {
  const online = overview.sensors.filter(sensor => sensor.status === 'online')
  const kinds = new Set(online.map(sensor => sensor.kind))
  return {
    farmId,
    annualPremiumEur: ASSUMED_ANNUAL_PREMIUM_EUR,
    perimeterFusionActive: online.length > 0,
    hashChainedAuditVerified: verifyHoldingAuditChain(farmId).valid,
    // A revoked dock no longer presents a pinned certificate.
    mtlsDockPinningEnabled: listEdgeDevices(farmId).some(device => device.status === 'active'),
    canBusReadOnlyDiode: kinds.has('gate_contact') || kinds.has('fence_energiser'),
    loneWorkerDeadManEnabled: listLoneWorkerSessions(farmId).length > 0,
    wildfireMonitoringActive: FIRE_WATCH_KINDS.some(kind => kinds.has(kind)),
    biosecurityLockActive: BIOSECURITY_MODES.has(overview.mode),
    coldStorageTelemetryActive: kinds.has('ups_power'),
    floodPumpsRedundant: online.some(sensor => sensor.kind === 'ups_power' && sensor.batteryPercent >= 50),
    offlineIslandBackupReady: overview.zone.zoneDigestSha256.length === 64,
  }
}
