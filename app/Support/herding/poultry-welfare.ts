/**
 * Poultry Barn Climate, Welfare (EU Directive 2007/43/EC & German TierSchNutztV)
 * & Avian Influenza (HPAI / Gefluegelpest Aufstallungspflicht) Compliance Guard.
 */

export interface PoultryWelfareInput {
  productionType: 'broiler' | 'laying_hen_barn' | 'laying_hen_free_range'
  birdCount: number
  avgLiveWeightKg: number
  usableFloorAreaM2: number
  nh3Ppm: number
  co2Ppm: number
  litterMoisturePct: number
  cumulativeMortalityPct: number
  flockAgeDays: number
  automatedClimateControl: boolean
  hpaiHousingOrderActive: boolean
  popHolesOpen: boolean
  /** Broilers: stocking above 33 kg/m^2 was notified to the authority at least 15 days before the flock was placed (TierSchNutztV §19(9)). */
  densityNotified?: boolean
  /** Broilers: the stocking density at the end of the two cycles before this one, for the three-cycle average under §19(4). */
  previousCycleDensitiesKgPerM2?: readonly number[]
  /** Broilers kept extensively indoors, free range (Reg. (EC) 543/2008 Annex V) or organically, which TierSchNutztV §16 leaves out. */
  extensiveOrOrganic?: boolean
}

export interface PoultryWelfareEvaluation {
  compliant: boolean
  stockingDensityKgPerM2: number
  maxAllowedDensityKgPerM2: number
  birdsPerM2: number
  footpadDermatitisRisk: 'low' | 'moderate' | 'high'
  hpaiOrderBreach: boolean
  violations: string[]
  advisories: string[]
}

const VALID_POULTRY_TYPES = new Set(['broiler', 'laying_hen_barn', 'laying_hen_free_range'])

