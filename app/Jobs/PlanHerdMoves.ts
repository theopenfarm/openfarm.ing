import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { Every } from '@stacksjs/types'
import Farm from '../Models/Farm'
import FarmCapability from '../Models/FarmCapability'
import Field from '../Models/Field'
import Herd from '../Models/Herd'
import HerdMove from '../Models/HerdMove'
import SecurityIncident from '../Models/SecurityIncident'
import { checkFieldEntryClearance } from '../Support/agronomy/phi-rei-lockout'
import { expireStaleMoves, parseGates, planMove } from '../Support/herding/moves'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import { isHoldingFeatureEnabled } from '../Support/security/feature-killswitch'

/**
 * Propose the rotation moves each grazing holding is due, overnight.
 *
 * The counterpart to `ScheduleCapabilityFlights`, and shaped the same way: a
 * capability is a standing instruction, and this is what turns it into work.
 * The difference is what the work does. A scouting flight looks at a field; a
 * herding move drives somebody's animals across one.
 *
 * So this job is deliberately the least powerful thing in the feature. Four
 * limits, and every one of them is there because of what could otherwise
 * happen while nobody is watching:
 *
 *  - **It only ever writes `planned`.** It cannot authorise, and no code path
 *    from here reaches `flying`. A drone cannot be put over livestock by a
 *    cron entry; a person has to say yes, in the morning, looking at the
 *    corridor. That is the whole shape of the capability.
 *  - **It skips `requested` capabilities.** Herding needs a licence check and
 *    a route survey before a first flight, so a proposal would be a promise
 *    the schedule cannot keep.
 *  - **One live proposal per mob.** `planMove` refuses a second, so a job that
 *    runs twice does not fill somebody's morning with duplicates.
 *  - **It proposes nothing it cannot route.** A mob with no destination block
 *    free, or none recorded on a block at all, is skipped rather than guessed
 *    at.
 *
 * It also lapses yesterday's unanswered authorisations on the way past, so a
 * farmer never opens the console to a move still described as authorised from
 * a window that closed overnight.
 */
