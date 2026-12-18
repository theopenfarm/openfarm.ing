/**
 * Context-aware farm security operating modes.
 *
 * Rural holdings cannot run one static alarm profile year-round: a combine
 * returning at 23:30 during harvest is normal, whereas an unknown van at the
 * diesel bay at 02:15 is not, and lambing paddocks need quiet, low-stress
 * predator awareness without loud startle cues.
 */

export type SecurityMode
  = | 'working_day'
    | 'night_armed'
    | 'harvest_rush'
    | 'lambing_calving'
    | 'away_holiday'

export interface SecurityModePolicy {
  id: SecurityMode
  label: string
  summary: string
  /** Suppress routine daytime yard/gate motion when true. */
  suppressYardMotion: boolean
  /** Keep fire, chemical store, RTK tamper, and fence voltage active regardless. */
  criticalAssetsAlwaysArmed: boolean
  /** Allow late-night authorized machinery/harvest traffic via allowlisted fobs. */
  allowAfterHoursHarvestTraffic: boolean
  /** Restrict predator deterrence to silent / high-altitude cues (maternity stock). */
  quietMaternityDeterrence: boolean
  /** Auto-escalate unacknowledged Tier 2+ alerts to backup contact / control room. */
  autoEscalateUnacknowledged: boolean
  /** Minimum fused confidence (0..1) required to wake the farmer. */
  wakeConfidenceThreshold: number
  /** Whether randomized night verification patrols are active. */
  randomizedPatrols: boolean
}

export const SECURITY_MODES: Record<SecurityMode, SecurityModePolicy> = {
  working_day: {
    id: 'working_day',
    label: 'Working day',
    summary: 'Yard gates stay quiet while fire hotspots, chemical stores, RTK mounts, and remote fence voltage remain guarded.',
    suppressYardMotion: true,
    criticalAssetsAlwaysArmed: true,
    allowAfterHoursHarvestTraffic: true,
    quietMaternityDeterrence: false,
    autoEscalateUnacknowledged: false,
    wakeConfidenceThreshold: 0.85,
    randomizedPatrols: false,
  },
  night_armed: {
    id: 'night_armed',
    label: 'Night armed',
    summary: 'Full dusk-to-dawn perimeter fusion, diesel and machinery protection, randomized patrols, and standoff verification.',
    suppressYardMotion: false,
    criticalAssetsAlwaysArmed: true,
    allowAfterHoursHarvestTraffic: false,
    quietMaternityDeterrence: false,
    autoEscalateUnacknowledged: true,
    wakeConfidenceThreshold: 0.72,
    randomizedPatrols: true,
  },
  harvest_rush: {
    id: 'harvest_rush',
    label: 'Harvest rush',
    summary: 'Recognized combines and grain lorries pass freely after dark while field-edge diesel bowsers, full trailers, and machinery hotspots stay watched.',
    suppressYardMotion: false,
    criticalAssetsAlwaysArmed: true,
    allowAfterHoursHarvestTraffic: true,
    quietMaternityDeterrence: false,
    autoEscalateUnacknowledged: true,
    wakeConfidenceThreshold: 0.78,
    randomizedPatrols: true,
  },
  lambing_calving: {
    id: 'lambing_calving',
    label: 'Lambing / calving',
    summary: 'Elevated predator sensitivity on maternity paddocks with guardian-dog awareness and quiet high-standoff non-lethal deterrence.',
    suppressYardMotion: false,
    criticalAssetsAlwaysArmed: true,
    allowAfterHoursHarvestTraffic: false,
    quietMaternityDeterrence: true,
    autoEscalateUnacknowledged: true,
    wakeConfidenceThreshold: 0.65,
    randomizedPatrols: true,
  },
  away_holiday: {
    id: 'away_holiday',
    label: 'Away / holiday',
    summary: 'Zero-tolerance yard monitoring with immediate standoff verification and rapid escalation to a backup contact or licensed security control room.',
    suppressYardMotion: false,
    criticalAssetsAlwaysArmed: true,
    allowAfterHoursHarvestTraffic: false,
    quietMaternityDeterrence: false,
    autoEscalateUnacknowledged: true,
    wakeConfidenceThreshold: 0.60,
    randomizedPatrols: true,
  },
}

export const SECURITY_MODE_LIST: readonly SecurityModePolicy[] = [
  SECURITY_MODES.working_day,
  SECURITY_MODES.night_armed,
  SECURITY_MODES.harvest_rush,
  SECURITY_MODES.lambing_calving,
  SECURITY_MODES.away_holiday,
]

export function resolveSecurityMode(raw: unknown): SecurityModePolicy {
  const key = String(raw ?? 'night_armed').trim().toLowerCase() as SecurityMode
  return SECURITY_MODES[key] ?? SECURITY_MODES.night_armed
}

export function isValidSecurityMode(raw: unknown): raw is SecurityMode {
  return typeof raw === 'string' && raw in SECURITY_MODES
}
