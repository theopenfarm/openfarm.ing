import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { Every } from '@stacksjs/types'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import { checkSensorHeartbeats } from '../Support/security/incidents'

/**
 * Perimeter sensor, UPS power, and RF/cellular jamming heartbeat watchdog.
 *
 * Flags stale sensors offline and raises a critical jamming/sabotage alert
 * when multiple sensors drop simultaneously during an armed night window.
 */
export default new Job({
  name: 'MonitorSecurityHeartbeats',
  description: 'Detect offline perimeter sensors, mains power cuts, and possible RF/cellular jamming',
  queue: 'default',
  tries: 2,
  backoff: 15,
  rate: Every.FiveMinutes,

  async handle() {
    try {
      const result = await checkSensorHeartbeats()
      if (result.flaggedOffline > 0 || result.jammingAlerts > 0)
        log.warn(`[security:watchdog] ${result.flaggedOffline} sensor(s) flagged offline, ${result.jammingAlerts} jamming alert(s) raised`)
      recordScheduledJobHeartbeat('MonitorSecurityHeartbeats', 'ok', `${result.flaggedOffline} offline, ${result.jammingAlerts} jamming`)
    }
    catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      log.error(`[security:watchdog] MonitorSecurityHeartbeats failed: ${msg}`)
      try {
        recordScheduledJobHeartbeat('MonitorSecurityHeartbeats', 'failed', msg.slice(0, 200))
      }
      catch {}
      throw error
    }
  },
})
