/**
 * Airspace, U-Space / NOTAM / TFR pre-flight gating, cooperative ADS-B / FLARM
 * Detect-and-Avoid (DAA), EASA Direct Remote ID integrity audit, passive legal
 * counter-rogue-drone detection, and lightning-radius auto-grounding (#29-#33).
 */

export interface AirspaceFeedSnapshot {
  /** Age of latest DIPUL / U-Space / NOTAM geo-zone cache (minutes). */
  notamFeedAgeMinutes: number
  activeTemporaryRestrictionOverlap: boolean
  activeRestrictionRef?: string | null
  /** Nearest manned aircraft detected by dock ADS-B (1090 MHz) or FLARM (868 MHz). */
  nearestMannedTrafficDistanceKm?: number | null
  /** Left out when the receiver gives none; the aircraft then counts as low. */
  nearestMannedTrafficAltitudeAglM?: number | null
  nearestMannedTrafficCallsign?: string | null
  /** EASA Direct Remote ID self-check at dock receiver. */
  remoteIdBroadcastVerified: boolean
  operatorRegistrationId?: string | null
  /** Nearest lightning strike (km) from regional lightning network. */
  nearestLightningKm?: number | null
  /** Measured anemometer gust delta over 60 seconds (m/s). */
  windShearGustDeltaMs?: number
}

export interface AirspaceGateVerdict {
  aerialPermitted: boolean
  immediateDescendYield: boolean
  isolateDockAcSurgeRelay: boolean
  fallbackToRover: boolean
  reasons: string[]
}

export function evaluateAirspaceGate(input: AirspaceFeedSnapshot): AirspaceGateVerdict {
  const reasons: string[] = []
  let immediateDescendYield = false
  let isolateDockAcSurgeRelay = false
  let fallbackToRover = false

  // 1. Live UAS Geographical Zones / NOTAM / TFR gate (#29)
  if (input.notamFeedAgeMinutes > 60) {
    fallbackToRover = true
    reasons.push(`UAS geo-zone / NOTAM feed is stale (${input.notamFeedAgeMinutes} min > 60 min); failing closed for aerial launch.`)
  }
  if (input.activeTemporaryRestrictionOverlap) {
    fallbackToRover = true
    reasons.push(`Active temporary flight restriction / police / medevac zone overlaps holding (${input.activeRestrictionRef ?? 'TFR'}).`)
  }

  // 2. Cooperative ADS-B / FLARM Detect-and-Avoid yield (#30)
  const mannedDist = input.nearestMannedTrafficDistanceKm ?? Number.POSITIVE_INFINITY
  const reportedAlt = input.nearestMannedTrafficAltitudeAglM
  const mannedAlt = typeof reportedAlt === 'number' && Number.isFinite(reportedAlt) ? reportedAlt : null
  if (mannedDist < 3.0 && (mannedAlt === null || mannedAlt < 300)) {
    immediateDescendYield = true
    fallbackToRover = true
    reasons.push(
      `Low-altitude manned aircraft (${input.nearestMannedTrafficCallsign ?? 'ADS-B/FLARM'}) at ${mannedDist.toFixed(1)} km / ${mannedAlt === null ? 'unknown altitude' : `${Math.round(mannedAlt)} m AGL`}: yielding airspace immediately.`,
    )
  }

  // 3. EASA Direct Remote ID integrity self-check (#31)
  if (!input.remoteIdBroadcastVerified || !input.operatorRegistrationId) {
    reasons.push('EASA Direct Remote ID broadcast or Operator Registration ID not verified at dock receiver.')
  }

  // 4. Lightning radius & wind-shear auto-ground (#33)
  if ((input.nearestLightningKm ?? Number.POSITIVE_INFINITY) <= 15) {
    immediateDescendYield = true
    isolateDockAcSurgeRelay = true
    fallbackToRover = true
    reasons.push(`Lightning detected ${input.nearestLightningKm} km away (<= 15 km): grounding fleet and isolating dock AC surge relay.`)
  }
  if (Math.abs(input.windShearGustDeltaMs ?? 0) >= 8.0) {
    immediateDescendYield = true
    fallbackToRover = true
    reasons.push(`Severe wind-shear gust spike (${input.windShearGustDeltaMs} m/s): grounding aerial fleet.`)
  }

  return {
    aerialPermitted: reasons.length === 0,
    immediateDescendYield,
    isolateDockAcSurgeRelay,
    fallbackToRover,
    reasons,
  }
}

export interface PassiveDroneSighting {
  observedRemoteId?: string | null
  registeredFleetRemoteIds: readonly string[]
  rfSignatureConfidence: number
  acousticRotorConfidence: number
  estimatedAltitudeM?: number
  overHoldingBoundary: boolean
}

/**
 * Passive, strictly legal counter-rogue-drone classifier (#32).
 * Detects unauthorized third-party scouting/poaching drones via Remote ID,
 * passive RF, and rotor acoustics. Never performs illegal RF jamming.
 */
export function classifyPassiveDroneSighting(sighting: PassiveDroneSighting): {
  isRogueDrone: boolean
  confidence: number
  countermeasurePolicy: 'passive_log_and_alert_only'
  summary: string
} {
  if (sighting.observedRemoteId && sighting.registeredFleetRemoteIds.includes(sighting.observedRemoteId)) {
    return {
      isRogueDrone: false,
      confidence: 0,
      countermeasurePolicy: 'passive_log_and_alert_only',
      summary: `Recognized OpenFarming fleet aircraft (${sighting.observedRemoteId}).`,
    }
  }

  const fused = 1 - (1 - Math.max(0, Math.min(1, sighting.rfSignatureConfidence)))
    * (1 - Math.max(0, Math.min(1, sighting.acousticRotorConfidence)))
  const confidence = Math.round(fused * 1000) / 1000
  const isRogueDrone = sighting.overHoldingBoundary && confidence >= 0.72

  return {
    isRogueDrone,
    confidence,
    countermeasurePolicy: 'passive_log_and_alert_only',
    summary: isRogueDrone
      ? `Unauthorized third-party drone detected over holding (${sighting.observedRemoteId ? `Remote ID ${sighting.observedRemoteId}` : 'no Remote ID broadcast'}, ${Math.round(confidence * 100)}% confidence). Passive forensic logging and alert issued; no active RF interference.`
      : 'Low-confidence or off-property UAS sighting logged without escalation.',
  }
}
