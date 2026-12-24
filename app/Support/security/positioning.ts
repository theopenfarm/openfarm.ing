/**
 * GNSS, RTK and NTRIP integrity.
 *
 * Defends OpenFarming airframes and rovers against:
 * 1. Cheap SDR GNSS spoofing via multi-constellation vs. IMU/optical-flow/baro innovation checks.
 * 2. Poisoned community NTRIP streams (RTK2go / MITM) shifting RTCM3 reference coordinates.
 * 3. Positioning degradation (RTK Fix -> Float -> 3D) eroding boundary or standoff margins.
 */

export type PositioningFixQuality = 'rtk_fixed' | 'rtk_float' | 'dgps' | 'gnss_3d' | 'no_fix'

export interface GnssIntegritySnapshot {
  fixQuality: PositioningFixQuality
  satellitesVisible: number
  constellationCount: number
  horizontalAccuracyM: number
  /** Discrepancy between GNSS ground velocity and IMU/optical-flow velocity (m/s). */
  velocityInnovationMs: number
  /** Discrepancy between GNSS altitude and barometric/rangefinder altitude (m). */
  altitudeInnovationM: number
  /** Sudden instantaneous position jump between consecutive epochs (m). */
  positionJumpM: number
  /** C/N0 signal-to-noise spike with low variance (classic SDR repeater signature). */
  cn0AnomalyDetected?: boolean
}

export interface GnssIntegrityVerdict {
  trusted: boolean
  spoofSuspected: boolean
  degraded: boolean
  action: 'nominal' | 'inflate_margins' | 'inertial_optical_hold' | 'abort_landing'
  reasons: string[]
}

export function assessGnssIntegrity(snapshot: GnssIntegritySnapshot): GnssIntegrityVerdict {
  const reasons: string[] = []
  let spoofSuspected = false

  // A discrepancy counts whichever way it points: GNSS 10 m below the barometer is as wrong as 10 m above.
  if (Math.abs(snapshot.velocityInnovationMs) > 2.5) {
    spoofSuspected = true
    reasons.push(`GNSS vs. IMU/optical-flow velocity divergence (${Math.abs(snapshot.velocityInnovationMs).toFixed(1)} m/s > 2.5 m/s).`)
  }
  if (Math.abs(snapshot.altitudeInnovationM) > 4.0) {
    spoofSuspected = true
    reasons.push(`GNSS vs. baro/rangefinder altitude divergence (${Math.abs(snapshot.altitudeInnovationM).toFixed(1)} m > 4.0 m).`)
  }
  if (Math.abs(snapshot.positionJumpM) > 3.0) {
    spoofSuspected = true
    reasons.push(`Unphysical GNSS position jump (${Math.abs(snapshot.positionJumpM).toFixed(1)} m between epochs).`)
  }
  if (snapshot.cn0AnomalyDetected) {
    spoofSuspected = true
    reasons.push('RF C/N0 power anomaly consistent with SDR GNSS spoofing or repeater.')
  }

  if (spoofSuspected) {
    return {
      trusted: false,
      spoofSuspected: true,
      degraded: true,
      action: 'inertial_optical_hold',
      reasons,
    }
  }

  if (snapshot.fixQuality === 'no_fix' || snapshot.satellitesVisible < 6) {
    reasons.push(`Insufficient GNSS lock (${snapshot.fixQuality}, ${snapshot.satellitesVisible} satellites).`)
    return {
      trusted: false,
      spoofSuspected: false,
      degraded: true,
      action: 'abort_landing',
      reasons,
    }
  }

  if (snapshot.constellationCount < 2)
    reasons.push('Single GNSS constellation only; enable GPS + Galileo multi-constellation cross-check.')

  const degraded = snapshot.fixQuality !== 'rtk_fixed' || snapshot.horizontalAccuracyM > 0.1
  if (degraded) {
    reasons.push(`Positioning degraded (${snapshot.fixQuality}, hAcc ${snapshot.horizontalAccuracyM.toFixed(2)} m); inflating safety margins by 3x hAcc.`)
    return {
      trusted: true,
      spoofSuspected: false,
      degraded: true,
      action: 'inflate_margins',
      reasons,
    }
  }

  return {
    trusted: true,
    spoofSuspected: false,
    degraded: false,
    action: 'nominal',
    reasons,
  }
}

