import { db } from '@stacksjs/database'
import { scheduleFlight } from '../Support/flight-scheduling'
import { log } from '@stacksjs/logging'
import { isUniqueViolation } from '@stacksjs/orm'
import { Job } from '@stacksjs/queue'
import { Every } from '@stacksjs/types'
import Farm from '../Models/Farm'
import FarmCapability from '../Models/FarmCapability'
import Field from '../Models/Field'
import { summarizeEasaOccurrences } from '../Support/fleet/easa-occurrence'
import { timeLimit } from '../Support/job-time-limit'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import { recordScheduledJobFailure } from '../Support/notifications/job-failure'
import { isHoldingFeatureEnabled } from '../Support/security/feature-killswitch'

import { fieldSchedule, SURVEY_STATUS_SQL, isCapabilityInSeason, NON_SCHEDULED_CAPABILITIES } from '../Support/flight-cadence'

export { isCapabilityInSeason }

export interface CapabilityFlightRun {
  created: number
  errors: number
  /** Why nothing was looked at, when the run stopped before the capabilities. */
  idle?: string
}

/**
 * Plan the flights each holding's active capabilities are due on `now`'s
 * day: in season, past their cadence and not already booked. The clock is a
 * parameter so a test can run the schedule on any day. With `onlyFarmId`,
 * one holding is planned at once instead of waiting for the morning run.
 */
