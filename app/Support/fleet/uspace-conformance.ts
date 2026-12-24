import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * EU U-Space Implementing Regulation (EU) 2021/664 Operational Conformance Gate:
 * - Art. 4: Dynamic Airspace Reconfiguration (DAR) emergency manned-aviation evacuation
 * - Art. 8: Network Identification (NetRID) stream heartbeat freshness (<= 5 s)
 * - Art. 10: 4D Flight Authorisation Volume Conformance Monitoring (horizontal, vertical, time)
 * - Art. 11: Traffic Information Service link freshness
 */

export interface UspaceConformanceInput {
  uspaceFlightAuthorisationId: string
  /** Horizontal distance outside the authorised 4D corridor boundary (m; 0 = inside). */
  horizontalDeviationM: number
  /** Vertical deviation outside authorised [minAgl, maxAgl] band (m; 0 = inside). */
  verticalDeviationM: number
  /** Authorised flight time window [start, end] ISO 8601. */
  authorisedWindowStartIso: string
  authorisedWindowEndIso: string
  /** Current telemetry timestamp ISO 8601. */
  telemetryAtIso: string
  /** Age of last confirmed Network Identification (Art. 8) broadcast to USSP (seconds). */
  networkIdHeartbeatAgeSeconds: number
  /** Age of last USSP Traffic Information Service (Art. 11) update (seconds). */
  trafficServiceAgeSeconds: number
  /** True when a Dynamic Airspace Reconfiguration (Art. 4 DAR, e.g. HEMS/police corridor) overlaps the volume. */
  dynamicAirspaceReconfigurationActive: boolean
  /** Estimated seconds required for aircraft to clear DAR volume / land safely. */
  estimatedEvacuationSeconds?: number
}

export interface UspaceConformanceVerdict {
  standard: 'EU-2021-664-USpace-Conformance-v1'
  conformanceState: 'conforming' | 'warning_adjust_track' | 'non_conforming_abort' | 'dar_immediate_evacuate'
  flightMayContinue: boolean
  immediateEvacuationRequired: boolean
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  verdictSha256: string
}

export function evaluateUspaceConformance(input: UspaceConformanceInput): UspaceConformanceVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'Implementing Regulation (EU) 2021/664 Art. 4 (Dynamic Airspace Reconfiguration - DAR)',
    'Implementing Regulation (EU) 2021/664 Art. 8 (Network Identification Service)',
    'Implementing Regulation (EU) 2021/664 Art. 10 (UAS Flight Authorisation & Conformance Monitoring)',
    'Implementing Regulation (EU) 2021/664 Art. 11 (Traffic Information Service)',
  ]

  if (!input.uspaceFlightAuthorisationId.trim()) {
    violations.push('Reg. (EU) 2021/664 Art. 10: active USSP flight authorisation ID is mandatory inside U-Space airspace.')
  }

  // 1. Dynamic Airspace Reconfiguration (Art. 4)
  let immediateEvacuationRequired = false
  if (input.dynamicAirspaceReconfigurationActive) {
    immediateEvacuationRequired = true
    violations.push('Reg. (EU) 2021/664 Art. 4: Dynamic Airspace Reconfiguration (DAR) active for manned emergency aviation; evacuate volume / land immediately.')
    if (input.estimatedEvacuationSeconds !== undefined && input.estimatedEvacuationSeconds > 60) {
      warnings.push(`Estimated DAR evacuation time (${input.estimatedEvacuationSeconds} s > 60 s): command immediate vertical landing in safe spot rather than long RTH transit.`)
    }
  }

  // 2. 4D Time Window Conformance (Art. 10)
  const startMs = Date.parse(input.authorisedWindowStartIso)
  const endMs = Date.parse(input.authorisedWindowEndIso)
  const nowMs = Date.parse(input.telemetryAtIso)
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || !Number.isFinite(nowMs) || endMs <= startMs) {
    violations.push('Reg. (EU) 2021/664 Art. 10: unreadable 4D authorisation time window or telemetry timestamp.')
  }
  else if (nowMs < startMs || nowMs > endMs) {
    violations.push('Reg. (EU) 2021/664 Art. 10: aircraft operating outside its authorised 4D U-Space time window.')
  }

  // 3. Spatial 3D Conformance (Art. 10)
  if (input.horizontalDeviationM > 30) {
    violations.push(`Reg. (EU) 2021/664 Art. 10: horizontal deviation (${input.horizontalDeviationM} m > 30 m) breached authorised 4D flight volume.`)
  }
  else if (input.horizontalDeviationM > 15) {
    warnings.push(`Horizontal deviation (${input.horizontalDeviationM} m > 15 m): approaching U-Space volume boundary; correct track immediately.`)
  }

  if (input.verticalDeviationM > 10) {
    violations.push(`Reg. (EU) 2021/664 Art. 10: vertical deviation (${input.verticalDeviationM} m > 10 m) breached authorised altitude band.`)
  }
  else if (input.verticalDeviationM > 5) {
    warnings.push(`Vertical deviation (${input.verticalDeviationM} m > 5 m): approaching altitude ceiling/floor.`)
  }

  // 4. Network Identification (Art. 8) & Traffic Information Service (Art. 11)
  if (input.networkIdHeartbeatAgeSeconds > 15) {
    violations.push(`Reg. (EU) 2021/664 Art. 8: Network Identification heartbeat stale (${input.networkIdHeartbeatAgeSeconds} s > 15 s); abort U-Space flight.`)
  }
  else if (input.networkIdHeartbeatAgeSeconds > 5) {
    warnings.push(`Network ID latency elevated (${input.networkIdHeartbeatAgeSeconds} s > 5 s): inspect LTE/USSP link.`)
  }

  if (input.trafficServiceAgeSeconds > 30) {
    violations.push(`Reg. (EU) 2021/664 Art. 11: USSP Traffic Information Service feed stale (${input.trafficServiceAgeSeconds} s > 30 s); fail closed.`)
  }

  const conformanceState: UspaceConformanceVerdict['conformanceState'] = immediateEvacuationRequired
    ? 'dar_immediate_evacuate'
    : violations.length > 0
      ? 'non_conforming_abort'
      : warnings.length > 0
        ? 'warning_adjust_track'
        : 'conforming'

  const core = {
    standard: 'EU-2021-664-USpace-Conformance-v1' as const,
    uspaceFlightAuthorisationId: input.uspaceFlightAuthorisationId.trim().slice(0, 120),
    conformanceState,
    flightMayContinue: violations.length === 0,
    immediateEvacuationRequired,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    verdictSha256: sha256Hex(canonicalJson(core)),
  }
}
