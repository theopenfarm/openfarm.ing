import { defineCommand, log } from '@stacksjs/cli'
import Farm from '../Models/Farm'
import { checkSensorHeartbeats, purgeExpiredIncidents, securityOverviewFor } from '../Support/security/incidents'
import { runSecurityReadinessDrill } from '../Support/security/resilience'
import { seedSecurityBaselineForFarm } from '../Support/security/seed'

export default defineCommand({
  name: 'security:ops',
  description: 'Run property security drills, GDPR retention purge, heartbeat check, or demo seeding',
  async handle() {
    const farms = await Farm.all() as any[]
    if (farms.length === 0) {
      log.warn('No farms exist in the database yet. Run ./buddy catalog:sync first.')
      await log.flush()
      return
    }

    for (const farm of farms) {
      if (!farm?.id)
        continue
      const seeded = await seedSecurityBaselineForFarm(Number(farm.id))
      const overview = await securityOverviewFor(Number(farm.id))
      const drill = runSecurityReadinessDrill({
        upsBatteryPercent: overview.sensors.find(s => s.kind === 'ups_power')?.batteryPercent ?? 100,
        secondarySimHealthy: overview.sensors.every(s => s.status !== 'offline'),
        outOfBandLorawanHealthy: true,
        fenceVoltageKv: 6.8,
        privacyMaskDigestValid: overview.zone.zoneDigestSha256.length === 64,
        soraExpiresAt: overview.permit.soraExpiresAt || null,
        gdprSignageVerified: Boolean(overview.permit.gdprSignageVerifiedAt),
        tpmAttestationValid: true,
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
