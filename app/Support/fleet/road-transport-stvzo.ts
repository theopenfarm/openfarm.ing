/**
 * German StVZO §32 / §34 & StVO §29 Agricultural Road-Transport
 * Axle-Load (10.0 t non-driven / 11.5 t driven), Gross Weight & Over-Width Escort Compliance Guard.
 */

export interface RoadTransportStvzoInput {
  combinationLabel: string
  grossWeightTonnes: number
  heaviestSingleAxleTonnes: number
  widthMeters: number
  heightMeters: number
  lengthMeters: number
  maxDesignSpeedKmh: number
  /** This and the three below count as a no when unknown, which is the stricter reading. */
  hasSection70ExemptionPermit?: boolean
  warningBoardsAndBeaconActive?: boolean
  axleIsDriven?: boolean
  escortVehicleAssigned?: boolean
  /** Farm produce on a farm vehicle: such a load may stand higher than 4 m (StVO §22(2)). The vehicle itself may not. */
  loadIsFarmProduce?: boolean
  /** The route uses an Autobahn or Kraftfahrstraße, where 4 m high and 2.55 m wide is the limit for every load (StVO §18(1)). */
  usesMotorway?: boolean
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

  const invalid = !Number.isFinite(input.grossWeightTonnes) || input.grossWeightTonnes <= 0
    || !Number.isFinite(input.heaviestSingleAxleTonnes) || input.heaviestSingleAxleTonnes <= 0
    || !Number.isFinite(input.widthMeters) || input.widthMeters <= 0
    || !Number.isFinite(input.heightMeters) || input.heightMeters <= 0
    || !Number.isFinite(input.lengthMeters) || input.lengthMeters <= 0
    || !Number.isFinite(input.maxDesignSpeedKmh) || input.maxDesignSpeedKmh <= 0

  if (invalid) {
    return {
      combinationLabel: input.combinationLabel,
      roadLegal: false,
      requiresSection70Permit: true,
      requiresEscortVehicle: true,
      violations: ['Non-finite or non-positive vehicle weight/dimension telemetry; public-road transit blocked fail-closed.'],
      recommendations: ['Verify weighbridge ticket and transport dimensions before entering public roads.'],
    }
  }

  // German StVZO §32/§34 ceilings for LoF agricultural combinations
  const axleLimitT = input.axleIsDriven ? 11.5 : 10.0
  const requiresSection70Permit = input.widthMeters > 3.0 || input.lengthMeters > 18.0 || input.grossWeightTonnes > 40.0
  const requiresEscortVehicle = input.widthMeters > 3.5

  if (input.grossWeightTonnes > 40.0 && !input.hasSection70ExemptionPermit) {
    violations.push(`Gross combination weight ${input.grossWeightTonnes} t exceeds 40.0 t StVZO §34 statutory limit without §70/§29 permit.`)
  }
  else if (input.grossWeightTonnes > 44.0) {
    violations.push(`Gross combination weight ${input.grossWeightTonnes} t exceeds 44.0 t permitted agricultural heavy-load ceiling.`)
  }

  if (input.heaviestSingleAxleTonnes > axleLimitT) {
    violations.push(`Single axle load ${input.heaviestSingleAxleTonnes} t exceeds ${axleLimitT.toFixed(1)} t StVZO §34 limit (${input.axleIsDriven ? 'driven' : 'non-driven'} axle).`)
  }
  if (input.heightMeters > 4.0) {
    if (input.usesMotorway === true)
      violations.push(`Transport height ${input.heightMeters} m exceeds the 4.0 m limit of StVO §18(1) on an Autobahn or Kraftfahrstraße, farm produce included.`)
    else if (input.loadIsFarmProduce !== true)
      violations.push(`Transport height ${input.heightMeters} m exceeds 4.0 m StVZO §32 statutory limit. Only a load of farm produce on a farm vehicle may stand higher (StVO §22(2)).`)
    else if (input.usesMotorway === undefined)
      violations.push(`Load height ${input.heightMeters} m: say whether the route uses an Autobahn or Kraftfahrstraße, where 4.0 m is the limit for farm produce too (StVO §18(1)).`)
    else
      recommendations.push(`The load stands ${input.heightMeters} m high: check every bridge and power line on the route. The vehicle itself must stay within 4.0 m.`)
  }
  if (requiresSection70Permit && !input.hasSection70ExemptionPermit) {
    violations.push(`Dimensions (${input.widthMeters} m wide, ${input.lengthMeters} m long, ${input.grossWeightTonnes} t) require a valid §70 StVZO / §29 StVO exemption permit.`)
  }
  if (input.usesMotorway === true && input.widthMeters > 2.55 && !input.hasSection70ExemptionPermit) {
    violations.push(`Width ${input.widthMeters} m exceeds the 2.55 m limit of StVO §18(1) on an Autobahn or Kraftfahrstraße.`)
  }
  if (input.widthMeters > 2.55 && !input.warningBoardsAndBeaconActive) {
    violations.push('Agricultural vehicle > 2.55 m wide must display retroreflective red/white warning boards and amber rotating beacon.')
  }
  if (requiresEscortVehicle) {
    if (input.escortVehicleAssigned !== true) {
      violations.push(`Width ${input.widthMeters} m > 3.50 m requires a lead escort vehicle (BF2/BF3) before entering public roads.`)
    }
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
