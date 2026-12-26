import type { FinishedMoveRow } from '../Support/herding/move-due'
import { db } from '@stacksjs/database'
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
import { isMoveDue } from '../Support/herding/move-due'
import { expireStaleMoves, parseGates, planMove, yieldsToEmergency } from '../Support/herding/moves'
import { readDriveWeather } from '../Support/herding/weather'
import { timeLimit } from '../Support/job-time-limit'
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
 *    runs twice does not fill somebody's morning with duplicates. A way out of
 *    a threatened block is the exception: it takes the place of a routine
 *    proposal nobody has answered.
 *  - **It proposes nothing it cannot route.** A mob with no destination block
 *    free, or none recorded on a block at all, is skipped rather than guessed
 *    at.
 *
 * It also lapses yesterday's unanswered proposals and unused authorisations on
 * the way past, so neither holds back today's, and a farmer never opens the
 * console to a move still described as authorised from a window that closed
 * overnight.
 */
export default new Job({
  name: 'PlanHerdMoves',
  description: 'Propose the herding moves each holding’s rotation is due',
  queue: 'default',
  tries: 3,
  backoff: 30,
  rate: Every.Day,
  middleware: [timeLimit(30)],

  async handle() {
    // One clock reading per run, so every herd on every farm is judged
    // against the same instant.
    const now = Date.now()
    try {
      // Every standing herding scope that still counts. A field's own row
      // (active, paused or requested) decides for that field; a disabled one
      // hands the field back to the holding-wide row, as flight scheduling does.
      const scopes = await FarmCapability
        .where('feature_slug', 'automated-herding')
        .whereIn('status', ['active', 'paused', 'requested'])
        .get() as any[]
      const active = scopes.filter(c => String(c.status) === 'active')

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

      // Capability rows grouped by holding: a farm-wide row and field-scoped
      // rows on the same farm plan against one shared picture of that farm.
      const capabilitiesByFarm = new Map<number, any[]>()
      for (const capability of scopes) {
        const farmId = Number(capability.farm_id)
        if (!farmId || !activeFarmIds.has(farmId))
          continue
        capabilitiesByFarm.set(farmId, [...(capabilitiesByFarm.get(farmId) ?? []), capability])
      }

      for (const [farmId, capabilities] of capabilitiesByFarm) {
        if (!isHoldingFeatureEnabled('autonomous_herding', farmId).enabled)
          continue

        try {
          expired += await expireStaleMoves(farmId)

          const allHerds = await Herd
            .where('farm_id', farmId)
            .whereIn('status', ['grazing', 'moving'])
            .get() as any[]
          const grazing = allHerds.filter(herd => String(herd.status) === 'grazing')
          if (grazing.length === 0)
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
          // A mob with a move already in hand is not offered another, unless
          // it has to leave and what it has is a routine proposal still
          // waiting for an answer.
          const liveMoveByHerd = new Map<number, any>(activeMoves.map(move => [Number(move.herd_id), move]))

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

          // Each grazing mob's latest finished and latest completed move: two
          // rows a mob at most, found through the (herd_id, status) index,
          // never the whole history with its stored corridors.
          const herdIds = grazing.map(h => Number(h.id)).filter(id => Number.isSafeInteger(id) && id > 0)
          const latestFinishedByHerd = new Map<number, FinishedMoveRow>()
          const latestCompleteByHerd = new Map<number, FinishedMoveRow>()
          for (let i = 0; i < herdIds.length; i += 500) {
            const chunk = herdIds.slice(i, i + 500)
            const latest = await db.unsafe<FinishedMoveRow & { herd_id: unknown, status: unknown }>(
              `SELECT herd_id, status, completed_at, rest_after_minutes FROM herd_moves
               WHERE farm_id = ? AND id IN (
                 SELECT MAX(id) FROM herd_moves
                 WHERE herd_id IN (${chunk.map(() => '?').join(', ')}) AND status IN ('aborted', 'complete')
                 GROUP BY herd_id, status
               )
               ORDER BY id DESC`,
              [farmId, ...chunk],
            )
            for (const row of latest) {
              const hid = Number(row.herd_id)
              if (!latestFinishedByHerd.has(hid))
                latestFinishedByHerd.set(hid, row)
              if (row.status === 'complete')
                latestCompleteByHerd.set(hid, row)
            }
          }

          const isGrazingCleared = (fieldId: number): boolean =>
            checkFieldEntryClearance(farmId, fieldId, 'livestock_graze').cleared

          // The scope that governs a mob is its block's own row when the block
          // has one, otherwise the holding-wide row. Only an active one plans.
          const fieldScopes = new Map<number, any>()
          let holdingScope: any = null
          for (const capability of capabilities) {
            const scopeFieldId = Number(capability.field_id ?? 0)
            if (scopeFieldId > 0)
              fieldScopes.set(scopeFieldId, capability)
            else if (!holdingScope || String(capability.status) === 'active')
              holdingScope = capability
          }
          const scheduledCapabilityIds = new Set<number>()

          for (const herd of grazing) {
            const capability = fieldScopes.get(Number(herd.field_id)) ?? holdingScope
            if (!capability || String(capability.status) !== 'active')
              continue
            if (Boolean(herd.birthing_active))
              continue
            const herdInThreatenedBlock = threatenedFieldIds.has(Number(herd.field_id))
            const inHand = liveMoveByHerd.get(Number(herd.id))
            if (inHand && !(herdInThreatenedBlock && yieldsToEmergency(inHand)))
              continue
            if (!herdInThreatenedBlock && !isMoveDue(
              latestFinishedByHerd.get(Number(herd.id)),
              latestCompleteByHerd.get(Number(herd.id)),
              capability,
              now,
            ))
              continue

            const currentField = fieldsById.get(Number(herd.field_id))
            const surveyedGates = currentField ? parseGates(currentField.gates) : []
            const fit = (field: any): boolean =>
              Boolean(field)
              && Number(field.id) !== Number(herd.field_id)
              // The block its own replaced proposal held is free to it.
              && (!occupied.has(Number(field.id)) || Number(field.id) === Number(inHand?.to_field_id))
              && !threatenedFieldIds.has(Number(field.id))
              && !bordersRivalMale(field, herd)
              && isGrazingCleared(Number(field.id))
            // Every block the mob could go to, in order: through a surveyed gate
            // when the block has any, otherwise any free block on the holding.
            const candidates = surveyedGates.length > 0
              ? [...new Set(surveyedGates.map(gate => gate.toFieldId))].map(id => fieldsById.get(id)).filter(fit)
              : fields.filter(fit)

            // A block the move cannot be planned to (planMove refuses it) is
            // passed over for the next, rather than leaving the mob unplanned.
            const reading = candidates.length > 0 ? await readDriveWeather(herd.field_id, undefined) : undefined
            for (const destination of candidates) {
              const result = await planMove({
                farmId,
                herdId: Number(herd.id),
                toFieldId: Number(destination.id),
                reason: herdInThreatenedBlock ? 'hazard' : 'rotation',
                reading,
              })
              if (!result.ok)
                continue

              const destId = Number(destination.id)
              occupied.add(destId)
              herdsByField.set(destId, [...(herdsByField.get(destId) ?? []), herd])
              scheduledCapabilityIds.add(Number(capability.id))
              planned++
              break
            }
          }

          for (const capabilityId of scheduledCapabilityIds) {
            await FarmCapability
              .where('id', capabilityId)
              .update({ last_scheduled_at: new Date(now).toISOString() } as any)
          }
        }
        catch (error) {
          farmFailures++
          log.warn(`[herding] failed to plan moves for farm ${farmId}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }

      if (planned > 0 || expired > 0)
        log.info(`[herding] proposed ${planned} move(s), lapsed ${expired} unanswered move(s)`)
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
      catch {
        log.error('[herding] the failed run could not be recorded either')
      }
      throw error
    }
  },
})
