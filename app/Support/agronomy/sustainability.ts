import { toSafeCsv } from '../interoperability'
import { sprayBreachReason, sprayLimitBreaches } from './spray-limits'

/**
 * Farm Sustainability, Herbicide/Nitrogen Savings and Düngeverordnung Ledger, Agronomic ROI Payback Calculator, and Spray/Flight
 * Weather Window Planner.
 */

export interface SustainabilityLedgerInput {
  farmName: string
  totalHectares: number
  scoutedHectares: number
  treatedHectares: number
  detectionsTotal: number
  detectionsTreated: number
  /** Optional baseline blanket herbicide rate (L/ha) & cost (EUR/ha). */
  blanketHerbicideLHa?: number
  blanketInputCostEurHa?: number
  /** Seasonal nitrogen applied (kg N/ha). */
  seasonNitrogenKgHa?: number
  /**
   * The determined nitrogen requirement it is held to (kg N/ha, Düngeverordnung
   * sec. 3 and 4, reduced under sec. 13a in a red area). Without it there is no
   * ceiling to judge against.
   */
  nitrogenRequirementKgHa?: number
  uncertainOverlap?: boolean
  /** Whether any spray pass is on record. Without one nothing is known about what was left unsprayed. */
  treatmentsRecorded?: boolean
}

/** What a blanket pass is assumed to use, cost and emit per hectare. The page names them beside the savings. */
export const BLANKET_PASS = { herbicideLHa: 2.4, costEurHa: 78, co2eKgHa: 14.5 } as const

export interface SustainabilityLedgerReport {
  farmName: string
  totalHectares: number
  scoutedHectares: number
  treatedHectares: number
  coverageVerified: boolean
  savingsMode: 'modelled'
  unsprayedSharePercent: number
  herbicideSavedLitres: number
  inputCostSavedEur: number
  co2eAvoidedKg: number
  nitrogenCeilingKgHa: number | null
  seasonNitrogenKgHa: number | null
  nitrogenHeadroomKgHa: number | null
  duengeverordnungCompliant: boolean | null
  csvRows: string
}

export function computeSustainabilityLedger(input: SustainabilityLedgerInput): SustainabilityLedgerReport {
  const totalHa = Math.max(0, Number(input.totalHectares) || 0)
  const scoutedHa = Math.max(0, Number(input.scoutedHectares) || 0)
  const treatedHa = Math.max(0, Math.min(scoutedHa || totalHa, Number(input.treatedHectares) || 0))
  const baseHa = input.uncertainOverlap || input.treatmentsRecorded === false ? 0 : Math.min(totalHa, scoutedHa)
  const savedHa = Math.max(0, baseHa - treatedHa)
  const unsprayedSharePercent = baseHa > 0 ? Math.round((savedHa / baseHa) * 100) : 0

  const rateLHa = input.blanketHerbicideLHa ?? BLANKET_PASS.herbicideLHa
  const costEurHa = input.blanketInputCostEurHa ?? BLANKET_PASS.costEurHa
  const herbicideSavedLitres = Math.round(savedHa * rateLHa * 10) / 10
  const inputCostSavedEur = Math.round(savedHa * costEurHa)
  // Making the herbicide, and the diesel of the tractor pass that was not driven.
  const co2eAvoidedKg = Math.round(savedHa * BLANKET_PASS.co2eKgHa)

  const known = (value: number | undefined): number | null => value != null && Number.isFinite(value) && value >= 0 ? value : null
  const nitrogenCeilingKgHa = known(input.nitrogenRequirementKgHa)
  const seasonNitrogenKgHa = known(input.seasonNitrogenKgHa)
  const nitrogenHeadroomKgHa = seasonNitrogenKgHa === null || nitrogenCeilingKgHa === null ? null : Math.round((nitrogenCeilingKgHa - seasonNitrogenKgHa) * 10) / 10
  const duengeverordnungCompliant = seasonNitrogenKgHa === null || nitrogenCeilingKgHa === null ? null : seasonNitrogenKgHa <= nitrogenCeilingKgHa

  const csvRows = toSafeCsv(
    ['metric', 'value', 'unit'],
    [
      ['farm_name', input.farmName, 'text'],
      ['coverage_verified', baseHa > 0, 'boolean'],
      ['savings_mode', 'modelled', 'text'],
      ['total_hectares', totalHa, 'ha'],
      ['scouted_hectares', scoutedHa, 'ha'],
      ['treated_hectares', treatedHa, 'ha'],
      ['unsprayed_share', unsprayedSharePercent, 'percent'],
      ['herbicide_saved', herbicideSavedLitres, 'litres'],
      ['input_cost_saved', inputCostSavedEur, 'EUR'],
      ['co2e_avoided', co2eAvoidedKg, 'kg_co2e'],
      ['season_nitrogen', seasonNitrogenKgHa ?? 'unknown', 'kg_n_ha'],
      ['nitrogen_requirement', nitrogenCeilingKgHa ?? 'unknown', 'kg_n_ha'],
      ['duengeverordnung_compliant', duengeverordnungCompliant ?? 'unknown', 'boolean'],
    ],
  )

  return {
    farmName: input.farmName,
    totalHectares: totalHa,
    scoutedHectares: scoutedHa,
    treatedHectares: treatedHa,
    coverageVerified: baseHa > 0,
    savingsMode: 'modelled',
    unsprayedSharePercent,
    herbicideSavedLitres,
    inputCostSavedEur,
    co2eAvoidedKg,
    nitrogenCeilingKgHa,
    seasonNitrogenKgHa,
    nitrogenHeadroomKgHa,
    duengeverordnungCompliant,
    csvRows,
  }
}

