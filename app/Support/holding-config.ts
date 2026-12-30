import { db } from '@stacksjs/database'
import { listHarvestLots } from './agronomy/lot-traceability'
import { listFieldSprayLockouts } from './agronomy/phi-rei-lockout'
import { waitingClaim } from './drone/link'
import { listContractorTickets } from './fleet/contractor-tickets'
import { listEasaOccurrences } from './fleet/easa-occurrence'
import { listFarmApiKeys } from './integrations/scoped-keys'
import { listWebhooksForFarm } from './integrations/webhooks'
import { getAlertRoutingRule } from './notifications/alert-routing'
import { listEdgeDevices } from './security/edge-enrollment'
import { listEmergencyResponderPasses } from './security/emergency-pass'
import { listLoneWorkerSessions } from './security/lone-worker-safety'
import { isGrantExpired, listTeamGrants } from './team/access'

/**
 * Which features a holding actually has set up or recorded data for.
 *
 * The sidebar, top bar and overview use this to show only what belongs to
 * this account, tucking unused modules under "More tools" until needed.
 */
export interface HoldingActiveModules {
  hasHolding: boolean
  hasFields: boolean
  hasFlights: boolean
  hasDetections: boolean
  hasHerding: boolean
  hasSecurity: boolean
  hasSeasons: boolean
  hasTrees: boolean
  hasSustainability: boolean
  hasSurveys: boolean
  hasDrone: boolean
  hasCapabilities: boolean
  hasFleet: boolean
  hasPublicPage: boolean
  hasTeam: boolean
  hasIntegrations: boolean
  hasMultipleHoldings: boolean
}

export const EMPTY_HOLDING_MODULES: HoldingActiveModules = {
  hasHolding: false,
  hasFields: false,
  hasFlights: false,
  hasDetections: false,
  hasHerding: false,
  hasSecurity: false,
  hasSeasons: false,
  hasTrees: false,
  hasSustainability: false,
  hasSurveys: false,
  hasDrone: false,
  hasCapabilities: false,
  hasFleet: false,
  hasPublicPage: false,
  hasTeam: false,
  hasIntegrations: false,
  hasMultipleHoldings: false,
}

async function hasFarmRow(table: string, farmId: number, extra?: (q: any) => any): Promise<boolean> {
  try {
    let query = (db as any).selectFrom(table).select(['id']).where('farm_id', '=', farmId)
    if (extra)
      query = extra(query)
    const row = await query.limit(1).executeTakeFirst()
    return Boolean(row)
  }
  catch {
    return false
  }
}

async function activeCapabilitySlugs(farmId: number): Promise<Set<string>> {
  try {
    const rows = await (db as any)
      .selectFrom('farm_capabilities')
      .select(['feature_slug', 'status'])
      .where('farm_id', '=', farmId)
      .where('status', '!=', 'disabled')
      .execute() as Array<{ feature_slug?: string }>
    return new Set(rows.map(row => String(row.feature_slug ?? '')).filter(Boolean))
  }
  catch {
    return new Set()
  }
}

function safelySync<T>(fn: () => T, fallback: T): T {
  try {
    return fn()
  }
  catch {
    return fallback
  }
}

/**
 * Inspect what a holding has configured so navigation and dashboard cards stay
 * minimal and match the farmer's real setup. Never throws on missing tables.
 */
export async function holdingActiveModules(
  farmId: number | null | undefined,
  options: { holdingsCount?: number } = {},
): Promise<HoldingActiveModules> {
  const hasMultipleHoldings = (options.holdingsCount ?? 0) > 1
  if (!farmId || !Number.isSafeInteger(farmId) || farmId <= 0) {
    return { ...EMPTY_HOLDING_MODULES, hasMultipleHoldings }
  }

  const [
    hasFields,
    hasFlights,
    hasDetections,
    hasHerdRows,
    hasHerdMoves,
    hasSensors,
    hasIncidents,
    hasPresences,
    hasSeasons,
    hasTrees,
    hasSurveys,
    hasDroneRow,
    hasPublicPage,
    capabilitySlugs,
  ] = await Promise.all([
    hasFarmRow('fields', farmId),
    hasFarmRow('missions', farmId),
    hasFarmRow('detections', farmId),
    hasFarmRow('herds', farmId, q => q.where('status', '!=', 'archived')),
    hasFarmRow('herd_moves', farmId),
    hasFarmRow('security_sensors', farmId),
    hasFarmRow('security_incidents', farmId),
    hasFarmRow('authorized_presences', farmId),
    hasFarmRow('field_seasons', farmId),
    hasFarmRow('tree_offerings', farmId),
    hasFarmRow('survey_evidence', farmId),
    hasFarmRow('drones', farmId),
    hasFarmRow('farm_profiles', farmId),
    activeCapabilitySlugs(farmId),
  ])

  const nowMs = Date.now()
  const hasWaitingDrone = Boolean(safelySync(() => waitingClaim(farmId), null))
  const hasDrone = hasDroneRow || hasWaitingDrone
  const hasCapabilities = capabilitySlugs.size > 0
  const hasHerding = hasHerdRows || hasHerdMoves || capabilitySlugs.has('automated-herding')
  const hasEmergencyPass = safelySync(() => listEmergencyResponderPasses(farmId).length > 0, false)
  const hasActiveLoneWorker = safelySync(() => listLoneWorkerSessions(farmId).some(shift => shift.status !== 'closed'), false)
  const hasEdgeDevices = safelySync(() => listEdgeDevices(farmId).length > 0, false)
  const hasSecurity = hasSensors
    || hasIncidents
    || hasPresences
    || hasEmergencyPass
    || hasActiveLoneWorker
    || hasEdgeDevices
    || capabilitySlugs.has('intruder-detection')
    || capabilitySlugs.has('non-lethal-protection')
  const hasTickets = safelySync(() => listContractorTickets(farmId).length > 0, false)
  const hasOccurrences = safelySync(() => listEasaOccurrences(farmId).length > 0, false)
  const hasFleet = hasDrone || hasTickets || hasOccurrences
  const hasSprayLocks = safelySync(() => listFieldSprayLockouts(farmId).length > 0, false)
  const hasLots = safelySync(() => listHarvestLots(farmId).length > 0, false)
  const hasSustainability = hasFlights || hasSprayLocks || hasLots
  const hasTeam = safelySync(
    () => listTeamGrants(farmId).some(grant => !grant.revokedAt && !isGrantExpired(grant.expiresAt, nowMs)),
    false,
  )
  const hasWebhooks = safelySync(() => listWebhooksForFarm(farmId).length > 0, false)
  const hasApiKeys = safelySync(() => listFarmApiKeys(farmId).some(key => !key.revokedAt), false)
  const hasDeputy = safelySync(() => {
    const routing = getAlertRoutingRule(farmId)
    return Boolean(routing.deputyEmail || routing.deputyPhone)
  }, false)
  const hasIntegrations = hasWebhooks || hasApiKeys || hasDeputy

  return {
    hasHolding: true,
    hasFields,
    hasFlights,
    hasDetections,
    hasHerding,
    hasSecurity,
    hasSeasons,
    hasTrees,
    hasSustainability,
    hasSurveys,
    hasDrone,
    hasCapabilities,
    hasFleet,
    hasPublicPage,
    hasTeam,
    hasIntegrations,
    hasMultipleHoldings,
  }
}
