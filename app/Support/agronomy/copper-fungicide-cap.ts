/**
 * EU Reg. 2018/1981 Metallic Copper (Cu) Fungicide 7-Year Rolling Cap
 * (28 kg Cu/ha / 7 yr = 4 kg/ha/yr), the German approvals' 3 kg/ha/yr (hops 4 kg) &
 * Topsoil Accumulation Ledger.
 */

export type CopperCertificationScheme = 'eu_standard' | 'eu_organic' | 'bioland_demeter'

export interface CopperFungicideCapInput {
  parcelName: string
  crop: 'vineyard' | 'orchard' | 'hops' | 'potato'
  scheme: CopperCertificationScheme
  priorSixYearsAppliedKgCuHa: number
  currentYearAppliedKgCuHa: number
  plannedNextPassKgCuHa: number
  topsoilCopperMgPerKg: number
  /** Two-letter country of the parcel. Unknown is held to the German limit, the stricter one. */
  country?: string
}

export interface CopperFungicideCapResult {
  parcelName: string
  annualCapKgCuHa: number
  sevenYearCapKgCuHa: number
  projectedAnnualKgCuHa: number
  projectedSevenYearKgCuHa: number
  remainingAnnualAllowanceKgCuHa: number
  remainingSevenYearAllowanceKgCuHa: number
  passPermitted: boolean
  soilAccumulationWarning: boolean
  findings: string[]
  recommendations: string[]
}

const VALID_COPPER_CROPS = new Set(['vineyard', 'orchard', 'hops', 'potato'])
const VALID_COPPER_SCHEMES = new Set<CopperCertificationScheme>(['eu_standard', 'eu_organic', 'bioland_demeter'])

export function evaluateCopperFungicideCap(input: CopperFungicideCapInput): CopperFungicideCapResult {
  const findings: string[] = []
  const recommendations: string[] = []

  const invalid = !VALID_COPPER_CROPS.has(input.crop)
    || !VALID_COPPER_SCHEMES.has(input.scheme)
    || !Number.isFinite(input.priorSixYearsAppliedKgCuHa) || input.priorSixYearsAppliedKgCuHa < 0
    || !Number.isFinite(input.currentYearAppliedKgCuHa) || input.currentYearAppliedKgCuHa < 0
    || !Number.isFinite(input.plannedNextPassKgCuHa) || input.plannedNextPassKgCuHa < 0
    || !Number.isFinite(input.topsoilCopperMgPerKg) || input.topsoilCopperMgPerKg < 0

  if (invalid) {
    return {
      parcelName: input.parcelName,
      annualCapKgCuHa: 3.0,
      sevenYearCapKgCuHa: 21.0,
      projectedAnnualKgCuHa: 0,
      projectedSevenYearKgCuHa: 0,
      remainingAnnualAllowanceKgCuHa: 0,
      remainingSevenYearAllowanceKgCuHa: 0,
      passPermitted: false,
      soilAccumulationWarning: true,
      findings: ['Invalid or negative copper ledger input; spray pass blocked fail-closed.'],
      recommendations: ['Verify 7-year parcel spray history and topsoil copper lab report before applying copper.'],
    }
  }

  // EU Reg. 2018/1981: 28 kg Cu/ha over 7 years, 4 kg/ha/yr on average. German product approvals, and
  // Bioland and Demeter everywhere, allow 3 kg/ha/yr, and 4 kg in hops.
  const country = (input.country ?? '').trim().toUpperCase()
  const german = country === 'DE' || !/^[A-Z]{2}$/.test(country)
  const annualCapKgCuHa = (german || input.scheme === 'bioland_demeter') && input.crop !== 'hops' ? 3.0 : 4.0
  const sevenYearCapKgCuHa = input.scheme === 'bioland_demeter' ? annualCapKgCuHa * 7 : 28.0

  // Caps are checked on the exact sums; only the figures shown are rounded.
  const annualSum = input.currentYearAppliedKgCuHa + input.plannedNextPassKgCuHa
  const sevenYearSum = input.priorSixYearsAppliedKgCuHa + annualSum
  const projectedAnnualKgCuHa = Number(annualSum.toFixed(3))
  const projectedSevenYearKgCuHa = Number(sevenYearSum.toFixed(3))
  // Allowances are rounded down, so following one never breaks a cap.
  const floor2 = (value: number) => Math.max(0, Math.floor(Number((value * 100).toFixed(6))) / 100)
  const remainingAnnualAllowanceKgCuHa = floor2(annualCapKgCuHa - input.currentYearAppliedKgCuHa)
  const remainingSevenYearAllowanceKgCuHa = floor2(sevenYearCapKgCuHa - input.priorSixYearsAppliedKgCuHa - input.currentYearAppliedKgCuHa)
  // The pass has to fit both caps, so the largest dose that does is the smaller allowance.
  const largestPermittedPassKgCuHa = Math.min(remainingAnnualAllowanceKgCuHa, remainingSevenYearAllowanceKgCuHa)

  let passPermitted = true
  if (sevenYearSum > sevenYearCapKgCuHa) {
    passPermitted = false
    findings.push(`7-year cumulative copper (${projectedSevenYearKgCuHa} kg/ha) exceeds EU Reg. 2018/1981 limit (${sevenYearCapKgCuHa} kg/ha).`)
  }
  // Enforce annual cap across all certification schemes (hard statutory ceiling per season)
  if (annualSum > annualCapKgCuHa) {
    passPermitted = false
    findings.push(`Annual copper (${projectedAnnualKgCuHa} kg/ha) exceeds the annual limit (${annualCapKgCuHa} kg/ha/yr${german ? ', German approvals' : ''}).`)
  }
  if (!passPermitted) {
    recommendations.push(largestPermittedPassKgCuHa > 0
      ? `Reduce the planned copper pass to <= ${largestPermittedPassKgCuHa} kg Cu/ha, which keeps within both the annual and the 7-year cap.`
      : 'No copper can be applied on this parcel this season without breaking a cap.')
    recommendations.push('Switch to copper-free alternatives (potassium bicarbonate, phosphonate where allowed, or resistant PiWi cultivars).')
  }

  // German BBodSchV precaution benchmark for loam topsoil: 40-60 mg Cu/kg
  const soilAccumulationWarning = input.topsoilCopperMgPerKg >= 40
  if (soilAccumulationWarning) {
    findings.push(`Topsoil copper (${input.topsoilCopperMgPerKg} mg/kg) exceeds 40 mg/kg precaution threshold (earthworm/microbiome sensitivity).`)
    recommendations.push('Maintain soil pH >= 6.5 and organic matter to minimize bioavailable Cu2+ toxicity.')
  }

  if (findings.length === 0) {
    findings.push(`Planned pass within statutory cap (${projectedAnnualKgCuHa}/${annualCapKgCuHa} kg/ha annual, ${projectedSevenYearKgCuHa}/${sevenYearCapKgCuHa} kg/ha 7-year).`)
  }

  return {
    parcelName: input.parcelName,
    annualCapKgCuHa,
    sevenYearCapKgCuHa,
    projectedAnnualKgCuHa,
    projectedSevenYearKgCuHa,
    remainingAnnualAllowanceKgCuHa,
    remainingSevenYearAllowanceKgCuHa,
    passPermitted,
    soilAccumulationWarning,
    findings,
    recommendations,
  }
}