/**
 * The prices behind the payback estimate, excluding VAT. Dock and rover lie
 * within the ranges of docs/build/costs.md and docs/robotics/costs-and-bom.md;
 * the service fee is a planning figure, not an offer. The pricing page prints
 * every one of them next to the result.
 */
export const ROI_COSTS = {
  serviceEurHaYear: 18,
  dockEur: 24_000,
  /** Batteries, insurance, connectivity and upkeep, without vehicle or labour. */
  dockRunningEurYear: 6000,
  roverEur: 22_000,
  /** Upkeep and insurance (3,800) plus a quarter of a worker's time (12,000). */
  roverRunningEurYear: 15_800,
} as const

export interface AgronomicRoiInput {
  hectares: number
  /** Yearly spend per ha on inputs that can be applied to part of a field (EUR). */
  annualInputSpendEurHa?: number
  /** Share of that spend saved by treating only where needed (0..1, default 0.55). */
  expectedSavingsShare?: number
  /** Yearly theft, predator or fire losses avoided (EUR). Nothing is assumed: 0 unless given. */
  annualSecurityLossAvoidedEur?: number
}

export interface AgronomicRoiResult {
  annualInputSavingsEur: number
  totalAnnualBenefitEur: number
  serviceNetBenefitEur: number
  /** Null when the yearly running costs take the whole benefit, so it never pays back. */
  ownedDockPaybackMonths: number | null
  ofr1RoverPaybackMonths: number | null
  assumptions: Required<AgronomicRoiInput>
  recommendedTier: 'defer' | 'scout_service' | 'owned_dock_fleet' | 'cooperative_air_ground'
}

export function calculateAgronomicRoi(input: AgronomicRoiInput): AgronomicRoiResult {
  const ha = input.hectares
  const spendHa = input.annualInputSpendEurHa ?? 140
  const share = input.expectedSavingsShare ?? 0.55
  const securitySaved = input.annualSecurityLossAvoidedEur ?? 0
  if (![ha, spendHa, share, securitySaved].every(v => Number.isFinite(v) && v >= 0) || ha <= 0 || share > 1)
    throw new RangeError('Supply positive hectares, a savings share from 0 to 1 and non-negative expenses.')

  const annualInputSavingsEur = Math.round(ha * spendHa * share)
  const totalAnnualBenefitEur = annualInputSavingsEur + securitySaved
  const serviceNetBenefitEur = totalAnnualBenefitEur - Math.round(ha * ROI_COSTS.serviceEurHaYear)

  const paybackMonths = (price: number, runningPerYear: number): number | null => {
    const left = totalAnnualBenefitEur - runningPerYear
    return left > 0 ? Math.max(1, Math.ceil((price / left) * 12)) : null
  }
  const ownedDockPaybackMonths = paybackMonths(ROI_COSTS.dockEur, ROI_COSTS.dockRunningEurYear)

  // Owned equipment is only suggested where it pays back at all.
  const forSize = ha < 150 || ownedDockPaybackMonths === null
    ? 'scout_service'
    : ha < 600
      ? 'owned_dock_fleet'
      : 'cooperative_air_ground'

  return {
    annualInputSavingsEur,
    totalAnnualBenefitEur,
    serviceNetBenefitEur,
    ownedDockPaybackMonths,
    ofr1RoverPaybackMonths: paybackMonths(ROI_COSTS.roverEur, ROI_COSTS.roverRunningEurYear),
    assumptions: { hectares: ha, annualInputSpendEurHa: spendHa, expectedSavingsShare: share, annualSecurityLossAvoidedEur: securitySaved },
    recommendedTier: serviceNetBenefitEur > 0 ? forSize : 'defer',
  }
}

