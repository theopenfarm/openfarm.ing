import { createHmac } from 'node:crypto'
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
  expiresAtMs: number
}

const NS_IDEM = 'ops:idempotency'
const NS_HEARTBEAT = 'ops:heartbeat'

export function readIdempotencyKey(request: { headers?: Headers | null }): string | null {
  const raw = request.headers?.get?.('idempotency-key') ?? request.headers?.get?.('x-idempotency-key')
  if (!raw)
    return null
  const clean = raw.trim()
  if (clean.length < 8 || clean.length > 128 || /[^a-zA-Z0-9._:-]/.test(clean))
    return null
  return clean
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
  const existing = opsKvGet<IdemRecord>(NS_IDEM, composite, nowMs)

  if (existing && existing.expiresAtMs > nowMs) {
    if (existing.payloadHash !== payloadHash) {
      return Response.json(
        { ok: false, error: 'idempotency_conflict', message: 'Idempotency-Key reused with different request payload.' },
        { status: 409, headers: { 'Cache-Control': 'private, no-store' } },
      )
    }
    return new Response(existing.body, {
      status: existing.status,
      headers: {
        'Content-Type': existing.contentType,
        'Cache-Control': 'private, no-store',
        'X-Idempotent-Replayed': 'true',
      },
    })
  }

  const res = await options.execute()
  if (res.status >= 200 && res.status < 500) {
    const body = await res.clone().text()
    const ttl = Math.max(60, options.ttlSeconds ?? 3600)
    opsKvSet<IdemRecord>(NS_IDEM, composite, {
      payloadHash,
      status: res.status,
      body,
      contentType: res.headers.get('content-type') || 'application/json; charset=utf-8',
      expiresAtMs: nowMs + ttl * 1000,
    }, ttl, nowMs)
  }
  return res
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

  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:')
      return { safe: false, reason: 'Control-room webhook URL must use HTTPS.', timestamp, signatureHeader, body }
    const host = parsed.hostname.toLowerCase()
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.startsWith('10.') || host.startsWith('192.168.') || host.startsWith('169.254.'))
      return { safe: false, reason: 'Webhook destination blocked by SSRF private-network policy.', timestamp, signatureHeader, body }
    return { safe: true, timestamp, signatureHeader, body }
  }
  catch {
    return { safe: false, reason: 'Malformed webhook URL.', timestamp, signatureHeader, body }
  }
}
