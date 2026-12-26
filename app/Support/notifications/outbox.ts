import { randomUUID } from 'node:crypto'
import { opsKvDeleteKeys, opsKvGet, opsKvList, opsKvSet, opsKvTransaction } from '../sqlite-kv'

/**
 * The persistent outbox every alert leaves through.
 *
 * A delivery is written down before it is attempted, so an outage or a restart
 * loses nothing: it waits with its backoff until something accepts it or its
 * attempts run out. Its id says what it is about (`incident.created:42:wh_1`),
 * and an id that is waiting or already settled is not queued again, so a job
 * that raises the same alert on every run sends it once.
 *
 * A worker leases a delivery while it attempts it. One that dies in the
 * attempt loses the lease and the delivery is tried again: for an alarm, a
 * rare second copy beats one that never arrived.
 */

export type DeliveryChannel = 'webhook' | 'control_room' | 'email' | 'push'

export interface OutboxDelivery {
  farmId: number
  /** What the delivery is about and where it goes; unique within the holding. */
  id: string
  channel: DeliveryChannel
  /** The webhook's id, or whose address an email goes to (`owner`, `deputy`). */
  target: string
  event: string
  payload: Record<string, unknown>
  /** Not listed on the console: a coercion alarm must not show on site. */
  concealed?: boolean
  createdAt: string
  attempts: number
  nextAttemptAtMs: number
  lease: { token: string, untilMs: number } | null
}

export interface DeliveryOutcome {
  id: string
  channel: DeliveryChannel
  accepted: boolean
  attempts: number
  settledAt: string
  /** Left out on purpose, such as mail the recipient turned off. */
  skipped?: boolean
  error?: string
}

const NS_OUTBOX = 'alerts:outbox'
const NS_OUTCOMES = 'alerts:outcomes'
/** Longer than any alert can be raised again for the same cause. */
const OUTCOME_TTL_SECONDS = 30 * 86_400
const LEASE_MS = 2 * 60_000

/** The wait after each failed attempt: ten attempts over about nine hours. */
export const DELIVERY_BACKOFF_SECONDS: readonly number[] = [30, 60, 120, 300, 900, 1_800, 3_600, 7_200, 18_000]

const keyOf = (farmId: number, id: string) => `${farmId}:${id}`

/** Write a delivery down. False when the same one is waiting or was already settled. */
export function enqueueDelivery(
  delivery: Pick<OutboxDelivery, 'farmId' | 'id' | 'channel' | 'target' | 'event' | 'payload' | 'concealed'>,
  options: { now?: Date, notBefore?: Date | null } = {},
): boolean {
  const nowMs = (options.now ?? new Date()).getTime()
  const key = keyOf(delivery.farmId, delivery.id)
  return opsKvTransaction(() => {
    if (opsKvGet(NS_OUTBOX, key, nowMs) || opsKvGet(NS_OUTCOMES, key, nowMs))
      return false
    opsKvSet<OutboxDelivery>(NS_OUTBOX, key, {
      ...delivery,
      createdAt: new Date(nowMs).toISOString(),
      attempts: 0,
      nextAttemptAtMs: Math.max(nowMs, options.notBefore?.getTime() ?? 0),
      lease: null,
    }, null, nowMs)
    return true
  })
}

