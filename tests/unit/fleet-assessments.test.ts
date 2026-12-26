import { describe, expect, it } from 'bun:test'
import { BatteryLifecycleAction } from '../../app/Actions/Fleet/MachineryActions'
import { FarmGovernanceAction } from '../../app/Actions/Fleet/FarmPeopleActions'
import { MachineryEfficiencyAction, SwarmRouteAction } from '../../app/Actions/Fleet/MachineryActions'
import { NoiseBudgetAction } from '../../app/Actions/Fleet/DeviceComplianceActions'
import { AquaculturePondAction, LivestockTransportAction } from '../../app/Actions/Herding/LivestockWelfareActions'
import { MicrogridAgriPvAction } from '../../app/Actions/Fleet/FarmEnergyActions'
import { MachineryRingAction } from '../../app/Actions/Fleet/MachineryActions'
import { PoultryWelfareAction } from '../../app/Actions/Herding/LivestockWelfareActions'
import { EgressDlpCheckAction } from '../../app/Actions/Security/AccessControlActions'
import { PumpHydraulicsAction } from '../../app/Actions/Fleet/FarmEnergyActions'
import { ForageBalanceAction } from '../../app/Actions/Herding/LivestockFeedActions'
import { SwineWelfareAction } from '../../app/Actions/Herding/LivestockWelfareActions'
import { NetworkThreatCheckAction } from '../../app/Actions/Security/AccessControlActions'
import { TractorBallastAction } from '../../app/Actions/Fleet/MachineryActions'
import { EquineWelfareAction, MilkingRobotAction } from '../../app/Actions/Herding/LivestockWelfareActions'
import { AbacEvaluateAction } from '../../app/Actions/Security/AccessControlActions'
import { EasaRemoteIdAction, LoRaWanBudgetAction } from '../../app/Actions/Fleet/DeviceComplianceActions'
import { RtkGnssAction } from '../../app/Actions/Fleet/MachineryActions'
import { SmallRuminantAction } from '../../app/Actions/Herding/LivestockWelfareActions'
import { FGasComplianceAction } from '../../app/Actions/Fleet/FarmEnergyActions'
import { BatterySwapPlannerAction } from '../../app/Actions/Fleet/MachineryActions'
import { CalfColostrumAction } from '../../app/Actions/Herding/LivestockWelfareActions'
import { SeasonalCrewAction } from '../../app/Actions/Fleet/FarmPeopleActions'
import { NozzleCalibrationAction } from '../../app/Actions/Fleet/MachineryActions'
import { FenceEnergizerAction } from '../../app/Actions/Herding/LivestockWelfareActions'
import { BarnFireLightningAction } from '../../app/Actions/Security/FarmHazardActions'
import { FuelTankAwsvAction } from '../../app/Actions/Fleet/FarmEnergyActions'
import { TransitionCowDcadAction } from '../../app/Actions/Herding/LivestockWelfareActions'
import { RoadTransportStvzoAction } from '../../app/Actions/Fleet/MachineryActions'
import { SilageFermentationAction } from '../../app/Actions/Herding/LivestockFeedActions'
import { LiverFlukeForecastAction } from '../../app/Actions/Herding/LivestockWelfareActions'
import { UspaceCheckAction } from '../../app/Actions/Security/UspaceCheckAction'
import { EnergyOptimizeAction } from '../../app/Actions/Fleet/FarmEnergyActions'
import { BiosecurityEvaluateAction } from '../../app/Actions/Security/FarmHazardActions'
import { GrazingPlanAction } from '../../app/Actions/Herding/LivestockFeedActions'
import { assessmentRequestSchema } from '../../app/Support/assessment-schemas'
import { buildAdrUn3481Manifest, evaluateBatteryPackSoH } from '../../app/Support/fleet/battery-lifecycle'
import { evaluateBatterySwapPlan } from '../../app/Support/fleet/battery-swap-planner'
import { evaluateFGasCompliance } from '../../app/Support/fleet/fgas-refrigerant'
import { optimizeFarmEnergySchedule } from '../../app/Support/fleet/energy-optimizer'
import { evaluateFuelTankAwsv } from '../../app/Support/fleet/fuel-tank-awsv'
import { evaluateMachineryEfficiency } from '../../app/Support/fleet/machinery-efficiency'
import { planSwarmFieldRoute } from '../../app/Support/fleet/swarm-router'
import { computeMachineryRingSettlement } from '../../app/Support/fleet/machinery-ring'
import { evaluatePumpHydraulics } from '../../app/Support/fleet/pump-hydraulics'
import { evaluateMicrogridAgriPv } from '../../app/Support/fleet/microgrid-agripv'
import { evaluateDroneNoiseBudget } from '../../app/Support/fleet/noise-budget'
import { evaluateLoRaWanBudget } from '../../app/Support/fleet/lorawan-budget'
import { evaluateNozzleCalibration } from '../../app/Support/fleet/nozzle-calibration'
import { evaluateRtkGnss } from '../../app/Support/fleet/rtk-gnss'
import { evaluateTractorBallast } from '../../app/Support/fleet/tractor-ballast'
import { evaluateAquaculturePond } from '../../app/Support/herding/aquaculture-pond'
import { evaluateCalfColostrum } from '../../app/Support/herding/calf-colostrum'
import { evaluateEquineWelfare } from '../../app/Support/herding/equine-welfare'
import { evaluateForageBalance } from '../../app/Support/herding/forage-balance'
import { planRotationalGrazing } from '../../app/Support/herding/grazing-planner'
import { evaluateLiverFlukeForecast } from '../../app/Support/herding/liver-fluke-forecast'
import { evaluateLivestockTransport } from '../../app/Support/herding/livestock-transport'
import { evaluateMilkingRobot } from '../../app/Support/herding/milking-robot'
import { evaluatePoultryWelfare } from '../../app/Support/herding/poultry-welfare'
import { evaluateSmallRuminant } from '../../app/Support/herding/small-ruminant'
import { evaluateSwineWelfare } from '../../app/Support/herding/swine-welfare'
import { evaluateFarmGovernance } from '../../app/Support/security/farm-governance'
import { evaluateBarnFireAndLightning } from '../../app/Support/security/barn-fire-lightning'
import { evaluateSeasonalCrewCompliance } from '../../app/Support/security/seasonal-crew-compliance'
import { evaluateTransitionCowDcad } from '../../app/Support/herding/transition-cow-dcad'
import { evaluateBiosecurityQuarantine } from '../../app/Support/security/biosecurity-quarantine'
import { evaluateUspaceZones, parseEd269Zones } from '../../app/Support/security/uspace-ed269'
import { evaluateHoldingAbac } from '../../app/Support/security/abac-bulkhead'
import { evaluateHoldingIpAccess, evaluateLoginAnomaly } from '../../app/Support/security/network-threat-guard'
import { callAction } from '../support/call-action'

