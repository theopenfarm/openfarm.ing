import { AssessmentRefusal, defineAssessment, maybe, need } from '../../Support/assessment'
import { BATTERY_CARRIAGE, buildAdrUn3481Manifest, evaluateBatteryPackSoH } from '../../Support/fleet/battery-lifecycle'
import { evaluateBatterySwapPlan } from '../../Support/fleet/battery-swap-planner'
import { evaluateMachineryEfficiency, MACHINE_KINDS } from '../../Support/fleet/machinery-efficiency'
import { BILLING_UNITS, computeMachineryRingSettlement, VAT_REGIMES } from '../../Support/fleet/machinery-ring'
import { evaluateNozzleCalibration, MAX_NOZZLES } from '../../Support/fleet/nozzle-calibration'
import { evaluateObstacleClearance } from '../../Support/fleet/obstacle-clearance'
import { evaluateRoadTransportStvzo } from '../../Support/fleet/road-transport-stvzo'
import { evaluateRtkGnss } from '../../Support/fleet/rtk-gnss'
import { MAX_ROUTE_FIELDS, planSwarmFieldRoute } from '../../Support/fleet/swarm-router'
import { evaluateTractorBallast, IMPLEMENT_HITCH_TYPES } from '../../Support/fleet/tractor-ballast'

export const BatteryLifecycleAction = defineAssessment({
  name: 'BatteryLifecycleAction',
  description: 'Evaluate LiPo battery State-of-Health (SoH) and generate an ADR road-transport manifest (UN3480 for packs alone, UN3481 with or in equipment)',
  path: '/api/fleet/battery-adr',
  limit: 'fleet-battery-adr',
  fields: {
    vehicleLabel: maybe.string({ maxLength: 80 }),
    packs: need.array(need.object({
      packSerial: need.string({ maxLength: 80 }),
      nominalWh: need.number({ min: 0.1, max: 100_000 }),
      nominalCapacityAh: need.number({ min: 0.1, max: 10_000 }),
      measuredCapacityAh: need.number({ min: 0, max: 10_000 }),
      cycleCount: need.integer({ min: 0, max: 100_000 }),
      maxRatedCycles: need.integer({ min: 1, max: 100_000 }),
      cellInternalResistanceMOhm: need.number({ min: 0, max: 100_000 }),
      baselineResistanceMOhm: need.number({ min: 0.01, max: 100_000 }),
      highTempStorageHours: need.number({ min: 0, max: 1_000_000 }),
      swollenOrDamaged: need.boolean(),
      // Left out, the pack travels alone: UN3480.
      carriage: maybe.oneOf(BATTERY_CARRIAGE),
    }), { minItems: 1, maxItems: 100 }),
  },
  evaluate: ({ vehicleLabel, packs }) => ({
    assessments: packs.map(evaluateBatteryPackSoH),
    manifest: buildAdrUn3481Manifest(vehicleLabel ?? '', packs),
  }),
})

export const MachineryEfficiencyAction = defineAssessment({
  name: 'MachineryEfficiencyAction',
  description: 'Evaluate ISOBUS tractor wheel-slip, tire pressure, fuel burn, and combine sieve grain loss',
  path: '/api/fleet/machinery-efficiency',
  limit: 'fleet-machinery-efficiency',
  fields: {
    machineName: maybe.string({ maxLength: 120 }),
    machineKind: need.oneOf(MACHINE_KINDS),
    wheelSlipPct: need.number({ min: 0, max: 100 }),
    currentTirePressureBar: need.number({ min: 0.1, max: 12 }),
    fuelLitersPerHa: need.number({ min: 0, max: 1000 }),
    idleTimePct: need.number({ min: 0, max: 100 }),
    combineGrainLossPct: maybe.number({ min: 0, max: 100, description: 'Required for combine_harvester' }),
    expectedYieldTonnesHa: maybe.number({ min: 0.1, max: 200 }),
    grainPriceEurPerTonne: maybe.number({ min: 0, max: 100_000 }),
  },
  evaluate: (input) => {
    if (input.machineKind === 'combine_harvester' && input.combineGrainLossPct === undefined)
      throw new AssessmentRefusal('Required for a combine: combineGrainLossPct.', ['combineGrainLossPct'])
    return evaluateMachineryEfficiency({ ...input, machineName: input.machineName ?? '' })
  },
})

