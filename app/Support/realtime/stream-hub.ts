import type { SiteLocale } from '../translations'
import { createHash, randomBytes } from 'node:crypto'
import { scrubSecretsFromObject } from '../security/secret-scrubber'
import { opsKvGet, opsKvSet, opsKvTransaction } from '../sqlite-kv'

/**
 * Holding-scoped Server-Sent Events (SSE) live operations hub.
 *
 * Fans out security alerts, mode switches, Emergency Fleet Halts, herding
 * transitions, and flight completions over standard HTTPS with SQLite-backed
 * `Last-Event-ID` reconnect replay (surviving restarts), cross-process polling,
 * and per-holding subscriber caps.
 */

export interface HoldingStreamEvent {
  id: string
  farmId: number
  event: string
  data: Record<string, unknown>
  timestamp: string
}

/** What one reader gets of an event, or null when it is not for them. */
export type StreamView = (event: HoldingStreamEvent) => HoldingStreamEvent | null

interface Subscriber {
  id: string
  farmId: number
  userId?: number
  tokenId?: number
  apiKeyId?: string
  sessionHash?: string
  viewOf: StreamView
  lastDeliveredId?: string
  send: (chunk: string) => void
  close: () => void
}

const MAX_BUFFER_PER_FARM = 50
const MAX_SUBSCRIBERS_PER_FARM = 25
/** Streams one account (or one API key) may hold open on one holding: a few tabs and devices. */
const MAX_SUBSCRIBERS_PER_PRINCIPAL = 5
const HEARTBEAT_MS = 25_000
const DEFAULT_MAX_STREAM_DURATION_MS = 15 * 60_000
const SSE_RING_NS = 'holding_sse_ring'
const SSE_SEQ_NS = 'holding_sse_seq'
export const HOLDING_SSE_RING_NS = SSE_RING_NS
const SSE_RING_TTL_SECONDS = 86_400

const subscribers = new Map<number, Set<Subscriber>>()

function readPersistedBuffer(farmId: number): HoldingStreamEvent[] {
  return opsKvGet<HoldingStreamEvent[]>(SSE_RING_NS, String(farmId)) ?? []
}

/** An event's place in its holding's sequence; ids are `<ms>-<seq>`. Unknown ids sort first. */
function sequenceOf(id: string | undefined): number {
  const seq = Number(String(id ?? '').split('-').pop())
  return Number.isSafeInteger(seq) && seq > 0 ? seq : 0
}

function sendTo(sub: Pick<Subscriber, 'viewOf' | 'send'>, event: HoldingStreamEvent): void {
  const view = sub.viewOf(event)
  if (view)
    sub.send(formatHoldingSseFrame(view))
}

/**
 * Send a subscriber every buffered event after the last one it got, in
 * sequence order. Events from every worker go through the same ring, so one
 * published here cannot overtake an earlier one published elsewhere.
 */
function deliverPending(sub: Subscriber, buffer: readonly HoldingStreamEvent[]): void {
  const after = sequenceOf(sub.lastDeliveredId)
  for (const event of buffer) {
    if (sequenceOf(event.id) <= after)
      continue
    sendTo(sub, event)
    sub.lastDeliveredId = event.id
  }
}

/**
 * The permission an event on the stream needs, or null when no role but the
 * owner's may see it. An event nobody listed here stays with the owner.
 */
export function scopeOfStreamEvent(event: string, data: Record<string, unknown> = {}): string | null {
  if (event === 'live_activity.updated')
    return data.kind === 'herd_move' ? 'herding:read' : data.kind === 'flight' ? 'flights:read' : 'security:read'
  if (event.startsWith('incident.') || event.startsWith('security.') || event.startsWith('perimeter.') || ['emergency.halt', 'sensor.offline', 'lone_worker.overdue'].includes(event))
    return 'security:read'
  if (event.startsWith('herd'))
    return 'herding:read'
  if (event === 'flight.completed')
    return 'flights:read'
  if (event === 'notification.created')
    return typeof data.requiredScope === 'string' ? data.requiredScope : null
  // Adopters' orders: names and addresses are for whoever may change them.
  if (event.startsWith('tree.'))
    return 'fields:write'
  return null
}

/**
 * What one reader of a holding's stream gets: their own copy of a notification
 * that names its readers, in their language, what is addressed to them alone,
 * a lone worker's own shift, and for the rest what their permissions allow.
 */
export function streamViewFor(reader: { userId: number, email: string, locale: SiteLocale }, may: (scope: string | null) => boolean): StreamView {
  return (event) => {
    const { readers, texts, userId, ...data } = event.data
    const own = (readers as Record<string, Record<string, unknown> | undefined> | undefined)?.[String(reader.userId)]
    const view = { ...event, data: { ...data, ...(texts as Record<SiteLocale, Record<string, unknown>> | undefined)?.[reader.locale], ...own } }
    if (readers)
      return own ? view : null
    if (event.event === 'live_activity.updated') {
      if (userId !== undefined)
        return Number(userId) === reader.userId ? view : null
      if (data.workerId && String(data.workerId).toLowerCase() === reader.email.toLowerCase())
        return view
    }
    return may(scopeOfStreamEvent(event.event, data)) ? (texts ? view : event) : null
  }
}

