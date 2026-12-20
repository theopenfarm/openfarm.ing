import { db } from '@stacksjs/database'
import { scheduleFlight } from '../Support/flight-scheduling'
import { log } from '@stacksjs/logging'
import { isUniqueViolation } from '@stacksjs/orm'
import { Job } from '@stacksjs/queue'
import { Every } from '@stacksjs/types'
import Farm from '../Models/Farm'
import FarmCapability from '../Models/FarmCapability'
import Field from '../Models/Field'
import Mission from '../Models/Mission'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import { isHoldingFeatureEnabled } from '../Support/security/feature-killswitch'

import { fieldSchedule, isCapabilityInSeason, NON_SCHEDULED_CAPABILITIES } from '../Support/flight-cadence'

export { isCapabilityInSeason }

export default new Job({
  name: 'ScheduleCapabilityFlights',
  description: 'Plan the flights that each holding’s active capabilities are due',
  queue: 'default',
  tries: 3,
  backoff: 30,
  rate: Every.Day,

  async handle() {
    try {
      const scopes = await FarmCapability.whereIn('status', ['active', 'paused', 'requested']).get() as any[]
      const active = scopes.filter(c => c.status === 'active')
      if (active.length === 0) {
        recordScheduledJobHeartbeat('ScheduleCapabilityFlights', 'ok', '0 active capabilities')
        return
      }

      // Only schedule for live (non-soft-deleted) holdings.
      const candidateFarmIds = [...new Set(active.map(row => Number(row.farm_id)).filter(id => id > 0))]
      if (candidateFarmIds.length === 0) {
        recordScheduledJobHeartbeat('ScheduleCapabilityFlights', 'ok', '0 candidate holdings')
        return
      }

      const liveFarms: any[] = []
      for (let i = 0; i < candidateFarmIds.length; i += 500) {
        const chunk = candidateFarmIds.slice(i, i + 500)
        liveFarms.push(...(await Farm.whereIn('id', chunk).get() as any[]))
      }
      const liveFarmIds = new Set(liveFarms.filter(f => !f?.deleted_at).map(farm => Number(farm.id)))
      if (liveFarmIds.size === 0) {
        recordScheduledJobHeartbeat('ScheduleCapabilityFlights', 'ok', '0 live holdings')
        return
      }

      const liveIdList = [...liveFarmIds]
      const plannedByFarm = new Map<number, any[]>()
      const alreadyPlanned = new Set<string>()
      for (let i = 0; i < liveIdList.length; i += 500) {
        const chunk = liveIdList.slice(i, i + 500)
        // Aggregate latest flown_at per (farm_id, field_id, purpose, status) in SQL instead of loading unbounded history.
        let rows: any[] = []
        if (typeof (db as any).unsafe === 'function') {
          const placeholders = chunk.map(() => '?').join(', ')
          const res = await (db as any).unsafe(
            `SELECT farm_id, field_id, purpose, status, MAX(flown_at) AS flown_at, MAX(created_at) AS created_at, MAX(updated_at) AS updated_at
             FROM missions
             WHERE farm_id IN (${placeholders}) AND status IN ('scheduled', 'flying', 'processing', 'complete', 'cancelled')
             GROUP BY farm_id, field_id, purpose, status`,
            chunk,
          ).execute()
          rows = Array.isArray(res) ? res : (res?.rows ?? [])
        }
        else {
          rows = await Mission.whereIn('farm_id', chunk).whereIn('status', ['scheduled', 'flying', 'processing', 'complete', 'cancelled']).get() as any[]
        }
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

      // Pre-index field-level capability overrides for O(1) lookup (eliminates O(C * F * S) scan).
      const fieldOverrides = new Set<string>()
      for (const row of scopes) {
        if (row.field_id != null)
          fieldOverrides.add(`${Number(row.farm_id)}:${String(row.feature_slug ?? '')}:${Number(row.field_id)}`)
      }

      const fieldsByFarm = new Map<number, any[]>()
      let created = 0
      let errors = 0

      for (const capability of active) {
        const farmId = Number(capability.farm_id)
        const slug = String(capability.feature_slug ?? '')
        if (!farmId || !liveFarmIds.has(farmId) || !slug || NON_SCHEDULED_CAPABILITIES.has(slug))
          continue

        if (!isHoldingFeatureEnabled('automated_flight_dispatch', farmId).enabled)
          continue

        if (!isCapabilityInSeason(slug))
          continue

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
            if (!fieldSchedule(slug, Number(field.id), Number(capability.cadence_days ?? 14), farmPlanned).dueNow)
              continue
            if (alreadyPlanned.has(key))
              continue

            try {
              const scheduled = await scheduleFlight(farmId, Number(field.id), slug,
                `Planned from the ${slug} schedule (every ${capability.cadence_days} days).`, Number(capability.id))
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
              .update({ last_scheduled_at: new Date().toISOString() } as any)
          }
        }
        catch (error) {
          errors++
          log.error(`[capabilities] failed to schedule capability ${capability.id} for farm ${farmId}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }

      if (created > 0)
        log.info(`[capabilities] planned ${created} flight(s) from ${active.length} active capability record(s)`)
      recordScheduledJobHeartbeat(
        'ScheduleCapabilityFlights',
        errors > 0 ? 'failed' : 'ok',
        `${created} flights planned${errors > 0 ? `, ${errors} error(s)` : ''}`,
      )
    }
    catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      log.error(`[capabilities] ScheduleCapabilityFlights fatal error: ${msg}`)
      try {
        recordScheduledJobHeartbeat('ScheduleCapabilityFlights', 'failed', msg.slice(0, 200))
      }
      catch {}
      throw error
    }
  },
})
