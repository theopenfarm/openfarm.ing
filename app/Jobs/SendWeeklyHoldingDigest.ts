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

function isoWeekKey(date: Date): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
  const dayNum = d.getUTCDay() || 7
  d.setUTCDate(d.getUTCDate() + 4 - dayNum)
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1))
  const weekNo = Math.ceil((((d.getTime() - yearStart.getTime()) / 86_400_000) + 1) / 7)
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`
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

    const now = new Date()
    const weekKey = isoWeekKey(now)
    const weekLabel = now.toISOString().slice(0, 10)
    const baseUrl = resolveDashboardBaseUrl()
    let composedCount = 0
    let sentCount = 0
    let failedCount = 0

    // Batch-load all holding owners in a single query; fail explicitly if owner batch lookup errors.
    const activeFarms = farms.filter(f => f?.id && f?.user_id && !f?.deleted_at)
    const ownerIds = [...new Set(activeFarms.map(f => Number(f.user_id)).filter(id => Number.isSafeInteger(id) && id > 0))]
    const ownersById = new Map<number, { email?: string, name?: string }>()
    let ownersLoaded = true
    if (ownerIds.length > 0) {
      try {
        const owners = await User.whereIn('id', ownerIds).get() as Array<{ id?: number, email?: string, name?: string }>
        for (const o of owners) {
          if (o?.id)
            ownersById.set(Number(o.id), o)
        }
      }
      catch (err) {
        ownersLoaded = false
        log.warn(`[digest] failed batch-loading holding owners: ${err instanceof Error ? err.message : String(err)}`)
      }
    }

    for (const farm of activeFarms) {
      const farmId = Number(farm.id)
      const idempotencyKey = `${weekKey}:${farmId}`
      if (opsKvGet<{ sentAt: string }>('digest:sent', idempotencyKey))
        continue

      try {
        const end = new Date()
        const { ledger, activity } = await holdingReport(farmId, String(farm.name), end, undefined, new Date(end.getTime() - 7 * 86_400_000).toISOString())
        const overview = await securityOverviewFor(farmId)

        let owner = ownersById.get(Number(farm.user_id)) ?? null
        if (!owner && !ownersLoaded) {
          // Retry single lookup; on transient DB failure, do NOT mark digest:sent!
          owner = await User.find(Number(farm.user_id)) as { email?: string, name?: string } | null
        }

        const recipientEmail = owner?.email ? String(owner.email).trim() : ''
        const recipientName = owner?.name ? String(owner.name).trim() : 'Farm Operator'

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

        if (process.env.NODE_ENV !== 'test' && process.env.BUN_ENV !== 'test') {
          if (!recipientEmail) {
            failedCount += 1
            log.warn(`[digest] missing recipient email for farm ${farmId}; skipping digest:sent marker`)
            continue
          }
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
