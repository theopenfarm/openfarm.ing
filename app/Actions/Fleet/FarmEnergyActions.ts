import { defineAssessment, maybe, need } from '../../Support/assessment'
import { FARM_LOAD_PRIORITIES, optimizeFarmEnergySchedule } from '../../Support/fleet/energy-optimizer'
import { evaluateFGasCompliance, REFRIGERANT_TYPES } from '../../Support/fleet/fgas-refrigerant'
import { evaluateFuelTankAwsv, TANK_INSTALLATIONS, WATER_PROTECTION_ZONES } from '../../Support/fleet/fuel-tank-awsv'
import { AGRI_PV_CATEGORIES, evaluateMicrogridAgriPv } from '../../Support/fleet/microgrid-agripv'
import { evaluatePumpHydraulics } from '../../Support/fleet/pump-hydraulics'

export const EnergyOptimizeAction = defineAssessment({
  name: 'EnergyOptimizeAction',
  description: 'Optimize deferrable farm electrical loads across Agri-PV surplus and EPEX SPOT hourly prices',
  path: '/api/fleet/energy-optimize',
  limit: 'fleet-energy-optimize',
  fields: {
    upsBatterySocPct: need.number({ min: 0, max: 100 }),
    slots: need.array(need.object({
      hour: need.integer({ min: 0, max: 23 }),
      epexEurMwh: need.number({ min: -10_000, max: 10_000 }),
      pvSurplusKw: need.number({ min: 0, max: 1_000_000 }),
    }), { minItems: 1, maxItems: 168 }),
    loads: need.array(need.object({
      loadId: need.string(),
      name: need.string(),
      powerKw: need.number({ min: 0.001, max: 1_000_000 }),
      durationHours: need.number({ min: 0.01, max: 168 }),
      priority: need.oneOf(FARM_LOAD_PRIORITIES),
    }), { minItems: 1, maxItems: 100 }),
  },
  evaluate: optimizeFarmEnergySchedule,
})

export const MicrogridAgriPvAction = defineAssessment({
  name: 'MicrogridAgriPvAction',
  description: 'Evaluate DIN SPEC 91434 Agri-PV compliance, peak-shaving cap, and EEG §51 negative-price arbitrage',
  path: '/api/fleet/microgrid-agripv',
  limit: 'fleet-microgrid-agripv',
  fields: {
    agriPvCategory: need.oneOf(AGRI_PV_CATEGORIES),
    totalParcelHa: need.number({ min: 0.001, max: 100_000 }),
    pvFootprintLossHa: need.number({ min: 0, max: 100_000 }),
    referenceCropYieldPct: need.number({ min: 0, max: 1000 }),
    solarGenerationKw: need.number({ min: 0, max: 1_000_000 }),
    biogasChpKw: need.number({ min: 0, max: 1_000_000 }),
    farmLoadKw: need.number({ min: 0, max: 1_000_000 }),
    batterySocPct: need.number({ min: 0, max: 100 }),
    batteryMaxChargeKw: need.number({ min: 0, max: 1_000_000 }),
    batteryMaxDischargeKw: need.number({ min: 0, max: 1_000_000 }),
    gridPeakCapKw: need.number({ min: 0, max: 1_000_000 }),
    epexSpotEurPerMwh: need.number({ min: -100_000, max: 100_000 }),
    coldStorePreCoolHeadroomKw: maybe.number({ min: 0, max: 1_000_000 }),
  },
  evaluate: evaluateMicrogridAgriPv,
})

export const PumpHydraulicsAction = defineAssessment({
  name: 'PumpHydraulicsAction',
  description: 'Compute Hazen-Williams head loss, wire-to-water pump efficiency, and mainline pipe-burst detection',
  path: '/api/fleet/pump-hydraulics',
  limit: 'fleet-pump-hydraulics',
  fields: {
    flowRateM3PerHour: need.number({ min: 0, max: 50_000 }),
    nominalFlowRateM3PerHour: need.number({ min: 0.1, max: 50_000 }),
    dischargePressureBar: need.number({ min: 0, max: 100 }),
    nominalPressureBar: need.number({ min: 0.1, max: 100 }),
    staticElevationHeadM: need.number({ min: -1000, max: 1000 }),
    pipeLengthM: need.number({ min: 1, max: 100_000 }),
    pipeInternalDiameterMm: need.number({ min: 10, max: 3000 }),
    hazenWilliamsC: maybe.number({ min: 40, max: 180, description: 'Pipe roughness, used only for the friction figures. 140 (new plastic pipe) when left out' }),
    electricalInputKw: need.number({ min: 0.1, max: 10_000 }),
  },
  evaluate: evaluatePumpHydraulics,
})

export const FGasComplianceAction = defineAssessment({
  name: 'FGasComplianceAction',
  description: 'Audit farm milk chillers and cold rooms under EU F-Gas Regulation (EU 2024/573)',
  path: '/api/fleet/fgas-compliance',
  limit: 'fleet-fgas',
  fields: {
    refrigerant: need.oneOf(REFRIGERANT_TYPES),
    chargeKg: need.number({ min: 0, max: 100_000 }),
    hermeticallySealed: need.boolean(),
    automaticLeakDetectionInstalled: need.boolean(),
    monthsSinceLastLeakCheck: need.number({ min: 0, max: 1200 }),
    planningVirginRefill: need.boolean(),
  },
  evaluate: evaluateFGasCompliance,
})

export const FuelTankAwsvAction = defineAssessment({
  name: 'FuelTankAwsvAction',
  description: 'Audit farm diesel, heating oil, and AdBlue tank bunding and inspection cadence under German AwSV (WGK 2)',
  path: '/api/fleet/fuel-tank-awsv',
  limit: 'fleet-fuel-tank-awsv',
  fields: {
    tankId: maybe.string(),
    dieselVolumeLiters: need.number({ min: 1, max: 100_000_000 }),
    doubleWalledWithLeakDetector: need.boolean(),
    retentionBundVolumeLiters: need.number({ min: 0, max: 100_000_000 }),
    waterProtectionZone: need.oneOf(WATER_PROTECTION_ZONES),
    installation: need.oneOf(TANK_INSTALLATIONS),
    monthsSinceExpertInspection: maybe.number({ min: 0, max: 1200, description: 'Leave out when no inspection is on record: one that is due then counts as overdue' }),
    adBlueStorageTempC: maybe.number({ min: -60, max: 80, description: 'Without it AdBlue is reported as not assessed' }),
  },
  evaluate: input => evaluateFuelTankAwsv({ ...input, tankId: input.tankId ?? '' }),
})
