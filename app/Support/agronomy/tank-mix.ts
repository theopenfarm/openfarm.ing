/**
 * Tank-Mix WALES Sequence, Water-Hardness/pH Conditioning & JKI Drift-Reduction Nozzle Selector.
 */

import type { BeeHazardClass, PyrethroidAzoleMixNote } from './bee-protection-b1b4'
import { tankMixRating } from './bee-protection-b1b4'

export const FORMULATIONS = ['WP_WG_DF', 'SC_SE', 'SL', 'EC_EW', 'SURFACTANT_OIL'] as const
export type FormulationType = typeof FORMULATIONS[number]

/** The families the rules below know, `other_insecticide` for one that is not a pyrethroid, and `other` for a product that is in none of them. */
export const CHEMICAL_FAMILIES = ['glyphosate', 'sulfonylurea', 'copper', 'mineral_oil', 'triazole', 'pyrethroid', 'other_insecticide', 'other'] as const
export type ChemicalFamily = typeof CHEMICAL_FAMILIES[number]
export const RATE_UNITS = ['L', 'kg', 'g', 'mL'] as const
export const DRIFT_REDUCTION_CLASSES = [0, 50, 75, 90] as const

export interface TankMixComponent {
  productName: string
  formulation: FormulationType
  chemicalFamily: ChemicalFamily
  ratePerHa: number
  unit: typeof RATE_UNITS[number]
}

export interface TankMixInput {
  waterVolumeLHa: number
  waterPh: number
  waterHardnessDh: number // German degrees of hardness (°dH)
  requiredDriftReductionPct: typeof DRIFT_REDUCTION_CLASSES[number]
  components: TankMixComponent[]
  /** The pyrethroid's mixing note from its approval. Without it a mix with an azole is rated B1. */
  pyrethroidMixNote?: PyrethroidAzoleMixNote
}

export interface TankMixVerdict {
  /** True only when every product and the water are known and no rule speaks against the mix. */
  compatible: boolean
  /** The bee class the mix itself has, `null` when no mix rule applies. A product's own class can still be stricter. */
  beeClassOfMix: BeeHazardClass | null
  walesMixingOrder: string[]
  waterConditioning: string[]
  incompatibilityWarnings: string[]
  recommendedJkiNozzle: string
  recommendedPressureBar: string
}

// W: wettable powders and granules; A: agitate; L: liquid flowables (SC/SE); E: emulsifiable
// concentrates (EC/EW); S: solutions (SL), then surfactants and oils last.
const WALES_ORDER: Record<FormulationType, number> = {
  WP_WG_DF: 1,
  SC_SE: 2,
  EC_EW: 3,
  SL: 4,
  SURFACTANT_OIL: 5,
}

const NOZZLES: Record<typeof DRIFT_REDUCTION_CLASSES[number], { nozzle: string, pressure: string }> = {
  0: { nozzle: 'JKI standard flat-fan XR 110-03 (0% drift class)', pressure: '2.5-3.0 bar' },
  50: { nozzle: 'JKI 50% Low-Drift AirMix 110-03', pressure: '2.0-3.0 bar' },
  75: { nozzle: 'JKI 75% Air-Injector IDKT 120-03 twin-fan anti-drift', pressure: '2.0-2.5 bar' },
  90: { nozzle: 'JKI 90% Air-Injector IDK / ID3 120-04 (coarse-to-ultra-coarse anti-drift)', pressure: '1.5-2.0 bar (boom height <= 50 cm)' },
}

function named<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  return typeof value === 'string' ? allowed.find(entry => entry.toLowerCase() === value.trim().toLowerCase()) ?? null : null
}

