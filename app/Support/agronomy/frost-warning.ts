import type { FrostNight } from './field-forecast'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { coordinates } from '../detection-workflow'
import { isCapabilityInSeason } from '../flight-cadence'
import { liveHoldings } from '../holdings'
import { queueAlertEmail } from '../notifications/alerts'
import { fanOutInboxAndPushForHolding } from '../notifications/inbox'
import { fieldForecast } from './field-forecast'

/**
 * The afternoon email that says tonight may freeze.
 *
 * It goes to the owner of a holding with frost protection switched on, or
 * requested, for the fields that covers and in the months it runs: a winter
 * night below zero is no news. One email per holding and night.
 */

const SLUG = 'frost-protection'
/** Early enough to get candles, water or a wind machine ready, late enough for a good forecast. */
const FROM_HOUR = 14
const UNTIL_HOUR = 19
/** An email with more rows than this stops being read. */
const LISTED_FIELDS = 10
const PARALLEL_FORECASTS = 4

export interface FrostWarningRun {
  /** False outside the afternoon and outside the season, when nothing is looked up. */
  looked: boolean
  fields: number
  /** Fields with a position whose forecast could not be read. */
  unavailable: number
  emails: number
}

interface FrostField { farmId: number, name: string, latitude: number, longitude: number }

function localClock(now: Date, timeZone: string): { day: string, hour: number } {
  return {
    day: new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now),
    hour: Number(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(now)),
  }
}

/** The fields of owned holdings that frost protection covers. A field's own row outranks the holding's; a switched-off one hands it back. */
async function coveredFields(): Promise<FrostField[]> {
  const scopes = await db.selectFrom('farm_capabilities').select(['farm_id', 'field_id', 'status'])
    .where('feature_slug', '=', SLUG).where('status', '!=', 'disabled').execute() as Array<{ farm_id: unknown, field_id: unknown, status: unknown }>
  const statusOf = new Map(scopes.map(row => [`${Number(row.farm_id)}:${row.field_id == null ? '' : Number(row.field_id)}`, String(row.status)]))
  const farmIds = new Set(scopes.map(row => Number(row.farm_id)))
  const owned = (await liveHoldings()).filter(holding => holding.userId !== null && farmIds.has(holding.id))
  const covered: FrostField[] = []
  for (const { id: farmId } of owned) {
    const fields = await db.selectFrom('fields').select(['id', 'name', 'latitude', 'longitude'])
      .where('farm_id', '=', farmId).where('status', '=', 'active').orderBy('id', 'asc').execute() as Array<{ id: unknown, name: unknown, latitude: unknown, longitude: unknown }>
    for (const field of fields) {
      const status = statusOf.get(`${farmId}:${Number(field.id)}`) ?? statusOf.get(`${farmId}:`)
      const position = coordinates(field.latitude, field.longitude)
      if ((status === 'active' || status === 'requested') && position && (position[0] !== 0 || position[1] !== 0))
        covered.push({ farmId, name: String(field.name ?? ''), latitude: position[1], longitude: position[0] })
    }
  }
  return covered
}

export async function warnOfFrostTonight(options: { now?: Date, fetchImpl?: typeof fetch } = {}): Promise<FrostWarningRun> {
  const now = options.now ?? new Date()
  const timeZone = config.app?.timezone || 'UTC'
  const { day, hour } = localClock(now, timeZone)
  const run: FrostWarningRun = { looked: false, fields: 0, unavailable: 0, emails: 0 }
  if (hour < FROM_HOUR || hour >= UNTIL_HOUR || !isCapabilityInSeason(SLUG, now))
    return run
  run.looked = true

  const fields = await coveredFields()
  run.fields = fields.length
  const cold = new Map<number, Array<{ name: string, night: FrostNight }>>()
  const look = async (field: FrostField) => {
    const forecast = await fieldForecast(field.latitude, field.longitude, { timeZone, now, fetchImpl: options.fetchImpl })
    if (!forecast) {
      run.unavailable++
      return
    }
    const night = forecast.frostNights.find(candidate => candidate.day === day)
    if (night)
      cold.set(field.farmId, [...(cold.get(field.farmId) ?? []), { name: field.name, night }])
  }
  for (let i = 0; i < fields.length; i += PARALLEL_FORECASTS)
    await Promise.all(fields.slice(i, i + PARALLEL_FORECASTS).map(look))

  for (const [farmId, found] of cold) {
    found.sort((a, b) => a.night.lowestC - b.night.lowestC || a.name.localeCompare(b.name))
    const facts = {
      kind: 'frost' as const,
      occurredAt: now.toISOString(),
      fields: found.slice(0, LISTED_FIELDS).map(({ name, night }) => ({ name, lowestC: night.lowestC, lowestAt: new Date(night.lowestAtMs).toISOString() })),
      moreFields: Math.max(0, found.length - LISTED_FIELDS),
    }
    const eventKey = `holding.frost:${day}`
    const queued = queueAlertEmail(farmId, 'holding.frost', 'owner', {
      facts,
      // Held until quiet hours end, it would arrive after the frost.
      bypassQuietHours: true,
    }, eventKey, now)
    if (queued) {
      await fanOutInboxAndPushForHolding({
        farmId,
        event: 'holding.frost',
        eventKey,
        facts,
        bypassQuietHours: true,
        requiredScope: 'fields:read',
        now,
      }).catch(() => {})
    }
    run.emails += queued ? 1 : 0
  }
  return run
}
