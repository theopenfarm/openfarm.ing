import process from 'node:process'
import { mail } from '@stacksjs/email'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { composeWeeklyHoldingDigest, digestHasNews } from '../Mail/WeeklyHoldingDigest'
import { accountPreferences, digestUnsubscribeLinks } from '../Support/account-preferences'
import { holdingReport } from '../Support/agronomy/holding-report'
import type { LiveHolding } from '../Support/holdings'
import { liveHoldings } from '../Support/holdings'
import { timeLimit } from '../Support/job-time-limit'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import { isSubjectProcessingRestricted } from '../Support/security/gdpr-governance'
import type { SecurityPosture } from '../Support/security/incidents'
import { securityPostures, securitySummaryFor } from '../Support/security/incidents'
import { auditSecurityExpiries } from '../Support/security/insurance'
import { waitingPeriodEvents } from '../Support/waiting-periods'
import { opsKvDelete, opsKvGet, opsKvSet, opsKvSetIfAbsent } from '../Support/sqlite-kv'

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

/** A holding's digest this week: a run has it in hand, or the provider accepted it. */
type DigestMark = { claimedAt: string } | { sentAt: string }

const MARKS = 'digest:sent'

/**
 * How long a run keeps a digest to itself. The slowest send, three tries of
 * half a minute, is well inside it; a claim older than this was abandoned.
 */
const CLAIM_SECONDS = 15 * 60

const SENT_SECONDS = 6 * 86_400

/** Record that the provider accepted a digest. False when the store refused the write. */
function markSent(key: string, sentAt: string): boolean {
  try {
    opsKvSet<DigestMark>(MARKS, key, { sentAt }, SENT_SECONDS)
    return true
  }
  catch (error) {
    log.error(`[digest] ${key} was sent but could not be marked as sent: ${error instanceof Error ? error.message : String(error)}`)
    return false
  }
}

/**
 * Monday-morning Weekly Holding Executive Digest Job.
 *
 * Composes and delivers each owned holding's flights, detections, incidents
 * and permit/battery warnings, in its owner's language, and records its
 * heartbeat for OpenMetrics. An owner who turned the digest off, and a holding
 * with nothing to report, get none.
 *
 * The scheduler puts it on the queue rather than running it, because the
 * queue is what honours `tries`: a run that could not reach the mail provider
 * fails, and the worker runs it again until every digest is out. A holding
 * whose digest went out is marked for the week, so a retry skips it.
 *
 * A digest is claimed before it is sent. A worker killed in between leaves the
 * claim behind, and nobody can tell whether that digest went out. A run that
 * meets a live claim therefore fails too, which brings the queue back once the
 * claim has lapsed, and the digest is sent then.
 */
