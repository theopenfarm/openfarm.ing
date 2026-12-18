import { randomBytes } from 'node:crypto'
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
  send: (chunk: string) => void
  close: () => void
}

const MAX_BUFFER_PER_FARM = 50
const MAX_SUBSCRIBERS_PER_FARM = 25
const HEARTBEAT_MS = 25_000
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
  const safeEvent = message.event.replace(/[\r\n]/g, '')
  return `id: ${message.id}\nevent: ${safeEvent}\ndata: ${JSON.stringify(message.data)}\n\n`
}

export function publishHoldingEvent(
  farmId: number,
  event: string,
  data: Record<string, unknown>,
): HoldingStreamEvent {
  sequence += 1
  const entry: HoldingStreamEvent = {
    id: `${Date.now()}-${sequence}`,
    farmId,
    event,
    data,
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
        subs.delete(sub)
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

export function createHoldingSseResponse(
  farmId: number,
  options: { lastEventId?: string | null, signal?: AbortSignal } = {},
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
  let sub: Subscriber | null = null

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const cleanup = (): void => {
        if (timer) {
          clearInterval(timer)
          timer = null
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
      const send = (chunk: string): void => {
        controller.enqueue(encoder.encode(chunk))
      }
      const close = (): void => {
        cleanup()
        try {
          controller.close()
        }
        catch {}
      }

      sub = { id: `sub-${Date.now()}-${randomBytes(6).toString('hex')}`, farmId, send, close }
      let set = subscribers.get(farmId)
      if (!set) {
        set = new Set<Subscriber>()
        subscribers.set(farmId, set)
      }
      set.add(sub)

      send(`retry: 5000\n: connected holding=${farmId}\n\n`)
      if (options.lastEventId) {
        for (const missed of recentHoldingEvents(farmId, options.lastEventId))
          send(formatHoldingSseFrame(missed))
      }

      timer = setInterval(() => {
        try {
          send(`: keep-alive ${new Date().toISOString()}\n\n`)
        }
        catch {
          cleanup()
        }
      }, HEARTBEAT_MS)

      if (options.signal)
        options.signal.addEventListener('abort', close, { once: true })
    },
    cancel() {
      if (timer) {
        clearInterval(timer)
        timer = null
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
