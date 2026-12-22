import type { WebhookEventType } from '../integrations/webhooks'
import { randomUUID } from 'node:crypto'
import { log } from '@stacksjs/logging'
import { queueWebhookEvent } from '../integrations/webhooks'
import { getAlertRoutingRule } from '../notifications/alert-routing'
import { deliverDueAlerts, emailAlertFor, eventKeyOf, incidentFacts, incidentNeedsPerson, isDuress, queueAlertEmail } from '../notifications/alerts'
import { queueControlRoom, startEscalation } from '../notifications/escalation'
import { publishHoldingEvent } from '../realtime/stream-hub'
import { opsKvGet, opsKvSet } from '../sqlite-kv'

/** Raised again every few minutes for as long as nobody has settled them. */
const STANDING_EVENTS: ReadonlySet<WebhookEventType> = new Set(['herd_move.overdue', 'lone_worker.overdue'])

/** Standing events the live stream has shown. Kept as long as an unanswered alert is. */
const NS_STREAMED = 'alerts:streamed'
const STREAMED_TTL_SECONDS = 30 * 86_400

/**
 * Tells everyone who has to know about an event on a holding:
 * 1. its webhooks that subscribe to the event (an incident only when it needs
 *    somebody, not one for the diary);
 * 2. its owner, by email, when the event needs a person, with the deputy and
 *    the control room to follow if nobody answers;
 * 3. the console's live stream, every event, though one that stands until
 *    somebody settles it is shown once: repeats would push the rest out of the
 *    stream's short history.
 *
 * All of 1 and 2 is written to the outbox before anything is sent. A silent
 * coercion alarm goes to the deputy, the control room and the webhooks at
 * once, and never to the stream or the owner's own mailbox: the person
 * forcing the disarm may be reading either.
 *
 * Called by the `FanOut*` actions that app/Events.ts names, and by the jobs
 * and actions that raise an event themselves.
 */
export async function fanOutSecurityEvent(
  event: WebhookEventType,
  raw: Record<string, unknown>,
  options: { now?: Date, fetchImpl?: typeof fetch } = {},
): Promise<void> {
  const farmId = Number(raw.farm_id ?? raw.farmId ?? 0)
  if (!Number.isSafeInteger(farmId) || farmId <= 0)
    return
  // An observed model arrives as the model itself; its row is what is sent.
  const payload = typeof raw.toJSON === 'function' ? raw.toJSON() as Record<string, unknown> : raw
  const now = options.now ?? new Date()
  const concealed = isDuress(payload)
  const eventKey = eventKeyOf(event, payload) ?? `${event}:${randomUUID()}`

  if (!event.startsWith('incident.') || incidentNeedsPerson(payload))
    queueWebhookEvent(farmId, event, payload, { eventKey, concealed, now })

  const alert = emailAlertFor(event, payload, now)
  if (alert && concealed) {
    if (getAlertRoutingRule(farmId).deputyEmail)
      queueAlertEmail(farmId, event, 'deputy', alert, eventKey, now)
    queueControlRoom(farmId, event, eventKey, alert.facts, now)
  }
  else if (event === 'incident.escalated') {
    queueControlRoom(farmId, event, eventKey, incidentFacts(payload, now), now)
  }
  else if (alert) {
    queueAlertEmail(farmId, event, 'owner', alert, eventKey, now)
    if (alert.escalates)
      startEscalation(farmId, { event, eventKey, facts: alert.facts, sameAs: alert.sameAs }, now)
  }

  if (!concealed) {
    try {
      const shownKey = STANDING_EVENTS.has(event) ? `${farmId}:${eventKey}` : null
      if (shownKey === null || opsKvGet(NS_STREAMED, shownKey) === null) {
        publishHoldingEvent(farmId, event, payload)
        if (shownKey)
          opsKvSet(NS_STREAMED, shownKey, true, STREAMED_TTL_SECONDS)
      }
    }
    catch (error) {
      log.warn(`[security-fanout] live stream of farm ${farmId} missed ${event}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  await deliverDueAlerts({ farmId, now, fetchImpl: options.fetchImpl })
}
