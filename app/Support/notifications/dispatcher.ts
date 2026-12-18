import { createHmac } from 'node:crypto'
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

interface InFlightIdem {
  payloadHash: string
  promise: Promise<{
    status: number
    body: string
    contentType: string
    location: string | null
    vary: string | null
    cacheable: boolean
  }>
}

const NS_IDEM = 'ops:idempotency'
const NS_HEARTBEAT = 'ops:heartbeat'
const NON_CACHEABLE_STATUSES = new Set([401, 403, 408, 429])
const inFlightIdem = new Map<string, InFlightIdem>()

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
  return new Response(rec.body, { status: rec.status, headers })
}

export async function runWithIdempotency(options: {
  scope: string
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

  // Serialize concurrent identical requests (TOCTOU protection) and reject conflicting concurrent payloads.
  const inflight = inFlightIdem.get(composite)
  if (inflight) {
    if (inflight.payloadHash !== payloadHash) {
      return Response.json(
        { ok: false, error: 'idempotency_conflict', message: 'Idempotency-Key reused concurrently with different request payload.' },
        { status: 409, headers: { 'Cache-Control': 'private, no-store' } },
      )
    }
    const settled = await inflight.promise
    return buildReplayedResponse(settled)
  }

  const existing = opsKvGet<IdemRecord>(NS_IDEM, composite, nowMs)
  if (existing && existing.expiresAtMs > nowMs) {
    if (existing.payloadHash !== payloadHash) {
      return Response.json(
        { ok: false, error: 'idempotency_conflict', message: 'Idempotency-Key reused with different request payload.' },
        { status: 409, headers: { 'Cache-Control': 'private, no-store' } },
      )
    }
    return buildReplayedResponse(existing)
  }

  let resolveInflight!: (v: { status: number, body: string, contentType: string, location: string | null, vary: string | null, cacheable: boolean }) => void
  let rejectInflight!: (err: unknown) => void
  const promise = new Promise<{ status: number, body: string, contentType: string, location: string | null, vary: string | null, cacheable: boolean }>((resolve, reject) => {
    resolveInflight = resolve
    rejectInflight = reject
  })
  // Prevent unhandledRejection when execute() throws and there are no concurrent waiters.
  promise.catch(() => {})
  inFlightIdem.set(composite, { payloadHash, promise })

  try {
    const res = await options.execute()
    const body = await res.clone().text()
    const contentType = res.headers.get('content-type') || 'application/json; charset=utf-8'
    const location = res.headers.get('location')
    const vary = res.headers.get('vary')
    const cacheable = res.status >= 200 && res.status < 500 && !NON_CACHEABLE_STATUSES.has(res.status)

    if (cacheable) {
      const ttl = Math.max(60, Number.isFinite(options.ttlSeconds ?? 3600) ? (options.ttlSeconds ?? 3600) : 3600)
      opsKvSet<IdemRecord>(NS_IDEM, composite, {
        payloadHash,
        status: res.status,
        body,
        contentType,
        location,
        vary,
        expiresAtMs: nowMs + ttl * 1000,
      }, ttl, nowMs)
    }
    resolveInflight({ status: res.status, body, contentType, location, vary, cacheable })
    return res
  }
  catch (err) {
    rejectInflight(err)
    throw err
  }
  finally {
    inFlightIdem.delete(composite)
  }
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
