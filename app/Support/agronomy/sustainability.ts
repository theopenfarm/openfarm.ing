import { toSafeCsv } from '../interoperability'

/**
 * Farm Sustainability, Herbicide/Nitrogen Savings, Düngeverordnung / GAP
 * Eco-Scheme Ledger, Agronomic ROI Payback Calculator, and Spray/Flight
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
}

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
  gapEcoSchemeEligible: boolean
  csvRows: string
}

export function computeSustainabilityLedger(input: SustainabilityLedgerInput): SustainabilityLedgerReport {
  const totalHa = Math.max(0, Number(input.totalHectares) || 0)
  const scoutedHa = Math.max(0, Number(input.scoutedHectares) || 0)
  const treatedHa = Math.max(0, Math.min(scoutedHa || totalHa, Number(input.treatedHectares) || 0))
  const baseHa = input.uncertainOverlap ? 0 : Math.min(totalHa, scoutedHa)
  const savedHa = Math.max(0, baseHa - treatedHa)
  const unsprayedSharePercent = baseHa > 0 ? Math.round((savedHa / baseHa) * 100) : 0

  const rateLHa = input.blanketHerbicideLHa ?? 2.4
  const costEurHa = input.blanketInputCostEurHa ?? 78
  const herbicideSavedLitres = Math.round(savedHa * rateLHa * 10) / 10
  const inputCostSavedEur = Math.round(savedHa * costEurHa)
  // Embodied herbicide manufacturing + avoided tractor pass diesel (~14.5 kg CO2e/ha saved).
  const co2eAvoidedKg = Math.round(savedHa * 14.5)

  const known = (value: number | undefined): number | null => value != null && Number.isFinite(value) && value >= 0 ? value : null
  const nitrogenCeilingKgHa = known(input.nitrogenRequirementKgHa)
  const seasonNitrogenKgHa = known(input.seasonNitrogenKgHa)
  const nitrogenHeadroomKgHa = seasonNitrogenKgHa === null || nitrogenCeilingKgHa === null ? null : Math.round((nitrogenCeilingKgHa - seasonNitrogenKgHa) * 10) / 10
  const duengeverordnungCompliant = seasonNitrogenKgHa === null || nitrogenCeilingKgHa === null ? null : seasonNitrogenKgHa <= nitrogenCeilingKgHa
  const gapEcoSchemeEligible = baseHa > 0 && savedHa / baseHa >= 0.4 && duengeverordnungCompliant === true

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
      ['gap_eco_scheme_eligible', gapEcoSchemeEligible, 'boolean'],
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
    gapEcoSchemeEligible,
    csvRows,
  }
}

export interface AgronomicRoiInput {
  hectares: number
  /** Annual blanket herbicide + fungicide + variable-N spend per ha (EUR). */
  annualInputSpendEurHa?: number
  /** Expected spot-treatment input savings share (0..0.9, default 0.55). */
  expectedSavingsShare?: number
  /** Expected annual theft / predator / fire risk avoided (EUR). */
  annualSecurityLossAvoidedEur?: number
}

export interface AgronomicRoiResult {
  annualInputSavingsEur: number
  annualSecuritySavingsEur: number
  totalAnnualBenefitEur: number
  serviceNetBenefitEur: number
  ownedDockPaybackMonths: number | null
  ofr1RoverPaybackMonths: number | null
  assumptions: Required<AgronomicRoiInput>
  sizeTier: 'scout_service' | 'owned_dock_fleet' | 'cooperative_air_ground'
  recommendedTier: 'defer' | 'scout_service' | 'owned_dock_fleet' | 'cooperative_air_ground'
}

