import type { AlertFacts, AlertRecipient } from '../../Mail/SecurityAlertEmail'
import type { WebhookEventType } from '../integrations/webhooks'
import type { SiteLocale } from '../translations'
import type { OutboxDelivery } from './outbox'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { log } from '@stacksjs/logging'
import { localizedSiteUrl } from '../../Mail/AccountEmails'
import { composeSecurityAlertEmail } from '../../Mail/SecurityAlertEmail'
import { attemptWebhookDelivery, listWebhooksForFarm } from '../integrations/webhooks'
import { isSubjectProcessingRestricted } from '../security/gdpr-governance'
import { DURESS_THREAT } from '../security/incident-record'
import { siteLocale } from '../translations'
import { getAlertRoutingRule, isEmailAddress, quietHoursEnd } from './alert-routing'
import { attemptDelivery, enqueueDelivery, waitingDeliveries } from './outbox'

/**
 * How an event that needs a person reaches one.
 *
 * The owner gets an email, held back during quiet hours unless a life may
 * depend on it. An alert that escalates and stays unanswered then goes to the
 * deputy and to the control room (see `escalation.ts`). There is no SMS, call
 * or push provider, so none of those is offered or claimed anywhere.
 */

type Payload = Record<string, unknown>

/** Emails about the holding itself. No webhook carries them, so none can subscribe to them. */
export type OwnerNoticeType = 'holding.upkeep' | 'holding.frost'

const text = (value: unknown) => String(value ?? '').trim()
const id = (value: unknown) => {
  const n = Number(value ?? 0)
  return Number.isSafeInteger(n) && n > 0 ? n : 0
}

export function isDuress(payload: Payload): boolean {
  return payload.threat_kind === DURESS_THREAT
}

/** An incident somebody has to look at, as opposed to one for the diary. */
export function incidentNeedsPerson(payload: Payload): boolean {
  return ['high', 'critical'].includes(text(payload.severity).toLowerCase())
    || payload.threat_kind === 'power_cut'
    || payload.status === 'escalated'
    || payload.previous_status === 'escalated'
}

/** Names an occurrence, so raising it again sends nothing twice. Null when nothing in the payload identifies it. */
export function eventKeyOf(event: WebhookEventType, payload: Payload): string | null {
  switch (event) {
    case 'incident.created':
    case 'incident.escalated':
    case 'incident.resolved':
    case 'incident.dismissed':
      return id(payload.id) ? `${event}:${id(payload.id)}` : null
    case 'lone_worker.overdue':
      return `${event}:${text(payload.session_id)}:${text(payload.due_at)}`
    case 'herd_move.aborted':
    case 'herd_move.overdue':
      return id(payload.moveId) ? `${event}:${id(payload.moveId)}` : null
    case 'herd.animals_missing':
      return id(payload.countId) ? `${event}:${id(payload.countId)}` : null
    case 'flight.completed':
      return id(payload.missionId) ? `${event}:${id(payload.missionId)}` : null
    default:
      return null
  }
}

interface EmailAlert {
  facts: AlertFacts
  /** Sent at any hour: a person or an animal may be in danger now. */
  bypassQuietHours: boolean
  /** Goes on to the deputy and the control room when nobody answers it. */
  escalates: boolean
  /**
   * Alerts with the same value become one email. A camera that triggers every
   * few seconds raises an incident each time, and a flood of identical mail
   * would bury the next real one and get the sender blocked.
   */
  sameAs?: string
}

/** What an alert says about an incident. */
export function incidentFacts(payload: Payload, now: Date): Extract<AlertFacts, { kind: 'incident' }> {
  return {
    kind: 'incident',
    occurredAt: text(payload.created_at) || now.toISOString(),
    incidentId: id(payload.id),
    threatKind: text(payload.threat_kind),
    severity: text(payload.severity),
    zone: text(payload.zone_label),
  }
}

