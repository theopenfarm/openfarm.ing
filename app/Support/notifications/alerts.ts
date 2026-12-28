import type { AlertFacts, AlertRecipient } from '../../Mail/SecurityAlertEmail'
import type { WebhookEventType } from '../integrations/webhooks'
import type { SensorKind } from '../security/fusion'
import type { SiteLocale } from '../translations'
import type { AttemptResult, OutboxDelivery } from './outbox'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { log } from '@stacksjs/logging'
import { localizedSiteUrl } from '../../Mail/AccountEmails'
import { composeSecurityAlertEmail } from '../../Mail/SecurityAlertEmail'
import { savedAccountLocale } from '../account-preferences'
import { inBackground } from '../background'
import { attemptWebhookDelivery, listWebhooksForFarm, subscribedWebhooks } from '../integrations/webhooks'
import { isSubjectProcessingRestricted } from '../security/gdpr-governance'
import { DURESS_THREAT } from '../security/incident-record'
import { siteLocale } from '../translations'
import { getAlertRoutingRule, isEmailAddress, quietHoursEnd } from './alert-routing'
import { categoryForAlertFacts, fanOutInboxAndPushForHolding, getNotificationSnoozeUntil, holdingNotificationRecipients, isChannelEnabledForUser } from './inbox'
import { attemptDelivery, enqueueDelivery, waitingDeliveries } from './outbox'
import { countPushDevices, sendPushToUser } from './push'

/**
 * How an event that needs a person reaches one.
 *
 * The owner gets an in-app inbox item, an email, and browser/device push
 * notifications (held back during quiet hours unless a life may depend on it).
 * An alert that escalates and stays unanswered then goes to the deputy and to
 * the control room (see `escalation.ts`).
 */

type Payload = Record<string, unknown>

/** Notices about the holding itself. No webhook carries them, so none can subscribe to them. */
export type OwnerNoticeType = 'holding.upkeep' | 'holding.frost' | 'detection.high_severity'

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

/** Sensors that watch over lives: when one falls silent, nothing else will say that something is wrong. */
const LIFE_SAFETY_SENSORS: ReadonlySet<string> = new Set(['ups_power', 'barn_life_support', 'slurry_gas', 'battery_bms', 'fire_thermal', 'silo_thermal'] satisfies SensorKind[])