export function evaluateTankMixPlan(input: TankMixInput): TankMixVerdict {
  const warnings: string[] = []
  const conditioning: string[] = []

  const waterVolumeLHa = Number(input.waterVolumeLHa)
  const waterPh = Number(input.waterPh)
  const waterHardnessDh = Number(input.waterHardnessDh)
  const requiredDriftReductionPct = Number(input.requiredDriftReductionPct)
  const numericsValid = Number.isFinite(waterVolumeLHa) && waterVolumeLHa > 0
    && Number.isFinite(waterPh) && waterPh >= 0 && waterPh <= 14
    && Number.isFinite(waterHardnessDh) && waterHardnessDh >= 0
  const nozzle = DRIFT_REDUCTION_CLASSES.find(entry => entry === requiredDriftReductionPct)

  if (!numericsValid)
    warnings.push('Invalid carrier water telemetry; verify water volume, pH (0-14) and hardness (>= 0 dH) before mixing.')
  if (nozzle === undefined)
    warnings.push(`Unknown drift-reduction class; use ${DRIFT_REDUCTION_CLASSES.join(', ')} % as the product label states it.`)

  const safeComponents: TankMixComponent[] = Array.isArray(input.components)
    ? input.components.filter((c): c is TankMixComponent => Boolean(c && typeof c === 'object'))
    : []
  const droppedEntries = Array.isArray(input.components) ? input.components.length - safeComponents.length : 0
  if (droppedEntries > 0)
    warnings.push(`Ignored ${droppedEntries} malformed tank-mix component entry/entries; inspect recipe before filling sprayer.`)
  if (safeComponents.length === 0)
    warnings.push('No valid crop-protection components supplied for tank-mix evaluation.')

  const normalized = safeComponents.map((c, idx) => {
    const productName = typeof c.productName === 'string' && c.productName.trim() ? c.productName.trim().slice(0, 120) : `Component ${idx + 1}`
    const formulation = named(c.formulation, FORMULATIONS)
    if (formulation === null)
      warnings.push(`Unknown formulation type "${String(c.formulation)}" on component #${idx + 1}; jar-test required before tank mixing.`)
    const chemicalFamily = named(c.chemicalFamily, CHEMICAL_FAMILIES)
    if (chemicalFamily === null)
      warnings.push(`Chemical family of "${productName}" is not known: its compatibility was not assessed.`)
    else if (chemicalFamily === 'other' && safeComponents.length > 1)
      warnings.push(`"${productName}" is in none of the families this check covers: follow its label and jar-test before tank mixing.`)
    const ratePerHa = Number(c.ratePerHa)
    const unit = named(c.unit, RATE_UNITS)
    const rateKnown = Number.isFinite(ratePerHa) && ratePerHa > 0 && unit !== null
    if (!rateKnown)
      warnings.push(`Invalid application rate on "${productName}"; confirm label rate before mixing.`)
    return { productName, formulation, chemicalFamily, rate: rateKnown ? `${ratePerHa} ${unit}/ha` : 'rate not known' }
  })

  const families = new Set(normalized.map(c => c.chemicalFamily))

  if (families.has('copper') && families.has('mineral_oil'))
    warnings.push('Incompatible mix: Copper formulations combined with mineral/paraffin oil risk severe phytotoxicity and tank flocculation.')

  // The bee class of the mix comes from the same rules as the bee protection check.
  const beeRating = tankMixRating({
    insecticides: normalized.filter(c => c.chemicalFamily === 'pyrethroid' || c.chemicalFamily === 'other_insecticide').length,
    otherInsecticide: families.has('other_insecticide'),
    azoleFungicide: families.has('triazole'),
    pyrethroidMixNote: input.pyrethroidMixNote,
  })
  if (beeRating) {
    warnings.push(`BienSchV bee hazard, mix rated ${beeRating.beeClass}: ${beeRating.reason} ${beeRating.beeClass === 'B1'
      ? 'Never spray it on flowering plants or honeydew.'
      : 'On flowering plants or honeydew spray it only after daily bee flight ends, until 23:00.'}`)
  }

  if (families.has('glyphosate') && Number.isFinite(waterHardnessDh) && waterHardnessDh >= 14) {
    conditioning.push(`Hard water (${waterHardnessDh} dH): pre-condition spray tank with Ammonium Sulfate (AMS 2-4 kg/1000 L) before adding glyphosate to prevent Ca/Mg cation lockup.`)
  }

  if (families.has('sulfonylurea') && Number.isFinite(waterPh) && waterPh < 5.5)
    warnings.push(`Acidic tank water (pH ${waterPh}) accelerates acid hydrolysis of sulfonylurea herbicides. Buffer water toward pH 6.5-7.0.`)

  if ((families.has('pyrethroid') || families.has('triazole')) && Number.isFinite(waterPh) && waterPh > 7.8)
    conditioning.push(`Alkaline water (pH ${waterPh}): add citric-acid pH conditioner toward pH 6.0-6.5 to prevent alkaline hydrolysis.`)

  if (Number.isFinite(waterVolumeLHa) && waterVolumeLHa < 100 && normalized.some(c => c.formulation === 'WP_WG_DF'))
    warnings.push(`Low carrier volume (${waterVolumeLHa} L/ha) with dry WP/WG granules risks nozzle clogging; maintain continuous hydraulic agitation.`)

  // A product whose place is not known is listed last, after the warning about it.
  const walesStep = (formulation: FormulationType | null) => formulation === null ? 6 : WALES_ORDER[formulation]
  const ordered = [...normalized].sort((a, b) => walesStep(a.formulation) - walesStep(b.formulation))
  const safeVolLabel = Number.isFinite(waterVolumeLHa) && waterVolumeLHa > 0 ? `${waterVolumeLHa}` : 'target'
  const walesMixingOrder = [
    `1. Fill tank 50% with clean carrier water (${safeVolLabel} L/ha target) and engage agitation.`,
    ...(conditioning.length > 0 ? ['2. Pre-dissolve water conditioners (AMS / pH buffer) before any crop-protection product.'] : []),
    ...ordered.map((c, idx) => `${idx + (conditioning.length > 0 ? 3 : 2)}. Add ${c.productName} [${c.formulation ?? 'formulation not known'}] (${c.rate}) and agitate 2 min.`),
    'Final step: Top up carrier water to 100% volume and keep agitation active until sprayed.',
  ]

  const waterAssessed = numericsValid && normalized.length > 0 && normalized.every(c => c.chemicalFamily !== null)

  return {
    compatible: warnings.length === 0,
    beeClassOfMix: beeRating?.beeClass ?? null,
    walesMixingOrder,
    waterConditioning: conditioning.length > 0
      ? conditioning
      : [waterAssessed
          ? `Carrier water (pH ${waterPh}, ${waterHardnessDh} dH) is suitable without conditioning.`
          : 'Water conditioning was not assessed: a product family or a water reading is not known.'],
    incompatibilityWarnings: warnings,
    recommendedJkiNozzle: nozzle === undefined ? 'Not assessed: the drift-reduction class is not known.' : NOZZLES[nozzle].nozzle,
    recommendedPressureBar: nozzle === undefined ? 'Not assessed' : NOZZLES[nozzle].pressure,
  }
}