type Calculator = Parameters<typeof callAction>[0]

const pack = {
  packSerial: 'BAT-1', nominalWh: 222, nominalCapacityAh: 10, measuredCapacityAh: 9.3, cycleCount: 72, maxRatedCycles: 300,
  cellInternalResistanceMOhm: 5.1, baselineResistanceMOhm: 4.5, highTempStorageHours: 0, swollenOrDamaged: false, carriage: 'alone' as const,
}
const field = { fieldId: 1, fieldName: 'Near', lat: 48.622, lon: 12.182, hectares: 12 }
const transport = { species: 'cattle', headCount: 8, averageLiveweightKg: 600, trailerFloorAreaM2: 20, plannedJourneyHours: 3, ambientTempC: 18 } as const
const pond = { species: 'carp', waterTempC: 20, dissolvedOxygenMgL: 7, waterPh: 7.6, totalAmmoniaTanMgL: 0.4 } as const
const noise = { aircraftSourceLwaDb: 86, distanceToNearestDwellingM: 150, localHour24: 10, villageZone: 'pure_residential' } as const
const grazing = { paddockHectares: 8, preGrazingCoverKgDmHa: 2850, targetResidualKgDmHa: 1500, dailyGrowthKgDmHa: 45, headCount: 16, averageLiveweightKg: 500, intakePctLiveweight: 2.8 }
const flock = {
  productionType: 'broiler', birdCount: 12_000, avgLiveWeightKg: 2, usableFloorAreaM2: 800, nh3Ppm: 14, co2Ppm: 2100, litterMoisturePct: 26,
  cumulativeMortalityPct: 2.4, flockAgeDays: 32, hpaiHousingOrderActive: false, popHolesOpen: false,
} as const
const microgrid = {
  agriPvCategory: 'cat1_elevated', totalParcelHa: 12, pvFootprintLossHa: 0.9, referenceCropYieldPct: 78, solarGenerationKw: 180, biogasChpKw: 75, farmLoadKw: 110,
  batterySocPct: 55, batteryMaxChargeKw: 80, batteryMaxDischargeKw: 80, gridPeakCapKw: 95, epexSpotEurPerMwh: 42,
} as const
const settlement = {
  providerHoldingName: 'Hof Lindner', recipientHoldingName: 'Gut Bergfeld', machineLabel: 'Combine', unit: 'hectare', quantity: 28, ktblBaseRateEur: 145, operatorHours: 7.5,
  operatorRateEurPerHour: 34, dieselUsedLiters: 410, dieselEurPerLiter: 1.52, vatRegime: 'standard_19_pct', workDateIso: '2026-08-04',
} as const
const pigs = {
  pigCount: 200, avgLiveWeightKg: 95, usablePenAreaM2: 160, nh3Ppm: 10, co2Ppm: 1800, h2sPpm: 0.5, organicEnrichmentProvided: true, strawOrRootingAccess: true,
  schwarzWeissLockVerified: true, visitorHoursSinceLastPigContact: 72,
}
const forage = {
  livestockUnitsGv: 100, dmDemandKgPerGvPerDay: 14.5, daysUntilSpringTurnout: 100, grassSilageTonnesFresh: 500, grassSilageDmPct: 35, maizeSilageTonnesFresh: 0,
  maizeSilageDmPct: 33, hayTonnesFresh: 0, storageLossPct: 10,
}
const pump = {
  flowRateM3PerHour: 55, nominalFlowRateM3PerHour: 55, dischargePressureBar: 6.5, nominalPressureBar: 6.5, staticElevationHeadM: 12, pipeLengthM: 400,
  pipeInternalDiameterMm: 110, electricalInputKw: 15,
}
const horse = {
  withersHeightCm: 165, boxFloorAreaM2: 12, dailyTurnoutHours: 6, overnightMinTempC: 2, morningSunny: true, ragwortDetectedInPaddock: false, fecalEggCountEpg: 80,
  metabolicLaminitisProne: true,
}
const robot = {
  cowsAssignedToBox: 58, dailyMilkingsCompleted: 162, robotFreeTimePct: 18, hoursSinceLongestCowMilking: 11, quarterConductivityMsCm: 5, baselineConductivityMsCm: 5,
  cowYieldDropPct: 0,
}
const tractor = { enginePowerKw: 200, currentFrontAxleKg: 2800, currentRearAxleKg: 7200, hitchType: 'three_point_mounted', annualHeavyDraftHours: 500 } as const
const access = { role: 'contractor', subjectFarmId: 7, resourceFarmId: 7, classification: 'internal', action: 'read' } as const
const flockOfSheep = {
  species: 'sheep', eweOrDoeCount: 40, lambingPenAreaM2: 80, newbornAirTempC: 12, newbornWindMs: 1, highestFamachaScore: 2, wetPastureDays14d: 2, forecastMaxTempC: 26,
} as const
const remoteId = {
  operatorRegistrationId: 'FIN87astrdge12k8', uasSerialNumber: '1581F5FHD234A0012345', latitude: 48.621, longitude: 12.184, altitudeAglM: 40, groundSpeedMs: 9,
  takeoffLatitude: 48.62, takeoffLongitude: 12.183, emergencyStatus: 'none',
}
const radio = { spreadingFactor: 9, payloadBytes: 24, uplinksPerHour: 6, distanceKm: 3.5, txPowerDbm: 14, batteryCapacityMah: 3600 } as const
const rtk = { fixMode: 'rtk_fix', satellitesUsed: 15, pdop: 1.5, baselineDistanceKm: 4.5, correctionAgeSeconds: 1.5, operationType: 'precision_hoe_or_seed' } as const
const calf = {
  calfBirthWeightKg: 42, colostrumBrixPct: 24, hoursSinceBirthAtFirstFeed: 2, firstFeedVolumeLiters: 4, calfAgeWeeks: 10, housedIndividually: false,
  hutchOrPenAreaM2PerCalf: 1.8, starterGrainIntakeKgPerDay: 1.6,
}
const swap = {
  activeDroneCount: 2, flightTimeMinutes: 24, swapOverheadMinutes: 4, coolDownMinutesBeforeCharge: 15, chargeTimeMinutes: 40, packCapacityWh: 980, hectaresPerSortie: 14,
  availablePacksTotal: 6, availableChargerKw: 6,
}
const chiller = {
  refrigerant: 'R134a', chargeKg: 3.4, hermeticallySealed: false, automaticLeakDetectionInstalled: false, monthsSinceLastLeakCheck: 20, planningVirginRefill: false,
} as const
const nozzles = { nominalFlowAt3BarLMin: 1.2, operatingPressureBar: 3, measuredNozzleFlowsLMin: [1.18, 1.21, 1.2] }
const fence = { fenceVoltageV: 5200, earthRodVoltageV: 140, leakageCurrentMa: 12, outputEnergyJoules: 4.5, fenceLengthKm: 3.2 }
const barn = { baleCoreTempC: 38, baleMoisturePct: 15, hasPvArray: false, daysSinceLightningInspection: 1000, lightningClass: 'LPS-III' } as const
const crew = { workerCount: 12, hoursWorkedPerWorker: 160, grossPayPerWorkerEur: 2350, monthlyHousingDeductionEur: 110, bunkroomTotalSqm: 84, toiletCount: 2 }
const dryCows = { rationSodiumPctDm: 0.14, rationPotassiumPctDm: 1.15, rationChloridePctDm: 0.78, rationSulfurPctDm: 0.36, meanBloodBhbMmolL: 0.8, bodyConditionScore1To5: 3.3 }
const tank = { dieselVolumeLiters: 9500, doubleWalledWithLeakDetector: false, retentionBundVolumeLiters: 10_000, waterProtectionZone: 'none', installation: 'above_ground' } as const
const silage = {
  forageType: 'grass_silage', dryMatterPct: 36, ph: 4.2, nh3NPercentOfTotalN: 7.5, butyricAcidGPerKgDm: 1.2, lacticToAceticRatio: 2.8, yeastLog10CfuPerG: 3.5, clampFaceTempDeltaC: 2,
}
const pasture = { monthlyRainfallMm: 95, monthlyEvapotranspirationMm: 60, rainDaysPerMonth: 14, meanTempC: 15.5, standingWaterOrDitchMarginPresent: true, species: 'sheep' } as const
const trailer = { grossWeightTonnes: 36, heaviestSingleAxleTonnes: 10, widthMeters: 2.5, heightMeters: 3.8, lengthMeters: 15.5, maxDesignSpeedKmh: 40 }
const outbreak = { livestockKind: 'pigs', disease: 'african_swine_fever', distanceToOutbreakKm: 40 } as const
const energy = {
  upsBatterySocPct: 80,
  slots: [{ hour: 0, epexEurMwh: 90, pvSurplusKw: 0 }, { hour: 1, epexEurMwh: 40, pvSurplusKw: 0 }],
  loads: [{ loadId: 'f', name: 'Fan', powerKw: 3, durationHours: 1, priority: 'flexible' as const }],
}
const airport = { identifier: 'CTR', restriction: 'PROHIBITED', geometry: { coordinates: [[[11.7, 48.3], [11.9, 48.3], [11.9, 48.4], [11.7, 48.4]]] } }
const airspace = { flightPoints: [[12.2, 48.62]], zones: [airport] }
const noFailures = { distinctAccountsFailedByIp15m: 0, distinctIpsFailedForAccount15m: 0 }