/** Deliveries still waiting, for one holding or all of them, oldest first. */
export function waitingDeliveries(farmId?: number): OutboxDelivery[] {
  const rows = farmId === undefined
    ? opsKvList<OutboxDelivery>(NS_OUTBOX)
    : opsKvList<OutboxDelivery>(NS_OUTBOX, undefined, false, `${farmId}:`)
  return rows.map(row => row.value).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

/** Lease a delivery that is due, or null when it is not, is gone, or another worker has it. */
function leaseDelivery(farmId: number, id: string, nowMs: number): OutboxDelivery | null {
  const key = keyOf(farmId, id)
  return opsKvTransaction(() => {
    const current = opsKvGet<OutboxDelivery>(NS_OUTBOX, key, nowMs)
    if (!current || current.nextAttemptAtMs > nowMs || (current.lease && current.lease.untilMs > nowMs))
      return null
    const leased = { ...current, lease: { token: randomUUID(), untilMs: nowMs + LEASE_MS } }
    opsKvSet(NS_OUTBOX, key, leased, null, nowMs)
    return leased
  })
}

/** What one attempt came to. `final` gives up at once: trying again cannot help. */
export interface AttemptResult {
  accepted: boolean
  error?: string
  final?: boolean
  /** Not sent because the recipient does not want it. Settled, and not counted as delivered. */
  skipped?: boolean
  /** Not sent yet: it waits until then, and the wait does not use up an attempt. */
  postponeUntil?: Date
}

/**
 * Record an attempt on a leased delivery: settled when it was accepted or
 * given up, otherwise put back with its next attempt time, which is returned.
 */
function settleAttempt(delivery: OutboxDelivery, result: AttemptResult, nowMs: number): { nextRetrySeconds: number | null } {
  const key = keyOf(delivery.farmId, delivery.id)
  return opsKvTransaction(() => {
    const current = opsKvGet<OutboxDelivery>(NS_OUTBOX, key, nowMs)
    // Deleted meanwhile (the incident was purged, the holding erased), or
    // taken over by another worker after this lease ran out.
    if (!current || current.lease?.token !== delivery.lease?.token)
      return { nextRetrySeconds: null }
    if (result.postponeUntil && result.postponeUntil.getTime() > nowMs) {
      opsKvSet<OutboxDelivery>(NS_OUTBOX, key, { ...current, nextAttemptAtMs: result.postponeUntil.getTime(), lease: null }, null, nowMs)
      return { nextRetrySeconds: Math.ceil((result.postponeUntil.getTime() - nowMs) / 1000) }
    }
    const attempts = current.attempts + 1
    const wait = result.accepted || result.final || result.skipped ? undefined : DELIVERY_BACKOFF_SECONDS[attempts - 1]
    if (wait !== undefined) {
      opsKvSet<OutboxDelivery>(NS_OUTBOX, key, { ...current, attempts, nextAttemptAtMs: nowMs + wait * 1000, lease: null }, null, nowMs)
      return { nextRetrySeconds: wait }
    }
    opsKvDeleteKeys(NS_OUTBOX, [key])
    // The outcome keeps no payload: only that this delivery was settled, and how.
    opsKvSet<DeliveryOutcome>(NS_OUTCOMES, key, {
      id: delivery.id,
      channel: delivery.channel,
      accepted: result.accepted,
      attempts,
      settledAt: new Date(nowMs).toISOString(),
      ...(result.skipped ? { skipped: true } : {}),
      ...(result.error && !result.accepted ? { error: result.error.slice(0, 200) } : {}),
    }, OUTCOME_TTL_SECONDS, nowMs)
    return { nextRetrySeconds: null }
  })
}

/** Attempt one delivery now if it is due, and record what came of it. Null when it was not attempted. */
export async function attemptDelivery(
  farmId: number,
  id: string,
  send: (delivery: OutboxDelivery) => Promise<AttemptResult>,
  /** Set by tests. Left out, the lease and the outcome each read the clock: a run may take minutes. */
  now?: Date,
): Promise<{ delivery: OutboxDelivery, result: AttemptResult, nextRetrySeconds: number | null } | null> {
  const delivery = leaseDelivery(farmId, id, (now ?? new Date()).getTime())
  if (!delivery)
    return null
  let result: AttemptResult
  try {
    result = await send(delivery)
  }
  catch (error) {
    result = { accepted: false, error: error instanceof Error ? error.message : String(error) }
  }
  return { delivery, result, ...settleAttempt(delivery, result, (now ?? new Date()).getTime()) }
}

/** Settled deliveries whose id starts with `idPrefix`. */
export function deliveryOutcomes(farmId: number, idPrefix: string): DeliveryOutcome[] {
  return opsKvList<DeliveryOutcome>(NS_OUTCOMES, undefined, false, keyOf(farmId, idPrefix)).map(row => row.value)
}

/** Drop waiting deliveries, so nothing they carry is sent or kept any longer. */
export function dropDeliveries(farmId: number, matches: (delivery: OutboxDelivery) => boolean): number {
  return opsKvDeleteKeys(NS_OUTBOX, waitingDeliveries(farmId).filter(matches).map(item => keyOf(farmId, item.id)))
}
