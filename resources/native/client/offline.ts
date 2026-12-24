/** Changes made without a connection: kept in order, sent when there is one, and reported when refused. */

import { activeProfile, FarmProfile, loadProfiles, normalizeFarmUrl, profileFarmBody } from './profiles'
import { farmFetch, HttpRejectionError, sendThroughConflict } from './session'
import { readCraftStorage, writeCraftStorage } from '../desktop-sync'

const OFFLINE_QUEUE_KEY_PREFIX = 'openfarm.native.offlineQueue.v2'

export interface QueuedOfflineMutation {
  idempotencyKey: string
  path: string
  body: Record<string, unknown>
  queuedAt: string
  profileScope?: string
}

/** One queue per sign-in and server. Each action carries the holding it is for in its body. */
export function offlineQueueScope(profile?: FarmProfile | null): string {
  const resolved = profile ?? activeProfile()
  return `${resolved.id}@${normalizeFarmUrl(resolved.url).toLowerCase()}`
}

function offlineQueueKey(profile?: FarmProfile | null): string {
  return `${OFFLINE_QUEUE_KEY_PREFIX}:${offlineQueueScope(profile)}`
}

function readOfflineQueue(profile?: FarmProfile | null): QueuedOfflineMutation[] {
  try {
    const parsed = JSON.parse(readCraftStorage(offlineQueueKey(profile)) || '[]')
    return Array.isArray(parsed) ? parsed as QueuedOfflineMutation[] : []
  }
  catch {
    return []
  }
}

function writeOfflineQueue(items: QueuedOfflineMutation[], profile?: FarmProfile | null): void {
  writeCraftStorage(offlineQueueKey(profile), JSON.stringify(items))
}

export function pendingOfflineMutationCount(profile?: FarmProfile | null): number {
  return readOfflineQueue(profile).length
}