/** Every fleet, herding and security calculator, with a request it can answer. */
const calculators: Array<[path: string, action: Calculator, complete: Record<string, unknown>]> = [
  ['/api/fleet/battery-adr', BatteryLifecycleAction, { packs: [pack] }],
  ['/api/fleet/machinery-efficiency', MachineryEfficiencyAction, { machineKind: 'tractor_tillage', wheelSlipPct: 12, currentTirePressureBar: 1.6, fuelLitersPerHa: 14, idleTimePct: 10 }],
  ['/api/fleet/swarm-route', SwarmRouteAction, { dockLat: 48.62, dockLon: 12.18, windFromDeg: 270, hectaresPerBattery: 15, fields: [field] }],
  ['/api/security/governance', FarmGovernanceAction, { harvestShifts: [{ workerName: 'M. Weber', shiftHours: 9, breakMinutes: 45, hoursRestSinceLastShift: 12 }] }],
  ['/api/herding/transport-check', LivestockTransportAction, transport],
  ['/api/herding/aquaculture', AquaculturePondAction, pond],
  ['/api/fleet/noise-budget', NoiseBudgetAction, noise],
  ['/api/herding/grazing-plan', GrazingPlanAction, grazing],
  ['/api/herding/poultry-welfare', PoultryWelfareAction, flock],
  ['/api/fleet/microgrid-agripv', MicrogridAgriPvAction, microgrid],
  ['/api/fleet/machinery-ring', MachineryRingAction, settlement],
  ['/api/security/egress-dlp', EgressDlpCheckAction, { destination: 'partner', maxAllowedLevel: 'public', payload: { crop: 'wheat' } }],
  ['/api/herding/swine-welfare', SwineWelfareAction, pigs],
  ['/api/herding/forage-balance', ForageBalanceAction, forage],
  ['/api/fleet/pump-hydraulics', PumpHydraulicsAction, pump],
  ['/api/security/network-threat', NetworkThreatCheckAction, { clientIp: '203.0.113.55', ...noFailures }],
  ['/api/herding/equine-welfare', EquineWelfareAction, horse],
  ['/api/herding/milking-robot', MilkingRobotAction, robot],
  ['/api/fleet/tractor-ballast', TractorBallastAction, tractor],
  ['/api/security/abac-evaluate', AbacEvaluateAction, access],
  ['/api/herding/small-ruminant', SmallRuminantAction, flockOfSheep],
  ['/api/fleet/remote-id', EasaRemoteIdAction, remoteId],
  ['/api/fleet/lorawan-budget', LoRaWanBudgetAction, radio],
  ['/api/fleet/rtk-gnss', RtkGnssAction, rtk],
  ['/api/herding/calf-colostrum', CalfColostrumAction, calf],
  ['/api/fleet/battery-swap', BatterySwapPlannerAction, swap],
  ['/api/fleet/fgas-compliance', FGasComplianceAction, chiller],
  ['/api/fleet/nozzle-calibration', NozzleCalibrationAction, nozzles],
  ['/api/security/fence-energizer', FenceEnergizerAction, fence],
  ['/api/security/barn-fire', BarnFireLightningAction, barn],
  ['/api/security/seasonal-crew', SeasonalCrewAction, crew],
  ['/api/herding/transition-cow', TransitionCowDcadAction, dryCows],
  ['/api/fleet/fuel-tank-awsv', FuelTankAwsvAction, tank],
  ['/api/herding/silage-fermentation', SilageFermentationAction, silage],
  ['/api/herding/liver-fluke', LiverFlukeForecastAction, pasture],
  ['/api/fleet/road-transport', RoadTransportStvzoAction, trailer],
  ['/api/security/biosecurity', BiosecurityEvaluateAction, outbreak],
  ['/api/fleet/energy-optimize', EnergyOptimizeAction, energy],
  ['/api/security/uspace-check', UspaceCheckAction, airspace],
]

