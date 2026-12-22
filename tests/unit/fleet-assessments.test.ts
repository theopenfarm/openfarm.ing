import { describe, expect, it } from 'bun:test'
import { BatteryLifecycleAction } from '../../app/Actions/Fleet/Wave8FleetAction'
import { FarmGovernanceAction, MachineryEfficiencyAction, SwarmRouteAction } from '../../app/Actions/Fleet/Wave10FleetSecurityAction'
import { AquaculturePondAction, LivestockTransportAction, NoiseBudgetAction } from '../../app/Actions/Fleet/Wave12LivestockSecurityAction'
import { EgressDlpCheckAction, MachineryRingAction, MicrogridAgriPvAction, PoultryWelfareAction } from '../../app/Actions/Fleet/Wave13SecurityOpsAction'
import { GrazingPlanAction } from '../../app/Actions/Herding/Wave9LivestockAction'
import { assessmentRequestSchema } from '../../app/Support/assessment-schemas'
import { buildAdrUn3481Manifest, evaluateBatteryPackSoH } from '../../app/Support/fleet/battery-lifecycle'
import { evaluateMachineryEfficiency } from '../../app/Support/fleet/machinery-efficiency'
import { planSwarmFieldRoute } from '../../app/Support/fleet/swarm-router'
import { computeMachineryRingSettlement } from '../../app/Support/fleet/machinery-ring'
import { evaluateMicrogridAgriPv } from '../../app/Support/fleet/microgrid-agripv'
import { evaluateDroneNoiseBudget } from '../../app/Support/fleet/noise-budget'
import { evaluateAquaculturePond } from '../../app/Support/herding/aquaculture-pond'
import { planRotationalGrazing } from '../../app/Support/herding/grazing-planner'
import { evaluateLivestockTransport } from '../../app/Support/herding/livestock-transport'
import { evaluatePoultryWelfare } from '../../app/Support/herding/poultry-welfare'
import { evaluateFarmGovernance } from '../../app/Support/security/farm-governance'
import { callAction } from '../support/call-action'

type Calculator = Parameters<typeof callAction>[0]

const pack = {
  packSerial: 'BAT-1', nominalWh: 222, nominalCapacityAh: 10, measuredCapacityAh: 9.3, cycleCount: 72, maxRatedCycles: 300,
  cellInternalResistanceMOhm: 5.1, baselineResistanceMOhm: 4.5, highTempStorageHours: 0, swollenOrDamaged: false,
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

  it('compares floor area before rounding, without tripping over floating point', () => {
    const load = { ...transport, headCount: 3, fitToTravelVetChecked: true }
    expect(evaluateLivestockTransport({ ...load, trailerFloorAreaM2: 4.8 }).cleared).toBe(true)
    expect(evaluateLivestockTransport({ ...load, trailerFloorAreaM2: 4.799 }).cleared).toBe(false)
    // 100 kg pigs need 0.4255 m2 each, not the 0.43 it prints or the 0.42 a rounding down would give.
    expect(evaluateLivestockTransport({ ...load, species: 'pigs', averageLiveweightKg: 99.5, headCount: 100, trailerFloorAreaM2: 42.3 }).cleared).toBe(false)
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
})

function evaluateRawNh3(tan: number): number {
  const pKa = 0.09018 + 2729.92 / (pond.waterTempC + 273.15)
  return tan / (1 + 10 ** (pKa - pond.waterPh)) * 17.031 / 14.007
}
