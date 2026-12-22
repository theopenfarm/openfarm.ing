import { parseSqlDateTime } from '@stacksjs/database'
import SecurityIncident from '../../Models/SecurityIncident'

/**
 * Keeping a duress alarm off the holding's own screens.
 *
 * Whoever forced the disarm may still be at the console, able to follow links
 * and guess incident numbers. For three days every action that takes an
 * incident answers for a duress alarm as if it did not exist, and the account
 * export leaves it out. The alert that went off site carries its number; after
 * that the owner can put it in evidence like any other.
 */
const CONCEAL_MS = 72 * 3_600_000

export function isConcealedDuress(incident: { threat_kind?: unknown, created_at?: unknown }, nowMs = Date.now()): boolean {
  if (incident.threat_kind !== 'duress_coercion')
    return false
  const raisedMs = parseSqlDateTime(incident.created_at)?.getTime() ?? null
  // An alarm whose time cannot be read stays hidden.
  return raisedMs === null || nowMs - raisedMs < CONCEAL_MS
}

/** The id to look an incident up by: the one asked for, or 0, which matches nothing, for a concealed alarm. */
export async function visibleIncidentId(incidentId: number): Promise<number> {
  const incident = await SecurityIncident.where('id', incidentId).first() as { threat_kind?: unknown, created_at?: unknown } | null
  return incident && isConcealedDuress(incident) ? 0 : incidentId
}