/** The email an event is worth, or null when it needs nobody. */
export function emailAlertFor(event: WebhookEventType, payload: Payload, now: Date): EmailAlert | null {
  const occurredAt = text(payload.created_at) || now.toISOString()
  switch (event) {
    case 'incident.created': {
      if (payload.status === 'suppressed' || !incidentNeedsPerson(payload))
        return null
      if (isDuress(payload))
        return { facts: { kind: 'duress', occurredAt }, bypassQuietHours: true, escalates: false }
      const facts = incidentFacts(payload, now)
      const { threatKind, severity, zone } = facts
      const critical = severity === 'critical'
      return {
        facts,
        // Somebody in the yard, or barn ventilation without power, cannot wait for the morning.
        bypassQuietHours: critical || threatKind === 'intruder' || threatKind === 'power_cut',
        escalates: critical,
        sameAs: `incident:${threatKind}:${severity}:${zone}:${Math.floor(now.getTime() / 300_000)}`,
      }
    }
    case 'emergency.halt':
      return { facts: { kind: 'halt', occurredAt, stoppedMoves: Number(payload.abortedMoves ?? 0), cancelledFlights: Number(payload.cancelledFlights ?? 0) }, bypassQuietHours: true, escalates: false }
    case 'lone_worker.overdue':
      return { facts: { kind: 'lone_worker', occurredAt: text(payload.due_at) || occurredAt, worker: text(payload.worker_id), task: text(payload.task_type), place: text(payload.location), dueAt: text(payload.due_at) }, bypassQuietHours: true, escalates: true }
    case 'herd_move.aborted': {
      const underWay = Boolean(payload.startedAt)
      // The halt sends an email of its own that counts the moves it stopped,
      // and a move called off by hand before it began left the herd where it was.
      if (payload.abortReason === 'emergency_halt' || (!underWay && payload.abortReason === 'stopped_manually'))
        return null
      return { facts: { kind: 'move_aborted', occurredAt, moveId: id(payload.moveId), underWay }, bypassQuietHours: underWay, escalates: false }
    }
    case 'herd_move.overdue':
      return { facts: { kind: 'move_overdue', occurredAt, moveId: id(payload.moveId), startedAt: text(payload.startedAt) }, bypassQuietHours: true, escalates: true }
    case 'herd.animals_missing':
      // Whoever counted knows already; the email is for an owner who was not there.
      if (payload.countedByOwner === true)
        return null
      return {
        facts: { kind: 'animals_missing', occurredAt, herd: text(payload.herdName), field: text(payload.fieldName), counted: Number(payload.counted ?? 0), expected: Number(payload.expected ?? 0) },
        // Loose animals can be on a road by now.
        bypassQuietHours: true,
        escalates: false,
        // Counting again and finding the same number short is no second alarm that day.
        sameAs: `herd.animals_missing:${id(payload.herdId)}:${Number(payload.missing ?? 0)}:${now.toISOString().slice(0, 10)}`,
      }
    case 'sensor.offline': {
      const sensors = Array.isArray(payload.sensors) ? payload.sensors as Payload[] : []
      return {
        facts: { kind: 'sensors_offline', occurredAt, sensors: sensors.map(sensor => text(sensor.name)).filter(Boolean) },
        bypassQuietHours: false,
        escalates: false,
        // One email a day for the same sensors, however often a weak battery drops them.
        sameAs: `sensor.offline:${sensors.map(sensor => id(sensor.id)).sort((a, b) => a - b).join(',')}:${now.toISOString().slice(0, 10)}`,
      }
    }
    default:
      return null
  }
}

/** Put an alert email in the outbox. The address is looked up when it is sent, so none is stored. */
export function queueAlertEmail(
  farmId: number,
  event: WebhookEventType | OwnerNoticeType,
  recipient: AlertRecipient,
  alert: Pick<EmailAlert, 'facts' | 'bypassQuietHours' | 'sameAs'>,
  eventKey: string,
  now: Date,
): boolean {
  return enqueueDelivery({
    farmId,
    id: `${alert.sameAs ?? eventKey}:email:${recipient}`,
    channel: 'email',
    target: recipient,
    event,
    payload: { ...alert.facts },
    ...(alert.facts.kind === 'duress' ? { concealed: true } : {}),
  }, { now, notBefore: alert.bypassQuietHours ? null : quietHoursEnd(getAlertRoutingRule(farmId), now) })
}

/** The holding's name and its owner's address, as they are now. */
async function holdingContacts(farmId: number): Promise<{ farmName: string, ownerEmail: string }> {
  const row = await db.selectFrom('farms')
    .innerJoin('users', 'users.id', '=', 'farms.user_id')
    .select(['farms.name as farm_name', 'users.email as email'])
    .where('farms.id', '=', farmId)
    .where('farms.deleted_at', 'is', null)
    .executeTakeFirst() as { farm_name?: unknown, email?: unknown } | undefined
  return { farmName: text(row?.farm_name) || `#${farmId}`, ownerEmail: text(row?.email).toLowerCase() }
}

export async function controlRoomUrl(farmId: number): Promise<string> {
  const row = await db.selectFrom('security_permits').select(['control_room_webhook_url'])
    .where('farm_id', '=', farmId).where('superseded_by_id', 'is', null)
    .orderBy('id', 'asc').limit(1).executeTakeFirst() as { control_room_webhook_url?: unknown } | undefined
  return text(row?.control_room_webhook_url)
}

/** The language saved for alerts, else the one the address signed up for our news in, else English. */
async function alertLocale(farmId: number, email: string): Promise<SiteLocale> {
  const chosen = getAlertRoutingRule(farmId).locale
  if (chosen)
    return chosen
  const consent = await db.selectFrom('newsletter_consents').select(['locale'])
    .where('email', '=', email).orderBy('id', 'desc').limit(1).executeTakeFirst() as { locale?: unknown } | undefined
  return siteLocale(consent?.locale)
}