function principalOf(options: { userId?: number, apiKeyId?: string }): string | null {
  if (options.apiKeyId)
    return `key:${options.apiKeyId}`
  if (options.userId !== undefined)
    return `user:${options.userId}`
  return null
}

export function formatHoldingSseFrame(message: HoldingStreamEvent): string {
  const safeId = String(message.id).replace(/[\r\n]/g, '')
  const safeEvent = String(message.event).replace(/[\r\n]/g, '')
  const safeData = JSON.stringify(message.data ?? null) ?? 'null'
  return `id: ${safeId}\nevent: ${safeEvent}\ndata: ${safeData}\n\n`
}

export function publishHoldingEvent(
  farmId: number,
  event: string,
  data: Record<string, unknown>,
): HoldingStreamEvent {
  const safeData = scrubSecretsFromObject(data)
  const key = String(farmId)
  const entry = opsKvTransaction(() => {
    const prevSeq = opsKvGet<number>(SSE_SEQ_NS, key) ?? 0
    const nextSeq = (Number.isSafeInteger(prevSeq) && prevSeq >= 0 ? prevSeq : 0) + 1
    opsKvSet(SSE_SEQ_NS, key, nextSeq, null)

    const nextEntry: HoldingStreamEvent = {
      id: `${Date.now()}-${nextSeq}`,
      farmId,
      event: event.replace(/[\r\n]/g, ''),
      data: safeData,
      timestamp: new Date().toISOString(),
    }
    const list = [...readPersistedBuffer(farmId), nextEntry]
    if (list.length > MAX_BUFFER_PER_FARM)
      list.splice(0, list.length - MAX_BUFFER_PER_FARM)
    opsKvSet(SSE_RING_NS, key, list, SSE_RING_TTL_SECONDS)
    return nextEntry
  })

  const subs = subscribers.get(farmId)
  if (subs?.size) {
    const buffer = readPersistedBuffer(farmId)
    for (const sub of [...subs]) {
      try {
        deliverPending(sub, buffer)
      }
      catch {
        sub.close()
      }
    }
  }
  return entry
}

export function recentHoldingEvents(farmId: number, afterEventId?: string | null): HoldingStreamEvent[] {
  const list = readPersistedBuffer(farmId)
  if (!afterEventId)
    return [...list]
  const after = sequenceOf(afterEventId)
  return list.filter(item => sequenceOf(item.id) > after)
}

/** Forget buffered events, so a stream that reconnects is not sent data that has been purged. */
export function dropHoldingEvents(farmId: number, matches: (event: HoldingStreamEvent) => boolean): void {
  opsKvTransaction(() => {
    const list = readPersistedBuffer(farmId)
    const kept = list.filter(event => !matches(event))
    if (kept.length < list.length)
      opsKvSet(SSE_RING_NS, String(farmId), kept, SSE_RING_TTL_SECONDS)
  })
}

export function holdingSseSubscriberCount(farmId?: number): number {
  if (farmId !== undefined)
    return subscribers.get(farmId)?.size ?? 0
  let total = 0
  for (const set of subscribers.values())
    total += set.size
  return total
}

export function closeHoldingStreamsForUser(
  userId: number,
  options: { farmId?: number, exceptTokenId?: number, exceptSessionHash?: string } = {},
): number {
  let closed = 0
  const targetSets = options.farmId !== undefined
    ? [subscribers.get(options.farmId)].filter((s): s is Set<Subscriber> => Boolean(s))
    : [...subscribers.values()]
  for (const set of targetSets) {
    for (const sub of [...set]) {
      if (sub.userId !== userId)
        continue
      if (options.exceptTokenId !== undefined && sub.tokenId === options.exceptTokenId)
        continue
      if (options.exceptSessionHash !== undefined && sub.sessionHash === options.exceptSessionHash)
        continue
      sub.close()
      closed += 1
    }
  }
  return closed
}

/** How a stream remembers the session it was opened with. */
export function sessionHashOf(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex').slice(0, 24)
}

/** End every stream opened with one session, whoever it was opened as. */
export function closeHoldingStreamsForSession(sessionHash: string): number {
  const opened = [...subscribers.values()].flatMap(set => [...set]).filter(sub => sub.sessionHash === sessionHash)
  for (const sub of opened)
    sub.close()
  return opened.length
}

export function closeHoldingStreamsForApiKey(apiKeyId: string, farmId?: number): number {
  let closed = 0
  const targetSets = farmId !== undefined
    ? [subscribers.get(farmId)].filter((s): s is Set<Subscriber> => Boolean(s))
    : [...subscribers.values()]
  for (const set of targetSets) {
    for (const sub of [...set]) {
      if (sub.apiKeyId === apiKeyId) {
        sub.close()
        closed += 1
      }
    }
  }
  return closed
}

