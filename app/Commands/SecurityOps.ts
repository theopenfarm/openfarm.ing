import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import Farm from '../Models/Farm'
import { checkSensorHeartbeats, purgeExpiredIncidents, securityOverviewFor } from '../Support/security/incidents'
import { measuredReadiness } from '../Support/security/measured-readiness'
import { seedSecurityBaselineForFarm } from '../Support/security/seed'

export default defineCommand({
  name: 'security:ops',
  description: 'Run property security drills, GDPR retention purge, heartbeat check, or explicit --seed demo baseline',
  options: {
    '--seed': { description: 'Seed the demonstration sensors, perimeter and passes on every holding (refused in production)', default: false },
  },
  async handle(options) {
    try {
      const allowSeed = options.seed === true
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
        const drill = measuredReadiness(overview)
        log.info(`Farm #${farm.id} (${farm.name}): readiness ${drill.score ?? 'unknown'} (${drill.status}), seeded ${seeded.sensorsCreated} sensors, ${seeded.passesCreated} passes`)
      }

      const purge = await purgeExpiredIncidents()
      const beats = await checkSensorHeartbeats()
      log.success(`Security ops complete: purged=${purge.purged}, legalHoldsSkipped=${purge.skippedLegalHold}, offlineFlagged=${beats.flaggedOffline}, jammingAlerts=${beats.jammingAlerts}, failedFarms=${beats.failedFarms}`)
      if (beats.failedFarms > 0)
        process.exitCode = 1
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
