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
    let farms: any[] = []
    try {
      farms = await Farm.all() as any[]
    }
    catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      log.error(`[security] readiness drill failed to load holdings: ${msg}`)
      recordScheduledJobHeartbeat('RunSecurityReadinessDrill', 'failed', `load_farms_error: ${msg.slice(0, 120)}`)
      throw error
    }

    let readyCount = 0
    let degradedCount = 0
    let errorCount = 0

    for (const farm of farms) {
      if (!farm?.id || farm?.deleted_at)
        continue
      try {
        const overview = await securityOverviewFor(Number(farm.id))
        const upsSensor = overview.sensors.find(s => s.kind === 'ups_power')
        const fenceSensor = overview.sensors.find(s => s.kind === 'fence_energiser')
        const lorawanSensors = overview.sensors.filter(s => s.transport === 'lorawan')
        const fenceKv = fenceSensor?.lastReading ? Number.parseFloat(fenceSensor.lastReading) : null
        const report = runSecurityReadinessDrill({
          upsBatteryPercent: upsSensor ? upsSensor.batteryPercent : 0,
          secondarySimHealthy: overview.sensors.length > 0 && overview.sensors.every(s => s.status !== 'offline'),
          outOfBandLorawanHealthy: lorawanSensors.length > 0 && lorawanSensors.some(s => s.status === 'online'),
          fenceVoltageKv: Number.isFinite(fenceKv ?? Number.NaN) ? fenceKv : null,
          privacyMaskDigestValid: overview.zone.zoneDigestSha256.length === 64,
          soraExpiresAt: overview.permit.soraExpiresAt || null,
          gdprSignageVerified: Boolean(overview.permit.gdprSignageVerifiedAt),
          tpmAttestationValid: overview.sensors.length > 0 && !overview.sensors.some(s => s.status === 'tampered'),
          otaSignatureValid: overview.sensors.length > 0 && !overview.sensors.some(s => s.status === 'tampered'),
        })
        if (report.status === 'ready')
          readyCount++
        else
          degradedCount++
      }
      catch (err) {
        errorCount++
        log.warn(`[security] readiness drill failed for farm ${farm.id}: ${err instanceof Error ? err.message : String(err)}`)
      }
    }

    log.info(`[security] weekly readiness drill complete: ${readyCount} ready, ${degradedCount} degraded/action-required, ${errorCount} error(s)`)
    recordScheduledJobHeartbeat('RunSecurityReadinessDrill', errorCount > 0 && readyCount === 0 && degradedCount === 0 ? 'failed' : 'ok', `${readyCount} ready, ${degradedCount} degraded, ${errorCount} errors`)
    return { readyCount, degradedCount, errorCount }
  },
})