describe('every fleet, herding and security calculator', () => {
  it.each(calculators)('%s refuses an empty request and answers a complete one', async (path, action, complete) => {
    const empty = await callAction(action, {})
    expect(empty.status).toBe(422)
    expect(empty.body.ok).toBe(false)
    const answered = await callAction(action, complete)
    expect(answered.body.error).toBeUndefined()
    expect(answered.status).toBe(200)

    // Each required field on its own is enough to refuse, and is named.
    const required = (assessmentRequestSchema(path)?.required ?? []) as string[]
    for (const key of required) {
      const { [key]: _, ...rest } = complete
      const refused = await callAction(action, rest)
      expect(refused.status, key).toBe(422)
      expect(refused.body.missingFields, key).toContain(key)
    }
  })
})

describe('what an engine does without a figure', () => {
  it('quarantines a battery pack nobody inspected, and approves no empty van', async () => {
    const { swollenOrDamaged: _, ...uninspected } = pack
    expect(evaluateBatteryPackSoH(uninspected as never)).toMatchObject({ roadTransportAllowed: false, status: 'retire_quarantine' })
    expect(evaluateBatteryPackSoH({ ...pack, baselineResistanceMOhm: undefined } as never).roadTransportAllowed).toBe(false)
    expect(buildAdrUn3481Manifest('Van', []).roadTransportApproved).toBe(false)
    expect(buildAdrUn3481Manifest('Van', [pack]).roadTransportApproved).toBe(true)
  })

  it('compares battery wear before rounding it', () => {
    // 2.1999 times the baseline is under the 2.2 limit; 74.96 % health is under the 75 % floor.
    expect(evaluateBatteryPackSoH({ ...pack, baselineResistanceMOhm: 1, cellInternalResistanceMOhm: 2.1999, cycleCount: 0 }).roadTransportAllowed).toBe(true)
    expect(evaluateBatteryPackSoH({ ...pack, measuredCapacityAh: 7.496 })).toMatchObject({ status: 'retire_quarantine', sohPercent: 74.9 })
  })

  it('asks for a combine\'s grain loss, and prices it only with a yield and a price', async () => {
    const combine = { machineKind: 'combine_harvester', wheelSlipPct: 8, currentTirePressureBar: 1.6, fuelLitersPerHa: 14, idleTimePct: 10 } as const
    expect((await callAction(MachineryEfficiencyAction, { ...combine })).body.missingFields).toEqual(['combineGrainLossPct'])
    expect(evaluateMachineryEfficiency({ machineName: 'C', ...combine }).efficiencyScore).toBe(0)
    expect(evaluateMachineryEfficiency({ machineName: 'C', ...combine, combineGrainLossPct: 2 }).combineLossEurPerHa).toBeNull()
    expect(evaluateMachineryEfficiency({ machineName: 'C', ...combine, combineGrainLossPct: 2, expectedYieldTonnesHa: 10, grainPriceEurPerTonne: 200 }).combineLossEurPerHa).toBe(40)
  })

  it('refuses a route it would have to cut short', async () => {
    const route = { dockLat: 48.62, dockLon: 12.18, windFromDeg: 270, hectaresPerBattery: 15 }
    const fields = Array.from({ length: 41 }, (_, i) => ({ ...field, fieldId: i, lat: 48.6 + i / 1000 }))
    expect((await callAction(SwarmRouteAction, { ...route, fields })).body.error).toContain('1 to 40')
    expect(() => planSwarmFieldRoute({ ...route, fields })).toThrow('at most 40 fields and 41 were given')
    expect(planSwarmFieldRoute({ ...route, fields: fields.slice(0, 40) }).orderedFields).toHaveLength(40)
    expect(() => planSwarmFieldRoute({ ...route, fields: [field, { ...field, lat: Number.NaN }] })).toThrow('Field 2')
  })

  it('does not report working hours as compliant when there were none to check', () => {
    expect(evaluateFarmGovernance({ leases: [] }).arbzgCompliant).toBeNull()
    expect(evaluateFarmGovernance({ harvestShifts: [{ workerName: 'W', shiftHours: Number.NaN, breakMinutes: 45, hoursRestSinceLastShift: 12 }] }).arbzgCompliant).toBe(false)
    expect(() => evaluateFarmGovernance({ leases: [{ leaseId: 'L', parcelName: 'P', hectares: 1, annualRentEurHa: 1, leaseEndDateIso: 'soon' }] })).toThrow('cannot be read')
  })

  it('gives sheep the larger floor area unless somebody said they are shorn and not pregnant', () => {
    const sheep = { ...transport, species: 'sheep', headCount: 40, averageLiveweightKg: 60, trailerFloorAreaM2: 15, fitToTravelVetChecked: true } as const
    expect(evaluateLivestockTransport(sheep)).toMatchObject({ cleared: false, minAreaPerHeadM2: 0.5 })
    expect(evaluateLivestockTransport({ ...sheep, unshornOrPregnant: false }).cleared).toBe(true)
  })

  it('gives calves the floor their weight needs', () => {
    const calves = { ...transport, fitToTravelVetChecked: true, youngestAgeDays: 60 }
    for (const [averageLiveweightKg, area] of [[50, 0.4], [110, 0.7], [200, 0.95], [324, 0.95], [325, 1.3]] as const)
      expect(evaluateLivestockTransport({ ...calves, averageLiveweightKg }).minAreaPerHeadM2).toBe(area)
  })

  it('limits the journey by age, purpose and water', () => {
    const lorry = { ...transport, headCount: 5, fitToTravelVetChecked: true, type2VentilatedVehicle: true, purpose: 'other' } as const
    const cleared = (over: object) => evaluateLivestockTransport({ ...lorry, ...over }).cleared
    // Regulation (EC) 1/2005, Annex I Ch. V 1.4.
    expect([14, 14.1].map(plannedJourneyHours => cleared({ plannedJourneyHours }))).toEqual([true, false])
    const calves = { averageLiveweightKg: 80, youngestAgeDays: 40 }
    expect([9, 9.1].map(plannedJourneyHours => cleared({ ...calves, plannedJourneyHours }))).toEqual([true, false])
    expect(cleared({ ...calves, plannedJourneyHours: 13, unweaned: false })).toBe(true)
    const pigs = { species: 'pigs', averageLiveweightKg: 100, continuousWater: true }
    expect([24, 24.1].map(plannedJourneyHours => cleared({ ...pigs, plannedJourneyHours }))).toEqual([true, false])
    expect(cleared({ ...pigs, continuousWater: undefined, plannedJourneyHours: 9 })).toBe(false)
    expect(cleared({ ...pigs, type2VentilatedVehicle: false, plannedJourneyHours: 9 })).toBe(false)

    // Too young: TierSchTrV § 10(4), and Annex I Ch. I 2(e) and Ch. VI 1.9.
    expect([undefined, 27, 28].map(youngestAgeDays => cleared({ ...calves, youngestAgeDays }))).toEqual([false, false, true])
    expect(cleared({ ...calves, youngestAgeDays: 20, ownAnimalsWithin50Km: true })).toBe(true)
    expect(cleared({ ...calves, youngestAgeDays: 20, crossBorder: true })).toBe(true)
    expect([99, 100, undefined].map(distanceKm => cleared({ ...calves, youngestAgeDays: 9, crossBorder: true, distanceKm }))).toEqual([true, false, false])
    expect([14, 15].map(youngestAgeDays => cleared({ ...calves, youngestAgeDays, crossBorder: true, plannedJourneyHours: 8.5 }))).toEqual([false, true])

    // The way to slaughter within Germany: TierSchTrV § 10(1) and (2).
    const slaughter = { purpose: 'slaughter', plannedJourneyHours: 10 }
    expect([undefined, true].map(longJourneyAuthorisation => cleared({ ...slaughter, longJourneyAuthorisation }))).toEqual([false, true])
    expect(cleared({ ...slaughter, purpose: undefined })).toBe(false)
    expect([4.5, 4.6].map(plannedJourneyHours => cleared({ purpose: 'slaughter', ambientTempC: 31, plannedJourneyHours }))).toEqual([true, false])
  })

  it('compares floor area before rounding, without tripping over floating point', () => {
    const load = { ...transport, headCount: 3, fitToTravelVetChecked: true }
    expect(evaluateLivestockTransport({ ...load, trailerFloorAreaM2: 4.8 }).cleared).toBe(true)
    expect(evaluateLivestockTransport({ ...load, trailerFloorAreaM2: 4.799 }).cleared).toBe(false)
    // Abroad, 99.5 kg pigs need 0.4234 m2 each, not the 0.43 it prints or the 0.42 a rounding down would give.
    expect(evaluateLivestockTransport({ ...load, species: 'pigs', crossBorder: true, averageLiveweightKg: 99.5, headCount: 100, trailerFloorAreaM2: 42.3 }).cleared).toBe(false)
  })

  it('judges pond ammonia and dwelling noise on the unrounded figure', () => {
    // 0.04996 mg/L prints as 0.05 and is still under the emergency limit.
    const tan = 0.4 * 0.04996 / evaluateRawNh3(0.4)
    expect(evaluateAquaculturePond({ ...pond, pondName: '', totalAmmoniaTanMgL: tan })).toMatchObject({ status: 'advisory', unionizedNh3MgL: 0.05 })
    // 40 cm nearer than the distance that gives exactly 50 dB(A) is over the limit, and does not print as 50.
    let at = 150
    while (evaluateDroneNoiseBudget({ ...noise, distanceToNearestDwellingM: at }).permitted) at -= 0.05
    expect(evaluateDroneNoiseBudget({ ...noise, distanceToNearestDwellingM: at }).estimatedDwellingSplDbA).toBeGreaterThan(50)
  })

  it('does not assume the louder zone, and rates an unknown flight time as constant noise', () => {
    const { villageZone: _, ...unzoned } = noise
    expect(evaluateDroneNoiseBudget(unzoned as never).permitted).toBe(false)
    expect(evaluateDroneNoiseBudget(noise).estimatedDwellingSplDbA).toBeGreaterThan(evaluateDroneNoiseBudget({ ...noise, flightMinutesPerDay: 60 }).estimatedDwellingSplDbA)
  })

  it('plans no grazing days on an unknown growth rate, and holds the nitrogen limit exactly', () => {
    expect(planRotationalGrazing({ ...grazing, paddockName: '', dailyGrowthKgDmHa: undefined } as never)).toMatchObject({ grazingDaysAvailable: 0, duev170Compliant: false })
    // 16 animals of 500 kg on 8 ha are 2.0 GVE/ha: exactly 170 kg N.
    expect(planRotationalGrazing({ ...grazing, paddockName: '' })).toMatchObject({ duev170Compliant: true, estimatedAnnualOrganicNKgHa: 170 })
    expect(planRotationalGrazing({ ...grazing, paddockName: '', averageLiveweightKg: 500.1 })).toMatchObject({ duev170Compliant: false, estimatedAnnualOrganicNKgHa: 170.1 })
  })

  it('averages the whole year over the holding, not the paddock days over the holding', () => {
    // 300 animals on 100 ha are 255 kg N/ha, however few days they spend on this paddock.
    const crowded = { ...grazing, paddockName: '', headCount: 300 }
    expect(planRotationalGrazing({ ...crowded, holdingGrasslandHectares: 100, annualGrazingDaysOnPaddock: 20 })).toMatchObject({ duev170Compliant: false, estimatedAnnualOrganicNKgHa: 255 })
    expect(planRotationalGrazing({ ...crowded, holdingGrasslandHectares: 150, annualGrazingDaysOnPaddock: 20 }).duev170Compliant).toBe(true)
    const unknown = planRotationalGrazing({ ...crowded, annualGrazingDaysOnPaddock: 10 })
    expect(unknown.duev170Compliant).toBeNull()
    expect(unknown.advisory).toContain('holdingGrasslandHectares')
    expect(planRotationalGrazing({ ...grazing, paddockName: '', annualGrazingDaysOnPaddock: 10 }).duev170Compliant).toBe(true)
  })

  it('needs to know how a battery travels', async () => {
    const { carriage: _, ...loose } = pack
    expect((await callAction(BatteryLifecycleAction, { packs: [loose] })).status).toBe(422)
  })

  it('holds poultry density and open pop-holes to what was said about them', () => {
    const at = (usableFloorAreaM2: number, rest = {}) => evaluatePoultryWelfare({ ...flock, automatedClimateControl: false, usableFloorAreaM2, ...rest })
    // 24 000 kg on 727.2 m2 is 33.003 kg/m2.
    expect(at(727.2).compliant).toBe(false)
    expect(at(728).compliant).toBe(true)
    expect(at(800, { hpaiHousingOrderActive: undefined, popHolesOpen: true }).hpaiOrderBreach).toBe(true)
  })

  it('measures land lost to solar before rounding it', () => {
    expect(evaluateMicrogridAgriPv({ ...microgrid, totalParcelHa: 100, pvFootprintLossHa: 10.004 })).toMatchObject({ dinSpec91434Compliant: false, landLossPct: 10.01 })
    expect(evaluateMicrogridAgriPv({ ...microgrid, totalParcelHa: 100, pvFootprintLossHa: 10 }).dinSpec91434Compliant).toBe(true)
  })

  it('writes no settlement with a figure missing from it', () => {
    expect(() => computeMachineryRingSettlement({ ...settlement, dieselUsedLiters: Number.NaN })).toThrow('every quantity and rate')
    expect(() => computeMachineryRingSettlement({ ...settlement, vatRegime: 'none' } as never)).toThrow('VAT regime')
  })

  it('does not clear a payload it was not given', async () => {
    expect((await callAction(EgressDlpCheckAction, { destination: 'partner', maxAllowedLevel: 'public' })).body.missingFields).toEqual(['payload'])
    expect((await callAction(EgressDlpCheckAction, { destination: 'partner', maxAllowedLevel: 'top_secret', payload: {} })).status).toBe(422)
  })

  it('counts a pen that is one centimetre short as short', () => {
    expect(evaluateSwineWelfare({ ...pigs, usablePenAreaM2: 150 }).compliant).toBe(true)
    expect(evaluateSwineWelfare({ ...pigs, usablePenAreaM2: 149.9 })).toMatchObject({ compliant: false, areaPerPigM2: 0.74 })
  })

  it('reports a feed shortfall of any size, and prices it only with a price', () => {
    // 145 t are needed; 460.3 t fresh at 35 % less 10 % leave 144.99 t.
    const short = { ...forage, grassSilageTonnesFresh: 460.3 }
    expect(evaluateForageBalance(short)).toMatchObject({ status: 'deficit_purchase_now', estimatedPurchaseCostEur: null, balanceTonnesDm: -0.1 })
    expect(evaluateForageBalance({ ...forage, grassSilageTonnesFresh: 400, marketHayEurPerTonneDm: 200 }).estimatedPurchaseCostEur).toBe(3800)
    expect(evaluateForageBalance({ ...forage, grassSilageDmPct: undefined } as never).status).toBe('deficit_purchase_now')
  })

  it('does not take a pump at zero pressure for one that runs well', () => {
    expect(evaluatePumpHydraulics(pump).faultDetected).toBe('none')
    expect(evaluatePumpHydraulics({ ...pump, dischargePressureBar: 0 })).toMatchObject({ faultDetected: 'low_pump_efficiency', wireToWaterEfficiencyPct: 0 })
  })

  it('blocks on a deny rule it cannot read, and says when travel was not judged', async () => {
    expect(evaluateHoldingIpAccess({ clientIp: '203.0.113.55', denyCidrs: ['203.0.113.0/2x'] })).toMatchObject({ allowed: false, reason: 'unreadable_deny_rule' })
    expect(evaluateHoldingIpAccess({ clientIp: '203.0.113.55', denyCidrs: ['198.51.100.0/24', '2001:db8::/32'] }).allowed).toBe(true)
    expect(evaluateLoginAnomaly(noFailures)).toMatchObject({ action: 'allow', travelAssessed: false })
    expect(evaluateLoginAnomaly({ distinctAccountsFailedByIp15m: Number.NaN, distinctIpsFailedForAccount15m: 0 }).action).toBe('step_up_mfa')
    const berlinToSydney = { ...noFailures, prevLat: 52.52, prevLon: 13.4, currLat: -33.87, currLon: 151.2 }
    expect(evaluateLoginAnomaly({ ...berlinToSydney, minutesBetweenLogins: 0 })).toMatchObject({ impossibleTravelDetected: true, travelSpeedKmh: null, action: 'step_up_mfa' })
    expect((await callAction(NetworkThreatCheckAction, noFailures)).body.missingFields).toEqual(['clientIp'])
  })

  it('keeps a horse off grass nobody inspected, and measures its box before rounding', () => {
    expect(evaluateEquineWelfare({ ...horse, metabolicLaminitisProne: false }).paddockSafeForGrazing).toBe(true)
    expect(evaluateEquineWelfare({ ...horse, ragwortDetectedInPaddock: undefined } as never).paddockSafeForGrazing).toBe(false)
    // 165.1 cm at the withers needs 10.9032 m2, which prints as 10.91.
    expect(evaluateEquineWelfare({ ...horse, withersHeightCm: 165.1, boxFloorAreaM2: 10.9 })).toMatchObject({ bmelStallCompliant: false, minRequiredBoxM2: 10.91 })
  })

  it('compares udder conductivity as measured', () => {
    // 1.1498 times the baseline prints as 1.15 and is still under it.
    expect(evaluateMilkingRobot({ ...robot, quarterConductivityMsCm: 5.749 })).toMatchObject({ mastitisEarlyWarning: false, conductivityRatio: 1.15 })
    expect(evaluateMilkingRobot({ ...robot, quarterConductivityMsCm: 5.75 }).mastitisEarlyWarning).toBe(true)
  })

  it('quotes a diesel saving only with a diesel price', () => {
    expect(evaluateTractorBallast(tractor)).toMatchObject({ status: 'add_front_ballast', estimatedAnnualDieselSavingsEur: null })
    expect(evaluateTractorBallast({ ...tractor, dieselEurPerLiter: 1.5 }).estimatedAnnualDieselSavingsEur).toBeGreaterThan(0)
    expect(() => evaluateTractorBallast({ ...tractor, currentRearAxleKg: Number.NaN })).toThrow('weigh each axle')
  })

  it('denies access that turns on something it was not told', async () => {
    const decide = async (rest: Record<string, unknown>) => (await callAction(AbacEvaluateAction, { ...access, ...rest })).body.data.abac.matchedRuleId
    expect(await decide({ insideGeofence: true })).toBe('deny-contractor-hour-unknown')
    expect(await decide({ localHour24: 10 })).toBe('deny-contractor-outside-geofence')
    expect(await decide({ localHour24: 10, insideGeofence: true })).toBe('allow-contractor-scoped')
    expect(await decide({ role: 'owner', classification: 'critical_infra', mfaVerified: 'false' })).toBe('deny-critical-without-mfa')
    expect(await decide({ role: 'owner', action: 'delete' })).toBe('deny-legal-hold-unknown')
    expect(evaluateHoldingAbac({ subject: { role: 'owner', farmId: 7, mfaVerified: true }, resource: { farmId: 7, classification: 'internal', legalHold: false }, action: 'delete' }).allowed).toBe(true)
  })

  it('says when a fleece was not measured ahead of the heat', () => {
    expect(evaluateSmallRuminant(flockOfSheep).shearingDueBeforeHeat).toBeNull()
    expect(evaluateSmallRuminant({ ...flockOfSheep, fleeceLengthCm: 7 }).shearingDueBeforeHeat).toBe(true)
    expect(evaluateSmallRuminant({ ...flockOfSheep, forecastMaxTempC: 18 }).shearingDueBeforeHeat).toBe(false)
  })

  it('unlocks auto-steer on the error as calculated', () => {
    // 15.4 km of baseline is 2.54 cm, which used to print and pass as 2.5.
    expect(evaluateRtkGnss({ ...rtk, baselineDistanceKm: 15.4 })).toMatchObject({ autoSteerCleared: false, estimatedHorizontalErrorCm: 2.6 })
    expect(evaluateRtkGnss({ ...rtk, baselineDistanceKm: 15 }).autoSteerCleared).toBe(true)
  })

  it('holds radio airtime and link margin to their limits as calculated', () => {
    const perUplinkMs = evaluateLoRaWanBudget({ ...radio, uplinksPerHour: 0 }).timeOnAirMs
    const atLimit = 36_000 / perUplinkMs
    expect(evaluateLoRaWanBudget({ ...radio, uplinksPerHour: atLimit * 0.999 }).etsiDutyCycleCompliant).toBe(true)
    expect(evaluateLoRaWanBudget({ ...radio, uplinksPerHour: atLimit * 1.0004 })).toMatchObject({ etsiDutyCycleCompliant: false, dutyCyclePct: 1.001 })
    let far = 1
    while (evaluateLoRaWanBudget({ ...radio, distanceKm: far }).linkViable) far *= 1.0005
    expect(evaluateLoRaWanBudget({ ...radio, distanceKm: far }).linkMarginDb).toBeLessThan(6)
  })

  it('does not clear a calf pen without knowing whether the calf is alone', () => {
    expect(evaluateCalfColostrum(calf).tierSchNutztVCompliant).toBe(true)
    expect(evaluateCalfColostrum({ ...calf, housedIndividually: undefined } as never).tierSchNutztVCompliant).toBe(false)
    // 70 % of the 4.24 L a 42.4 kg calf needs is 2.968 L; rounding the target first asked for 2.94.
    expect(evaluateCalfColostrum({ ...calf, calfBirthWeightKg: 42.4, firstFeedVolumeLiters: 2.95 }).passiveTransferStatus).toBe('failure_risk')
  })

  it('sizes a charging bay from the given fleet, not a typical one', () => {
    const needed = ((60 / 28) * 2 * 980 / 1000) / 0.88
    expect(evaluateBatterySwapPlan({ ...swap, availableChargerKw: needed }).chargerPowerSufficient).toBe(true)
    expect(evaluateBatterySwapPlan({ ...swap, availableChargerKw: needed - 0.001 }).chargerPowerSufficient).toBe(false)
    expect(() => evaluateBatterySwapPlan({ ...swap, coolDownMinutesBeforeCharge: Number.NaN })).toThrow('A battery plan needs')
  })

  it('starts a leak-check duty at its threshold, and clears no unanswered refill', () => {
    // 3.4965 kg of R134a is 4.999995 t, which used to round into the 5 t duty.
    expect(evaluateFGasCompliance({ ...chiller, chargeKg: 3.4965 })).toMatchObject({ requiredLeakCheckIntervalMonths: null, co2eTonnes: 4.99 })
    expect(evaluateFGasCompliance({ ...chiller, chargeKg: 3.497 })).toMatchObject({ requiredLeakCheckIntervalMonths: 12, compliant: false })
    expect(evaluateFGasCompliance({ ...chiller, refrigerant: 'R404A', chargeKg: 1, planningVirginRefill: undefined } as never).compliant).toBe(false)
  })

  it('passes a sprayer on every nozzle it has, as measured', async () => {
    const sprayer = { ...nozzles, sprayerId: '', isoNozzleSize: '' }
    // 1.32005 L/min is 10.004 % over, which used to print and pass as 10.
    expect(evaluateNozzleCalibration({ ...sprayer, measuredNozzleFlowsLMin: [1.2, 1.32005] })).toMatchObject({ jkiInspectionPass: false, wornNozzleIndices: [2] })
    expect(evaluateNozzleCalibration({ ...sprayer, measuredNozzleFlowsLMin: [1.2, 1.32] }).wornNozzleIndices).toEqual([])
    const boom = [...Array.from({ length: 256 }, () => 1.2), 0]
    expect(() => evaluateNozzleCalibration({ ...sprayer, measuredNozzleFlowsLMin: boom })).toThrow('At most 256 nozzles')
    expect((await callAction(NozzleCalibrationAction, { ...nozzles, measuredNozzleFlowsLMin: boom })).status).toBe(422)
  })

  it('tells people to leave a stack alone when it was not probed, and trusts no unconfirmed protection', async () => {
    const { baleCoreTempC: _, ...unprobed } = barn
    expect((await callAction(BarnFireLightningAction, unprobed)).body.error).toContain('do not move or open bales')
    expect(evaluateBarnFireAndLightning({ ...barn, barnName: '' }).lightningCompliant).toBe(true)
    expect(evaluateBarnFireAndLightning({ ...barn, barnName: '', lightningClass: undefined }).lightningCompliant).toBe(false)
    expect(evaluateBarnFireAndLightning({ ...barn, barnName: '', hasPvArray: undefined } as never).pvSurgeCompliant).toBe(false)
    expect(evaluateBarnFireAndLightning({ ...barn, barnName: '', hasPvArray: true }).findings.join()).toContain('is not confirmed')
  })

  it('never prints a wage as the minimum it misses', () => {
    // 13.896 EUR an hour is under the 13.90 floor.
    expect(evaluateSeasonalCrewCompliance({ ...crew, crewLabel: '', grossPayPerWorkerEur: 2223.36 })).toMatchObject({ wageCompliant: false, effectiveHourlyWageEur: 13.89 })
  })

  it('does not assume a fuel tank was inspected or lies outside a protection zone', () => {
    const at = (rest = {}) => evaluateFuelTankAwsv({ ...tank, tankId: '', ...rest })
    expect(at()).toMatchObject({ awsvCompliant: true, inspectionOverdue: false, adBlueFrostRisk: null })
    expect(at({ waterProtectionZone: undefined }).awsvCompliant).toBe(false)
    expect(at({ waterProtectionZone: 'III' })).toMatchObject({ inspectionOverdue: true, awsvCompliant: false })
    expect(at({ waterProtectionZone: 'III', monthsSinceExpertInspection: 12, adBlueStorageTempC: 35 })).toMatchObject({ awsvCompliant: true, adBlueHeatDegradationRisk: true })
  })

  it('compares ration balance and pasture wetness before rounding them', () => {
    // 0.115 % sodium alone is 50.025 mEq/kg, which prints as 50 and is over it.
    const ration = { ...dryCows, groupName: '', rationSodiumPctDm: 0.115, rationPotassiumPctDm: 0, rationChloridePctDm: 0, rationSulfurPctDm: 0 }
    expect(evaluateTransitionCowDcad(ration)).toMatchObject({ milkFeverRisk: 'high', dcadMeqPerKgDm: 50 })
    // (33.2 - 60 + 125) * 14 / 25 is 54.99, just under the 55 that makes a wet pasture an outbreak risk.
    expect(evaluateLiverFlukeForecast({ ...pasture, pastureName: '', monthlyRainfallMm: 33.2 })).toMatchObject({ flukeRiskLevel: 'moderate', ollerenshawMt: 54.9 })
    expect(evaluateLiverFlukeForecast({ ...pasture, pastureName: '', monthlyRainfallMm: 10, standingWaterOrDitchMarginPresent: undefined } as never).flukeRiskLevel).toBe('acute_outbreak_risk')
  })

  it('takes the word "false" for a no when a wide load asks for the road', async () => {
    const wide = { ...trailer, widthMeters: 3.2, warningBoardsAndBeaconActive: true }
    expect((await callAction(RoadTransportStvzoAction, { ...wide, hasSection70ExemptionPermit: 'false' })).body.data.roadLegal).toBe(false)
    expect((await callAction(RoadTransportStvzoAction, { ...wide, hasSection70ExemptionPermit: true })).body.data.roadLegal).toBe(true)
    expect((await callAction(RoadTransportStvzoAction, { ...trailer, heaviestSingleAxleTonnes: 11 })).body.data.roadLegal).toBe(false)
  })

  it('puts a holding outside every disease zone only on a known distance', () => {
    const at = (rest = {}) => evaluateBiosecurityQuarantine({ ...outbreak, holdingName: '', ...rest })
    expect(at()).toMatchObject({ zoneTier: 'none', dispatchPermitted: true })
    expect(() => at({ distanceToOutbreakKm: Number.NaN })).toThrow('distance to the outbreak is not known')
    expect(() => at({ disease: 'flu' })).toThrow('which disease')
    const guarded = { distanceToOutbreakKm: 8, wheelDisinfectionActive: true, doublePerimeterFenceIntact: true }
    expect(at({ ...guarded, visitorLogEnforced: true }).dispatchPermitted).toBe(true)
    expect(at(guarded).complianceGaps).toEqual(['Visitor biosecurity sign-in is not confirmed.'])
  })

  it('calls airspace clear only of zones it could read', async () => {
    expect((await callAction(UspaceCheckAction, airspace)).body.data.status).toBe('CLEAR')
    const inside = { ...airspace, flightPoints: [[11.8, 48.35]] }
    expect((await callAction(UspaceCheckAction, inside)).body.data.status).toBe('PROHIBITED')
    const over = async (zones: unknown) => (await callAction(UspaceCheckAction, { ...inside, zones })).status
    expect(await over(undefined)).toBe(422)
    expect(await over([])).toBe(422)
    expect(await over('{"features": [')).toBe(422)
    expect(await over([airport, { ...airport, geometry: { type: 'Circle', center: [11.8, 48.35], radius: 5000 } }])).toBe(422)
    expect(await over(Array.from({ length: 201 }, () => airport))).toBe(422)
    // ED-269 itself lists a zone's volumes; the flight is inside the second one here.
    const far = { horizontalProjection: { type: 'Polygon', coordinates: [[[1, 1], [2, 1], [2, 2]]] } }
    const near = { upperLimit: 50, horizontalProjection: { type: 'Polygon', coordinates: airport.geometry.coordinates } }
    const volumes = parseEd269Zones([{ ...airport, restriction: 'NO_RESTRICTION', geometry: [far, near] }])
    expect(evaluateUspaceZones([[11.8, 48.35]], volumes)).toMatchObject({ status: 'CLEAR', maxAglMeters: 50 })
    expect(() => evaluateUspaceZones([], volumes)).toThrow()
    // The airport is 11.7 to 11.9 east and 48.3 to 48.4 north. A leg that crosses it counts, though no point lies in it.
    const over48 = parseEd269Zones([airport])
    expect(evaluateUspaceZones([[11.6, 48.35], [12, 48.35]], over48)).toMatchObject({ status: 'PROHIBITED', maxAglMeters: 0 })
    expect(evaluateUspaceZones([[11.6, 48.2], [12, 48.2]], over48).status).toBe('CLEAR')
    // So does a zone lying whole inside the parcel that is flown.
    expect(evaluateUspaceZones([[11, 48], [13, 48], [13, 49], [11, 49]], over48).status).toBe('PROHIBITED')
    // Room is what is left under a restricted zone, in metres, and none when its floor is given above the sea.
    const heights = (limits: Record<string, unknown>, restriction = 'REQ_AUTHORISATION') => evaluateUspaceZones([[11.8, 48.35]], parseEd269Zones([{ ...airport, restriction, geometry: [{ ...near, ...limits }] }])).maxAglMeters
    expect(heights({ lowerLimit: 50, upperLimit: 300, uomDimensions: 'M', lowerVerticalReference: 'AGL' })).toBe(50)
    expect(heights({ lowerLimit: 200, upperLimit: 1000, uomDimensions: 'FT', lowerVerticalReference: 'AGL' })).toBe(60)
    expect(heights({ lowerLimit: 500, upperLimit: 900, uomDimensions: 'M', lowerVerticalReference: 'AMSL' })).toBe(0)
    expect(heights({ upperLimit: 50 })).toBe(0)
    expect(heights({ upperLimit: 100, uomDimensions: 'FT' }, 'NO_RESTRICTION')).toBe(30)
    expect(() => heights({ upperLimit: 100, uomDimensions: 'FL' })).toThrow('height that cannot be read')
    expect(evaluateUspaceZones([[11.8, 48.35]], parseEd269Zones({ features: [{ properties: { identifier: 'P', restriction: 'NO_RESTRICTION', upperLimit: 40 }, geometry: airport.geometry }] })).maxAglMeters).toBe(40)
    // ED-269 also draws circles.
    const circle = parseEd269Zones([{ ...airport, geometry: [{ horizontalProjection: { type: 'Circle', center: [10, 50], radius: 1000 } }] }])
    expect(evaluateUspaceZones([[10, 50.0089]], circle).status).toBe('PROHIBITED')
    expect(evaluateUspaceZones([[10, 50.0095]], circle).status).toBe('CLEAR')
    expect(() => evaluateUspaceZones([[48.35, 120]], volumes)).toThrow()
  })

  it('plans every load and hour it was given, or none', async () => {
    const other = { ...energy.loads[0]!, loadId: 'g', powerKw: 'high' }
    expect((await callAction(EnergyOptimizeAction, { ...energy, loads: [...energy.loads, other] })).status).toBe(422)
    expect(() => optimizeFarmEnergySchedule({ ...energy, loads: [...energy.loads, { ...energy.loads[0]!, powerKw: Number.NaN }] })).toThrow('Every load')
    expect(() => optimizeFarmEnergySchedule({ ...energy, slots: [...energy.slots, { hour: 2, epexEurMwh: Number.NaN, pvSurplusKw: 0 }] })).toThrow('Every slot')
  })
})

function evaluateRawNh3(tan: number): number {
  const pKa = 0.09018 + 2729.92 / (pond.waterTempC + 273.15)
  return tan / (1 + 10 ** (pKa - pond.waterPh)) * 17.031 / 14.007
}