/** Queue an action to send later. Throws when this device could not store it. */
export function enqueueOfflineMutation(
  path: string,
  body: Record<string, unknown>,
  profile?: FarmProfile | null,
): QueuedOfflineMutation {
  const queue = readOfflineQueue(profile)
  const waiting = queue.find(item => item.path === path && JSON.stringify(item.body) === JSON.stringify(body))
  if (waiting)
    return waiting
  const item: QueuedOfflineMutation = {
    idempotencyKey: `of-q-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    path,
    body,
    queuedAt: new Date().toISOString(),
    profileScope: offlineQueueScope(profile),
  }
  writeOfflineQueue([...queue, item], profile)
  if (!readOfflineQueue(profile).some(saved => saved.idempotencyKey === item.idempotencyKey))
    throw new Error('This device could not save the action.')
  return item
}

/** Whether sending the same request again later can still succeed. */
function isWorthRetrying(status: number): boolean {
  return status >= 500 || status === 408 || status === 429
}

/**
 * After an abort that did not go through: queue it when a retry can help, and
 * say plainly that nothing has been stopped yet.
 */
export function queueHerdingAbort(profile: FarmProfile, moveId: number, err: unknown): string {
  if (err instanceof HttpRejectionError && !isWorthRetrying(err.status))
    return `Move #${moveId} was not aborted. ${err.message}`
  const stopByHand = 'The flight has NOT been stopped from here. Stop it with the controller or the emergency stop.'
  try {
    enqueueOfflineMutation(`/api/herding/${moveId}/abort`, profileFarmBody(profile), profile)
  }
  catch {
    const lost = `The server did not confirm the abort of move #${moveId}, and this device could not save it to retry. ${stopByHand}`
    tellFarmer('Abort not confirmed', lost)
    return lost
  }
  const waiting = `The server did not confirm the abort of move #${moveId}. ${stopByHand} This app keeps retrying while it is open.`
  tellFarmer('Abort not confirmed', waiting)
  return waiting
}

function describeMutation(item: QueuedOfflineMutation): string {
  const abort = /^\/api\/herding\/(\d+)\/abort$/.exec(item.path)
  return abort ? `The queued abort of move #${abort[1]}` : `The queued action ${item.path}`
}

/** Show a message over whichever screen is open. */
function tellFarmer(title: string, message: string): void {
  try {
    void (globalThis as Record<string, any>).craft?.dialog?.alert?.({ title, message })?.catch?.(() => {})
  }
  catch {}
}

const refusalsTold = new Set<string>()

export interface OfflineFlushSummary {
  flushed: number
  dropped: number
  remaining: number
  errors: string[]
}

const offlineFlushLocks = new Map<string, Promise<OfflineFlushSummary>>()

export async function flushOfflineMutations(profile: FarmProfile): Promise<OfflineFlushSummary> {
  const expectedScope = offlineQueueScope(profile)
  const existingLock = offlineFlushLocks.get(expectedScope)
  if (existingLock)
    return await existingLock

  const run = (async (): Promise<OfflineFlushSummary> => {
    const queue = readOfflineQueue(profile)
    if (queue.length === 0)
      return { flushed: 0, dropped: 0, remaining: 0, errors: [] }

    const remaining: QueuedOfflineMutation[] = []
    const processedKeys = new Set(queue.map(q => q.idempotencyKey))
    const errors: string[] = []
    const outcomes: string[] = []
    let flushed = 0
    let dropped = 0

    for (const item of queue) {
      // Defense-in-depth: never replay a mutation queued under a different holding/server profile.
      if (item.profileScope && item.profileScope !== expectedScope) {
        remaining.push(item)
        continue
      }
      try {
        // The server keeps a refusal for an hour under its key, so another try needs another key.
        const res = await sendThroughConflict(attempt => farmFetch(profile, item.path, {
          method: 'POST',
          headers: { 'Idempotency-Key': attempt === 0 ? item.idempotencyKey : `${item.idempotencyKey}-${attempt}` },
          body: item.body,
        }))
        if (res.ok) {
          flushed += 1
          outcomes.push(`${describeMutation(item)} has now reached the server.`)
        }
        else if (res.status === 401 || res.status === 403) {
          remaining.push(item)
          errors.push(`${item.path}: deferred (HTTP ${res.status})`)
          if (!refusalsTold.has(item.idempotencyKey)) {
            refusalsTold.add(item.idempotencyKey)
            outcomes.push(`${describeMutation(item)} is still waiting: the server refused this sign-in. Sign in again to send it.`)
          }
        }
        else if (isWorthRetrying(res.status)) {
          remaining.push(item)
          errors.push(`${item.path}: deferred (HTTP ${res.status})`)
        }
        else {
          // The server will not accept it (404, 422, or 409 again and again), so stop retrying and say so.
          const reply = await res.json().catch(() => null) as { message?: string } | null
          dropped += 1
          errors.push(`${item.path}: rejected (HTTP ${res.status})`)
          outcomes.push(`${describeMutation(item)} was not accepted: ${(reply?.message || `HTTP ${res.status}`).replace(/\.$/, '')}. Check the flight now.`)
        }
      }
      catch (err) {
        remaining.push(item)
        errors.push(`${item.path}: ${err instanceof Error ? err.message : 'network error'}`)
      }
    }

    // Merge any items enqueued concurrently while this flush was in flight.
    const latestQueue = readOfflineQueue(profile)
    const concurrentAdditions = latestQueue.filter(item => !processedKeys.has(item.idempotencyKey))
    const merged = [...remaining, ...concurrentAdditions]
    writeOfflineQueue(merged, profile)
    if (outcomes.length > 0)
      tellFarmer('Queued actions', outcomes.join(' '))
    return { flushed, dropped, remaining: merged.length, errors }
  })()

  offlineFlushLocks.set(expectedScope, run)
  try {
    return await run
  }
  finally {
    offlineFlushLocks.delete(expectedScope)
  }
}

const OFFLINE_RETRY_MS = 15_000

/**
 * Keep sending queued actions while the app is open: on a timer and as soon as
 * the network returns, for every saved holding and not only the open one.
 * `onSettled` runs when an action was delivered or refused. Returns the stop.
 */
export function startOfflineRetry(onSettled: () => void = () => {}): () => void {
  const retry = async (): Promise<void> => {
    for (const profile of loadProfiles().profiles) {
      if (pendingOfflineMutationCount(profile) === 0)
        continue
      const { flushed, dropped } = await flushOfflineMutations(profile)
      if (flushed + dropped > 0)
        onSettled()
    }
  }
  const timer = setInterval(() => void retry(), OFFLINE_RETRY_MS)
  const network = (globalThis as Record<string, any>).craft?.network
  const stopNetwork = network?.onChange?.((status: { isConnected?: boolean }) => {
    if (status?.isConnected)
      void retry()
  })
  void retry()
  return () => {
    clearInterval(timer)
    if (typeof stopNetwork === 'function')
      stopNetwork()
  }
}
