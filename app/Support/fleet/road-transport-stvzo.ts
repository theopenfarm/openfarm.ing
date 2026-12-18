/**
 * German StVZO §32 / §34 & StVO §29 Agricultural Road-Transport
 * Axle-Load, Gross Weight & Over-Width Escort Compliance Guard.
 */

export interface RoadTransportStvzoInput {
  combinationLabel: string
  grossWeightTonnes: number
  heaviestSingleAxleTonnes: number
  widthMeters: number
  heightMeters: number
  lengthMeters: number
  maxDesignSpeedKmh: number
  hasSection70ExemptionPermit: boolean
  warningBoardsAndBeaconActive: boolean
}

export interface RoadTransportStvzoResult {
  combinationLabel: string
  roadLegal: boolean
  requiresSection70Permit: boolean
  requiresEscortVehicle: boolean
  violations: string[]
  recommendations: string[]
}

export function evaluateRoadTransportStvzo(input: RoadTransportStvzoInput): RoadTransportStvzoResult {
  const violations: string[] = []
  const recommendations: string[] = []

  // German StVZO §32/§34 ceilings for LoF agricultural combinations:
  // Width <= 3.00 m standard LoF (<= 2.55 m general), > 3.00 m requires §70 StVZO + §29 StVO permit; > 3.50 m escort vehicle
  const requiresSection70Permit = input.widthMeters > 3.0 || input.lengthMeters > 18.0 || input.grossWeightTonnes > 40.0
  const requiresEscortVehicle = input.widthMeters > 3.5

  if (input.grossWeightTonnes > 40.0) {
    violations.push(`Gross combination weight ${input.grossWeightTonnes} t exceeds 40.0 t StVZO §34 statutory limit.`)
  }
  if (input.heaviestSingleAxleTonnes > 11.5) {
    violations.push(`Single axle load ${input.heaviestSingleAxleTonnes} t exceeds 11.5 t maximum driven-axle limit (10.0 t non-driven).`)
  }
  if (input.heightMeters > 4.0) {
    violations.push(`Transport height ${input.heightMeters} m exceeds 4.0 m StVZO §32 statutory limit.`)
  }
  if (requiresSection70Permit && !input.hasSection70ExemptionPermit) {
    violations.push(`Dimensions (${input.widthMeters} m wide, ${input.lengthMeters} m long, ${input.grossWeightTonnes} t) require a valid §70 StVZO / §29 StVO exemption permit.`)
  }
  if (input.widthMeters > 2.55 && !input.warningBoardsAndBeaconActive) {
    violations.push('Agricultural vehicle > 2.55 m wide must display retroreflective red/white warning boards and amber rotating beacon.')
  }
  if (requiresEscortVehicle) {
    recommendations.push(`Width ${input.widthMeters} m > 3.50 m requires a lead escort vehicle with flashing warning signage on public roads.`)
  }
  if (input.maxDesignSpeedKmh > 40) {
    recommendations.push(`Combination rated at ${input.maxDesignSpeedKmh} km/h: verify valid SP (Sicherheitspruefung) brake inspection and class T/CE license.`)
  }

  if (violations.length === 0) {
    recommendations.push(`Combination cleared for public-road transit (${input.grossWeightTonnes} t, ${input.widthMeters} m wide, ${input.heightMeters} m high).`)
  }

  return {
    combinationLabel: input.combinationLabel,
    roadLegal: violations.length === 0,
    requiresSection70Permit,
    requiresEscortVehicle,
    violations,
    recommendations,
  }
}
