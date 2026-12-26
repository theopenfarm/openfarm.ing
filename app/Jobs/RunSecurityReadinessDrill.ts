import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { timeLimit } from '../Support/job-time-limit'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import type { SecurityPosture } from '../Support/security/incidents'
import { securityPostures } from '../Support/security/incidents'
import { measuredReadiness } from '../Support/security/measured-readiness'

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
  middleware: [timeLimit(55)],

  async handle() {
    let postures: Map<number, SecurityPosture>
    try {
      postures = await securityPostures()
    }
    catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      log.error(`[security] readiness drill failed to load holdings: ${msg}`)
      recordScheduledJobHeartbeat('RunSecurityReadinessDrill', 'failed', `load_farms_error: ${msg.slice(0, 120)}`)
      throw error
    }

    // A holding whose sensors have not reported every control, or whose permit
    // dates are missing, cannot be scored: it is counted as unmeasured, not as
    // degraded, so the drill does not report a fault it never measured.
    let readyCount = 0
    let degradedCount = 0
    let unmeasuredCount = 0
    for (const posture of postures.values()) {
      const report = measuredReadiness(posture)
      if (report.status === 'unknown')
        unmeasuredCount++
      else if (report.status === 'ready')
        readyCount++
      else
        degradedCount++
    }

    log.info(`[security] weekly readiness drill complete: ${readyCount} ready, ${degradedCount} degraded/action-required, ${unmeasuredCount} unmeasured`)
    recordScheduledJobHeartbeat('RunSecurityReadinessDrill', 'ok', `${readyCount} ready, ${degradedCount} degraded, ${unmeasuredCount} unmeasured`)
    return { readyCount, degradedCount, unmeasuredCount }
  },
})
