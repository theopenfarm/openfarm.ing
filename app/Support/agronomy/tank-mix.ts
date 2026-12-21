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

// W: wettable powders and granules; A: agitate; L: liquid flowables (SC/SE); E: emulsifiable
// concentrates (EC/EW); S: solutions (SL), then surfactants and oils last.
const WALES_ORDER: Record<FormulationType, number> = {
  WP_WG_DF: 1,
  SC_SE: 2,
  EC_EW: 3,
  SL: 4,
  SURFACTANT_OIL: 5,
}

const VALID_FORMULATIONS = new Set<FormulationType>(['WP_WG_DF', 'SC_SE', 'SL', 'EC_EW', 'SURFACTANT_OIL'])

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
    && Number.isFinite(requiredDriftReductionPct) && requiredDriftReductionPct >= 0

  if (!numericsValid)
    warnings.push('Invalid carrier water or drift-reduction telemetry; verify water volume, pH (0-14), hardness (>= 0 dH), and drift class before mixing.')

  const safeComponents: TankMixComponent[] = Array.isArray(input.components)
    ? input.components.filter((c): c is TankMixComponent => Boolean(c && typeof c === 'object'))
    : []
  const droppedEntries = Array.isArray(input.components) ? input.components.length - safeComponents.length : 0
  if (droppedEntries > 0)
    warnings.push(`Ignored ${droppedEntries} malformed tank-mix component entry/entries; inspect recipe before filling sprayer.`)
  if (safeComponents.length === 0)
    warnings.push('No valid crop-protection components supplied for tank-mix evaluation.')

  const normalized = safeComponents.map((c, idx) => {
    const formulation: FormulationType = VALID_FORMULATIONS.has(c.formulation) ? c.formulation : 'SL'
    if (!VALID_FORMULATIONS.has(c.formulation))
      warnings.push(`Unknown formulation type "${String(c.formulation)}" on component #${idx + 1}; jar-test required before tank mixing.`)
    const ratePerHa = Number(c.ratePerHa)
    if (!Number.isFinite(ratePerHa) || ratePerHa < 0)
      warnings.push(`Invalid application rate on "${String(c.productName ?? `#${idx + 1}`)}"; confirm label rate before mixing.`)
    return {
      productName: typeof c.productName === 'string' && c.productName.trim() ? c.productName.trim().slice(0, 120) : `Component ${idx + 1}`,
      formulation,
      chemicalFamily: c.chemicalFamily ?? 'other',
      ratePerHa: Number.isFinite(ratePerHa) && ratePerHa >= 0 ? ratePerHa : 0,
      unit: c.unit ?? 'L',
    }
  })

  const families = new Set(normalized.map(c => c.chemicalFamily))

  if (families.has('copper') && families.has('mineral_oil'))
    warnings.push('Incompatible mix: Copper formulations combined with mineral/paraffin oil risk severe phytotoxicity and tank flocculation.')

  // German Bienenschutzverordnung (BienSchV) §2 Abs. 3 / BVL NB6612:
  // Mixing B4 pyrethroids with EBI/triazole fungicides triggers synergistic bee toxicity (elevated to B1).
  if (families.has('pyrethroid') && families.has('triazole'))
    warnings.push('BienSchV B1 synergism hazard: Mixing a pyrethroid insecticide with an ergosterol-biosynthesis-inhibiting (triazole) fungicide elevates the tank mix to B1 (bee-hazardous); prohibited on flowering crops or honeydew-bearing stands during bee flight.')

  if (families.has('glyphosate') && Number.isFinite(waterHardnessDh) && waterHardnessDh >= 14) {
    conditioning.push(`Hard water (${waterHardnessDh} dH): pre-condition spray tank with Ammonium Sulfate (AMS 2-4 kg/1000 L) before adding glyphosate to prevent Ca/Mg cation lockup.`)
  }

  if (families.has('sulfonylurea') && Number.isFinite(waterPh) && waterPh < 5.5)
    warnings.push(`Acidic tank water (pH ${waterPh}) accelerates acid hydrolysis of sulfonylurea herbicides. Buffer water toward pH 6.5-7.0.`)

  if ((families.has('pyrethroid') || families.has('triazole')) && Number.isFinite(waterPh) && waterPh > 7.8)
    conditioning.push(`Alkaline water (pH ${waterPh}): add citric-acid pH conditioner toward pH 6.0-6.5 to prevent alkaline hydrolysis.`)

  if (Number.isFinite(waterVolumeLHa) && waterVolumeLHa < 100 && normalized.some(c => c.formulation === 'WP_WG_DF'))
    warnings.push(`Low carrier volume (${waterVolumeLHa} L/ha) with dry WP/WG granules risks nozzle clogging; maintain continuous hydraulic agitation.`)

  const ordered = [...normalized].sort((a, b) => WALES_ORDER[a.formulation] - WALES_ORDER[b.formulation])
  const safeVolLabel = Number.isFinite(waterVolumeLHa) && waterVolumeLHa > 0 ? `${waterVolumeLHa}` : 'target'
  const walesMixingOrder = [
    `1. Fill tank 50% with clean carrier water (${safeVolLabel} L/ha target) and engage agitation.`,
    ...(conditioning.length > 0 ? ['2. Pre-dissolve water conditioners (AMS / pH buffer) before any crop-protection product.'] : []),
    ...ordered.map((c, idx) => `${idx + (conditioning.length > 0 ? 3 : 2)}. Add ${c.productName} [${c.formulation}] (${c.ratePerHa} ${c.unit}/ha) and agitate 2 min.`),
    'Final step: Top up carrier water to 100% volume and keep agitation active until sprayed.',
  ]

  let recommendedJkiNozzle = 'JKI standard flat-fan XR 110-03 (0% drift class)'
  let recommendedPressureBar = '2.5-3.0 bar'
  if (requiredDriftReductionPct >= 90) {
    recommendedJkiNozzle = 'JKI 90% Air-Injector IDK / ID3 120-04 (coarse-to-ultra-coarse anti-drift)'
    recommendedPressureBar = '1.5-2.0 bar (boom height <= 50 cm)'
  }
  else if (requiredDriftReductionPct >= 75) {
    recommendedJkiNozzle = 'JKI 75% Air-Injector IDKT 120-03 twin-fan anti-drift'
    recommendedPressureBar = '2.0-2.5 bar'
  }
  else if (requiredDriftReductionPct >= 50) {
    recommendedJkiNozzle = 'JKI 50% Low-Drift AirMix 110-03'
    recommendedPressureBar = '2.0-3.0 bar'
  }

  return {
    compatible: warnings.length === 0,
    walesMixingOrder,
    waterConditioning: conditioning.length > 0 ? conditioning : [`Carrier water (pH ${Number.isFinite(waterPh) ? waterPh : 'unknown'}, ${Number.isFinite(waterHardnessDh) ? waterHardnessDh : 'unknown'} dH) is suitable without conditioning.`],
    incompatibilityWarnings: warnings,
    recommendedJkiNozzle,
    recommendedPressureBar,
  }
}
