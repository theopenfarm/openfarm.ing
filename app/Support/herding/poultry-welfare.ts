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

  // EU Dir. 2007/43/EC Annex V broiler tiers: 33 baseline, 39 with climate logging, 42 with low mortality
  // German TierSchNutztV limits broilers strictly to <= 39 kg/m^2 (35 kg/m^2 under ITW) and layers to <= 9 hens/m^2
  let maxAllowedDensityKgPerM2 = 33
  if (input.productionType === 'broiler') {
    const mortalityCapPct = 1 + 0.06 * Math.max(1, input.flockAgeDays)
    if (input.automatedClimateControl && input.cumulativeMortalityPct <= mortalityCapPct)
      maxAllowedDensityKgPerM2 = 39
    if (stockingDensityKgPerM2 > maxAllowedDensityKgPerM2) {
      violations.push(`Broiler stocking density (${stockingDensityKgPerM2} kg/m^2) exceeds ${maxAllowedDensityKgPerM2} kg/m^2 TierSchNutztV/EU 2007/43 cap.`)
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