export const SwarmRouteAction = defineAssessment({
  name: 'SwarmRouteAction',
  description: 'Optimize multi-field drone visit order (TSP + 2-opt) and crosswind-aligned flight track heading',
  path: '/api/fleet/swarm-route',
  limit: 'fleet-swarm-route',
  fields: {
    dockLat: need.number({ min: -90, max: 90 }),
    dockLon: need.number({ min: -180, max: 180 }),
    windFromDeg: need.number({ min: 0, max: 360 }),
    hectaresPerBattery: need.number({ min: 0.1, max: 10_000 }),
    fields: need.array(need.object({
      fieldId: need.integer({ min: 0 }),
      fieldName: maybe.string(),
      lat: need.number({ min: -90, max: 90 }),
      lon: need.number({ min: -180, max: 180 }),
      hectares: need.number({ min: 0, max: 100_000 }),
    }), { minItems: 1, maxItems: MAX_ROUTE_FIELDS }),
  },
  evaluate: input => planSwarmFieldRoute({
    ...input,
    fields: input.fields.map(field => ({ ...field, fieldName: field.fieldName ?? '' })),
  }),
})

export const ObstacleClearanceAction = defineAssessment({
  name: 'ObstacleClearanceAction',
  description: 'Verify VDE 0105 overhead power-line electrical clearance and headland boom turning safety',
  path: '/api/fleet/obstacle-clearance',
  limit: 'fleet-obstacle-clearance',
  fields: {
    assetKind: need.oneOf(['sprayer_boom', 'drone_sprayer', 'combine_auger']),
    operatingHeightM: need.number({ min: 0 }),
    boomOrSpanWidthM: need.number({ min: 0 }),
    // 0 kV means the voltage is unknown, and the widest clearance applies.
    lineVoltageKv: need.number({ min: 0 }),
    lineHeightM: need.number({ min: 0 }),
    horizontalDistanceToLineM: need.number({ min: 0 }),
    headlandWidthM: maybe.number({ min: 0 }),
    noOverheadLine: maybe.boolean(),
  },
  evaluate: evaluateObstacleClearance,
})

export const MachineryRingAction = defineAssessment({
  name: 'MachineryRingAction',
  description: 'Compute Maschinenring/KTBL cooperative machinery settlement with German §24 UStG vs. 19% VAT',
  path: '/api/fleet/machinery-ring',
  limit: 'fleet-machinery-ring',
  fields: {
    providerHoldingName: need.string(),
    recipientHoldingName: need.string(),
    machineLabel: need.string(),
    unit: need.oneOf(BILLING_UNITS),
    quantity: need.number({ min: 0, max: 1_000_000 }),
    ktblBaseRateEur: need.number({ min: 0, max: 1_000_000 }),
    operatorHours: need.number({ min: 0, max: 100_000 }),
    operatorRateEurPerHour: need.number({ min: 0, max: 10_000 }),
    dieselUsedLiters: need.number({ min: 0, max: 1_000_000 }),
    dieselEurPerLiter: need.number({ min: 0, max: 1000 }),
    vatRegime: need.oneOf(VAT_REGIMES),
    flatRateVatPct: maybe.number({ min: 0, max: 30 }),
    workDateIso: need.timestamp(),
  },
  evaluate: computeMachineryRingSettlement,
})

export const TractorBallastAction = defineAssessment({
  name: 'TractorBallastAction',
  description: 'Optimize 4WD tractor static front/rear axle weight split, ballast kg, and annual diesel savings',
  path: '/api/fleet/tractor-ballast',
  limit: 'fleet-tractor-ballast',
  fields: {
    enginePowerKw: need.number({ min: 1, max: 1000 }),
    currentFrontAxleKg: need.number({ min: 1, max: 50_000 }),
    currentRearAxleKg: need.number({ min: 1, max: 50_000 }),
    hitchType: need.oneOf(IMPLEMENT_HITCH_TYPES),
    annualHeavyDraftHours: need.number({ min: 0, max: 8784 }),
    dieselEurPerLiter: maybe.number({ min: 0, max: 20, description: 'Without it no saving is quoted' }),
  },
  evaluate: evaluateTractorBallast,
})

