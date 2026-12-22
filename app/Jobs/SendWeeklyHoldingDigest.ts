import process from 'node:process'
import { mail } from '@stacksjs/email'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { composeWeeklyHoldingDigest } from '../Mail/WeeklyHoldingDigest'
import { holdingReport } from '../Support/agronomy/holding-report'
import type { LiveHolding } from '../Support/holdings'
import { liveHoldings } from '../Support/holdings'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import type { SecurityPosture } from '../Support/security/incidents'
import { securityPostures, securitySummaryFor } from '../Support/security/incidents'
import { auditSecurityExpiries } from '../Support/security/insurance'
import { opsKvDelete, opsKvGet, opsKvSetIfAbsent } from '../Support/sqlite-kv'

function resolveDashboardBaseUrl(): string {
  const raw = (process.env.APP_URL || 'https://openfarm.ing').trim().replace(/\/+$/, '')
  if (/^https?:\/\//i.test(raw))
    return raw
  return `https://${raw}`
}

/**
 * The ISO week (Monday to Sunday, UTC) a run belongs to. The digest goes out
 * on Monday, so a retry later that week keeps the same key and sends nothing
 * twice.
 */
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
 *
 * The scheduler puts it on the queue rather than running it, because the
 * queue is what honours `tries`: a run that could not reach the mail provider
 * fails, and the worker runs it again until every digest is out. A holding
 * whose digest went out is marked for the week, so a retry skips it.
 */
export default new Job({
  name: 'SendWeeklyHoldingDigest',
  description: 'Compose and dispatch weekly holding operations, sustainability, and security digests',
  queue: 'emails',
  // 5 and 15 minutes, 1, 3, 6, 12 and 24 hours: an outage of two days, and
  // still the same ISO week the digest was marked for.
  tries: 8,
  backoff: [300, 900, 3_600, 10_800, 21_600, 43_200, 86_400],

  async handle() {
    let farms: LiveHolding[]
    let postures: Map<number, SecurityPosture>
    try {
      // Every holding's sensors and permit in one read; each digest then needs
      // only its own counts, not the whole security console.
      [farms, postures] = await Promise.all([liveHoldings(), securityPostures()])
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
    // Failures another run can mend. A missing address is not one of them.
    let retryCount = 0

    // Batch-load all holding owners in a single query; fail explicitly if owner batch lookup errors.
    const activeFarms = farms.filter(f => f.userId !== null)
    const ownerIds = [...new Set(activeFarms.map(f => Number(f.userId)).filter(id => Number.isSafeInteger(id) && id > 0))]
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
      const farmId = farm.id
      const idempotencyKey = `${weekKey}:${farmId}`
      if (opsKvGet<{ sentAt: string }>('digest:sent', idempotencyKey))
        continue

      try {
        const end = new Date()
        const { ledger, activity } = await holdingReport(farmId, farm.name, end, undefined, new Date(end.getTime() - 7 * 86_400_000).toISOString())
        const security = await securitySummaryFor(farmId)

        let owner = ownersById.get(Number(farm.userId)) ?? null
        if (!owner && !ownersLoaded) {
          // Retry single lookup; on transient DB failure, do NOT mark digest:sent!
          owner = await User.find(Number(farm.userId)) as { email?: string, name?: string } | null
        }

        const recipientEmail = owner?.email ? String(owner.email).trim() : ''
        const recipientName = owner?.name ? String(owner.name).trim() : 'Farm Operator'

        const posture = postures.get(farmId)
        const expiries = posture ? auditSecurityExpiries(posture).map(w => w.message) : []
        const digest = composeWeeklyHoldingDigest({
          recipientName,
          farmName: farm.name || `Holding #${farmId}`,
          weekLabel,
          flightsCompleted: activity.flightsCompleted,
          openDetections: activity.openDetections,
          herbicideSavedLitres: ledger.herbicideSavedLitres,
          inputCostSavedEur: ledger.inputCostSavedEur,
          securityMode: security.mode,
          openSecurityIncidents: security.openIncidents,
          expiryWarnings: expiries,
          dashboardUrl: `${baseUrl}/dashboard?farm=${farmId}`,
        })
        composedCount += 1

        if (!recipientEmail) {
          failedCount += 1
          log.warn(`[digest] missing recipient email for farm ${farmId}; skipping digest:sent marker`)
          continue
        }
        // Marked before sending and unmarked if the send fails: the other way
        // round, a mark that could not be written would send it again.
        if (!opsKvSetIfAbsent('digest:sent', idempotencyKey, { sentAt: new Date().toISOString() }, 6 * 86_400))
          continue
        try {
          // sendOrFail throws when the provider refuses or cannot be reached.
          await mail.sendOrFail({
            to: recipientEmail,
            subject: digest.subject,
            text: digest.text,
            html: digest.html,
          })
          sentCount += 1
        }
        catch (err) {
          failedCount += 1
          retryCount += 1
          opsKvDelete('digest:sent', idempotencyKey)
          log.warn(`[digest] failed sending digest to farm ${farmId}: ${err instanceof Error ? err.message : String(err)}`)
        }
      }
      catch (err) {
        failedCount += 1
        retryCount += 1
        log.warn(`[digest] failed processing farm ${farmId}: ${err instanceof Error ? err.message : String(err)}`)
      }
    }

    recordScheduledJobHeartbeat(
      'SendWeeklyHoldingDigest',
      failedCount > 0 ? 'failed' : 'ok',
      `${composedCount} composed, ${sentCount} sent, ${failedCount} failed`,
    )
    if (retryCount > 0)
      throw new Error(`${retryCount} weekly digest(s) could not be sent; the queue runs this job again for them.`)
    return { composedCount, sentCount, failedCount }
  },
})