export function calculateAgronomicRoi(input: AgronomicRoiInput): AgronomicRoiResult {
  const ha = input.hectares
  const spendHa = input.annualInputSpendEurHa ?? 140
  const share = input.expectedSavingsShare ?? 0.55
  const securitySaved = input.annualSecurityLossAvoidedEur ?? 2500
  if (![ha, spendHa, share, securitySaved].every(v => Number.isFinite(v) && v >= 0) || ha <= 0 || share > 1)
    throw new RangeError('Supply positive hectares, a savings share from 0 to 1 and non-negative expenses.')

  const annualInputSavingsEur = Math.round(ha * spendHa * share)
  const totalAnnualBenefitEur = annualInputSavingsEur + securitySaved

  // Indicative 2026 cost assumptions grounded in docs/build/costs.md.
  const annualServiceFeeEur = Math.round(ha * 18)
  const serviceNetBenefitEur = totalAnnualBenefitEur - annualServiceFeeEur
  const ownedDockCapexEur = 24_000
  const ofr1CapexEur = 32_000

  const ownedDockPaybackMonths = totalAnnualBenefitEur > 0
    ? Math.max(1, Math.round((ownedDockCapexEur / totalAnnualBenefitEur) * 12))
    : null
  const ofr1RoverPaybackMonths = totalAnnualBenefitEur > 0
    ? Math.max(1, Math.round((ofr1CapexEur / totalAnnualBenefitEur) * 12))
    : null

  const sizeTier = ha < 150
    ? 'scout_service'
    : ha < 600
      ? 'owned_dock_fleet'
      : 'cooperative_air_ground'

  return {
    annualInputSavingsEur,
    annualSecuritySavingsEur: securitySaved,
    totalAnnualBenefitEur,
    serviceNetBenefitEur,
    ownedDockPaybackMonths,
    ofr1RoverPaybackMonths,
    assumptions: { hectares: ha, annualInputSpendEurHa: spendHa, expectedSavingsShare: share, annualSecurityLossAvoidedEur: securitySaved },
    sizeTier,
    recommendedTier: serviceNetBenefitEur > 0 ? sizeTier : 'defer',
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
  /** True when temperature rises with altitude (thermal inversion -> high spray drift). */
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
  // Stull (2011) wet-bulb temperature for Delta-T spray window check (ideal 2..8 C; < 2 C risks inversion/runoff).
  const t = input.temperatureC
  const wetBulbC = t * Math.atan(0.151977 * Math.sqrt(rh + 8.313659))
    + Math.atan(t + rh)
    - Math.atan(rh - 1.676331)
    + 0.00391838 * (rh ** 1.5) * Math.atan(0.023101 * rh)
    - 4.686035
  const deltaTC = Number((t - wetBulbC).toFixed(2))

  // NRC (1971) standard dairy/livestock THI scale (thresholds: >= 72 mild stress, >= 79 moderate, >= 89 emergency)
  const thi = Math.round((0.8 * input.temperatureC + (rh / 100) * (input.temperatureC - 14.4) + 46.4) * 10) / 10

  const scoutingPermitted = input.windSpeedMs <= 11 && input.gustSpeedMs <= 14 && input.rainMmH <= 2 && input.visibilityM >= 500
  const herdingPermitted = scoutingPermitted && thi < 72 && input.temperatureC >= -5
  const sprayingPermitted = input.windSpeedMs <= 5
    && input.gustSpeedMs <= 7
    && input.rainMmH === 0
    && !input.inversionPresent
    && rh >= 35
    && rh <= 90
    && deltaTC >= 2.0
    && input.temperatureC <= 25
  const ofr1GroundPermitted = input.rainMmH <= 15 && input.temperatureC >= -5 && input.temperatureC <= 40

  if (!scoutingPermitted)
    reasons.push(`Aerial scouting gated by wind (${input.windSpeedMs} m/s), rain (${input.rainMmH} mm/h), or visibility (${input.visibilityM} m).`)
  if (!herdingPermitted && thi >= 72)
    reasons.push(`Livestock heat stress THI ${thi} >= 72: postpone automated herding.`)
  if (!sprayingPermitted) {
    reasons.push(
      input.inversionPresent
        ? 'Thermal inversion detected: spray drift hazard.'
        : (deltaTC < 2.0 || rh > 90)
            ? `Saturated air / low Delta-T (${deltaTC} C, RH ${rh}%): inversion drift and leaf runoff hazard.`
            : `Spray window closed (wind ${input.windSpeedMs} m/s, RH ${rh}%, temp ${input.temperatureC} C).`,
    )
  }

  return {
    scoutingPermitted,
    herdingPermitted,
    sprayingPermitted,
    ofr1GroundPermitted,
    thiHeatIndex: thi,
    reasons,
  }
}
