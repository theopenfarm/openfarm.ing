import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { inBackground } from '../Support/background'
import { timeLimit } from '../Support/job-time-limit'
import { eventKeyOf } from '../Support/notifications/alerts'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import { publishLoneWorkerShift } from '../Support/notifications/live-activity'
import { deliveryOutcomes } from '../Support/notifications/outbox'
import { fanOutSecurityEvent } from '../Support/security/fanout'
import { evaluateLoneWorkerCheckIns, listAllLoneWorkerFarmIds, recordLoneWorkerEscalation } from '../Support/security/lone-worker-safety'

/**
 * SVLFG Lone-Worker Dead-Man Switch Watchdog Job.
 *
 * Scans active solo-work sessions across all holdings every 5 minutes and
 * raises the alarm for each overdue check-in: the owner's email, the webhooks,
 * then the deputy and the control room. An alarm stays owed until one of them
 * accepts it. The outbox retries each delivery on its own schedule, so raising
 * the same alarm again on the next run sends nothing twice.
 */
export default new Job({
  name: 'MonitorLoneWorkerCheckIns',
  description: 'Escalate overdue SVLFG lone-worker dead-man switch check-ins across all holdings',
  queue: 'default',
  tries: 2,
  backoff: 30,
  middleware: [timeLimit(4)],

  async handle() {
    const farmIds = listAllLoneWorkerFarmIds()
    let activeTotal = 0
    let newlyOverdueTotal = 0
    let undelivered = 0
    let failedFarms = 0

    for (const farmId of farmIds) {
      let result: ReturnType<typeof evaluateLoneWorkerCheckIns>
      try {
        result = evaluateLoneWorkerCheckIns(farmId)
      }
      catch (err) {
        failedFarms += 1
        log.warn(`[lone-worker] failed evaluating farm ${farmId}: ${err instanceof Error ? err.message : String(err)}`)
        continue
      }
      activeTotal += result.activeCount
      newlyOverdueTotal += result.newlyOverdueSessions.length
      const isNew = new Set(result.newlyOverdueSessions.map(s => s.id))

      // One alarm at a time: a failure for one worker never holds back the next.
      for (const overdue of result.undeliveredEscalations) {
        if (isNew.has(overdue.id)) {
          inBackground(`lone-worker overdue live activity ${overdue.id}`, () => publishLoneWorkerShift(farmId, overdue))
          log.error(`[lone-worker] OVERDUE check-in on farm ${farmId}: worker=${overdue.workerId} task=${overdue.taskType} location=${overdue.locationLabel}`)
        }
        const payload = {
          farm_id: farmId,
          severity: 'critical',
          status: 'escalated',
          session_id: overdue.id,
          worker_id: overdue.workerId,
          task_type: overdue.taskType,
          location: overdue.locationLabel,
          due_at: overdue.nextDueAt,
        }
        let delivered = false
        try {
          await fanOutSecurityEvent('lone_worker.overdue', payload)
          delivered = deliveryOutcomes(farmId, `${eventKeyOf('lone_worker.overdue', payload)}:`).some(outcome => outcome.accepted)
        }
        catch (err) {
          log.warn(`[lone-worker] alarm for session ${overdue.id} on farm ${farmId} failed: ${err instanceof Error ? err.message : String(err)}`)
        }
        try {
          recordLoneWorkerEscalation(farmId, overdue.id, delivered)
        }
        catch (err) {
          log.warn(`[lone-worker] could not record the alarm for session ${overdue.id}: ${err instanceof Error ? err.message : String(err)}`)
        }
        if (!delivered) {
          undelivered += 1
          log.warn(`[lone-worker] alarm for session ${overdue.id} on farm ${farmId} not accepted by any email address, control room or webhook yet`)
        }
      }
    }

    const status = failedFarms > 0 || undelivered > 0 ? 'failed' : 'ok'
    recordScheduledJobHeartbeat(
      'MonitorLoneWorkerCheckIns',
      status,
      `farms=${farmIds.length}, active=${activeTotal}, newlyOverdue=${newlyOverdueTotal}, undelivered=${undelivered}, failed=${failedFarms}`,
    )
    return { farmsChecked: farmIds.length, activeTotal, newlyOverdueTotal, undelivered, failedFarms }
  },
})