/** Whether an alert is about a life, which no preference, snooze or restriction holds back. */
export function isLifeSafetyAlert(facts: AlertFacts): boolean {
  switch (facts.kind) {
    case 'duress':
    case 'halt':
    case 'lone_worker':
    case 'move_overdue':
    case 'animals_missing':
      return true
    case 'move_aborted':
      return facts.underWay
    case 'sensors_offline':
      return facts.urgent === true
    case 'incident':
      return facts.severity === 'critical' || facts.threatKind === 'intruder' || facts.threatKind === 'power_cut'
    default:
      return false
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
        // A power cut stops ventilation and cooling, so it cannot go unanswered either.
        escalates: critical || threatKind === 'power_cut',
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
      const urgent = sensors.some(sensor => LIFE_SAFETY_SENSORS.has(text(sensor.kind)))
      return {
        facts: { kind: 'sensors_offline', occurredAt, sensors: sensors.map(sensor => text(sensor.name)).filter(Boolean), ...(urgent ? { urgent } : {}) },
        // A silent barn, gas or fire sensor may mean the barn has no power. A silent gate camera waits for the morning.
        bypassQuietHours: urgent,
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

/** The holding's name and its owner's id and address, as they are now. */
async function holdingContacts(farmId: number): Promise<{ farmName: string, ownerId: number, ownerEmail: string }> {
  const row = await db.selectFrom('farms')
    .innerJoin('users', 'users.id', '=', 'farms.user_id')
    .select(['farms.name as farm_name', 'users.id as user_id', 'users.email as email'])
    .where('farms.id', '=', farmId)
    .where('farms.deleted_at', 'is', null)
    .executeTakeFirst() as { farm_name?: unknown, user_id?: unknown, email?: unknown } | undefined
  return {
    farmName: text(row?.farm_name) || `#${farmId}`,
    ownerId: id(row?.user_id),
    ownerEmail: text(row?.email).toLowerCase(),
  }
}

export async function controlRoomUrl(farmId: number): Promise<string> {
  const row = await db.selectFrom('security_permits').select(['control_room_webhook_url'])
    .where('farm_id', '=', farmId).where('superseded_by_id', 'is', null)
    .orderBy('id', 'asc').limit(1).executeTakeFirst() as { control_room_webhook_url?: unknown } | undefined
  return text(row?.control_room_webhook_url)
}

/**
 * The language an alert is written in: the one saved for the holding's alerts,
 * else the one the reader uses their account in, else the one they signed up
 * for our news in, else English.
 */
async function alertLocale(farmId: number, email: string, userId = 0): Promise<SiteLocale> {
  const chosen = getAlertRoutingRule(farmId).locale ?? await savedAccountLocale(userId)
  if (chosen)
    return chosen
  const consent = await db.selectFrom('newsletter_consents').select(['locale'])
    .where('email', '=', email).orderBy('id', 'desc').limit(1).executeTakeFirst() as { locale?: unknown } | undefined
  return siteLocale(consent?.locale)
}

export function consoleUrl(farmId: number, facts: AlertFacts, locale: SiteLocale): string | null {
  const { kind } = facts
  // The console does not show a coercion alarm, and opening it there would give it away.
  if (kind === 'duress')
    return null
  const configured = String(config.app.url || 'https://openfarm.ing')
  const site = configured.startsWith('http') ? configured : `https://${configured}`
  const page = kind === 'finding'
    ? '/detections'
    : kind === 'move_aborted' || kind === 'move_overdue'
      ? '/herding'
      : kind === 'frost'
        ? '/weather'
        : kind === 'upkeep'
          ? (facts.items.every(item => item.code.startsWith('drone_')) ? '/drone' : '')
          : kind === 'animals_missing'
            ? '/fields'
            : '/security'
  const url = new URL(`/dashboard${page}`, site)
  url.searchParams.set('farm', String(farmId))
  if (kind === 'finding' && facts.findingId)
    url.hash = `detection-${facts.findingId}-name`
  return localizedSiteUrl(url.href, locale)
}

async function sendAlertEmail(delivery: OutboxDelivery, now?: Date): Promise<AttemptResult> {
  const recipient = delivery.target as AlertRecipient
  const facts = delivery.payload as unknown as AlertFacts
  const { farmName, ownerId, ownerEmail } = await holdingContacts(delivery.farmId)
  const to = recipient === 'owner' ? ownerEmail : getAlertRoutingRule(delivery.farmId).deputyEmail
  if (!isEmailAddress(to))
    return { accepted: false, error: `The ${recipient} has no email address.` }
  if (!isLifeSafetyAlert(facts)) {
    if (recipient === 'owner' && ownerId > 0) {
      if (!await isChannelEnabledForUser(ownerId, 'email', categoryForAlertFacts(facts), false))
        return { accepted: false, skipped: true, error: 'The owner turned these emails off.' }
      const snoozedUntil = getNotificationSnoozeUntil(ownerId, now)
      if (snoozedUntil)
        return { accepted: false, postponeUntil: new Date(snoozedUntil) }
    }
    // GDPR Art. 18: routine mail stops for a person whose processing is restricted. Alerts about a
    // life, and about an open security incident, go on under Art. 18(2).
    const routine = facts.kind === 'upkeep' || facts.kind === 'frost' || facts.kind === 'finding'
    if (routine && isSubjectProcessingRestricted(delivery.farmId, to))
      return { accepted: false, skipped: true, error: 'Processing is restricted for the recipient.' }
  }
  const locale = await alertLocale(delivery.farmId, to, recipient === 'owner' ? ownerId : 0)
  const email = await composeSecurityAlertEmail({ facts, farmName, recipient, locale, consoleUrl: consoleUrl(delivery.farmId, facts, locale) })
  // Throws when the provider refuses or cannot be reached, which puts the delivery back.
  await mail.sendOrFail({ tag: 'transactional', to, subject: email.subject, text: email.text, html: email.html })
  return { accepted: true }
}

async function sendAlertPush(delivery: OutboxDelivery): Promise<AttemptResult> {
  const userId = id(delivery.target)
  if (!userId)
    return { accepted: false, final: true, error: 'Missing target user id for push delivery.' }
  const payload = delivery.payload as {
    title?: string
    body?: string
    url?: string
    tag?: string
    severity?: 'critical' | 'high' | 'medium' | 'info'
    category?: string
    farmId?: number
  }
  const result = await sendPushToUser(userId, {
    title: text(payload.title) || 'Open Farming alert',
    body: text(payload.body),
    url: text(payload.url) || '/dashboard/notifications',
    tag: text(payload.tag) || delivery.event,
    severity: payload.severity ?? 'info',
    category: payload.category ?? 'operations',
    farmId: delivery.farmId,
  })
  if (result.delivered > 0)
    return { accepted: true }
  // Zero active push devices (or only expired endpoints now cleaned up) is settled without retrying,
  // but must never count as an accepted delivery for life-safety escalation tracking.
  if (result.attempted === 0 || result.errors.length === 0)
    return { accepted: false, final: true, error: 'No active push devices registered.' }
  return { accepted: false, error: result.errors.join('; ').slice(0, 200) }
}

/** Accepted, failed, or neither: a delivery that waits for a snooze to end or was not wanted has not failed. */
function settledAs(result: AttemptResult | undefined): boolean | null {
  return !result || result.skipped || result.postponeUntil ? null : result.accepted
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
      const attempted = await attemptDelivery(item.farmId, item.id, delivery => sendAlertEmail(delivery, options.now), options.now)
      ok = settledAs(attempted?.result)
      if (attempted && ok === false)
        log.warn(`[alerts] ${item.event} email to the ${item.target} of farm ${item.farmId} not accepted: ${attempted.result.error ?? 'unknown error'}`)
    }
    else if (item.channel === 'push') {
      const attempted = await attemptDelivery(item.farmId, item.id, sendAlertPush, options.now)
      ok = settledAs(attempted?.result)
      if (attempted && ok === false)
        log.warn(`[alerts] ${item.event} push to user ${item.target} of farm ${item.farmId} not accepted: ${attempted.result.error ?? 'unknown error'}`)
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

/**
 * Whether a missed check-in of this person would be told to nobody but
 * themselves: they own the holding and nobody else hears its alarms.
 */
export async function onlyTheyHearTheirAlarm(farmId: number, userId: number): Promise<boolean> {
  const [{ ownerId }, url, recipients] = await Promise.all([holdingContacts(farmId), controlRoomUrl(farmId), holdingNotificationRecipients(farmId, 'security:read')])
  return ownerId === userId
    && !isEmailAddress(getAlertRoutingRule(farmId).deputyEmail)
    && !url
    && subscribedWebhooks(farmId, 'lone_worker.overdue').length === 0
    && !recipients.some(recipient => recipient.userId !== userId)
}

/** The ways a holding can be reached right now, for its settings page. */
export interface AlertChannels {
  ownerEmail: string
  deputyEmail: string
  deputyPhone: string
  controlRoom: boolean
  activeWebhooks: number
  pausedWebhooks: number
  pushDevices: number
}

export async function alertChannelsFor(farmId: number): Promise<AlertChannels> {
  const rule = getAlertRoutingRule(farmId)
  const webhooks = listWebhooksForFarm(farmId)
  const [{ ownerId, ownerEmail }, url] = await Promise.all([holdingContacts(farmId), controlRoomUrl(farmId)])
  return {
    ownerEmail: isEmailAddress(ownerEmail) ? ownerEmail : '',
    deputyEmail: rule.deputyEmail,
    deputyPhone: rule.deputyPhone,
    controlRoom: Boolean(url),
    activeWebhooks: webhooks.filter(hook => hook.active).length,
    pausedWebhooks: webhooks.filter(hook => !hook.active).length,
    pushDevices: ownerId > 0 ? countPushDevices(ownerId) : 0,
  }
}

/**
 * Notifies a holding's owner and scoped team when a high-severity field finding
 * is recorded (by a drone flight or manually): writes an in-app inbox item,
 * queues a push notification and email, and publishes a live stream toast.
 */
export async function notifyHighSeverityFinding(params: {
  farmId: number
  findingId: number
  fieldId: number | null
  kind: string
  severity: string
  label: string
  now?: Date
  later?: boolean
}): Promise<void> {
  if (params.severity !== 'high' && params.severity !== 'critical')
    return
  const now = params.now ?? new Date()
  const fieldRow = params.fieldId
    ? await db.selectFrom('fields').select(['name']).where('id', '=', params.fieldId).where('farm_id', '=', params.farmId).executeTakeFirst() as { name?: unknown } | undefined
    : undefined
  const fieldName = text(fieldRow?.name) || `#${params.fieldId ?? 0}`
  const facts: Extract<AlertFacts, { kind: 'finding' }> = {
    kind: 'finding',
    occurredAt: now.toISOString(),
    findingId: params.findingId,
    field: fieldName,
    findingKind: params.kind,
    severity: params.severity,
    label: params.label,
  }
  const eventKey = `detection.high_severity:${params.findingId}`
  queueAlertEmail(params.farmId, 'detection.high_severity', 'owner', {
    facts,
    bypassQuietHours: false,
    sameAs: eventKey,
  }, eventKey, now)

  await fanOutInboxAndPushForHolding({
    farmId: params.farmId,
    event: 'detection.high_severity',
    eventKey,
    sameAs: eventKey,
    facts,
    bypassQuietHours: false,
    requiredScope: 'detections:read',
    fieldId: params.fieldId,
    now,
  })

  if (params.later)
    inBackground(`delivering finding alert ${params.findingId}`, () => deliverDueAlerts({ farmId: params.farmId }))
  else
    await deliverDueAlerts({ farmId: params.farmId, now })
}
