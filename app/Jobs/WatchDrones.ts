import type { DroneHold } from '../Support/drone/dispatch'
import { timeLimit } from '../Support/job-time-limit'
import type { UpkeepNotice } from '../Support/notifications/upkeep'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { HOLDS_NEEDING_A_PERSON } from '../Support/drone/dispatch'
import { liveHoldings } from '../Support/holdings'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import { recordScheduledJobFailure } from '../Support/notifications/job-failure'
import { tellOwnerOnce } from '../Support/notifications/upkeep'

const DAY_MS = 86_400_000
/** Papers are renewed by post and phone, so two weeks ahead. */
const PAPERS_NOTICE_MS = 14 * DAY_MS

/**
 * Look after connected drones, so nobody has to keep the page open.
 *
 * A drone not heard from for a day counts as offline. A flight handed out a
 * day ago without a result is closed as failed, so the calendar books it
 * again. The owner gets one email when a drone went quiet, when its papers
 * run out soon, or when it waits for something only a person can do.
 */
export async function watchDrones(now = new Date()): Promise<{ drones: number, closed: number, emails: number, failed: number }> {
  const dayAgo = new Date(now.getTime() - DAY_MS).toISOString()
  const drones = await db.selectFrom('drones').selectAll().where('device_key_hash', 'is not', null).orderBy('id', 'asc').execute()
  const notices = new Map<number, UpkeepNotice[]>()
  let closed = 0
  for (const drone of drones) {
    const [id, farmId, name] = [Number(drone.id), Number(drone.farm_id), String(drone.callsign)]
    const found = notices.get(farmId) ?? []
    notices.set(farmId, found)
    const seen = String(drone.last_seen_at ?? drone.created_at)
    const silent = seen < dayAgo
    if (silent && drone.status !== 'offline')
      await db.updateTable('drones').set({ status: 'offline', updated_at: now.toISOString() }).where('id', '=', id).where('last_seen_at', '=', seen).execute()
    const stuck = await db.updateTable('missions')
      .set({ status: 'failed', cancellation_reason: silent ? 'drone_silent' : 'no_result', updated_at: now.toISOString() })
      .where('drone_id', '=', id).where('status', '=', 'flying').where('purpose', '!=', 'automated-herding').where('updated_at', '<', dayAgo)
      .returning(['id']).execute()
    closed += stuck.length

    if (silent) {
      found.push({ keys: [`silent:${id}:${seen}`], item: { code: 'drone_silent', drone: name, since: seen } })
      continue
    }
    for (const until of [drone.insurance_expires_at, drone.flight_permit_expires_at]) {
      const left = until ? Date.parse(until) - now.getTime() : Number.NaN
      if (until && left > 0 && left <= PAPERS_NOTICE_MS)
        found.push({ keys: [`papers:${id}:${until}`], item: { code: 'drone_papers', drone: name, until } })
    }
    // Whoever connected it today is looking at the page that says so.
    const hold = (drone.hold_reason || null) as DroneHold | null
    if (hold && HOLDS_NEEDING_A_PERSON.has(hold) && String(drone.created_at) < dayAgo)
      found.push({ keys: [`held:${id}:${hold}`], item: { code: 'drone_held', drone: name, hold } })
  }

  // A flight handed to a drone that was then taken off the holding has nobody left to report it.
  const unlinked = await db.selectFrom('missions').innerJoin('drones', 'drones.id', '=', 'missions.drone_id').select(['missions.id as id'])
    .where('missions.status', '=', 'flying').where('missions.purpose', '!=', 'automated-herding').where('missions.updated_at', '<', dayAgo)
    .where('drones.device_key_hash', 'is', null).execute() as { id: number }[]
  if (unlinked.length > 0) {
    await db.updateTable('missions').set({ status: 'failed', cancellation_reason: 'drone_disconnected', updated_at: now.toISOString() })
      .where('id', 'in', unlinked.map(row => Number(row.id))).where('status', '=', 'flying').execute()
    closed += unlinked.length
  }

  const owned = new Set((await liveHoldings()).filter(holding => holding.userId !== null).map(holding => holding.id))
  let emails = 0
  let failed = 0
  for (const [farmId, found] of notices) {
    if (!owned.has(farmId))
      continue
    try {
      emails += tellOwnerOnce(farmId, 'drones', found, now) ? 1 : 0
    }
    catch (error) {
      failed++
      log.error(`[drones] the owner of farm ${farmId} could not be told: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return { drones: drones.length, closed, emails, failed }
}

export default new Job({
  name: 'WatchDrones',
  description: 'Close flights without a result and tell owners when a drone needs them',
  queue: 'default',
  tries: 2,
  backoff: 30,
  middleware: [timeLimit(25)],

  async handle() {
    try {
      const run = await watchDrones()
      recordScheduledJobHeartbeat('WatchDrones', run.failed > 0 ? 'failed' : 'ok', `${run.drones} drone(s), ${run.closed} flight(s) closed, ${run.emails} email(s) queued, ${run.failed} failed`)
      return run
    }
    catch (error) {
      recordScheduledJobFailure('WatchDrones', 'drones', error)
      throw error
    }
  },
})
