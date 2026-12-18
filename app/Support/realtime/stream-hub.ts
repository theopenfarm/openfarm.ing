import { randomBytes } from 'node:crypto'
import { scrubSecretsFromObject } from '../security/secret-scrubber'
import { opsKvDelete, opsKvGet, opsKvSet } from '../sqlite-kv'

/**
 * Holding-scoped Server-Sent Events (SSE) live operations hub.
 *
 * Fans out security alerts, mode switches, Emergency Fleet Halts, herding
 * transitions, and flight completions over standard HTTPS with SQLite-backed
 * `Last-Event-ID` reconnect replay (surviving restarts) and per-holding subscriber caps.
 */

export interface HoldingStreamEvent {
  id: string
  farmId: number
  event: string
  data: Record<string, unknown>
  timestamp: string
}

interface Subscriber {
  id: string
  farmId: number
  userId?: number
  tokenId?: number
  send: (chunk: string) => void
  close: () => void
}

const MAX_BUFFER_PER_FARM = 50
const MAX_SUBSCRIBERS_PER_FARM = 25
const HEARTBEAT_MS = 25_000
const DEFAULT_MAX_STREAM_DURATION_MS = 15 * 60_000
const SSE_RING_NS = 'holding_sse_ring'
export const HOLDING_SSE_RING_NS = SSE_RING_NS
const SSE_RING_TTL_SECONDS = 86_400

const subscribers = new Map<number, Set<Subscriber>>()
let sequence = 0

function readPersistedBuffer(farmId: number): HoldingStreamEvent[] {
  return opsKvGet<HoldingStreamEvent[]>(SSE_RING_NS, String(farmId)) ?? []
}

function writePersistedBuffer(farmId: number, events: HoldingStreamEvent[]): void {
  opsKvSet(SSE_RING_NS, String(farmId), events, SSE_RING_TTL_SECONDS)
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
  sequence += 1
  const safeData = scrubSecretsFromObject(data)
  const entry: HoldingStreamEvent = {
    id: `${Date.now()}-${sequence}`,
    farmId,
    event,
    data: safeData,
    timestamp: new Date().toISOString(),
  }

  const list = readPersistedBuffer(farmId)
  list.push(entry)
  if (list.length > MAX_BUFFER_PER_FARM)
    list.splice(0, list.length - MAX_BUFFER_PER_FARM)
  writePersistedBuffer(farmId, list)

  const frame = formatHoldingSseFrame(entry)
  const subs = subscribers.get(farmId)
  if (subs) {
    for (const sub of [...subs]) {
      try {
        sub.send(frame)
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
  const idx = list.findIndex(item => item.id === afterEventId)
  return idx === -1 ? [...list] : list.slice(idx + 1)
}

export function clearHoldingEvents(farmId: number): void {
  opsKvDelete(SSE_RING_NS, String(farmId))
}

export function holdingSseSubscriberCount(farmId?: number): number {
  if (farmId !== undefined)
    return subscribers.get(farmId)?.size ?? 0
  let total = 0
  for (const set of subscribers.values())
    total += set.size
  return total
}

export function closeHoldingStreamsForUser(userId: number, options: { exceptTokenId?: number } = {}): number {
  let closed = 0
  for (const set of [...subscribers.values()]) {
    for (const sub of [...set]) {
      if (sub.userId === userId && (options.exceptTokenId === undefined || sub.tokenId !== options.exceptTokenId)) {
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

  const encoder = new TextEncoder()
  let timer: ReturnType<typeof setInterval> | null = null
  let maxDurationTimer: ReturnType<typeof setTimeout> | null = null
  let sub: Subscriber | null = null
  let onAbort: (() => void) | null = null
  let closed = false

  const cleanup = (): void => {
    if (timer) {
      clearInterval(timer)
      timer = null
    }
    if (maxDurationTimer) {
      clearTimeout(maxDurationTimer)
      maxDurationTimer = null
    }
    if (options.signal && onAbort) {
      try {
        options.signal.removeEventListener('abort', onAbort)
      }
      catch {}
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
        catch {}
      }

      if (options.signal?.aborted) {
        close()
        return
      }

      sub = {
        id: `sub-${Date.now()}-${randomBytes(6).toString('hex')}`,
        farmId,
        userId: options.userId,
        tokenId: options.tokenId,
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
          for (const missed of recentHoldingEvents(farmId, options.lastEventId))
            send(formatHoldingSseFrame(missed))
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

      const maxDurationMs = typeof options.maxDurationMs === 'number' && Number.isFinite(options.maxDurationMs) && options.maxDurationMs > 0
        ? options.maxDurationMs
        : DEFAULT_MAX_STREAM_DURATION_MS
      maxDurationTimer = setTimeout(() => {
        try {
          send(': reconnect-required\n\n')
        }
        catch {}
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
