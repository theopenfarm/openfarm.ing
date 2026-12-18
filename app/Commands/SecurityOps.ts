import { defineCommand, log } from '@stacksjs/cli'
import Farm from '../Models/Farm'
import { checkSensorHeartbeats, purgeExpiredIncidents, securityOverviewFor } from '../Support/security/incidents'
import { runSecurityReadinessDrill } from '../Support/security/resilience'
import { seedSecurityBaselineForFarm } from '../Support/security/seed'

export default defineCommand({
  name: 'security:ops',
  description: 'Run property security drills, GDPR retention purge, heartbeat check, or explicit --seed demo baseline',
  async handle() {
    const allowSeed = process.argv.includes('--seed')
    const isProd = process.env.APP_ENV === 'production' || process.env.NODE_ENV === 'production'
    if (allowSeed && isProd) {
      log.error('[security:ops] Refusing --seed in production environment.')
      process.exitCode = 1
      await log.flush()
      return
    }

    const farms = await Farm.all() as any[]
    if (farms.length === 0) {
      log.warn('No farms exist in the database yet. Run ./buddy catalog:sync first.')
      await log.flush()
      return
    }

    for (const farm of farms) {
      if (!farm?.id)
        continue
      const seeded = allowSeed
        ? await seedSecurityBaselineForFarm(Number(farm.id))
        : { sensorsCreated: 0, passesCreated: 0 }
      const overview = await securityOverviewFor(Number(farm.id))
      const upsSensor = overview.sensors.find(s => s.kind === 'ups_power')
      const fenceSensor = overview.sensors.find(s => s.kind === 'fence_voltage')
      const lorawanSensor = overview.sensors.find(s => s.kind === 'lorawan_gateway')
      const drill = runSecurityReadinessDrill({
        upsBatteryPercent: upsSensor?.batteryPercent ?? 100,
        secondarySimHealthy: overview.sensors.length > 0 && overview.sensors.every(s => s.status !== 'offline'),
        outOfBandLorawanHealthy: lorawanSensor ? lorawanSensor.status === 'online' : overview.sensors.some(s => s.status === 'online'),
        fenceVoltageKv: Number((fenceSensor as any)?.lastReadingValue ?? 6.8),
        privacyMaskDigestValid: overview.zone.zoneDigestSha256.length === 64,
        soraExpiresAt: overview.permit.soraExpiresAt || null,
        gdprSignageVerified: Boolean(overview.permit.gdprSignageVerifiedAt),
        tpmAttestationValid: !overview.sensors.some(s => s.status === 'tampered'),
        otaSignatureValid: true,
      })
      log.info(`Farm #${farm.id} (${farm.name}): readiness ${drill.score}/100 (${drill.status}), seeded ${seeded.sensorsCreated} sensors, ${seeded.passesCreated} passes`)
    }

    const purge = await purgeExpiredIncidents()
    const beats = await checkSensorHeartbeats()
    log.success(`Security ops complete: purged=${purge.purged}, legalHoldsSkipped=${purge.skippedLegalHold}, offlineFlagged=${beats.flaggedOffline}, jammingAlerts=${beats.jammingAlerts}`)
    await log.flush()
  },
})
