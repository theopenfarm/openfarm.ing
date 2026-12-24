import { randomUUID } from 'node:crypto'
import { log } from '@stacksjs/logging'
import { opsKvDelete, opsKvList, opsKvSet } from '../sqlite-kv'
import { ingestSecurityTriggers } from './incident-ingest'
import { setIncidentLegalHold } from './incident-response'

/**
 * A disarm under duress that still has to become an incident.
 *
 * It is written down before the keypad answers, because the answer looks like
 * any other disarm: nobody at the keypad would ever learn that the alarm was
 * lost to a restart or a busy database. `DeliverAlerts` takes up what is left.
 */
interface PendingDuress {
  farmId: number
  userId: number
  enteredAt: string
  /** Set once the incident exists, so another try only adds the legal hold. */
  incidentId?: number
}

export const NS_PENDING_DURESS = 'security_duress_pending'
/** The keypad's own try gets this long before the job takes over. */
const TAKE_OVER_AFTER_MS = 30_000

export function noteDuress(farmId: number, userId: number, now = new Date()): string {
  const key = `${farmId}:${randomUUID()}`
  opsKvSet<PendingDuress>(NS_PENDING_DURESS, key, { farmId, userId, enteredAt: now.toISOString() })
  return key
}

/** Raise the incident, put it under legal hold, and only then forget the note. The key is empty when none could be written. */
export async function escalateDuress(key: string, pending: PendingDuress): Promise<void> {
  let { incidentId } = pending
  if (!incidentId) {
    const created = await ingestSecurityTriggers(pending.farmId, {
      signals: [{
        sensorName: 'Operator keypad / mobile duress',
        kind: 'dock_tamper',
        zoneLabel: 'Main residence / yard console',
        subject: 'silent_duress_disarm',
        confidence: 1.0,
      }],
    })
    if (!created.ok || !created.incident?.id)
      throw new Error('the incident was not created')
    incidentId = Number(created.incident.id)
    if (key)
      opsKvSet<PendingDuress>(NS_PENDING_DURESS, key, { ...pending, incidentId })
  }
  const held = await setIncidentLegalHold([pending.farmId], incidentId, true, `DURESS-${Date.parse(pending.enteredAt)}`, pending.userId)
  if (!held.ok)
    throw new Error(`the legal hold was refused: ${held.error}`)
  if (key)
    opsKvDelete(NS_PENDING_DURESS, key)
}

/** Take up every duress the keypad's own try did not finish. */
export async function settlePendingDuress(now = new Date()): Promise<{ raised: number, failed: number }> {
  let raised = 0
  let failed = 0
  for (const { key, value } of opsKvList<PendingDuress>(NS_PENDING_DURESS, now.getTime(), true)) {
    if (now.getTime() - Date.parse(value.enteredAt) < TAKE_OVER_AFTER_MS)
      continue
    try {
      await escalateDuress(key, value)
      raised++
    }
    catch (error) {
      failed++
      log.error(`[duress] escalation for farm ${value.farmId} failed and is tried again: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return { raised, failed }
}
