import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { encryptStoredWebhookSecrets, pausedWebhooks } from '../Support/integrations/webhooks'
import { timeLimit } from '../Support/job-time-limit'
import { deliverDueAlerts } from '../Support/notifications/alerts'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import { runEscalations } from '../Support/notifications/escalation'
import { pausedWebhookNotices, tellOwnerOnce } from '../Support/notifications/upkeep'
import { settlePendingDuress } from '../Support/security/duress-escalation'
import { announceForgottenIncidents } from '../Support/security/fanout'

/**
 * Keeps the alerts moving, every minute: raises what a restart kept from being
 * raised, takes the escalation steps that are due for alerts nobody answered,
 * then attempts every delivery in the outbox
 * whose time has come, first attempts and retries alike.
 */
export default new Job({
  name: 'DeliverAlerts',
  description: 'Escalate unanswered alerts and deliver the alert emails and webhooks that are due',
  queue: 'default',
  tries: 1,
  middleware: [timeLimit(4)],

  async handle() {
    try {
      const sealed = encryptStoredWebhookSecrets()
      if (sealed > 0)
        log.info(`[alerts] sealed the webhook signing secrets of ${sealed} holding(s)`)
      // Before anything is sent: what a restart kept from ever reaching the outbox.
      const duress = await settlePendingDuress()
      const forgotten = await announceForgottenIncidents()
      const escalations = await runEscalations()
      const delivered = await deliverDueAlerts()
      // After the attempts, one of which may have been the failure that paused a webhook.
      for (const [farmId, paused] of pausedWebhooks())
        tellOwnerOnce(farmId, 'webhooks', pausedWebhookNotices(paused))
      const detail = `${escalations.steps} escalated, ${delivered.accepted} accepted, ${delivered.failed} not accepted, ${delivered.waiting} waiting`
      // A receiver that is down is not this job failing; a holding it could not work through is.
      recordScheduledJobHeartbeat('DeliverAlerts', escalations.failed + duress.failed + forgotten.failed > 0 ? 'failed' : 'ok', detail)
      return { ...delivered, escalated: escalations.steps }
    }
    catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      log.error(`[alerts] DeliverAlerts failed: ${message}`)
      try {
        recordScheduledJobHeartbeat('DeliverAlerts', 'failed', message.slice(0, 200))
      }
      catch {
        log.error('[alerts] the failed run could not be recorded either')
      }
      throw error
    }
  },
})
