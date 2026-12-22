import type { AlertFacts } from '../../Mail/SecurityAlertEmail'
import type { WebhookEventType } from '../integrations/webhooks'
import { db } from '@stacksjs/database'
import { dispatch } from '@stacksjs/events'
import { log } from '@stacksjs/logging'
import SecurityIncident from '../../Models/SecurityIncident'
import { subscribedWebhooks } from '../integrations/webhooks'
import { listLoneWorkerSessions } from '../security/lone-worker-safety'
import { amendIncident, safeJsonArray } from '../security/incident-record'
import { opsKvDeleteKeys, opsKvList, opsKvSetIfAbsent, opsKvUpdate } from '../sqlite-kv'
import { getAlertRoutingRule } from './alert-routing'
import { controlRoomUrl, queueAlertEmail } from './alerts'
import { dropDeliveries, enqueueDelivery } from './outbox'

/**
 * An alert nobody answers goes on: to the deputy once the holding's delay has
 * passed, then to its control room. Answering it ends that.
 *
 * Each step is a delivery in the outbox under an id of its own and is marked
 * here once queued, so a run that is repeated or cut short neither skips a
 * step nor takes it twice.
 */

type EscalatingFacts = Extract<AlertFacts, { kind: 'incident' | 'lone_worker' | 'move_overdue' }>

interface Escalation {
  farmId: number
  event: WebhookEventType
  eventKey: string
  sameAs?: string
  facts: EscalatingFacts
  raisedAt: string
  /** When the deputy step was taken; null once passed over because there is no deputy. */
  deputyAt?: string | null
  /** Answered, or every step taken. */
  endedAt?: string
}

const NS_ESCALATIONS = 'alerts:escalations'
/** Longer than an alert can be raised again for the same cause, so it does not start over. */
const ESCALATION_TTL_SECONDS = 30 * 86_400

/** The control room waits this long after the deputy when the holding has not set it. */
const DEFAULT_CONTROL_ROOM_SECONDS = 90

export function startEscalation(farmId: number, alert: { event: WebhookEventType, eventKey: string, facts: AlertFacts, sameAs?: string }, now: Date): void {
  opsKvSetIfAbsent<Escalation>(NS_ESCALATIONS, `${farmId}:${alert.eventKey}`, {
    farmId,
    event: alert.event,
    eventKey: alert.eventKey,
    ...(alert.sameAs ? { sameAs: alert.sameAs } : {}),
    facts: alert.facts as EscalatingFacts,
    raisedAt: now.toISOString(),
  }, ESCALATION_TTL_SECONDS, now.getTime())
}

/** Post an alert to the holding's control room; the address and its signature are settled when it is sent. */
export function queueControlRoom(farmId: number, event: WebhookEventType, eventKey: string, facts: AlertFacts, now: Date): boolean {
  return enqueueDelivery({
    farmId,
    id: `${eventKey}:control_room`,
    channel: 'control_room',
    target: 'control_room',
    event,
    payload: { farmId, ...facts },
    ...(facts.kind === 'duress' ? { concealed: true } : {}),
  }, { now })
}

/** What names an incident's control-room delivery, whether a person or the clock escalated it. */
export const incidentEscalationKey = (incidentId: number) => `incident.escalated:${incidentId}`

/** Whether calling the control room on an incident would tell anyone. */
export async function canEscalateIncident(farmId: number): Promise<boolean> {
  return subscribedWebhooks(farmId, 'incident.escalated').length > 0 || Boolean(await controlRoomUrl(farmId))
}

/** A response a person gave. What the system logged, and a legal hold, answer nothing. */
function answeredByPerson(responseLog: string | null): boolean {
  return safeJsonArray(responseLog).some(entry => String(entry.actor ?? '').startsWith('user:') && !String(entry.action ?? '').startsWith('legal_hold'))
}

async function stillUnanswered({ farmId, facts }: Escalation): Promise<boolean> {
  if (facts.kind === 'incident') {
    const row = await db.selectFrom('security_incidents').select(['status', 'response_log', 'purged_at'])
      .where('id', '=', facts.incidentId).where('farm_id', '=', farmId)
      .executeTakeFirst() as { status: string | null, response_log: string | null, purged_at: string | null } | undefined
    return Boolean(row) && !row!.purged_at && ['open', 'verifying'].includes(String(row!.status)) && !answeredByPerson(row!.response_log)
  }
  if (facts.kind === 'lone_worker')
    return listLoneWorkerSessions(farmId).some(session => session.status === 'overdue_escalated' && session.workerId === facts.worker && session.nextDueAt === facts.dueAt)
  const move = await db.selectFrom('herd_moves').select(['status'])
    .where('id', '=', facts.moveId).where('farm_id', '=', farmId).executeTakeFirst() as { status: string | null } | undefined
  return move?.status === 'flying'
}

