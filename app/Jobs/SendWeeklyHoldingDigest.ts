import process from 'node:process'
import { mail } from '@stacksjs/email'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { composeWeeklyHoldingDigest } from '../Mail/WeeklyHoldingDigest'
import Farm from '../Models/Farm'
import { holdingReport } from '../Support/agronomy/holding-report'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import { securityOverviewFor } from '../Support/security/incidents'
import { auditSecurityExpiries } from '../Support/security/insurance'
import { opsKvGet, opsKvSet } from '../Support/sqlite-kv'

function resolveDashboardBaseUrl(): string {
  const raw = (process.env.APP_URL || 'https://openfarm.ing').trim().replace(/\/+$/, '')
  if (/^https?:\/\//i.test(raw))
    return raw
  return `https://${raw}`
}

/**
 * Monday-morning Weekly Holding Executive Digest Job.
 *
 * Composes and delivers each owned holding's operations, herbicide savings,
 * security mode, and permit/battery expiry summary and records its heartbeat
 * for OpenMetrics.
 */
export default new Job({
  name: 'SendWeeklyHoldingDigest',
  description: 'Compose and dispatch weekly holding operations, sustainability, and security digests',
  queue: 'emails',
  tries: 2,
  backoff: 60,

  async handle() {
    let farms: any[] = []
    try {
      farms = await Farm.all() as any[]
    }
    catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      log.error(`[digest] failed to load holdings: ${msg}`)
      recordScheduledJobHeartbeat('SendWeeklyHoldingDigest', 'failed', `load_farms_error: ${msg.slice(0, 120)}`)
      throw error
    }

    const weekLabel = new Date().toISOString().slice(0, 10)
    const baseUrl = resolveDashboardBaseUrl()
    let composedCount = 0
    let sentCount = 0
    let failedCount = 0

    for (const farm of farms) {
      if (!farm?.id || !farm?.user_id || farm?.deleted_at)
        continue
      const farmId = Number(farm.id)
      const idempotencyKey = `${weekLabel}:${farmId}`
      if (opsKvGet<{ sentAt: string }>('digest:sent', idempotencyKey))
        continue

      try {
        const end = new Date()
        const { ledger, activity } = await holdingReport(farmId, String(farm.name), end, undefined, new Date(end.getTime() - 7 * 86_400_000).toISOString())
        const overview = await securityOverviewFor(farmId)

        let recipientEmail = ''
        let recipientName = 'Farm Operator'
        try {
          const owner = await User.find(Number(farm.user_id)) as { email?: string, name?: string } | null
          if (owner?.email)
            recipientEmail = String(owner.email).trim()
          if (owner?.name)
            recipientName = String(owner.name).trim()
        }
        catch {}

        const expiries = auditSecurityExpiries(overview).map(w => w.message)
        const digest = composeWeeklyHoldingDigest({
          recipientName,
          farmName: String(farm.name ?? `Holding #${farmId}`),
          weekLabel,
          flightsCompleted: activity.flightsCompleted,
          openDetections: activity.openDetections,
          herbicideSavedLitres: ledger.herbicideSavedLitres,
          inputCostSavedEur: ledger.inputCostSavedEur,
          securityMode: overview.mode,
          openSecurityIncidents: overview.metrics.openIncidents,
          expiryWarnings: expiries,
          dashboardUrl: `${baseUrl}/dashboard?farm=${farmId}`,
        })
        composedCount += 1

        if (recipientEmail && process.env.NODE_ENV !== 'test' && process.env.BUN_ENV !== 'test') {
          try {
            await mail.send({
              to: recipientEmail,
              subject: digest.subject,
              text: digest.text,
              html: digest.html,
            })
            sentCount += 1
            opsKvSet('digest:sent', idempotencyKey, { sentAt: new Date().toISOString() }, 6 * 86_400)
          }
          catch (err) {
            failedCount += 1
            log.warn(`[digest] failed sending digest to farm ${farmId}: ${err instanceof Error ? err.message : String(err)}`)
          }
        }
        else {
          opsKvSet('digest:sent', idempotencyKey, { sentAt: new Date().toISOString() }, 6 * 86_400)
          log.info(`[digest] composed weekly digest "${digest.subject}"`)
        }
      }
      catch (err) {
        failedCount += 1
        log.warn(`[digest] failed processing farm ${farmId}: ${err instanceof Error ? err.message : String(err)}`)
      }
    }

    recordScheduledJobHeartbeat(
      'SendWeeklyHoldingDigest',
      failedCount > 0 ? 'failed' : 'ok',
      `${composedCount} composed, ${sentCount} sent, ${failedCount} failed`,
    )
    return { composedCount, sentCount, failedCount }
  },
})
