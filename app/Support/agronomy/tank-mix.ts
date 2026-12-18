/**
 * Tank-Mix WALES Sequence, Water-Hardness/pH Conditioning & JKI Drift-Reduction Nozzle Selector.
 */

export type FormulationType = 'WP_WG_DF' | 'SC_SE' | 'SL' | 'EC_EW' | 'SURFACTANT_OIL'

export interface TankMixComponent {
  productName: string
  formulation: FormulationType
  chemicalFamily?: 'glyphosate' | 'sulfonylurea' | 'copper' | 'mineral_oil' | 'triazole' | 'pyrethroid' | 'other'
  ratePerHa: number
  unit: 'L' | 'kg' | 'g' | 'mL'
}

export interface TankMixInput {
  waterVolumeLHa: number
  waterPh: number
  waterHardnessDh: number // German degrees of hardness (°dH)
  requiredDriftReductionPct: 0 | 50 | 75 | 90
  components: TankMixComponent[]
}

export interface TankMixVerdict {
  compatible: boolean
  walesMixingOrder: string[]
  waterConditioning: string[]
  incompatibilityWarnings: string[]
  recommendedJkiNozzle: string
  recommendedPressureBar: string
}

const WALES_ORDER: Record<FormulationType, number> = {
  WP_WG_DF: 1,
  SC_SE: 2,
  SL: 3,
  EC_EW: 4,
  SURFACTANT_OIL: 5,
}

export function evaluateTankMixPlan(input: TankMixInput): TankMixVerdict {
  const warnings: string[] = []
  const conditioning: string[] = []
  const families = new Set(input.components.map(c => c.chemicalFamily ?? 'other'))

  if (families.has('copper') && families.has('mineral_oil'))
    warnings.push('Incompatible mix: Copper formulations combined with mineral/paraffin oil risk severe phytotoxicity and tank flocculation.')

  if (families.has('glyphosate') && input.waterHardnessDh >= 14) {
    conditioning.push(`Hard water (${input.waterHardnessDh} dH): pre-condition spray tank with Ammonium Sulfate (AMS 2-4 kg/1000 L) before adding glyphosate to prevent Ca/Mg cation lockup.`)
  }

  if (families.has('sulfonylurea') && input.waterPh < 5.5)
    warnings.push(`Acidic tank water (pH ${input.waterPh}) accelerates acid hydrolysis of sulfonylurea herbicides. Buffer water toward pH 6.5-7.0.`)

  if ((families.has('pyrethroid') || families.has('triazole')) && input.waterPh > 7.8)
    conditioning.push(`Alkaline water (pH ${input.waterPh}): add citric-acid pH conditioner toward pH 6.0-6.5 to prevent alkaline hydrolysis.`)

  if (input.waterVolumeLHa < 100 && input.components.some(c => c.formulation === 'WP_WG_DF'))
    warnings.push(`Low carrier volume (${input.waterVolumeLHa} L/ha) with dry WP/WG granules risks nozzle clogging; maintain continuous hydraulic agitation.`)

  const ordered = [...input.components].sort((a, b) => WALES_ORDER[a.formulation] - WALES_ORDER[b.formulation])
  const walesMixingOrder = [
    `1. Fill tank 50% with clean carrier water (${input.waterVolumeLHa} L/ha target) and engage agitation.`,
    ...(conditioning.length > 0 ? ['2. Pre-dissolve water conditioners (AMS / pH buffer) before any crop-protection product.'] : []),
    ...ordered.map((c, idx) => `${idx + (conditioning.length > 0 ? 3 : 2)}. Add ${c.productName} [${c.formulation}] (${c.ratePerHa} ${c.unit}/ha) and agitate 2 min.`),
    'Final step: Top up carrier water to 100% volume and keep agitation active until sprayed.',
  ]

  let recommendedJkiNozzle = 'JKI standard flat-fan XR 110-03 (0% drift class)'
  let recommendedPressureBar = '2.5-3.0 bar'
  if (input.requiredDriftReductionPct >= 90) {
    recommendedJkiNozzle = 'JKI 90% Air-Injector IDK / ID3 120-04 (coarse-to-ultra-coarse anti-drift)'
    recommendedPressureBar = '1.5-2.0 bar (boom height <= 50 cm)'
  }
  else if (input.requiredDriftReductionPct >= 75) {
    recommendedJkiNozzle = 'JKI 75% Air-Injector IDKT 120-03 twin-fan anti-drift'
    recommendedPressureBar = '2.0-2.5 bar'
  }
  else if (input.requiredDriftReductionPct >= 50) {
    recommendedJkiNozzle = 'JKI 50% Low-Drift AirMix 110-03'
    recommendedPressureBar = '2.0-3.0 bar'
  }

  return {
    compatible: warnings.length === 0,
    walesMixingOrder,
    waterConditioning: conditioning.length > 0 ? conditioning : [`Carrier water (pH ${input.waterPh}, ${input.waterHardnessDh} dH) is suitable without conditioning.`],
    incompatibilityWarnings: warnings,
    recommendedJkiNozzle,
    recommendedPressureBar,
  }
}