export function createHoldingSseResponse(
  farmId: number,
  options: {
    lastEventId?: string | null
    signal?: AbortSignal
    userId?: number
    tokenId?: number
    apiKeyId?: string
    sessionHash?: string
    /** Left out, the reader gets every event as it was published. */
    viewOf?: StreamView
    maxDurationMs?: number
  } = {},
): Response {
  const current = subscribers.get(farmId)
  if (current && current.size >= MAX_SUBSCRIBERS_PER_FARM) {
    return Response.json(
      { ok: false, error: 'too_many_streams', message: 'Maximum concurrent live streams reached for this holding.' },
      { status: 429, headers: { 'Cache-Control': 'private, no-store' } },
    )
  }
  // One account cannot take every slot of a holding its team shares.
  const principal = principalOf(options)
  if (current && principal !== null && [...current].filter(other => principalOf(other) === principal).length >= MAX_SUBSCRIBERS_PER_PRINCIPAL) {
    return Response.json(
      { ok: false, error: 'too_many_streams_for_account', message: `At most ${MAX_SUBSCRIBERS_PER_PRINCIPAL} live streams per account on one holding. Close another tab or device.` },
      { status: 429, headers: { 'Cache-Control': 'private, no-store' } },
    )
  }

  const encoder = new TextEncoder()
  let timer: ReturnType<typeof setInterval> | null = null
  let crossWorkerPollTimer: ReturnType<typeof setInterval> | null = null
  let maxDurationTimer: ReturnType<typeof setTimeout> | null = null
  let sub: Subscriber | null = null
  let onAbort: (() => void) | null = null
  let closed = false

  const cleanup = (): void => {
    if (timer) {
      clearInterval(timer)
      timer = null
    }
    if (crossWorkerPollTimer) {
      clearInterval(crossWorkerPollTimer)
      crossWorkerPollTimer = null
    }
    if (maxDurationTimer) {
      clearTimeout(maxDurationTimer)
      maxDurationTimer = null
    }
    if (options.signal && onAbort) {
      try {
        options.signal.removeEventListener('abort', onAbort)
      }
      catch {
        // The stream is ending either way.
      }
      onAbort = null
    }
    if (sub) {
      const set = subscribers.get(farmId)
      if (set) {
        set.delete(sub)
        if (set.size === 0)
          subscribers.delete(farmId)
      }
      sub = null
    }
  }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (chunk: string): void => {
        if (closed)
          throw new Error('SSE stream closed')
        controller.enqueue(encoder.encode(chunk))
      }
      const close = (): void => {
        if (closed)
          return
        closed = true
        cleanup()
        try {
          controller.close()
        }
        catch {
          // Already closed by the reader.
        }
      }

      if (options.signal?.aborted) {
        close()
        return
      }

      const initialBuffer = readPersistedBuffer(farmId)
      const latestExistingId = initialBuffer.length > 0 ? initialBuffer[initialBuffer.length - 1]!.id : undefined
      sub = {
        id: `sub-${Date.now()}-${randomBytes(6).toString('hex')}`,
        farmId,
        userId: options.userId,
        tokenId: options.tokenId,
        apiKeyId: options.apiKeyId,
        sessionHash: options.sessionHash,
        viewOf: options.viewOf ?? (event => event),
        lastDeliveredId: options.lastEventId || latestExistingId,
        send,
        close,
      }
      let set = subscribers.get(farmId)
      if (!set) {
        set = new Set<Subscriber>()
        subscribers.set(farmId, set)
      }
      set.add(sub)

      try {
        send(`retry: 5000\n: connected holding=${farmId}\n\n`)
        if (options.lastEventId) {
          for (const missed of recentHoldingEvents(farmId, options.lastEventId)) {
            sendTo(sub, missed)
            sub.lastDeliveredId = missed.id
          }
        }
      }
      catch {
        close()
        return
      }

      timer = setInterval(() => {
        try {
          send(`: keep-alive ${new Date().toISOString()}\n\n`)
        }
        catch {
          close()
        }
      }, HEARTBEAT_MS)

      // Poll SQLite ring buffer for events published by separate queue/scheduler worker processes.
      crossWorkerPollTimer = setInterval(() => {
        if (!sub || closed)
          return
        try {
          deliverPending(sub, readPersistedBuffer(farmId))
        }
        catch {
          close()
        }
      }, 2_000)

      const maxDurationMs = typeof options.maxDurationMs === 'number' && Number.isFinite(options.maxDurationMs) && options.maxDurationMs > 0
        ? options.maxDurationMs
        : DEFAULT_MAX_STREAM_DURATION_MS
      maxDurationTimer = setTimeout(() => {
        try {
          send(': reconnect-required\n\n')
        }
        catch {
          // The reader has gone; the stream is closed below.
        }
        close()
      }, maxDurationMs)

      if (options.signal) {
        onAbort = close
        options.signal.addEventListener('abort', onAbort, { once: true })
      }
    },
    cancel() {
      closed = true
      cleanup()
    },
  })

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'private, no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  })
}
