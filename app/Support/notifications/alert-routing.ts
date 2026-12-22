import type { SiteLocale } from '../translations'
import { isoToWallMinute, wallTimeToIso } from '../local-time'
import { opsKvGet, opsKvSet } from '../sqlite-kv'

/**
 * Who a holding's alerts go to and when: the quiet hours, the deputy, how long
 * an alert may stay unanswered, and the language of the emails.
 */
export interface AlertRoutingRule {
  farmId: number
  /** On the holding's clock (`HH:MM`). Equal times mean no quiet hours. */
  quietHoursStart: string
  quietHoursEnd: string
  /** Alerted by email when an alert that escalates stays unanswered. */
  deputyEmail: string
  /** Shown on the settings page for people to call. Nothing here can ring it. */
  deputyPhone: string
  escalateAfterMinutes: number
  /** The language the owner and the deputy are written to in; null when never chosen. */
  locale: SiteLocale | null
}

const NS_ROUTING = 'webhooks:routing'
const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/

export function isEmailAddress(value: string): boolean {
  return value.length <= 160 && EMAIL.test(value)
}

const DEFAULTS = { quietHoursStart: '22:00', quietHoursEnd: '06:00', deputyEmail: '', deputyPhone: '', escalateAfterMinutes: 5, locale: null } as const

export function getAlertRoutingRule(farmId: number): AlertRoutingRule {
  const stored = opsKvGet<Partial<AlertRoutingRule> & { deputyPhoneOrEmail?: string }>(NS_ROUTING, String(farmId))
  // Rules saved before the deputy had to be an email address hold either kind in one field.
  const { deputyPhoneOrEmail = '', ...rule } = stored ?? {}
  const contact = isEmailAddress(deputyPhoneOrEmail) ? { deputyEmail: deputyPhoneOrEmail } : { deputyPhone: deputyPhoneOrEmail }
  const { quietHoursStart, quietHoursEnd, deputyEmail, deputyPhone, escalateAfterMinutes, locale } = { ...DEFAULTS, ...contact, ...rule }
  return { farmId, quietHoursStart, quietHoursEnd, deputyEmail, deputyPhone, escalateAfterMinutes, locale }
}

export function saveAlertRoutingRule(rule: AlertRoutingRule): AlertRoutingRule {
  opsKvSet(NS_ROUTING, String(rule.farmId), rule)
  return rule
}

/** When the quiet hours `now` falls in end, or null outside them. */
export function quietHoursEnd(rule: Pick<AlertRoutingRule, 'quietHoursStart' | 'quietHoursEnd'>, now: Date): Date | null {
  const { quietHoursStart: start, quietHoursEnd: end } = rule
  const wall = isoToWallMinute(now.toISOString())
  const [day, time] = [wall.slice(0, 10), wall.slice(11)]
  const overnight = start > end
  const quiet = overnight ? time >= start || time < end : time >= start && time < end
  if (!quiet)
    return null
  const endDay = overnight && time >= start ? new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10) : day
  const iso = wallTimeToIso(`${endDay}T${end}`)
  return iso ? new Date(iso) : null
}