export function evaluatePoultryWelfare(input: PoultryWelfareInput): PoultryWelfareEvaluation {
  const validType = VALID_POULTRY_TYPES.has(input.productionType)
  const numericsOk = [
    input.birdCount,
    input.avgLiveWeightKg,
    input.usableFloorAreaM2,
    input.nh3Ppm,
    input.co2Ppm,
    input.litterMoisturePct,
    input.cumulativeMortalityPct,
    input.flockAgeDays,
  ].every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0)
    && input.birdCount > 0
    && input.avgLiveWeightKg > 0
    && input.usableFloorAreaM2 > 0

  if (!validType || !numericsOk) {
    return {
      compliant: false,
      stockingDensityKgPerM2: 0,
      maxAllowedDensityKgPerM2: 33,
      birdsPerM2: 0,
      footpadDermatitisRisk: 'high',
      hpaiOrderBreach: Boolean(input.hpaiHousingOrderActive && input.popHolesOpen),
      violations: ['Fail-closed EU 2007/43 poultry welfare block: unknown productionType or non-finite barn telemetry.'],
      advisories: [],
    }
  }
  const area = input.usableFloorAreaM2
  const birdsPerM2 = Number((input.birdCount / area).toFixed(2))
  const stockingDensityKgPerM2 = Number(((input.birdCount * input.avgLiveWeightKg) / area).toFixed(2))
  const violations: string[] = []
  const advisories: string[] = []

  // Broilers (TierSchNutztV §16 to §19, implementing Dir. 2007/43/EC), for holdings of 500 birds or
  // more that are not extensive, free range or organic (§16): 33 kg/m^2, or up to 39 kg/m^2 where
  // that was notified 15 days ahead (§19(9)) and the barn meets the climate requirements, and never
  // more than 39 (§19(3)). With an average live weight under 1600 g, the density averaged over three
  // consecutive cycles may not exceed 35 kg/m^2 (§19(4)). Germany has no 42 kg/m^2 tier.
  // Laying hens: at most 9 hens per m^2 of usable area.
  let maxAllowedDensityKgPerM2 = 33
  if (input.productionType === 'broiler') {
    const mortalityCapPct = 1 + 0.06 * Math.max(1, input.flockAgeDays)
    const inScope = input.birdCount >= 500 && !input.extensiveOrOrganic
    if (input.densityNotified && input.automatedClimateControl)
      maxAllowedDensityKgPerM2 = 39
    if (!inScope) {
      advisories.push('TierSchNutztV §19 stocking limits apply to holdings of 500 broilers or more that are not extensive, free range or organic; this flock is outside them.')
    }
    else {
      if (stockingDensityKgPerM2 > maxAllowedDensityKgPerM2) {
        violations.push(maxAllowedDensityKgPerM2 === 39
          ? `Broiler stocking density (${stockingDensityKgPerM2} kg/m^2) exceeds the 39 kg/m^2 TierSchNutztV §19(3) ceiling.`
          : `Broiler stocking density (${stockingDensityKgPerM2} kg/m^2) exceeds 33 kg/m^2, and up to 39 kg/m^2 needs notifying the authority 15 days ahead and climate control (TierSchNutztV §19(9)).`)
      }
      if (input.avgLiveWeightKg < 1.6) {
        const history = (input.previousCycleDensitiesKgPerM2 ?? []).filter(v => typeof v === 'number' && Number.isFinite(v) && v >= 0).slice(-2)
        if (history.length === 2) {
          const average = Number(((history[0]! + history[1]! + stockingDensityKgPerM2) / 3).toFixed(2))
          if (average > 35)
            violations.push(`Broilers under 1600 g average ${average} kg/m^2 over the last three cycles, above the 35 kg/m^2 TierSchNutztV §19(4) limit.`)
        }
        else if (stockingDensityKgPerM2 > 35) {
          advisories.push('Broilers under 1600 g may average at most 35 kg/m^2 over three consecutive cycles (TierSchNutztV §19(4)): give the two previous cycles\' densities to check it.')
        }
      }
    }
    if (input.cumulativeMortalityPct > Math.max(5, mortalityCapPct * 1.5)) {
      violations.push(`Abnormal flock mortality (${input.cumulativeMortalityPct}% vs EU Annex V reference ${mortalityCapPct.toFixed(1)}%): immediate veterinary and HPAI exclusion investigation required.`)
    }
  }
  else {
    maxAllowedDensityKgPerM2 = Number((9 * input.avgLiveWeightKg).toFixed(1))
    if (birdsPerM2 > 9) {
      violations.push(`Laying hen density (${birdsPerM2} birds/m^2) exceeds German TierSchNutztV 9 hens/m^2 maximum.`)
    }
    if (input.cumulativeMortalityPct > 5) {
      violations.push(`Abnormal laying-flock mortality (${input.cumulativeMortalityPct}% > 5% threshold): immediate veterinary and HPAI exclusion investigation required.`)
    }
  }

  if (input.nh3Ppm > 20) {
    violations.push(`Barn ammonia (${input.nh3Ppm} ppm) exceeds 20 ppm statutory welfare ceiling (EU 2007/43 Annex II).`)
  }
  if (input.co2Ppm > 3000) {
    violations.push(`Barn CO2 (${input.co2Ppm} ppm) exceeds 3000 ppm ventilation threshold.`)
  }

  let footpadDermatitisRisk: PoultryWelfareEvaluation['footpadDermatitisRisk'] = 'low'
  if (input.litterMoisturePct >= 40) {
    footpadDermatitisRisk = 'high'
    advisories.push(`Wet litter (${input.litterMoisturePct}% moisture) creates high footpad dermatitis (FPD) risk: raise minimum ventilation and inspect drinker pressure.`)
  }
  else if (input.litterMoisturePct >= 30) {
    footpadDermatitisRisk = 'moderate'
    advisories.push(`Litter moisture (${input.litterMoisturePct}%) trending upward: add dry bedding and verify heat-exchanger airflow.`)
  }

  const hpaiOrderBreach = input.hpaiHousingOrderActive && input.popHolesOpen
  if (hpaiOrderBreach) {
    violations.push('HPAI / Gefluegelpest Aufstallungspflicht active: close free-range pop-holes immediately and secure biosecurity netting.')
  }

  return {
    compliant: violations.length === 0,
    stockingDensityKgPerM2,
    maxAllowedDensityKgPerM2,
    birdsPerM2,
    footpadDermatitisRisk,
    hpaiOrderBreach,
    violations,
    advisories,
  }
}
