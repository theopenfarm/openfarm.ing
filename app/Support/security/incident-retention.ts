import { db } from '@stacksjs/database'
import { dispatch } from '@stacksjs/events'
import SecurityIncident from '../../Models/SecurityIncident'
import { forgetIncidentAlerts } from '../notifications/escalation'
import { queryFallback } from '../query-fallback'
import { dropHoldingEvents } from '../realtime/stream-hub'
import { purgedResponseLog } from './incident-record'
import { INCIDENT_DISMISS_REASONS } from './incident-response'
import { incidentPurgeReceipt, isIncidentEligibleForPurge } from './privacy'

const safely = queryFallback('security')
const PURGE_PAGE = 200

/**
 * GDPR retention job: automatically purges expired security incidents that are
 * NOT under an active Legal Hold, writing cryptographic deletion receipts.
 */
export async function purgeExpiredIncidents(now = new Date()): Promise<{ purged: number, skippedLegalHold: number }> {
  const nowIso = now.toISOString()
  const skippedLegalHold = await safely(
    async () => Number(await SecurityIncident.whereNull('purged_at').where('legal_hold', true).whereNotNull('retention_expires_at').where('retention_expires_at', '>', '').where('retention_expires_at', '<=', nowIso).count()),
    0,
  )
  let purged = 0
  // Every expired incident, a page at a time: what is left over is kept past its date.
  for (let after = 0; ;) {
    const page = await safely(
      () => SecurityIncident.where('id', '>', after).whereNull('purged_at').where('legal_hold', false).whereNotNull('retention_expires_at').where('retention_expires_at', '>', '').where('retention_expires_at', '<=', nowIso).orderBy('id', 'asc').limit(PURGE_PAGE).get() as unknown as Promise<any[]>,
      [],
    )
    purged += await purgePage(page, now)
    if (page.length < PURGE_PAGE)
      return { purged, skippedLegalHold }
    after = Number(page.at(-1)!.id)
  }
}

async function purgePage(rows: any[], now: Date): Promise<number> {
  const nowIso = now.toISOString()
  let purged = 0
  for (const row of rows) {
    if (Boolean(row.legal_hold) || !isIncidentEligibleForPurge(row, now))
      continue

    const deletionReceiptHash = incidentPurgeReceipt(String(row.evidence_sha256 ?? ''), 'gdpr.retention_purged', Number(row.id), Number(row.farm_id), nowIso)

    // Preserve `evidence_sha256` intact so the next incident's `prev_hash` chain remains valid.
    // Atomic WHERE legal_hold = false AND purged_at IS NULL prevents TOCTOU race with concurrent setIncidentLegalHold.
    const claimed = await db.updateTable('security_incidents')
      .set({
        fused_triggers: '[]',
        response_log: purgedResponseLog(row.response_log),
        // A dismissal reason is one of our own words; anything else was typed.
        feedback_label: (INCIDENT_DISMISS_REASONS as readonly string[]).includes(String(row.feedback_label)) ? row.feedback_label : '',
        summary: 'Retention window elapsed; media and raw trigger data purged under GDPR Art. 6(1)(f).',
        purged_at: nowIso,
        purge_receipt_sha256: deletionReceiptHash,
        updated_at: nowIso,
      })
      .where('id', '=', Number(row.id))
      .where('farm_id', '=', Number(row.farm_id))
      .where('legal_hold', '=', false)
      .where('purged_at', 'is', null)
      .returning(['id'])
      .executeTakeFirst()
    if (claimed) {
      purged++
      const [farmId, id] = [Number(row.farm_id), Number(row.id)]
      // The same data waits in the live stream's buffer and in the outbox.
      dropHoldingEvents(farmId, event => event.event.startsWith('incident.') && Number(event.data?.id) === id)
      forgetIncidentAlerts(farmId, id)
      // Only that it was purged: the listeners must not pass on what was deleted.
      void Promise.resolve(dispatch('securityincident:updated', { id, farm_id: farmId, threat_kind: row.threat_kind, purged_at: nowIso, updated_at: nowIso } as any)).catch(() => {})
    }
  }

  return purged
}