export async function planCapabilityFlights(now: Date = new Date(), onlyFarmId?: number): Promise<CapabilityFlightRun> {
  // Switched-off scopes are left out, so a disabled field override hands
  // its field back to the holding-wide scope, as if it had never been set.
  const live = FarmCapability.whereIn('status', ['active', 'paused', 'requested'])
  const scopes = await (onlyFarmId === undefined ? live : live.where('farm_id', onlyFarmId)).get() as any[]
  const active = scopes.filter(c => c.status === 'active')
  if (active.length === 0)
    return { created: 0, errors: 0, idle: '0 active capabilities' }

  // Only schedule for live (non-soft-deleted) holdings.
  const candidateFarmIds = [...new Set(active.map(row => Number(row.farm_id)).filter(id => id > 0))]
  if (candidateFarmIds.length === 0)
    return { created: 0, errors: 0, idle: '0 candidate holdings' }

  const liveFarms: any[] = []
  for (let i = 0; i < candidateFarmIds.length; i += 500) {
    const chunk = candidateFarmIds.slice(i, i + 500)
    liveFarms.push(...(await Farm.whereIn('id', chunk).get() as any[]))
  }
  const liveFarmIds = new Set(liveFarms.filter(f => !f?.deleted_at).map(farm => Number(farm.id)))
  if (liveFarmIds.size === 0)
    return { created: 0, errors: 0, idle: '0 live holdings' }

  const liveIdList = [...liveFarmIds]
  const plannedByFarm = new Map<number, any[]>()
  const alreadyPlanned = new Set<string>()
  for (let i = 0; i < liveIdList.length; i += 500) {
    const chunk = liveIdList.slice(i, i + 500)
    // Aggregate latest flown_at per (farm_id, field_id, purpose, status) in SQL instead of loading unbounded history.
    const rows: any[] = await db.unsafe(
      `SELECT farm_id, field_id, purpose, ${SURVEY_STATUS_SQL} AS status, MAX(flown_at) AS flown_at, MAX(created_at) AS created_at, MAX(updated_at) AS updated_at
       FROM missions
       WHERE farm_id IN (${chunk.map(() => '?').join(', ')}) AND status IN ('scheduled', 'flying', 'processing', 'complete', 'cancelled')
       GROUP BY farm_id, field_id, purpose, ${SURVEY_STATUS_SQL}`,
      chunk,
    )
    for (const flight of rows) {
      const fid = Number(flight.farm_id)
      const bucket = plannedByFarm.get(fid)
      if (bucket)
        bucket.push(flight)
      else
        plannedByFarm.set(fid, [flight])
      if (['scheduled', 'flying', 'processing'].includes(String(flight.status)))
        alreadyPlanned.add(`${fid}:${flight.field_id}:${flight.purpose}`)
    }
  }

  // Field-level overrides, keyed exactly as the loop below looks them up
  // (farm:field:slug), so a field with its own row is left to that row.
  const fieldOverrides = new Set<string>()
  for (const row of scopes) {
    if (row.field_id != null)
      fieldOverrides.add(`${Number(row.farm_id)}:${Number(row.field_id)}:${String(row.feature_slug ?? '')}`)
  }

  const fieldsByFarm = new Map<number, any[]>()
  const complianceHoldByFarm = new Map<number, string | null>()
  let created = 0
  let errors = 0

  async function complianceHoldReason(farmId: number): Promise<string | null> {
    if (complianceHoldByFarm.has(farmId))
      return complianceHoldByFarm.get(farmId) ?? null
    const occ = summarizeEasaOccurrences(farmId, now)
    if (occ.overdue72hCount > 0) {
      const reason = `overdue 72-hour EASA occurrence report (${occ.overdue72hCount})`
      complianceHoldByFarm.set(farmId, reason)
      return reason
    }
    const permit = await db.selectFrom('security_permits')
      .select(['sora_permit_ref', 'sora_expires_at'])
      .where('farm_id', '=', farmId)
      .where('superseded_by_id', 'is', null)
      .orderBy('id', 'asc')
      .limit(1)
      .executeTakeFirst() as { sora_permit_ref?: unknown, sora_expires_at?: unknown } | undefined
    const ref = String(permit?.sora_permit_ref ?? '').trim()
    const expMs = permit?.sora_expires_at ? Date.parse(String(permit.sora_expires_at)) : Number.NaN
    if (ref && Number.isFinite(expMs) && expMs <= now.getTime()) {
      const reason = `expired EASA SORA permit (${ref})`
      complianceHoldByFarm.set(farmId, reason)
      return reason
    }
    complianceHoldByFarm.set(farmId, null)
    return null
  }

  for (const capability of active) {
    const farmId = Number(capability.farm_id)
    const slug = String(capability.feature_slug ?? '')
    if (!farmId || !liveFarmIds.has(farmId) || !slug || NON_SCHEDULED_CAPABILITIES.has(slug))
      continue

    if (!isHoldingFeatureEnabled('automated_flight_dispatch', farmId).enabled)
      continue

    if (!isCapabilityInSeason(slug, now))
      continue

    const holdReason = await complianceHoldReason(farmId)
    if (holdReason) {
      log.warn(`[capabilities] skipped automated scheduling for farm ${farmId} (${slug}): ${holdReason}`)
      continue
    }

    try {
      let farmFields = fieldsByFarm.get(farmId)
      if (!farmFields) {
        farmFields = await Field.where('farm_id', farmId).where('status', 'active').get() as any[]
        fieldsByFarm.set(farmId, farmFields)
      }

      const fields = capability.field_id
        ? farmFields.filter(field => Number(field.id) === Number(capability.field_id))
        : farmFields

      const farmPlanned = plannedByFarm.get(farmId) ?? []
      let scheduledForCapability = 0
      for (const field of fields) {
        const key = `${farmId}:${field.id}:${slug}`
        if (capability.field_id == null && fieldOverrides.has(key))
          continue
        if (!fieldSchedule(slug, Number(field.id), Number(capability.cadence_days ?? 14), farmPlanned, now).dueNow)
          continue
        if (alreadyPlanned.has(key))
          continue

        try {
          const scheduled = await scheduleFlight(farmId, Number(field.id), slug,
            `Planned from the ${slug} schedule (every ${capability.cadence_days} days).`, Number(capability.id), now)
          if (!scheduled)
            continue
        }
        catch (error) {
          if (isUniqueViolation(error)) {
            alreadyPlanned.add(key)
            continue
          }
          throw error
        }

        alreadyPlanned.add(key)
        scheduledForCapability++
        created++
      }

      if (scheduledForCapability > 0) {
        await FarmCapability
          .where('id', Number(capability.id))
          .update({ last_scheduled_at: now.toISOString() } as any)
      }
    }
    catch (error) {
      errors++
      log.error(`[capabilities] failed to schedule capability ${capability.id} for farm ${farmId}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  if (created > 0)
    log.info(`[capabilities] planned ${created} flight(s) from ${active.length} active capability record(s)`)
  return { created, errors }
}

export default new Job({
  name: 'ScheduleCapabilityFlights',
  description: 'Plan the flights that each holding’s active capabilities are due',
  queue: 'default',
  tries: 3,
  backoff: 30,
  rate: Every.Day,
  middleware: [timeLimit(30)],

  async handle() {
    try {
      const run = await planCapabilityFlights(new Date())
      recordScheduledJobHeartbeat(
        'ScheduleCapabilityFlights',
        run.errors > 0 ? 'failed' : 'ok',
        run.idle ?? `${run.created} flights planned${run.errors > 0 ? `, ${run.errors} error(s)` : ''}`,
      )
    }
    catch (error) {
      recordScheduledJobFailure('ScheduleCapabilityFlights', 'capabilities', error)
      throw error
    }
  },
})
