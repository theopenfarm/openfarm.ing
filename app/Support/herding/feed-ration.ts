/**
 * Precision Dairy/Beef Feed Ration (TMR) & Enteric Methane (CH4) Intensity Calculator.
 *
 * Checks dry-matter intake, NEL energy density, crude protein, structural NDF
 * fiber (flagging SARA sub-acute ruminal acidosis when NDF < 28%), and computes
 * enteric methane intensity (g CH4 / kg ECM) with 3-NOP (Bovaer) reduction credits.
 */

export interface FeedRationInput {
  herdName: string
  cowCount: number
  dailyMilkYieldKgEcmPerCow: number
  dryMatterIntakeKgPerCow: number
  rationNelMjPerKgDm: number
  rationCrudeProteinPct: number
  rationNdfPct: number
  methaneInhibitor3NopUsed?: boolean
}

export interface FeedRationVerdict {
  herdName: string
  feedEfficiencyKgMilkPerKgDm: number
  saraAcidosisRisk: boolean
  proteinExcessRisk: boolean
  entericCh4GramsPerCowDay: number
  methaneIntensityGramsPerKgEcm: number
  annualHerdCh4SavedTonnesCo2e: number
  advisories: string[]
}

export function evaluateFeedRationAndMethane(input: FeedRationInput): FeedRationVerdict {
  const validInputs = [
    input.cowCount,
    input.dailyMilkYieldKgEcmPerCow,
    input.dryMatterIntakeKgPerCow,
    input.rationNelMjPerKgDm,
    input.rationCrudeProteinPct,
    input.rationNdfPct,
  ].every(v => typeof v === 'number' && Number.isFinite(v) && v > 0)

  if (!validInputs) {
    return {
      herdName: String(input.herdName ?? '').trim().slice(0, 120),
      feedEfficiencyKgMilkPerKgDm: 0,
      saraAcidosisRisk: true,
      proteinExcessRisk: true,
      entericCh4GramsPerCowDay: 0,
      methaneIntensityGramsPerKgEcm: 0,
      annualHerdCh4SavedTonnesCo2e: 0,
      advisories: ['Fail-closed TMR ration alert: non-finite or non-positive cow count, milk yield, DMI, NEL, CP, or NDF parameters.'],
    }
  }
  const cows = Math.max(1, Math.floor(Number(input.cowCount)))
  const milk = Math.max(1, Number(input.dailyMilkYieldKgEcmPerCow))
  const dmi = Math.max(5, Number(input.dryMatterIntakeKgPerCow))
  const ndf = Math.max(10, Math.min(70, Number(input.rationNdfPct)))
  const cp = Math.max(8, Math.min(30, Number(input.rationCrudeProteinPct)))

  const feedEfficiencyKgMilkPerKgDm = Number((milk / dmi).toFixed(2))
  const saraAcidosisRisk = ndf < 28
  const proteinExcessRisk = cp > 17.5

  // IPCC Tier 2 / Mills dairy enteric CH4 approximation (~21.5 g CH4 / kg DMI, reduced ~27% with 3-NOP).
  const baselineCh4G = dmi * 21.5
  const reductionFactor = input.methaneInhibitor3NopUsed ? 0.27 : 0
  const entericCh4GramsPerCowDay = Number((baselineCh4G * (1 - reductionFactor)).toFixed(1))
  const methaneIntensityGramsPerKgEcm = Number((entericCh4GramsPerCowDay / milk).toFixed(1))

  // GWP100 of biogenic CH4 = 27.2 kg CO2e / kg CH4
  const savedCh4KgYear = (baselineCh4G * reductionFactor * cows * 365) / 1000
  const annualHerdCh4SavedTonnesCo2e = Number(((savedCh4KgYear * 27.2) / 1000).toFixed(2))

  const advisories: string[] = []
  if (saraAcidosisRisk)
    advisories.push(`Structural NDF fiber (${ndf}% < 28%): sub-acute ruminal acidosis (SARA) risk; increase long-chop grass silage or straw.`)
  if (proteinExcessRisk)
    advisories.push(`Crude protein (${cp}% > 17.5%): excess milk urea nitrogen and higher slurry NH3 emissions; trim soybean/rapeseed meal.`)
  if (input.rationNelMjPerKgDm < 6.5 && milk >= 30)
    advisories.push(`Energy density (${input.rationNelMjPerKgDm} MJ NEL/kg DM) is low for ${milk} kg ECM yield: risk of early-lactation ketosis.`)
  if (input.methaneInhibitor3NopUsed)
    advisories.push(`3-NOP methane inhibitor saves ~${annualHerdCh4SavedTonnesCo2e} t CO2e/yr across ${cows} cow(s).`)
  if (advisories.length === 0)
    advisories.push(`TMR balanced (${feedEfficiencyKgMilkPerKgDm} kg ECM/kg DM, ${methaneIntensityGramsPerKgEcm} g CH4/kg ECM).`)

  return {
    herdName: input.herdName.trim().slice(0, 120),
    feedEfficiencyKgMilkPerKgDm,
    saraAcidosisRisk,
    proteinExcessRisk,
    entericCh4GramsPerCowDay,
    methaneIntensityGramsPerKgEcm,
    annualHerdCh4SavedTonnesCo2e,
    advisories,
  }
}
