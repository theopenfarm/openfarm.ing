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
  /** True during civil twilight/night; triggers UAS.OPEN.060(2)(g) green flashing light check. */
  isNightFlight?: boolean
  /** Verified green flashing anti-collision light active (mandatory for EU night UAS operations). */
  greenAntiCollisionStrobeActive?: boolean
  /** Planned maximum altitude AGL (m); capped at 120 m in Open Category unless Specific authorisation permits higher. */
  plannedAltitudeAglM?: number | null
  /** Approved Specific-category altitude ceiling AGL (m), when operating above 120 m under SORA/LUC. */
  specificAuthorisationMaxAglM?: number | null
  /** Whether visual line of sight (VLOS) is required for this flight. */
  vlosRequired?: boolean
  /** Measured meteorological visibility (m) when VLOS applies. */
  visibilityM?: number | null
}

/** Full EASA registration with its 3-character private suffix, which must never be broadcast in Direct Remote ID (AMC1 Art. 14(6)). */
const EASA_PRIVATE_SUFFIX_RE = /^[A-Z]{3}[a-z0-9]{13}-[a-z0-9]{3}$/i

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
  if (!Number.isFinite(input.notamFeedAgeMinutes) || input.notamFeedAgeMinutes < 0 || input.notamFeedAgeMinutes > 60) {
    fallbackToRover = true
    reasons.push(`UAS geo-zone / NOTAM feed is stale or unreadable (${input.notamFeedAgeMinutes} min > 60 min); failing closed for aerial launch.`)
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

  // 3. EASA Direct Remote ID integrity self-check (#31, Reg. (EU) 2019/947 Art. 14 & AMC1 Art. 14(6))
  const opId = String(input.operatorRegistrationId ?? '').trim()
  if (!input.remoteIdBroadcastVerified || !opId) {
    reasons.push('EASA Direct Remote ID broadcast or Operator Registration ID not verified at dock receiver.')
  }
  else if (EASA_PRIVATE_SUFFIX_RE.test(opId)) {
    reasons.push('EASA Operator Registration ID includes the 3-character private suffix (-xxx), which must never be broadcast over Direct Remote ID (AMC1 Art. 14(6)).')
  }

  // 4. Night-flight green flashing anti-collision light (Reg. (EU) 2019/947 UAS.OPEN.060(2)(g))
  if (input.isNightFlight === true && input.greenAntiCollisionStrobeActive !== true) {
    fallbackToRover = true
    reasons.push('Night UAS operation requires a verified green flashing anti-collision light (Reg. (EU) 2019/947 UAS.OPEN.060(2)(g)).')
  }

  // 5. EASA 120 m AGL ceiling guard (Reg. (EU) 2019/947 UAS.OPEN.010(2))
  if (input.plannedAltitudeAglM !== undefined && input.plannedAltitudeAglM !== null) {
    const authCeiling = typeof input.specificAuthorisationMaxAglM === 'number' && Number.isFinite(input.specificAuthorisationMaxAglM) && input.specificAuthorisationMaxAglM > 0
      ? input.specificAuthorisationMaxAglM
      : 120
    if (!Number.isFinite(input.plannedAltitudeAglM) || input.plannedAltitudeAglM < 0) {
      reasons.push('Planned altitude AGL is non-finite or negative.')
    }
    else if (input.plannedAltitudeAglM > authCeiling) {
      reasons.push(`Planned altitude (${input.plannedAltitudeAglM} m AGL) exceeds permitted ceiling (${authCeiling} m AGL under Reg. (EU) 2019/947).`)
    }
  }

  // 6. VLOS meteorological visibility check when VLOS is mandatory
  if (input.vlosRequired === true) {
    if (typeof input.visibilityM !== 'number' || !Number.isFinite(input.visibilityM) || input.visibilityM < 1500) {
      fallbackToRover = true
      reasons.push(`VLOS requires at least 1500 m horizontal visibility (measured: ${input.visibilityM ?? 'unknown'} m); failing closed to ground rover.`)
    }
  }

  // 7. Lightning radius & wind-shear auto-ground (#33)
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
