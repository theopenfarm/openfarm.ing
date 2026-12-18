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

const NON_SCHEDULED_CAPABILITIES = new Set([
  'automated-herding',
  'sustainability-dashboard',
  'field-assistant',
])

/** Inclusive active calendar months (1..12) for seasonal agricultural capabilities. */
const SEASONAL_CAPABILITY_MONTHS: Record<string, [number, number]> = {
  'wildlife-rescue': [4, 7],
  'frost-protection': [3, 5],
  'pollination-support': [4, 6],
  'drone-seeding': [3, 10],
  'targeted-weed-control': [3, 10],
  'precision-fertilisation': [2, 9],
  'irrigation-analysis': [4, 9],
  'yield-forecasting': [5, 10],
}

export function isCapabilityInSeason(slug: string, now = new Date()): boolean {
  const window = SEASONAL_CAPABILITY_MONTHS[slug]
  if (!window)
    return true
  const month = now.getUTCMonth() + 1
  return month >= window[0] && month <= window[1]
}

export default new Job({
  name: 'ScheduleCapabilityFlights',
  description: 'Plan the flights that each holding’s active capabilities are due',
  queue: 'default',
  tries: 3,
  backoff: 30,
  rate: Every.Day,

  async handle() {
    try {
      const active = await FarmCapability.where('status', 'active').get() as any[]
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
      const planned: any[] = []
      for (let i = 0; i < liveIdList.length; i += 500) {
        const chunk = liveIdList.slice(i, i + 500)
        planned.push(...(await Mission.whereIn('farm_id', chunk).where('status', 'scheduled').get() as any[]))
      }
      const alreadyPlanned = new Set(
        planned.map(flight => `${flight.farm_id}:${flight.field_id}:${flight.purpose}`),
      )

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

        if (!isDue(capability))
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

          let scheduledForCapability = 0
          for (const field of fields) {
            const key = `${farmId}:${field.id}:${slug}`
            if (alreadyPlanned.has(key))
              continue

            try {
              await Mission.create({
                farm_id: farmId,
                field_id: Number(field.id),
                purpose: slug,
                status: 'scheduled',
                hectares_covered: Number(field.hectares ?? 0),
                summary: `Planned from the ${slug} schedule (every ${capability.cadence_days} days).`,
              } as any)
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

function isDue(capability: { cadence_days?: unknown, last_scheduled_at?: unknown }): boolean {
  const last = capability.last_scheduled_at
  if (!last)
    return true

  const previous = new Date(String(last))
  if (Number.isNaN(previous.getTime()))
    return true

  const days = Number(capability.cadence_days ?? 14)
  const cadenceDays = Number.isFinite(days) && days > 0 ? days : 14
  const dueMs = previous.getTime() + cadenceDays * 86_400_000 - 3_600_000

  return dueMs <= Date.now()
}
