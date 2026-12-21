import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { dispatchHoldingWebhookEvent } from '../Support/integrations/webhooks'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import { publishHoldingEvent } from '../Support/realtime/stream-hub'
import { evaluateLoneWorkerCheckIns, listAllLoneWorkerFarmIds, recordLoneWorkerEscalation } from '../Support/security/lone-worker-safety'

/**
 * SVLFG Lone-Worker Dead-Man Switch Watchdog Job.
 *
 * Scans active solo-work sessions across all holdings every 5 minutes and
 * escalates overdue check-ins to the holding's live stream and webhooks. An
 * alarm stays owed until a webhook accepts it, or the holding has none to
 * call, and every run retries the ones still owed.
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
        if (isNew.has(overdue.id))
          log.error(`[lone-worker] OVERDUE check-in on farm ${farmId}: worker=${overdue.workerId} task=${overdue.taskType} location=${overdue.locationLabel}`)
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
          publishHoldingEvent(farmId, 'lone_worker.overdue', payload)
          const receipts = await dispatchHoldingWebhookEvent(farmId, 'lone_worker.overdue', payload)
          delivered = receipts.length === 0 || receipts.some(receipt => receipt.ok)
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
          log.warn(`[lone-worker] alarm for session ${overdue.id} on farm ${farmId} not accepted by any webhook; retrying next run`)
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