function consoleUrl(farmId: number, facts: AlertFacts, locale: SiteLocale): string | null {
  const { kind } = facts
  // The console does not show a coercion alarm, and opening it there would give it away.
  if (kind === 'duress')
    return null
  const configured = String(config.app.url || 'https://openfarm.ing')
  const site = configured.startsWith('http') ? configured : `https://${configured}`
  const page = kind === 'move_aborted' || kind === 'move_overdue' ? '/herding' : kind === 'frost' ? '/weather' : kind === 'upkeep' ? (facts.items.every(item => item.code.startsWith('drone_')) ? '/drone' : '') : kind === 'animals_missing' ? '/fields' : '/security'
  const url = new URL(`/dashboard${page}`, site)
  url.searchParams.set('farm', String(farmId))
  return localizedSiteUrl(url.href, locale)
}

async function sendAlertEmail(delivery: OutboxDelivery): Promise<{ accepted: boolean, error?: string }> {
  const recipient = delivery.target as AlertRecipient
  const facts = delivery.payload as unknown as AlertFacts
  const { farmName, ownerEmail } = await holdingContacts(delivery.farmId)
  const to = recipient === 'owner' ? ownerEmail : getAlertRoutingRule(delivery.farmId).deputyEmail
  if (!isEmailAddress(to))
    return { accepted: false, error: `The ${recipient} has no email address.` }
  // GDPR Art. 18: suppress routine non-safety alert emails for subjects under an active processing
  // restriction, while preserving life-safety, duress, and active security incident alerts under Art. 18(2).
  const routineKind = facts.kind === 'upkeep' || facts.kind === 'frost' || facts.kind === 'animals_missing'
  if (routineKind && isSubjectProcessingRestricted(delivery.farmId, to)) {
    log.info(`[alerts] suppressed routine ${facts.kind} email to restricted Art. 18 subject on farm ${delivery.farmId}`)
    return { accepted: true }
  }
  const locale = await alertLocale(delivery.farmId, to)
  const email = composeSecurityAlertEmail({ facts, farmName, recipient, locale, consoleUrl: consoleUrl(delivery.farmId, facts, locale) })
  // Throws when the provider refuses or cannot be reached, which puts the delivery back.
  await mail.sendOrFail({ tag: 'transactional', to, subject: email.subject, text: email.text, html: email.html })
  return { accepted: true }
}

/**
 * Attempt every delivery that is due, for one holding or all of them, a few
 * at a time so one slow receiver does not hold up the rest.
 */
export async function deliverDueAlerts(options: { farmId?: number, now?: Date, fetchImpl?: typeof fetch } = {}): Promise<{ accepted: number, failed: number, waiting: number }> {
  const startedMs = (options.now ?? new Date()).getTime()
  const due = waitingDeliveries(options.farmId).filter(item => item.nextAttemptAtMs <= startedMs)
  let accepted = 0
  let failed = 0
  const attempt = async (item: OutboxDelivery) => {
    let ok: boolean | null
    if (item.channel === 'email') {
      const attempted = await attemptDelivery(item.farmId, item.id, sendAlertEmail, options.now)
      ok = attempted ? attempted.result.accepted : null
      if (attempted && !ok)
        log.warn(`[alerts] ${item.event} email to the ${item.target} of farm ${item.farmId} not accepted: ${attempted.result.error ?? 'unknown error'}`)
    }
    else {
      const receipt = await attemptWebhookDelivery(item, controlRoomUrl, options)
      ok = receipt ? receipt.ok : null
    }
    if (ok === true)
      accepted++
    else if (ok === false)
      failed++
  }
  for (let i = 0; i < due.length; i += 4)
    await Promise.all(due.slice(i, i + 4).map(attempt))
  return { accepted, failed, waiting: waitingDeliveries(options.farmId).length }
}

/** The ways a holding can be reached right now, for its settings page. */
export interface AlertChannels {
  ownerEmail: string
  deputyEmail: string
  deputyPhone: string
  controlRoom: boolean
  activeWebhooks: number
  pausedWebhooks: number
}

export async function alertChannelsFor(farmId: number): Promise<AlertChannels> {
  const rule = getAlertRoutingRule(farmId)
  const webhooks = listWebhooksForFarm(farmId)
  const [{ ownerEmail }, url] = await Promise.all([holdingContacts(farmId), controlRoomUrl(farmId)])
  return {
    ownerEmail: isEmailAddress(ownerEmail) ? ownerEmail : '',
    deputyEmail: rule.deputyEmail,
    deputyPhone: rule.deputyPhone,
    controlRoom: Boolean(url),
    activeWebhooks: webhooks.filter(hook => hook.active).length,
    pausedWebhooks: webhooks.filter(hook => !hook.active).length,
  }
}
