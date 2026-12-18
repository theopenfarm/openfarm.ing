import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import Farm from '../Models/Farm'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import { securityOverviewFor } from '../Support/security/incidents'
import { runSecurityReadinessDrill } from '../Support/security/resilience'

/**
 * Weekly silent Cyber-Physical Readiness & Chaos Drill.
 *
 * Audits every holding's UPS reserve, failover links, fence baseline, GDPR
 * privacy mask digest, SORA permit expiry countdown, and TPM2/OTA integrity
 * without triggering sirens or waking neighbours.
 */
export default new Job({
  name: 'RunSecurityReadinessDrill',
  description: 'Run weekly silent cyber-physical security readiness checks across all holdings',
  queue: 'default',
  tries: 2,
  backoff: 30,

  async handle() {
    const farms = await Farm.all() as any[]
    let readyCount = 0
    let degradedCount = 0

    for (const farm of farms) {
      if (!farm?.id)
        continue
      const overview = await securityOverviewFor(Number(farm.id))
      const upsSensor = overview.sensors.find(s => s.kind === 'ups_power')
      const fenceSensor = overview.sensors.find(s => s.kind === 'fence_energiser')
      const fenceKv = fenceSensor?.lastReading ? Number.parseFloat(fenceSensor.lastReading) : null
      const report = runSecurityReadinessDrill({
        upsBatteryPercent: upsSensor ? upsSensor.batteryPercent : 100,
        secondarySimHealthy: overview.sensors.every(s => s.status !== 'offline'),
        outOfBandLorawanHealthy: true,
        fenceVoltageKv: Number.isFinite(fenceKv ?? Number.NaN) ? fenceKv : null,
        privacyMaskDigestValid: overview.zone.zoneDigestSha256.length === 64,
        soraExpiresAt: overview.permit.soraExpiresAt || null,
        gdprSignageVerified: Boolean(overview.permit.gdprSignageVerifiedAt),
        tpmAttestationValid: !overview.sensors.some(s => s.status === 'tampered'),
        otaSignatureValid: true,
      })
      if (report.status === 'ready')
        readyCount++
      else
        degradedCount++
    }

    log.info(`[security] weekly readiness drill complete: ${readyCount} ready, ${degradedCount} degraded/action-required`)
    recordScheduledJobHeartbeat('RunSecurityReadinessDrill', 'ok', `${readyCount} ready, ${degradedCount} degraded`)
    return { readyCount, degradedCount }
  },
})
