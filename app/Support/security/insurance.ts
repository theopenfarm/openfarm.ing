import type { SecurityOverview, SecurityPosture } from './incidents'
import type { ReadinessDrillReport } from './resilience'
import { canonicalJson, sha256Hex } from './privacy'

/**
 * Agricultural Insurance Underwriter Risk-Mitigation Certificate (R+V / LVM /
 * Allianz Agrar) and Unified Annual Regulator & Insurer Compliance Archive.
 */

export interface InsurerRiskCertificate {
  certificateId: string
  farmName: string
  issuedAt: string
  riskMitigationScore: number
  tier: 'platinum_protected' | 'gold_verified' | 'standard'
  controls: Array<{ id: string, label: string, active: boolean, weight: number }>
  certificateSha256: string
}

export function buildInsurerRiskCertificate(
  farmName: string,
  overview: SecurityOverview,
  drill: ReadinessDrillReport,
  now = new Date(),
): InsurerRiskCertificate {
  const kinds = new Set(overview.sensors.filter(s => s.status === 'online').map(s => s.kind))
  const controls = [
    { id: 'ups_backup', label: 'Dock LiFePO4 UPS power-cut ride-through', active: drill.checks.some(c => c.id === 'ups' && c.pass), weight: 15 },
    { id: 'rtk_diesel_guard', label: 'RTK receiver tamper & ultrasonic diesel protection', active: kinds.has('rtk_tamper') || kinds.has('fuel_ultrasonic'), weight: 20 },
    { id: 'hay_fire_thermal', label: 'Radiometric hay-barn & silo spontaneous-combustion watch', active: kinds.has('fire_thermal') || kinds.has('silo_thermal'), weight: 20 },
    { id: 'gdpr_privacy_chain', label: 'Hardware GDPR privacy masks & SHA-256 evidence chain', active: drill.checks.some(c => c.id === 'privacy_mask' && c.pass), weight: 15 },
    { id: 'sora_night_ready', label: 'Verified EASA SORA night aviation permit & strobe', active: overview.permit.soraValid && overview.permit.nightStrobeVerified, weight: 15 },
    { id: 'readiness_drill', label: 'Weekly silent cyber-physical readiness drill >= 80%', active: drill.score >= 80, weight: 15 },
  ]

  const riskMitigationScore = controls.reduce((acc, c) => acc + (c.active ? c.weight : 0), 0)
  const tier: InsurerRiskCertificate['tier'] = riskMitigationScore >= 85
    ? 'platinum_protected'
    : riskMitigationScore >= 60
      ? 'gold_verified'
      : 'standard'

  const issuedAt = now.toISOString()
  const body = { farmName, issuedAt, riskMitigationScore, tier, controls }
  const certificateSha256 = sha256Hex(canonicalJson(body))

  return {
    certificateId: `OF-INS-${certificateSha256.slice(0, 10).toUpperCase()}`,
    ...body,
    certificateSha256,
  }
}

export interface ExpiryWarning {
  kind: 'sora_permit' | 'sensor_battery' | 'sensor_offline'
  severity: 'warning' | 'critical'
  message: string
  /** What the message says, for a reader who gets it in another language. */
  daysLeft?: number
  sensor?: string
  batteryPercent?: number
}

export function auditSecurityExpiries(overview: SecurityPosture, now = new Date()): ExpiryWarning[] {
  const warnings: ExpiryWarning[] = []
  if (overview.permit.soraExpiresAt) {
    const daysLeft = Math.floor((new Date(overview.permit.soraExpiresAt).getTime() - now.getTime()) / 86_400_000)
    if (daysLeft <= 0)
      warnings.push({ kind: 'sora_permit', severity: 'critical', message: 'EASA SORA night aviation permit has expired.', daysLeft })
    else if (daysLeft <= 7)
      warnings.push({ kind: 'sora_permit', severity: 'critical', message: `EASA SORA night permit expires in ${daysLeft} day(s).`, daysLeft })
    else if (daysLeft <= 30)
      warnings.push({ kind: 'sora_permit', severity: 'warning', message: `EASA SORA night permit expires in ${daysLeft} days; schedule renewal.`, daysLeft })
  }

  for (const sensor of overview.sensors) {
    if (sensor.status === 'offline' || sensor.status === 'tampered')
      warnings.push({ kind: 'sensor_offline', severity: 'critical', message: `Sensor "${sensor.name}" is ${sensor.status}.`, sensor: sensor.name })
    else if (sensor.batteryPercent < 25)
      warnings.push({ kind: 'sensor_battery', severity: sensor.batteryPercent < 15 ? 'critical' : 'warning', message: `Sensor "${sensor.name}" battery at ${sensor.batteryPercent}%.`, sensor: sensor.name, batteryPercent: sensor.batteryPercent })
  }

  return warnings
}
