import { requireFacts } from '../assessment-refusal'
import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * EASA SORA 2.5 Operational Volume, Contingency Volume, Ground Risk Buffer (GRB)
 * & Adjacent-Area Containment Geometry Gate (Reg. (EU) 2019/947 Art. 11 &
 * EASA SORA 2.5 Annex B/C Quantitative Buffer Calculation).
 */

export interface GeoCagingGrbInput {
  aircraftType: 'multirotor' | 'fixed_wing'
  cruiseSpeedMs: number
  flightHeightAglM: number
  /** Pilot/autopilot reaction time before contingency termination (s). */
  reactionTimeSeconds: number
  /** Horizontal GPS/RTK position error margin (m). */
  gnssErrorMarginM: number
  /** Declared contingency volume horizontal width outside flight geography (m). */
  declaredContingencyWidthM: number
  /** Declared Ground Risk Buffer (GRB) horizontal width outside contingency volume (m). */
  declaredGroundRiskBufferM: number
  /** FTS parachute recovery: wind speed (m/s) and, required with a parachute, canopy sink rate (m/s). */
  ftsParachuteEquipped: boolean
  windSpeedMs: number
  parachuteSinkRateMs?: number
  /** True when FTS triggers automatically inside Contingency Volume before breaching GRB. */
  ftsTriggersInsideContingencyVolume: boolean
  /** True when Operational Volume + GRB remain completely clear of uninvolved roads/dwellings. */
  grbClearOfUninvolvedPersonsAndRoads: boolean
}

export interface GeoCagingGrbVerdict {
  standard: 'EASA-SORA-2.5-GeoCaging-GRB-v1'
  compliant: boolean
  minContingencyWidthM: number
  minGroundRiskBufferM: number
  totalSafetyBufferM: number
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  verdictSha256: string
}

/** A minimum shown to one decimal, rounded up so the shown figure is always enough. */
const shownMinimum = (metres: number): number => Math.ceil(Number((metres * 10).toFixed(6))) / 10

export function evaluateGeoCagingAndGrb(input: GeoCagingGrbInput): GeoCagingGrbVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'Implementing Regulation (EU) 2019/947 Art. 11 (SORA 2.5 Flight Geography, Contingency Volume & Ground Risk Buffer)',
    'EASA SORA 2.5 Step #9 (Adjacent Area & Airspace Containment / Programmable Geo-Caging)',
  ]

  const g = 9.81
  const decelMs2 = input.aircraftType === 'multirotor' ? 4.0 : 2.0
  const contingencyWidthM = input.cruiseSpeedMs * input.reactionTimeSeconds
    + (input.cruiseSpeedMs * input.cruiseSpeedMs) / (2 * decelMs2)
    + input.gnssErrorMarginM
  const minContingencyWidthM = shownMinimum(contingencyWidthM)

  const ballisticDropM = input.cruiseSpeedMs * Math.sqrt((2 * Math.max(0, input.flightHeightAglM)) / g)
  if (input.ftsParachuteEquipped)
    requireFacts('the parachute drift depends on it', { parachuteSinkRateMs: input.parachuteSinkRateMs })
  const parachuteDriftM = input.ftsParachuteEquipped
    ? input.windSpeedMs * (input.flightHeightAglM / input.parachuteSinkRateMs!)
    : 0
  // SORA 2.5 rule: at least 1:1 height rule for multirotors or ballistic/parachute drift, whichever is greater
  const oneToOneM = input.flightHeightAglM
  const groundRiskBufferM = Math.max(oneToOneM, ballisticDropM, parachuteDriftM)
  const minGroundRiskBufferM = shownMinimum(groundRiskBufferM)
  const totalSafetyBufferM = Number((minContingencyWidthM + minGroundRiskBufferM).toFixed(1))

  if (input.declaredContingencyWidthM < contingencyWidthM) {
    violations.push(`SORA 2.5 Contingency Volume: declared width (${input.declaredContingencyWidthM} m) is below the calculated ${minContingencyWidthM} m stopping/reaction distance.`)
  }
  if (input.declaredGroundRiskBufferM < groundRiskBufferM) {
    violations.push(`SORA 2.5 Ground Risk Buffer (GRB): declared buffer (${input.declaredGroundRiskBufferM} m) is below the required ${minGroundRiskBufferM} m (1:1 / ballistic / parachute drift).`)
  }
  if (!input.ftsTriggersInsideContingencyVolume) {
    violations.push('SORA 2.5 Step #9: programmable geo-caging / FTS must trigger inside the Contingency Volume before the aircraft can exit into the Ground Risk Buffer.')
  }
  if (!input.grbClearOfUninvolvedPersonsAndRoads) {
    violations.push('SORA 2.5 Ground Risk: the combined Operational Volume and Ground Risk Buffer must stay clear of uninvolved assemblies, dwellings, and public highways.')
  }

  const core = {
    standard: 'EASA-SORA-2.5-GeoCaging-GRB-v1' as const,
    aircraftType: input.aircraftType,
    compliant: violations.length === 0,
    minContingencyWidthM,
    minGroundRiskBufferM,
    totalSafetyBufferM,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    verdictSha256: sha256Hex(canonicalJson(core)),
  }
}