export interface WeatherWindowInput {
  windSpeedMs: number
  gustSpeedMs: number
  rainMmH: number
  temperatureC: number
  humidityPercent: number
  dewPointC: number
  visibilityM: number
  /** True when temperature rises with altitude (thermal inversion -> high spray drift). Unknown closes the spray window. */
  inversionPresent?: boolean
}

export interface WeatherWindowVerdict {
  scoutingPermitted: boolean
  herdingPermitted: boolean
  sprayingPermitted: boolean
  ofr1GroundPermitted: boolean
  thiHeatIndex: number
  reasons: string[]
}

export function evaluateWeatherWindow(input: WeatherWindowInput): WeatherWindowVerdict {
  const reasons: string[] = []
  const allValid = [
    input.windSpeedMs,
    input.gustSpeedMs,
    input.rainMmH,
    input.temperatureC,
    input.humidityPercent,
    input.dewPointC,
    input.visibilityM,
  ].every(v => typeof v === 'number' && Number.isFinite(v))
    && input.windSpeedMs >= 0
    && input.gustSpeedMs >= 0
    && input.rainMmH >= 0
    && input.visibilityM >= 0
    && input.humidityPercent >= 0 && input.humidityPercent <= 100
    && input.dewPointC <= input.temperatureC + 0.5

  if (!allValid) {
    return {
      scoutingPermitted: false,
      herdingPermitted: false,
      sprayingPermitted: false,
      ofr1GroundPermitted: false,
      thiHeatIndex: 100,
      reasons: ['Invalid or out-of-range weather sensor telemetry received: all field dispatches locked out.'],
    }
  }

  const rh = input.humidityPercent
  const sprayReadings = { temperatureC: input.temperatureC, humidityPct: rh, windSpeedMs: input.windSpeedMs, gustSpeedMs: input.gustSpeedMs }
  const sprayBreaches = sprayLimitBreaches(sprayReadings)

  // NRC (1971) standard dairy/livestock THI scale (thresholds: >= 72 mild stress, >= 79 moderate, >= 89 emergency)
  const thiRaw = 0.8 * input.temperatureC + (rh / 100) * (input.temperatureC - 14.4) + 46.4
  const thi = Math.round(thiRaw * 10) / 10

  const scoutingPermitted = input.windSpeedMs <= 11 && input.gustSpeedMs <= 14 && input.rainMmH <= 2 && input.visibilityM >= 500
  const herdingPermitted = scoutingPermitted && thiRaw < 72 && input.temperatureC >= -5
  const sprayingPermitted = sprayBreaches.length === 0 && input.rainMmH === 0 && input.inversionPresent === false
  const ofr1GroundPermitted = input.rainMmH <= 15 && input.temperatureC >= -5 && input.temperatureC <= 40

  if (!scoutingPermitted)
    reasons.push(`Aerial scouting gated by wind (${input.windSpeedMs} m/s), rain (${input.rainMmH} mm/h), or visibility (${input.visibilityM} m).`)
  if (!herdingPermitted && thiRaw >= 72)
    reasons.push(`Livestock heat stress THI ${thi} >= 72: postpone automated herding.`)
  if (input.inversionPresent === true)
    reasons.push('Thermal inversion detected: spray drift hazard.')
  else if (input.inversionPresent !== false)
    reasons.push('Inversion not measured: the spray window stays closed until it is.')
  if (input.rainMmH > 0)
    reasons.push(`Rain (${input.rainMmH} mm/h) washes the spray off.`)
  reasons.push(...sprayBreaches.map(breach => sprayBreachReason(breach, sprayReadings)))

  return {
    scoutingPermitted,
    herdingPermitted,
    sprayingPermitted,
    ofr1GroundPermitted,
    thiHeatIndex: thi,
    reasons,
  }
}
