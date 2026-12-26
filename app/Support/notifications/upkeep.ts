import type { DroneHold } from '../drone/dispatch'
import type { ExpiryWarning } from '../security/insurance'
import { inBackground } from '../background'
import { opsKvDeleteKeys, opsKvList, opsKvSet, opsKvTransaction } from '../sqlite-kv'
import { queueAlertEmail } from './alerts'
import { fanOutInboxAndPushForHolding } from './inbox'

/**
 * Things on a holding that run out or stop adding up without anybody raising
 * an alarm: a permit, a battery, a water quota, the audit trail. The daily
 * checks find them; the owner is told once, in one email for all of them, and
 * again only when one gets worse or comes back after it was dealt with.
 */
export type UpkeepItem
  = | { code: 'permit', daysLeft: number }
    | { code: 'battery', sensor: string, percent: number }
    | { code: 'water', source: string, year: number, percent: number }
    | { code: 'device_key', device: string, days: number }
    | { code: 'audit_chain', entry: number | null }
    | { code: 'vet_dates', count: number }
    | { code: 'drone_silent', drone: string, since: string }
    | { code: 'drone_papers', drone: string, until: string }
    | { code: 'drone_held', drone: string, hold: DroneHold }
    | { code: 'easa_occurrence', occurrenceId: string, assetSerial: string, overdue: boolean, hoursLeft: number }
    | { code: 'gdpr_breach', breachId: string, overdue: boolean, hoursLeft: number, subjectsPending: boolean }
    | { code: 'gdpr_dsar', requestId: string, rightType: string, overdue: boolean, daysLeft: number }
    | { code: 'webhook_paused', webhook: string, creatorLeft: boolean }
    | { code: 'api_key', label: string, daysLeft: number }

export interface UpkeepNotice {
  /**
   * Names the problem at each stage it has reached. A stage the owner was not
   * told about yet is worth an email; dropping back a stage is not.
   */
  keys: string[]
  item: UpkeepItem
}

const NS_TOLD = 'alerts:told'
/** Longer than any of these problems is left standing; a permit's stages are weeks apart. */
const TOLD_TTL_SECONDS = 400 * 86_400

/**
 * Tell the owner what is new among `notices`, which is everything `source`
 * finds wrong now. What it no longer finds is forgotten, so it is told again
 * should it return. Answers whether an email was queued.
 */
export function tellOwnerOnce(farmId: number, source: string, notices: readonly UpkeepNotice[], now = new Date()): boolean {
  const prefix = `${farmId}:${source}:`
  let queuedItems: UpkeepItem[] | null = null
  const eventKey = `upkeep:${source}:${now.toISOString()}`
  const queued = opsKvTransaction(() => {
    const told = new Set(opsKvList(NS_TOLD, now.getTime(), false, prefix).map(row => row.key))
    const current = new Set(notices.flatMap(notice => notice.keys.map(key => `${prefix}${key}`)))
    opsKvDeleteKeys(NS_TOLD, [...told].filter(key => !current.has(key)))
    const fresh = notices.filter(notice => notice.keys.some(key => !told.has(`${prefix}${key}`)))
    if (fresh.length === 0)
      return false
    for (const key of fresh.flatMap(notice => notice.keys))
      opsKvSet(NS_TOLD, `${prefix}${key}`, { toldAt: now.toISOString() }, TOLD_TTL_SECONDS, now.getTime())
    queuedItems = fresh.map(notice => notice.item)
    return queueAlertEmail(farmId, 'holding.upkeep', 'owner', {
      facts: { kind: 'upkeep', occurredAt: now.toISOString(), items: queuedItems },
      bypassQuietHours: false,
    }, eventKey, now)
  })
  if (queued && queuedItems) {
    const items = queuedItems
    inBackground(`upkeep inbox/push for farm ${farmId}`, () => fanOutInboxAndPushForHolding({
      farmId,
      event: 'holding.upkeep',
      eventKey,
      facts: { kind: 'upkeep', occurredAt: now.toISOString(), items },
      bypassQuietHours: false,
      ownerOnly: true,
      now,
    }))
  }
  return queued
}

/** The permit and battery warnings the owner is told about. A silent sensor has an alert of its own. */
export function expiryNotices(warnings: readonly ExpiryWarning[], soraExpiresAt: string | null | undefined): UpkeepNotice[] {
  return warnings.flatMap((warning): UpkeepNotice[] => {
    if (warning.kind === 'sora_permit') {
      const daysLeft = Math.max(0, warning.daysLeft ?? 0)
      const stages = ['month', ...(daysLeft <= 7 ? ['week'] : []), ...(daysLeft <= 0 ? ['ended'] : [])]
      return [{ keys: stages.map(stage => `permit:${soraExpiresAt}:${stage}`), item: { code: 'permit', daysLeft } }]
    }
    if (warning.kind === 'sensor_battery') {
      const sensor = warning.sensor ?? ''
      return [{ keys: [`battery:${sensor}`, ...(warning.severity === 'critical' ? [`battery:${sensor}:critical`] : [])], item: { code: 'battery', sensor, percent: warning.batteryPercent ?? 0 } }]
    }
    return []
  })
}

/** API keys about to run out, told a week and a day ahead: whatever uses one stops working when it does. */
export function apiKeyNotices(keys: ReadonlyArray<{ id: string, label: string, expiresAt: string | null, revokedAt: string | null }>, now: Date): UpkeepNotice[] {
  return keys.flatMap((key): UpkeepNotice[] => {
    const left = key.revokedAt || !key.expiresAt ? Number.NaN : Date.parse(key.expiresAt) - now.getTime()
    if (!(left > 0 && left <= 7 * 86_400_000))
      return []
    const daysLeft = Math.ceil(left / 86_400_000)
    return [{ keys: ['week', ...(daysLeft <= 1 ? ['day'] : [])].map(stage => `api_key:${key.id}:${key.expiresAt}:${stage}`), item: { code: 'api_key', label: key.label, daysLeft } }]
  })
}

/** Webhooks that stopped by themselves. Nobody else would say so, and alerts no longer reach that address. */
export function pausedWebhookNotices(paused: ReadonlyArray<{ id: string, label: string, creatorLeft: boolean }>): UpkeepNotice[] {
  return paused.map(({ id, label, creatorLeft }) => ({ keys: [`webhook:${id}:${creatorLeft ? 'creator_left' : 'failing'}`], item: { code: 'webhook_paused', webhook: label, creatorLeft } }))
}