export interface NtripAnchorInput {
  casterUrl: string
  tlsVerified: boolean
  /** Distance between received RTCM3 base ECEF coordinate and farm's surveyed anchor (m). */
  anchorDriftM: number
  /** Distance from farm to RTK base station (km). */
  baselineKm: number
  /** Age of latest RTCM3 correction packet (seconds). */
  correctionAgeSeconds: number
}

export interface NtripAnchorVerdict {
  valid: boolean
  reasons: string[]
}

export function validateNtripAnchor(input: NtripAnchorInput): NtripAnchorVerdict {
  const reasons: string[] = []
  // The input is a request body, so a field may be missing whatever the type says.
  const casterUrl = String(input.casterUrl ?? '')
  const isLocalBase = casterUrl.startsWith('rtk-local://') || casterUrl.startsWith('radio://')
  if (!isLocalBase && (!casterUrl.startsWith('https://') && !casterUrl.startsWith('ntrips://')))
    reasons.push('NTRIP correction caster must use encrypted TLS (ntrips:// or https://) or a signed local base link.')
  if (!isLocalBase && !input.tlsVerified)
    reasons.push('NTRIP TLS certificate pinning/verification failed.')
  if (!Number.isFinite(input.anchorDriftM))
    reasons.push('RTCM3 base station anchor drift is not reported.')
  else if (Math.abs(input.anchorDriftM) > 0.25)
    reasons.push(`RTCM3 base station anchor drifted ${Math.abs(input.anchorDriftM).toFixed(2)} m (max allowed 0.25 m).`)
  if (!Number.isFinite(input.baselineKm))
    reasons.push('RTK baseline length is not reported.')
  else if (input.baselineKm > 35)
    reasons.push(`RTK baseline ${input.baselineKm.toFixed(1)} km exceeds reliable 35 km ceiling.`)
  if (!Number.isFinite(input.correctionAgeSeconds))
    reasons.push('RTCM3 correction age is not reported.')
  else if (input.correctionAgeSeconds > 10)
    reasons.push(`RTCM3 corrections stale (${input.correctionAgeSeconds}s > 10s).`)

  return { valid: reasons.length === 0, reasons }
}

export interface AccuracyMarginResult {
  extraBufferM: number
  effectiveBoundarySetbackM: number
  effectiveHumanStandoffM: number
  dockLandingPermitted: boolean
  reason?: string
}

/**
 * Automatically inflates property-line, privacy-mask, and human standoff
 * margins by `3 * hAcc` when positioning degrades below RTK Fix, and blocks
 * dock precision landing if error exceeds the dock mechanical funnel radius.
 */
export function computeAccuracyMargins(input: {
  horizontalAccuracyM: number
  baseBoundarySetbackM?: number
  baseHumanStandoffM?: number
  dockFunnelCaptureRadiusM?: number
}): AccuracyMarginResult {
  const hAcc = Math.max(0.02, Number.isFinite(input.horizontalAccuracyM) ? input.horizontalAccuracyM : 5)
  const extraBufferM = Math.round(hAcc * 3 * 100) / 100
  const baseSetback = input.baseBoundarySetbackM ?? 5
  const baseStandoff = input.baseHumanStandoffM ?? 30
  const funnelRadius = input.dockFunnelCaptureRadiusM ?? 0.65

  const dockLandingPermitted = hAcc <= funnelRadius
  return {
    extraBufferM,
    effectiveBoundarySetbackM: Math.round((baseSetback + extraBufferM) * 100) / 100,
    effectiveHumanStandoffM: Math.round((baseStandoff + extraBufferM) * 100) / 100,
    dockLandingPermitted,
    ...(!dockLandingPermitted
      ? { reason: `Horizontal accuracy ${hAcc.toFixed(2)} m exceeds dock capture funnel (${funnelRadius} m); divert to surveyed safe area.` }
      : {}),
  }
}
