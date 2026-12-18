import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { fanOutSecurityEvent } from '../Listeners/FanOutSecurityIncident'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import { evaluateLoneWorkerCheckIns, listAllLoneWorkerFarmIds } from '../Support/security/lone-worker-safety'

/**
 * SVLFG Lone-Worker Dead-Man Switch Watchdog Job.
 *
 * Scans active solo-work sessions across all holdings every 5 minutes and
 * immediately escalates newly overdue check-ins to SSE streams and webhooks.
 */
export default new Job({
  name: 'MonitorLoneWorkerCheckIns',
  description: 'Escalate overdue SVLFG lone-worker dead-man switch check-ins across all holdings',
  queue: 'default',
  tries: 2,
  backoff: 30,

  async handle() {
    const farmIds = listAllLoneWorkerFarmIds()
    let activeTotal = 0
    let newlyOverdueTotal = 0
    let failedFarms = 0

    for (const farmId of farmIds) {
      try {
        const result = evaluateLoneWorkerCheckIns(farmId)
        activeTotal += result.activeCount
        for (const overdue of result.newlyOverdueSessions) {
          newlyOverdueTotal += 1
          log.error(`[lone-worker] OVERDUE check-in on farm ${farmId}: worker=${overdue.workerId} task=${overdue.taskType} location=${overdue.locationLabel}`)
          await fanOutSecurityEvent('lone_worker.overdue', {
            farm_id: farmId,
            severity: 'critical',
            status: 'escalated',
            session_id: overdue.id,
            worker_id: overdue.workerId,
            task_type: overdue.taskType,
            location: overdue.locationLabel,
            due_at: overdue.nextDueAt,
          })
        }
      }
      catch (err) {
        failedFarms += 1
        log.warn(`[lone-worker] failed evaluating farm ${farmId}: ${err instanceof Error ? err.message : String(err)}`)
      }
    }

    const status = failedFarms > 0 ? 'failed' : 'ok'
    recordScheduledJobHeartbeat(
      'MonitorLoneWorkerCheckIns',
      status,
      `farms=${farmIds.length}, active=${activeTotal}, newlyOverdue=${newlyOverdueTotal}, failed=${failedFarms}`,
    )
    return { farmsChecked: farmIds.length, activeTotal, newlyOverdueTotal, failedFarms }
  },
})