export default new Job({
  name: 'SendWeeklyHoldingDigest',
  description: 'Compose and dispatch weekly holding operations, sustainability, and security digests',
  queue: 'emails',
  // 5 and 15 minutes, 1, 3, 6, 12 and 24 hours: an outage of two days, and
  // still the same ISO week the digest was marked for.
  tries: 8,
  backoff: [300, 900, 3_600, 10_800, 21_600, 43_200, 86_400],
  middleware: [timeLimit(30)],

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
    const baseUrl = resolveDashboardBaseUrl()
    let composedCount = 0
    let sentCount = 0
    let failedCount = 0
    // Nobody to send it to. No run can mend that, and it is not this job failing:
    // counted as a failure, one such holding kept the platform's health degraded.
    let noAddressCount = 0
    // Failures another run can mend.
    let retryCount = 0
    /** Accepted by the provider, but the mark could not be written. */
    const unmarked = new Map<string, string>()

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
      const mark = opsKvGet<DigestMark>(MARKS, idempotencyKey)
      if (mark && 'sentAt' in mark)
        continue
      if (mark) {
        failedCount += 1
        retryCount += 1
        log.warn(`[digest] farm ${farmId} is claimed by a run that has not finished; trying again later`)
        continue
      }

      try {
        // Unread choices fail this holding, so nobody who opted out is mailed by accident.
        const { locale, weeklyDigest } = await accountPreferences(Number(farm.userId))
        if (!weeklyDigest)
          continue
        const end = new Date()
        const { activity } = await holdingReport(farmId, farm.name, end, undefined, new Date(end.getTime() - 7 * 86_400_000).toISOString())
        const security = await securitySummaryFor(farmId)

        let owner = ownersById.get(Number(farm.userId)) ?? null
        if (!owner && !ownersLoaded) {
          // Retry single lookup; on transient DB failure, do NOT mark it sent!
          owner = await User.find(Number(farm.userId)) as { email?: string, name?: string } | null
        }

        const recipientEmail = owner?.email ? String(owner.email).trim() : ''
        const recipientName = owner?.name ? String(owner.name).trim() : ''

        const posture = postures.get(farmId)
        const expiries = posture ? auditSecurityExpiries(posture) : []
        const news = {
          flightsCompleted: activity.flightsCompleted,
          openDetections: activity.openDetections,
          openSecurityIncidents: security.openIncidents,
          expiryWarnings: expiries,
          waitingPeriods: waitingPeriodEvents(farmId, end.getTime(), locale).filter(period => Date.parse(period.startsAt) <= end.getTime() + 7 * 86_400_000),
        }
        if (!digestHasNews(news))
          continue
        composedCount += 1

        if (!recipientEmail) {
          noAddressCount += 1
          log.warn(`[digest] missing recipient email for farm ${farmId}; not marked as sent`)
          continue
        }
        if (isSubjectProcessingRestricted(farmId, recipientEmail)) {
          log.info(`[digest] skipping farm ${farmId} weekly digest due to active GDPR Art. 18 processing restriction`)
          continue
        }
        const pagesUrl = locale === 'en' ? baseUrl : `${baseUrl}/${locale}`
        const unsubscribe = digestUnsubscribeLinks(recipientEmail, baseUrl, locale)
        const digest = await composeWeeklyHoldingDigest({
          ...news,
          locale,
          recipientName,
          farmName: farm.name || `Holding #${farmId}`,
          week: now.toISOString().slice(0, 10),
          securityMode: security.mode,
          dashboardUrl: `${pagesUrl}/dashboard?farm=${farmId}`,
          accountUrl: `${pagesUrl}/account#your-details`,
          unsubscribeUrl: unsubscribe.page,
        })
        if (!opsKvSetIfAbsent<DigestMark>(MARKS, idempotencyKey, { claimedAt: new Date().toISOString() }, CLAIM_SECONDS)) {
          // Another run took it since the look above, and may yet fail.
          failedCount += 1
          retryCount += 1
          continue
        }
        try {
          // sendOrFail throws when the provider refuses or cannot be reached.
          await mail.sendOrFail({
            to: recipientEmail,
            subject: digest.subject,
            text: digest.text,
            html: digest.html,
            headers: {
              'List-Unsubscribe': `<${unsubscribe.oneClick}>`,
              'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
            },
          })
        }
        catch (err) {
          log.warn(`[digest] failed sending digest to farm ${farmId}: ${err instanceof Error ? err.message : String(err)}`)
          // The provider refused it, so the next run need not wait for the claim.
          opsKvDelete(MARKS, idempotencyKey)
          failedCount += 1
          retryCount += 1
          continue
        }
        sentCount += 1
        const sentAt = new Date().toISOString()
        if (!markSent(idempotencyKey, sentAt))
          unmarked.set(idempotencyKey, sentAt)
      }
      catch (err) {
        failedCount += 1
        retryCount += 1
        log.warn(`[digest] failed processing farm ${farmId}: ${err instanceof Error ? err.message : String(err)}`)
      }
    }

    // Once more, before a retry for another holding could outlive the claim.
    for (const [key, sentAt] of unmarked)
      markSent(key, sentAt)

    recordScheduledJobHeartbeat(
      'SendWeeklyHoldingDigest',
      failedCount > 0 ? 'failed' : 'ok',
      `${composedCount} composed, ${sentCount} sent, ${failedCount} failed${noAddressCount > 0 ? `, ${noAddressCount} without an address` : ''}`,
    )
    if (retryCount > 0)
      throw new Error(`${retryCount} weekly digest(s) are not known to be sent; the queue runs this job again for them.`)
    return { composedCount, sentCount, failedCount }
  },
})
