import { db, sqliteWriteOptions } from '@stacksjs/database'
import { createHmac } from 'node:crypto'
import { deferEvents } from '@stacksjs/events'
import { validateOutboundWebhookUrl } from '../integrations/webhooks'
import { canonicalJson, sha256Hex } from '../security/privacy'
import { opsKvGet, opsKvList, opsKvSet } from '../sqlite-kv'

/**
 * Shared SQLite-persisted operational primitives for Open Farming:
 * 1. Idempotency-Key guard (deduplicates flaky rural-LTE POST retries across restarts)
 * 2. Weak ETag / 304 Not Modified response helper
 * 3. Scheduled-job heartbeat monitor persisted in SQLite
 * 4. SSRF-safe signed webhook helper
 */

interface IdemRecord {
  payloadHash: string
  status: number
  body: string
  contentType: string
  location?: string | null
  vary?: string | null
  expiresAtMs: number
}

const NS_IDEM = 'ops:idempotency'
const NS_HEARTBEAT = 'ops:heartbeat'
const NON_CACHEABLE_STATUSES = new Set([401, 403, 408, 429])

export function readIdempotencyKey(request: { headers?: Headers | null }): string | null {
  const raw = request.headers?.get?.('idempotency-key') ?? request.headers?.get?.('x-idempotency-key')
  if (!raw)
    return null
  const clean = raw.trim()
  if (clean.length < 8 || clean.length > 128 || /[^a-zA-Z0-9._:-]/.test(clean))
    return null
  return clean
}

function buildReplayedResponse(rec: { status: number, body: string, contentType: string, location?: string | null, vary?: string | null, cacheable?: boolean }): Response {
  const headers: Record<string, string> = {
    'Content-Type': rec.contentType,
    'Cache-Control': 'private, no-store',
  }
  if (rec.cacheable !== false)
    headers['X-Idempotent-Replayed'] = 'true'
  if (rec.location)
    headers.Location = rec.location
  if (rec.vary)
    headers.Vary = rec.vary
  return new Response([204, 205, 304].includes(rec.status) ? null : rec.body, { status: rec.status, headers })
}

/** Who a receipt answers for: the signed-in account, or the holding a device acts for. */
export type IdempotencyOwner = { userId: number } | { farmId: number }

export async function runWithIdempotency(options: {
  scope: string
  /** Recorded on the receipt, so deleting the account or holding deletes it too. */
  owner: IdempotencyOwner
  key: string | null
  payload: unknown
  ttlSeconds?: number
  now?: Date
  execute: () => Promise<Response>
}): Promise<Response> {
  if (!options.key)
    return await options.execute()

  const nowMs = (options.now ?? new Date()).getTime()
  const composite = `${options.scope}:${options.key}`
  const payloadHash = sha256Hex(canonicalJson(options.payload))

  const operationKey = sha256Hex(canonicalJson([options.scope, options.key]))
  const conflict = () => Response.json({ ok: false, error: 'idempotency_conflict', message: 'This key was used with a different request.' },
    { status: 409, headers: { 'Cache-Control': 'private, no-store' } })
  // Honour unexpired receipts issued before the transactional store rolled out.
  const legacy = opsKvGet<IdemRecord>(NS_IDEM, composite, nowMs, true)
  if (legacy && legacy.expiresAtMs > nowMs)
    return legacy.payloadHash === payloadHash ? buildReplayedResponse(legacy) : conflict()

  const ttl = Math.max(60, Number.isFinite(options.ttlSeconds) ? options.ttlSeconds! : 3600)
  const now = new Date(nowMs).toISOString()
  const expiresAt = new Date(nowMs + ttl * 1000).toISOString()
  // Claim before invoking business logic. SQLite serializes the first write.
  // A dead worker loses both its uncommitted mutation and claim. A committed
  // response survives even when the client never receives the original reply.
  const rollback = new Error('Retryable response')
  let failed: Response | undefined
  // Events the operation dispatches (an observed model's :updated, and the
  // listeners that publish to the live stream and the webhooks) are held
  // until the receipt and the operation commit, and dropped if they roll
  // back. Run inside the transaction, a listener's own write on the
  // operational store waited on this transaction's write lock, blocked the
  // event loop for the busy timeout, then lost the event to SQLITE_BUSY.
  return deferEvents(() => db.transaction(async () => {
    await db.deleteFrom('operation_receipts').where('operation_key', '=', operationKey).where('expires_at', '<=', now).execute()
    const existing = await db.selectFrom('operation_receipts').selectAll().where('operation_key', '=', operationKey).executeTakeFirst() as any
    if (existing)
      return existing.payload_hash === payloadHash ? buildReplayedResponse(JSON.parse(existing.response)) : conflict()
    await db.insertInto('operation_receipts').values({
      operation_key: operationKey,
      payload_hash: payloadHash,
      expires_at: expiresAt,
      owner_user_id: 'userId' in options.owner ? options.owner.userId : null,
      owner_farm_id: 'farmId' in options.owner ? options.owner.farmId : null,
    }).execute()
    const response = await options.execute()
    if (response.status >= 500 || NON_CACHEABLE_STATUSES.has(response.status)) {
      failed = response
      throw rollback
    }
    const receipt = {
      status: response.status,
      body: await response.clone().text(),
      contentType: response.headers.get('content-type') || 'application/json; charset=utf-8',
      location: response.headers.get('location'),
      vary: response.headers.get('vary'),
    }
    await db.updateTable('operation_receipts').set({ response: JSON.stringify(receipt) }).where('operation_key', '=', operationKey).execute()
    return response
  }, sqliteWriteOptions())).catch((error) => {
    if (error === rollback && failed) return failed
    throw error
  })
}

