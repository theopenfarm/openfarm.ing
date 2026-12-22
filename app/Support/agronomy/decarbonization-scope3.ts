/**
 * GHG Protocol Scope 1/2/3 & SBTi FLAG Farm-Gate Carbon Intensity
 * & HVO100 / Electric Fleet Decarbonization Calculator.
 */

export interface DecarbonizationScope3Input {
  commodity: 'wheat_tonnes' | 'fpcm_milk_tonnes' | 'rapeseed_tonnes'
  annualOutputTonnes: number
  dieselLitersPerYear: number
  hvo100SharePct: number
  electricTractorKwhPerYear: number
  gridEmissionFactorGCo2PerKwh: number
  syntheticNitrogenKgPerYear: number
  entericMethaneTonnesCo2e: number
  purchasedFeedScope3TonnesCo2e: number
  processorBonusEurPerTonne: number
}

export interface DecarbonizationScope3Evaluation {
  scope1TonnesCo2e: number
  scope2TonnesCo2e: number
  scope3TonnesCo2e: number
  totalTonnesCo2e: number
  carbonIntensityKgCo2ePerTonne: number
  hvo100SavingsTonnesCo2e: number
  eligibleForLowCarbonBonus: boolean
  estimatedProcessorBonusEur: number
  benchmarkCeilingKgPerTonne: number
}

const BENCHMARK_CEILING: Record<DecarbonizationScope3Input['commodity'], number> = {
  wheat_tonnes: 420,
  fpcm_milk_tonnes: 1050,
  rapeseed_tonnes: 650,
}

export function evaluateDecarbonizationScope3(input: DecarbonizationScope3Input): DecarbonizationScope3Evaluation {
  const validCommodity = Object.prototype.hasOwnProperty.call(BENCHMARK_CEILING, input.commodity)
  const benchmarkCeilingKgPerTonne = validCommodity ? BENCHMARK_CEILING[input.commodity] : 420
  const numericsOk = [
    input.annualOutputTonnes,
    input.dieselLitersPerYear,
    input.hvo100SharePct,
    input.electricTractorKwhPerYear,
    input.gridEmissionFactorGCo2PerKwh,
    input.syntheticNitrogenKgPerYear,
    input.entericMethaneTonnesCo2e,
    input.purchasedFeedScope3TonnesCo2e,
    input.processorBonusEurPerTonne,
  ].every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0)

  if (!validCommodity || !numericsOk || input.annualOutputTonnes <= 0 || input.hvo100SharePct > 100) {
    return {
      scope1TonnesCo2e: 0,
      scope2TonnesCo2e: 0,
      scope3TonnesCo2e: 0,
      totalTonnesCo2e: 0,
      carbonIntensityKgCo2ePerTonne: benchmarkCeilingKgPerTonne + 1,
      hvo100SavingsTonnesCo2e: 0,
      eligibleForLowCarbonBonus: false,
      estimatedProcessorBonusEur: 0,
      benchmarkCeilingKgPerTonne,
    }
  }
  const hvoShare = input.hvo100SharePct / 100
  const fossilDieselL = input.dieselLitersPerYear * (1 - hvoShare)
  const hvoL = input.dieselLitersPerYear * hvoShare
  // Standard diesel 2.68 kg CO2e/L; HVO100 ~0.32 kg CO2e/L (~88% reduction)
  const dieselCo2eT = (fossilDieselL * 2.68 + hvoL * 0.32) / 1000
  const hvo100SavingsTonnesCo2e = Number(((hvoL * (2.68 - 0.32)) / 1000).toFixed(2))

  // IPCC Tier 1 direct + indirect N2O from synthetic N: ~1.325% N->N2O-N * 44/28 * GWP273 ~= 5.68 kg CO2e / kg N
  const syntheticN2oT = (Math.max(0, input.syntheticNitrogenKgPerYear) * 5.68) / 1000
  const scope1 = dieselCo2eT + syntheticN2oT + input.entericMethaneTonnesCo2e
  const scope1TonnesCo2e = Number(scope1.toFixed(2))

  // Scope 2: grid electricity
  const scope2 = (input.electricTractorKwhPerYear * input.gridEmissionFactorGCo2PerKwh) / 1_000_000
  const scope2TonnesCo2e = Number(scope2.toFixed(2))

  // Scope 3: fertilizer manufacturing (~4.2 kg CO2e / kg synthetic N) + purchased feed
  const fertMfgT = (Math.max(0, input.syntheticNitrogenKgPerYear) * 4.2) / 1000
  const scope3 = fertMfgT + input.purchasedFeedScope3TonnesCo2e
  const scope3TonnesCo2e = Number(scope3.toFixed(2))

  const totalTonnesCo2e = Number((scope1 + scope2 + scope3).toFixed(2))
  // The intensity and any bonus are per tonne actually produced.
  const outputT = input.annualOutputTonnes
  const intensity = ((scope1 + scope2 + scope3) * 1000) / outputT
  const carbonIntensityKgCo2ePerTonne = Number(intensity.toFixed(1))
  const eligibleForLowCarbonBonus = intensity <= benchmarkCeilingKgPerTonne
  const estimatedProcessorBonusEur = eligibleForLowCarbonBonus
    ? Number((outputT * input.processorBonusEurPerTonne).toFixed(2))
    : 0

  return {
    scope1TonnesCo2e,
    scope2TonnesCo2e,
    scope3TonnesCo2e,
    totalTonnesCo2e,
    carbonIntensityKgCo2ePerTonne,
    hvo100SavingsTonnesCo2e,
    eligibleForLowCarbonBonus,
    estimatedProcessorBonusEur,
    benchmarkCeilingKgPerTonne,
  }
}