export const RtkGnssAction = defineAssessment({
  name: 'RtkGnssAction',
  description: 'Evaluate RTK-GNSS/SAPOS NTRIP precision, PDOP, baseline drift, and auto-steer lockout threshold',
  path: '/api/fleet/rtk-gnss',
  limit: 'fleet-rtk-gnss',
  fields: {
    fixMode: need.oneOf(['rtk_fix', 'rtk_float', 'dgps', 'standalone']),
    satellitesUsed: need.integer({ min: 0, max: 200 }),
    pdop: need.number({ min: 0, max: 100 }),
    baselineDistanceKm: need.number({ min: 0, max: 5000 }),
    correctionAgeSeconds: need.number({ min: 0, max: 1_000_000 }),
    operationType: need.oneOf(['precision_hoe_or_seed', 'spraying_or_fertilizing', 'tillage']),
  },
  evaluate: evaluateRtkGnss,
})

export const BatterySwapPlannerAction = defineAssessment({
  name: 'BatterySwapPlannerAction',
  description: 'Size multi-drone LiPo battery packs, charger kW capacity, thermal cool-down, and ha/h throughput',
  path: '/api/fleet/battery-swap',
  limit: 'fleet-battery-swap',
  fields: {
    activeDroneCount: need.integer({ min: 1, max: 1000 }),
    flightTimeMinutes: need.number({ min: 1, max: 1440 }),
    swapOverheadMinutes: need.number({ min: 0, max: 1440 }),
    coolDownMinutesBeforeCharge: need.number({ min: 0, max: 1440 }),
    chargeTimeMinutes: need.number({ min: 1, max: 1440 }),
    packCapacityWh: need.number({ min: 1, max: 100_000 }),
    hectaresPerSortie: need.number({ min: 0, max: 10_000 }),
    availablePacksTotal: need.integer({ min: 0, max: 10_000 }),
    availableChargerKw: need.number({ min: 0, max: 10_000 }),
  },
  evaluate: evaluateBatterySwapPlan,
})

export const NozzleCalibrationAction = defineAssessment({
  name: 'NozzleCalibrationAction',
  description: 'Check boom sprayer nozzle flow against JKI +/-10% wear tolerance and swath CV% <= 10%',
  path: '/api/fleet/nozzle-calibration',
  limit: 'fleet-nozzle-calibration',
  fields: {
    sprayerId: maybe.string(),
    isoNozzleSize: maybe.string(),
    nominalFlowAt3BarLMin: need.number({ min: 0.01, max: 100 }),
    operatingPressureBar: need.number({ min: 0.1, max: 100 }),
    measuredNozzleFlowsLMin: need.array(need.number({ min: 0, max: 100 }), { minItems: 2, maxItems: MAX_NOZZLES }),
  },
  evaluate: input => evaluateNozzleCalibration({ ...input, sprayerId: input.sprayerId ?? '', isoNozzleSize: input.isoNozzleSize ?? '' }),
})

export const RoadTransportStvzoAction = defineAssessment({
  name: 'RoadTransportStvzoAction',
  description: 'Check tractor-trailer gross weight, axle load, width/height, and §70 StVZO escort requirements',
  path: '/api/fleet/road-transport',
  limit: 'fleet-road-transport',
  fields: {
    combinationLabel: maybe.string(),
    grossWeightTonnes: need.number({ min: 0.1, max: 1000 }),
    heaviestSingleAxleTonnes: need.number({ min: 0.1, max: 200 }),
    widthMeters: need.number({ min: 0.1, max: 30 }),
    heightMeters: need.number({ min: 0.1, max: 30 }),
    lengthMeters: need.number({ min: 0.1, max: 200 }),
    maxDesignSpeedKmh: need.number({ min: 1, max: 200 }),
    // Each counts as a no until confirmed, which is the stricter reading.
    axleIsDriven: maybe.boolean(),
    hasSection70ExemptionPermit: maybe.boolean(),
    warningBoardsAndBeaconActive: maybe.boolean(),
    escortVehicleAssigned: maybe.boolean(),
    // Over 4 m high both decide: a load of farm produce may be, away from motorways.
    loadIsFarmProduce: maybe.boolean(),
    usesMotorway: maybe.boolean(),
  },
  evaluate: input => evaluateRoadTransportStvzo({ ...input, combinationLabel: input.combinationLabel ?? '' }),
})
