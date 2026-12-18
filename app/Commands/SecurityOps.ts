import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import Farm from '../Models/Farm'
import { checkSensorHeartbeats, purgeExpiredIncidents, securityOverviewFor } from '../Support/security/incidents'
import { runSecurityReadinessDrill } from '../Support/security/resilience'
import { seedSecurityBaselineForFarm } from '../Support/security/seed'

export default defineCommand({
  name: 'security:ops',
  description: 'Run property security drills, GDPR retention purge, heartbeat check, or explicit --seed demo baseline',
  async handle() {
    try {
      const allowSeed = process.argv.includes('--seed')
      const isProd = process.env.APP_ENV === 'production' || process.env.NODE_ENV === 'production'
      if (allowSeed && isProd) {
        log.error('[security:ops] Refusing --seed in production environment.')
        process.exitCode = 1
        return
      }

      const farms = await Farm.all() as any[]
      if (farms.length === 0) {
        log.warn('No farms exist in the database yet. Run ./buddy catalog:sync first.')
        return
      }

      for (const farm of farms) {
        if (!farm?.id || farm?.deleted_at)
          continue
        const seeded = allowSeed
          ? await seedSecurityBaselineForFarm(Number(farm.id))
          : { sensorsCreated: 0, passesCreated: 0 }
        const overview = await securityOverviewFor(Number(farm.id))
        const upsSensor = overview.sensors.find(s => s.kind === 'ups_power')
        const fenceSensor = overview.sensors.find(s => s.kind === 'fence_energiser')
        const lorawanSensors = overview.sensors.filter(s => s.transport === 'lorawan')
        const parsedFenceKv = fenceSensor?.lastReading ? Number.parseFloat(fenceSensor.lastReading) : Number.NaN
        const drill = runSecurityReadinessDrill({
          upsBatteryPercent: upsSensor ? upsSensor.batteryPercent : 0,
          secondarySimHealthy: overview.sensors.length > 0 && overview.sensors.every(s => s.status !== 'offline'),
          outOfBandLorawanHealthy: lorawanSensors.length > 0 && lorawanSensors.some(s => s.status === 'online'),
          fenceVoltageKv: Number.isFinite(parsedFenceKv) ? parsedFenceKv : null,
          privacyMaskDigestValid: overview.zone.zoneDigestSha256.length === 64,
          soraExpiresAt: overview.permit.soraExpiresAt || null,
          gdprSignageVerified: Boolean(overview.permit.gdprSignageVerifiedAt),
          tpmAttestationValid: overview.sensors.length > 0 && !overview.sensors.some(s => s.status === 'tampered'),
          otaSignatureValid: overview.sensors.length > 0 && !overview.sensors.some(s => s.status === 'tampered'),
        })
        log.info(`Farm #${farm.id} (${farm.name}): readiness ${drill.score}/100 (${drill.status}), seeded ${seeded.sensorsCreated} sensors, ${seeded.passesCreated} passes`)
      }

      const purge = await purgeExpiredIncidents()
      const beats = await checkSensorHeartbeats()
      log.success(`Security ops complete: purged=${purge.purged}, legalHoldsSkipped=${purge.skippedLegalHold}, offlineFlagged=${beats.flaggedOffline}, jammingAlerts=${beats.jammingAlerts}`)
    }
    catch (error) {
      log.error(`[security:ops] Failed: ${error instanceof Error ? error.message : String(error)}`)
      process.exitCode = 1
    }
    finally {
      await log.flush()
    }
  },
})
