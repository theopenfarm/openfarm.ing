import type { SecurityOverview, SecurityPosture } from './incidents'
import { buildInsurerRiskCertificate } from './insurance'
import { runSecurityReadinessDrill } from './resilience'

const keys = ['upsBatteryPercent', 'secondarySimHealthy', 'outOfBandLorawanHealthy', 'fenceVoltageKv', 'privacyMaskDigestValid', 'tpmAttestationValid', 'otaSignatureValid'] as const
type Key = typeof keys[number]
type Evidence = { assetId: number, measuredAt: string, value: boolean | number }

export function measuredReadiness(overview: SecurityPosture, now = new Date()) {
  const evidence: Partial<Record<Key, Evidence>> = {}
  for (const sensor of overview.sensors) {
    if (!Number.isSafeInteger(sensor.id) || sensor.id <= 0 || sensor.status !== 'online')
      continue
    let reading
    try {
      reading = JSON.parse(sensor.lastReading)
    }
    catch {
      continue
    }
    const time = Date.parse(reading?.measuredAt)
    if (!Number.isFinite(time) || time > now.getTime() || now.getTime() - time > 86_400_000 || reading.assetId !== sensor.id)
      continue
    for (const key of keys) {
      const value = reading[key]
      if (key === 'upsBatteryPercent' || key === 'fenceVoltageKv') {
        if (!Number.isFinite(value) || value < 0 || (key === 'upsBatteryPercent' ? sensor.kind !== 'ups_power' || value > 100 : sensor.kind !== 'fence_energiser'))
          continue
      }
      else if (typeof value !== 'boolean') {
        continue
      }
      // Preserve the weakest measured asset when several cover one control.
      if (!evidence[key] || Number(value) < Number(evidence[key]!.value))
        evidence[key] = { assetId: sensor.id, measuredAt: reading.measuredAt, value }
    }
  }
  const missing: string[] = keys.filter(key => !evidence[key])
  const permit = overview.permit
  if (!permit.soraExpiresAt || !Number.isFinite(Date.parse(permit.soraExpiresAt))) missing.push('soraExpiresAt')
  if (!permit.gdprSignageVerifiedAt || !(Date.parse(permit.gdprSignageVerifiedAt) <= now.getTime())) missing.push('gdprSignageVerifiedAt')
  if (missing.length)
    return { score: null, status: 'unknown' as const, missing, evidence, checks: [], ranAt: now.toISOString() }
  return { ...runSecurityReadinessDrill({
    now, upsBatteryPercent: Number(evidence.upsBatteryPercent!.value), fenceVoltageKv: Number(evidence.fenceVoltageKv!.value),
    secondarySimHealthy: evidence.secondarySimHealthy!.value === true, outOfBandLorawanHealthy: evidence.outOfBandLorawanHealthy!.value === true,
    privacyMaskDigestValid: evidence.privacyMaskDigestValid!.value === true, tpmAttestationValid: evidence.tpmAttestationValid!.value === true,
    otaSignatureValid: evidence.otaSignatureValid!.value === true, soraExpiresAt: permit.soraExpiresAt, gdprSignageVerified: true,
  }), missing, evidence }
}

export function measuredCertificate(name: string, overview: SecurityOverview, now = new Date()) {
  const drill = measuredReadiness(overview, now)
  const certificate = drill.score === null ? null : buildInsurerRiskCertificate(name, overview, drill, now)
  return { certificate, drill }
}