async function controlRoomDelaySeconds(farmId: number): Promise<number> {
  const row = await db.selectFrom('security_permits').select(['auto_escalate_seconds'])
    .where('farm_id', '=', farmId).where('superseded_by_id', 'is', null)
    .orderBy('id', 'asc').limit(1).executeTakeFirst() as { auto_escalate_seconds?: unknown } | undefined
  return Number(row?.auto_escalate_seconds ?? DEFAULT_CONTROL_ROOM_SECONDS)
}

function mark(escalation: Escalation, change: Pick<Escalation, 'deputyAt' | 'endedAt'>, now: Date): void {
  opsKvUpdate<Escalation, void>(NS_ESCALATIONS, `${escalation.farmId}:${escalation.eventKey}`, current => ({
    value: { ...(current ?? escalation), ...change },
    ttlSeconds: ESCALATION_TTL_SECONDS,
    result: undefined,
  }), now.getTime())
}

async function logStep(escalation: Escalation, action: string, status: string | undefined, now: Date): Promise<void> {
  if (escalation.facts.kind !== 'incident')
    return
  const { incidentId } = escalation.facts
  const amended = await amendIncident([escalation.farmId], incidentId, row => ['open', 'verifying'].includes(String(row.status))
    ? { entry: { actor: 'system:escalation', action }, ...(status ? { set: { status } } : {}) }
    : { ok: false, status: 409, error: 'Already answered.' }, now)
  if (amended.ok && status) {
    const fresh = await SecurityIncident.find(incidentId) as any
    if (fresh)
      await dispatch('securityincident:updated', { ...(typeof fresh.toJSON === 'function' ? fresh.toJSON() : fresh), previous_status: amended.before.status })
  }
}

async function advance(escalation: Escalation, now: Date): Promise<number> {
  if (!await stillUnanswered(escalation)) {
    mark(escalation, { endedAt: now.toISOString() }, now)
    return 0
  }
  const { farmId, facts, eventKey } = escalation
  const rule = getAlertRoutingRule(farmId)
  const deputyDueMs = Date.parse(escalation.raisedAt) + rule.escalateAfterMinutes * 60_000
  if (now.getTime() < deputyDueMs)
    return 0

  let steps = 0
  let deputyAt = escalation.deputyAt
  if (deputyAt === undefined) {
    deputyAt = rule.deputyEmail ? now.toISOString() : null
    if (rule.deputyEmail) {
      queueAlertEmail(farmId, escalation.event, 'deputy', { facts, sameAs: escalation.sameAs, bypassQuietHours: true }, eventKey, now)
      steps++
    }
    mark(escalation, { deputyAt }, now)
    if (rule.deputyEmail)
      await logStep(escalation, 'deputy_alerted', undefined, now)
  }

  // With no deputy to wait for, the control room is next at once.
  if (deputyAt && now.getTime() < Date.parse(deputyAt) + await controlRoomDelaySeconds(farmId) * 1000)
    return steps
  const isIncident = facts.kind === 'incident'
  if (await controlRoomUrl(farmId)) {
    if (isIncident)
      queueControlRoom(farmId, 'incident.escalated', incidentEscalationKey(facts.incidentId), facts, now)
    else
      queueControlRoom(farmId, escalation.event, eventKey, facts, now)
    steps++
  }
  // The status says somebody outside was told, so it is set only when that is so.
  if (isIncident && await canEscalateIncident(farmId))
    await logStep(escalation, 'escalated_unanswered', 'escalated', now)
  mark(escalation, { endedAt: now.toISOString() }, now)
  return steps
}

/** Drop whatever is still waiting to be said about an incident whose data is being purged. */
export function forgetIncidentAlerts(farmId: number, incidentId: number): void {
  dropDeliveries(farmId, ({ event, payload }) => (event.startsWith('incident.') && Number(payload.id) === incidentId) || Number(payload.incidentId) === incidentId)
  opsKvDeleteKeys(NS_ESCALATIONS, [`${farmId}:incident.created:${incidentId}`])
}

/** Take every step that is due. One holding's failure is reported and the rest go on. */
export async function runEscalations(now = new Date()): Promise<{ steps: number, failed: number }> {
  let steps = 0
  let failed = 0
  for (const { value: escalation } of opsKvList<Escalation>(NS_ESCALATIONS, now.getTime())) {
    if (escalation.endedAt)
      continue
    try {
      steps += await advance(escalation, now)
    }
    catch (error) {
      failed++
      log.error(`[alerts] escalating ${escalation.eventKey} of farm ${escalation.farmId} failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return { steps, failed }
}