export function jsonWithEtag(
  request: { headers?: Headers | null },
  data: unknown,
  cacheControl = 'public, max-age=60, stale-while-revalidate=300',
): Response {
  const body = JSON.stringify(data)
  const etag = `W/"${sha256Hex(body).slice(0, 24)}"`
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'ETag': etag,
    'Cache-Control': cacheControl,
  }
  const inm = request.headers?.get?.('if-none-match')
  if (inm && inm.split(',').map(v => v.trim().replace(/^W\//, '')).includes(etag.replace(/^W\//, '')))
    return new Response(null, { status: 304, headers })

  return new Response(body, { status: 200, headers })
}

export interface JobHeartbeatEntry {
  jobName: string
  lastRunAt: string
  status: 'ok' | 'failed'
  detail?: string
}

export function recordScheduledJobHeartbeat(jobName: string, status: 'ok' | 'failed' = 'ok', detail?: string, now = new Date()): void {
  opsKvSet<JobHeartbeatEntry>(NS_HEARTBEAT, jobName, {
    jobName,
    lastRunAt: now.toISOString(),
    status,
    ...(detail ? { detail } : {}),
  }, null, now.getTime())
}

export function getScheduledJobHeartbeats(): JobHeartbeatEntry[] {
  return opsKvList<JobHeartbeatEntry>(NS_HEARTBEAT).map(row => row.value)
}

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

/**
 * How often each job in app/Scheduler.ts runs. A job's last heartbeat is
 * stale once it is older than twice this, which is what a stopped scheduler
 * looks like: its last status stays 'ok' forever, so the status alone cannot
 * tell a healthy job from a dead one.
 */
export const SCHEDULED_JOB_CADENCE_MS: Readonly<Record<string, number>> = {
  ScheduleCapabilityFlights: DAY_MS,
  PlanHerdMoves: DAY_MS,
  PurgeExpiredSecurityClips: HOUR_MS,
  MonitorSecurityHeartbeats: 5 * MINUTE_MS,
  MonitorLoneWorkerCheckIns: 5 * MINUTE_MS,
  MonitorHerdDrives: 5 * MINUTE_MS,
  RunSecurityReadinessDrill: 7 * DAY_MS,
  CheckSecurityExpiries: DAY_MS,
  AuditIntegrityAndEnergy: DAY_MS,
  SendWeeklyHoldingDigest: 7 * DAY_MS,
  RunWave9ComplianceWatchdog: DAY_MS,
  RunRetentionSweep: DAY_MS,
  PurgeDetachedHoldings: DAY_MS,
  PurgeUnconfirmedSignups: DAY_MS,
}

export interface ScheduledJobHealth {
  jobName: string
  status: 'ok' | 'failed' | 'never_run'
  lastRunAt: string | null
  ageSeconds: number | null
  stale: boolean
  detail?: string
}

/**
 * Every scheduled job with its last heartbeat and whether that heartbeat is
 * stale. A job that has never reported counts as stale too: on a database
 * that has been live for a week, a job with no heartbeat is a job that does
 * not run.
 */
export function scheduledJobHealth(now = new Date()): ScheduledJobHealth[] {
  const recorded = new Map(getScheduledJobHeartbeats().map(entry => [entry.jobName, entry]))
  const names = [...new Set([...Object.keys(SCHEDULED_JOB_CADENCE_MS), ...recorded.keys()])].sort()
  return names.map((jobName) => {
    const entry = recorded.get(jobName)
    if (!entry)
      return { jobName, status: 'never_run', lastRunAt: null, ageSeconds: null, stale: true }
    const lastRunMs = Date.parse(entry.lastRunAt)
    const ageMs = Number.isFinite(lastRunMs) ? Math.max(0, now.getTime() - lastRunMs) : Number.POSITIVE_INFINITY
    const cadence = SCHEDULED_JOB_CADENCE_MS[jobName]
    return {
      jobName,
      status: entry.status,
      lastRunAt: entry.lastRunAt,
      ageSeconds: Number.isFinite(ageMs) ? Math.round(ageMs / 1000) : null,
      // A heartbeat from a job no longer scheduled is history, not an alarm.
      stale: cadence !== undefined && ageMs > 2 * cadence,
      ...(entry.detail ? { detail: entry.detail } : {}),
    }
  })
}

export function signOutboundAlertWebhook(url: string, secret: string, payload: unknown, now = new Date()): {
  safe: boolean
  reason?: string
  timestamp: number
  signatureHeader: string
  body: string
} {
  const timestamp = Math.floor(now.getTime() / 1000)
  const body = canonicalJson(payload)
  const signatureHeader = `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`, 'utf8').digest('hex')}`

  const check = validateOutboundWebhookUrl(url)
  if (!check.safe)
    return { safe: false, reason: check.reason, timestamp, signatureHeader, body }
  return { safe: true, timestamp, signatureHeader, body }
}