export default new Job({
  name: 'PlanHerdMoves',
  description: 'Propose the herding moves each holding’s rotation is due',
  queue: 'default',
  tries: 3,
  backoff: 30,
  rate: Every.Day,

  async handle() {
    try {
      const active = await FarmCapability
        .where('feature_slug', 'automated-herding')
        .where('status', 'active')
        .get() as any[]

      if (active.length === 0) {
        recordScheduledJobHeartbeat('PlanHerdMoves', 'ok', '0 active capabilities')
        return
      }

      const candidateFarmIds = [...new Set(active.map(c => Number(c.farm_id)).filter(id => Number.isSafeInteger(id) && id > 0))]
      if (candidateFarmIds.length === 0) {
        recordScheduledJobHeartbeat('PlanHerdMoves', 'ok', '0 candidate holdings')
        return
      }

      const liveFarms: any[] = []
      for (let i = 0; i < candidateFarmIds.length; i += 500) {
        const chunk = candidateFarmIds.slice(i, i + 500)
        liveFarms.push(...(await Farm.whereIn('id', chunk).get() as any[]))
      }
      const activeFarmIds = new Set<number>(
        liveFarms.filter(f => f?.id && !f?.deleted_at).map(f => Number(f.id)),
      )
      if (activeFarmIds.size === 0) {
        recordScheduledJobHeartbeat('PlanHerdMoves', 'ok', '0 live holdings')
        return
      }

      let planned = 0
      let expired = 0
      let farmFailures = 0
      const expiredFarms = new Set<number>()

      for (const capability of active) {
        const farmId = Number(capability.farm_id)
        if (!farmId || !activeFarmIds.has(farmId))
          continue
        if (!isHoldingFeatureEnabled('autonomous_herding', farmId).enabled)
          continue

        try {
          if (!expiredFarms.has(farmId)) {
            expired += await expireStaleMoves(farmId)
            expiredFarms.add(farmId)
          }

          const scopeFieldId = Number(capability.field_id ?? 0)
          const allHerds = await Herd
            .where('farm_id', farmId)
            .whereIn('status', ['grazing', 'moving'])
            .get() as any[]

          const herds = allHerds.filter(herd =>
            String(herd.status) === 'grazing'
            && (!scopeFieldId || Number(herd.field_id) === scopeFieldId),
          )

          if (herds.length === 0)
            continue

          const fields = await Field
            .where('farm_id', farmId)
            .where('status', 'active')
            .get() as any[]

          const activeMoves = await HerdMove
            .where('farm_id', farmId)
            .whereIn('status', ['planned', 'authorised', 'flying'])
            .get() as any[]

          // Exclude any block currently carrying an unresolved predator, fence,
          // gate, rustling, or fire security incident from being chosen as a destination,
          // and prioritize moving mobs AWAY from threatened blocks. Fail closed on DB error.
          const openThreats = await SecurityIncident
            .where('farm_id', farmId)
            .whereIn('status', ['open', 'verifying', 'escalated'])
            .whereIn('threat_kind', ['predator', 'fence_fault', 'theft_livestock', 'fire_hotspot', 'gate_stuck_open'])
            .get() as any[]
          const threatenedFieldIds = new Set<number>(
            openThreats.map(t => Number(t.field_id)).filter(id => Number.isSafeInteger(id) && id > 0),
          )

          /*
           * A block is available if no other mob is standing on it, moving off/on
           * it, or already has an active move targeting it.
           */
          const occupied = new Set<number>()
          for (const herd of allHerds) {
            const id = Number(herd.field_id)
            if (id > 0)
              occupied.add(id)
          }
          for (const move of activeMoves) {
            const toId = Number(move.to_field_id)
            if (toId > 0)
              occupied.add(toId)
          }

          const fieldsById = new Map(fields.map(field => [Number(field.id), field]))

          const herdsById = new Map(allHerds.map(h => [Number(h.id), h]))
          const herdsByField = new Map<number, any[]>()
          for (const h of allHerds) {
            const fid = Number(h.field_id)
            if (fid > 0)
              herdsByField.set(fid, [...(herdsByField.get(fid) ?? []), h])
          }
          // Seed planned/in-flight move destinations into herdsByField so rival breeding males
          // cannot be planned into adjacent blocks across a shared gate.
          for (const move of activeMoves) {
            const toId = Number(move.to_field_id)
            const moving = herdsById.get(Number(move.herd_id))
            if (toId > 0 && moving)
              herdsByField.set(toId, [...(herdsByField.get(toId) ?? []), moving])
          }

          const bordersRivalMale = (candidateField: any, movingHerd: any): boolean => {
            if (!movingHerd?.has_breeding_male)
              return false
            const neighbourIds = parseGates(candidateField?.gates).map(g => g.toFieldId)
            for (const nid of neighbourIds) {
              if (nid === Number(movingHerd.field_id))
                continue
              const neighbours = herdsByField.get(nid) ?? []
              if (neighbours.some(n => Number(n.id) !== Number(movingHerd.id) && Boolean(n.has_breeding_male) && String(n.species) === String(movingHerd.species)))
                return true
            }
            return false
          }

          // Batched single-query fetch for all herd move histories on this farm (avoids 2*N concurrent SQLite burst).
          const herdIds = herds.map(h => Number(h.id)).filter(id => Number.isSafeInteger(id) && id > 0)
          const latestFinishedByHerd = new Map<number, any>()
          const latestCompleteByHerd = new Map<number, any>()
          if (herdIds.length > 0) {
            const farmHistory = await HerdMove
              .where('farm_id', farmId)
              .whereIn('herd_id', herdIds)
              .whereIn('status', ['aborted', 'complete'])
              .orderByDesc('id')
              .get() as any[]
            for (const row of farmHistory) {
              const hid = Number(row.herd_id)
              if (!latestFinishedByHerd.has(hid))
                latestFinishedByHerd.set(hid, row)
              if (row.status === 'complete' && !latestCompleteByHerd.has(hid))
                latestCompleteByHerd.set(hid, row)
            }
          }

          let farmPlanned = 0
          for (const herd of herds) {
            if (Boolean(herd.birthing_active))
              continue
            const herdInThreatenedBlock = threatenedFieldIds.has(Number(herd.field_id))
            if (!herdInThreatenedBlock && !isDueFromHistory(
              latestFinishedByHerd.get(Number(herd.id)),
              latestCompleteByHerd.get(Number(herd.id)),
              capability,
            ))
              continue

            const currentField = fieldsById.get(Number(herd.field_id))
            const surveyedGates = currentField ? parseGates(currentField.gates) : []

            const isGrazingCleared = (fieldId: number): boolean =>
              checkFieldEntryClearance(farmId, fieldId, 'livestock_graze').cleared

            let destination = surveyedGates
              .map(gate => fieldsById.get(gate.toFieldId))
              .find(field =>
                field
                && Number(field.id) !== Number(herd.field_id)
                && !occupied.has(Number(field.id))
                && !threatenedFieldIds.has(Number(field.id))
                && !bordersRivalMale(field, herd)
                && isGrazingCleared(Number(field.id)))

            if (!destination && surveyedGates.length === 0) {
              destination = fields.find(field =>
                Number(field.id) !== Number(herd.field_id)
                && !occupied.has(Number(field.id))
                && !threatenedFieldIds.has(Number(field.id))
                && !bordersRivalMale(field, herd)
                && isGrazingCleared(Number(field.id)))
            }

            if (!destination)
              continue

            const result = await planMove({
              farmId,
              herdId: Number(herd.id),
              toFieldId: Number(destination.id),
              reason: herdInThreatenedBlock ? 'hazard' : 'rotation',
            })

            if (!result.ok)
              continue

            const destId = Number(destination.id)
            occupied.add(destId)
            herdsByField.set(destId, [...(herdsByField.get(destId) ?? []), herd])
            planned++
            farmPlanned++
          }

          if (farmPlanned > 0) {
            await FarmCapability
              .where('id', Number(capability.id))
              .update({ last_scheduled_at: new Date().toISOString() } as any)
          }
        }
        catch (error) {
          farmFailures++
          log.warn(`[herding] failed to plan moves for farm ${farmId}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }

      if (planned > 0 || expired > 0)
        log.info(`[herding] proposed ${planned} move(s), lapsed ${expired} unanswered authorisation(s)`)
      recordScheduledJobHeartbeat(
        'PlanHerdMoves',
        farmFailures > 0 ? 'failed' : 'ok',
        `${planned} planned, ${expired} lapsed${farmFailures > 0 ? `, ${farmFailures} farm error(s)` : ''}`,
      )
    }
    catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      log.error(`[herding] PlanHerdMoves fatal error: ${msg}`)
      try {
        recordScheduledJobHeartbeat('PlanHerdMoves', 'failed', msg.slice(0, 200))
      }
      catch {}
      throw error
    }
  },
})

/**
 * Has this mob been on its block long enough to move, and rested after any abort?
 *
 * Measured from the last move that actually completed, not from the last one
 * proposed: a proposal a farmer declined should not count as having moved
 * them, and a mob whose move was aborted must rest for `rest_after_minutes`
 * before another proposal is raised.
 */
function isDueFromHistory(
  recentFinished: any,
  completed: any,
  capability: { cadence_days?: unknown },
): boolean {
  const days = Number(capability.cadence_days ?? 14)
  const cadence = Number.isFinite(days) && days > 0 ? days : 14
  const now = Date.now()

  if (recentFinished?.completed_at) {
    const finishedAt = new Date(String(recentFinished.completed_at)).getTime()
    const restMinutes = Number(recentFinished.rest_after_minutes ?? 120)
    const restMs = (Number.isFinite(restMinutes) && restMinutes > 0 ? restMinutes : 120) * 60_000
    if (Number.isFinite(finishedAt) && finishedAt + restMs > now)
      return false
  }

  if (!completed?.completed_at)
    return true

  const last = new Date(String(completed.completed_at))
  if (Number.isNaN(last.getTime()))
    return true

  const due = new Date(last)
  due.setUTCDate(due.getUTCDate() + cadence)

  // One-hour tolerance so small nightly cron jitter does not slip a day.
  return due.getTime() - 3_600_000 <= now
}
