import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import Farm from '../Models/Farm'
import { activeBreakGlassCount } from '../Support/security/breakglass-dlp'
import { exportHoldingSiemFeed } from '../Support/security/consent-siem'
import { evaluatePlatformSlo, quotaThrottledTotal } from '../Support/security/slo-quota'

export default defineCommand({
  name: 'ops:slo-siem',
  description: 'Report platform SLO error budget burn rate, active break-glass grants, and SIEM OCSF/CEF feed digests',

  async handle() {
    try {
      const slo = evaluatePlatformSlo()
      log.info(
        `[ops:slo-siem] SLO availability=${slo.observedAvailabilityPct}% (target ${slo.targetAvailabilityPct}%) budgetRemaining=${slo.errorBudgetRemainingPct}% burnRate=${slo.burnRate}x state=${slo.alertState}`,
      )
      log.info(
        `[ops:slo-siem] Active JIT break-glass grants=${activeBreakGlassCount()} quotaThrottled=${quotaThrottledTotal()}`,
      )
      if (slo.alertState === 'exhausted' || slo.alertState === 'fast_burn')
        process.exitCode = 1

      let farms: Array<{ id?: number | string }> = []
      try {
        farms = await Farm.all() as Array<{ id?: number | string }>
      }
      catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (!msg.includes('no such table')) {
          log.error(`[ops:slo-siem] Failed loading farms: ${msg}`)
          process.exitCode = 1
        }
      }

      for (const farm of farms) {
        if (!farm?.id)
          continue
        const feed = exportHoldingSiemFeed(Number(farm.id), 'ocsf', 50)
        log.info(`[ops:slo-siem] farm ${farm.id} OCSF events=${feed.count} sha256=${feed.sha256.slice(0, 16)}...`)
      }
    }
    catch (error) {
      log.error(`[ops:slo-siem] Fatal error: ${error instanceof Error ? error.message : String(error)}`)
      process.exitCode = 1
    }
    finally {
      await log.flush()
    }
  },
})
