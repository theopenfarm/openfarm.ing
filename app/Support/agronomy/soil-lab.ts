/**
 * Soil Laboratory Evaluator & VDLUFA Gehaltsklassen (A-E) + Variable-Rate Liming (CaO).
 *
 * Implements German VDLUFA soil fertility classes (A = very low through E = very high),
 * the phosphate cap of DüV § 3 (6), and texture-specific CaO liming prescriptions
 * to maximize nutrient availability.
 *
 * DüV § 3 (6): where the soil holds more than 20 mg P2O5 per 100 g (CAL), no more
 * phosphate may be spread than the crop is expected to remove. The lower doses
 * for classes D and E are advice, not the law's figure. Checked 2026-12-22 against
 * https://www.gesetze-im-internet.de/d_v_2017/__3.html
 */

export const SOIL_TEXTURES = ['sand', 'loamy_sand', 'silt', 'loam', 'clay', 'peat'] as const
export type SoilTexture = typeof SOIL_TEXTURES[number]
export type VdlufaClass = 'A' | 'B' | 'C' | 'D' | 'E'

export interface SoilLabSampleInput {
  fieldName?: string
  soilTexture: SoilTexture
  ph: number
  p2o5MgPer100g: number
  k2oMgPer100g: number
  mgMgPer100g: number
  humusPct?: number
  /** What the crop takes off the field. Without it no phosphate or potash dose is given. */
  expectedRemovalP2o5KgHa?: number
  expectedRemovalK2oKgHa?: number
}

export interface SoilLabRecommendation {
  fieldName: string
  soilTexture: SoilTexture
  targetPh: number
  phDeficit: number | null
  caoLimeKgHa: number | null
  limingAction: 'none' | 'maintenance' | 'buildup_urgent' | 'not_assessed'
  /** Null where the laboratory value is missing or cannot be read. */
  classes: {
    p2o5: VdlufaClass | null
    k2o: VdlufaClass | null
    mg: VdlufaClass | null
  }
  /** Null where the class or the crop's removal is not known. */
  recommendedKgHa: {
    p2o5: number | null
    k2o: number | null
    mgo: number | null
  }
  duevNotes: string[]
}

const TARGET_PH: Record<SoilTexture, number> = {
  sand: 5.6,
  loamy_sand: 6.1,
  silt: 6.4,
  loam: 6.6,
  clay: 6.9,
  peat: 4.8,
}

const LIME_FACTOR_PER_01_PH: Record<SoilTexture, number> = {
  sand: 150,
  loamy_sand: 240,
  silt: 310,
  loam: 360,
  clay: 460,
  peat: 200,
}

function classifyVdlufa(value: number | null, thresholds: [number, number, number, number]): VdlufaClass | null {
  if (value === null)
    return null
  if (value < thresholds[0])
    return 'A'
  if (value < thresholds[1])
    return 'B'
  if (value <= thresholds[2])
    return 'C'
  if (value <= thresholds[3])
    return 'D'
  return 'E'
}

const REMOVAL_FACTOR: Record<VdlufaClass, number> = { A: 1.5, B: 1.25, C: 1, D: 0.5, E: 0 }
const MGO_KG_HA: Record<VdlufaClass, number> = { A: 60, B: 40, C: 25, D: 0, E: 0 }

/** A figure that was measured, or null: a value that cannot be read is not a zero. */
function figure(value: unknown, max = Number.POSITIVE_INFINITY): number | null {
  return typeof value === 'number' && value >= 0 && value <= max && Number.isFinite(value) ? value : null
}

function dose(cls: VdlufaClass | null, removal: number | null): number | null {
  if (cls === 'E')
    return 0
  return cls === null || removal === null ? null : Math.round(removal * REMOVAL_FACTOR[cls])
}

export function evaluateSoilLabReport(input: SoilLabSampleInput): SoilLabRecommendation {
  const texture = input.soilTexture
  if (!SOIL_TEXTURES.includes(texture))
    throw new RangeError(`The soil texture must be one of: ${SOIL_TEXTURES.join(', ')}.`)
  const ph = figure(input.ph, 14)
  const targetPh = TARGET_PH[texture]
  const deficit = ph === null ? null : Math.max(0, targetPh - ph)

  // VDLUFA CAL thresholds (mg/100g soil)
  const pClass = classifyVdlufa(figure(input.p2o5MgPer100g), [5, 10, 20, 30])
  const kThresholds: [number, number, number, number] = texture === 'sand'
    ? [4, 9, 15, 22]
    : texture === 'clay'
      ? [8, 15, 28, 38]
      : [6, 12, 22, 32]
  const kClass = classifyVdlufa(figure(input.k2oMgPer100g), kThresholds)
  const mgClass = classifyVdlufa(figure(input.mgMgPer100g), [3, 6, 12, 18])

  const pKgHa = dose(pClass, figure(input.expectedRemovalP2o5KgHa))
  const kKgHa = dose(kClass, figure(input.expectedRemovalK2oKgHa))

  let caoLimeKgHa: number | null = null
  let limingAction: SoilLabRecommendation['limingAction'] = 'not_assessed'
  if (deficit !== null) {
    // The tolerance only absorbs binary rounding: 6.6 - 6.2 is a deficit of 0.4.
    const urgent = deficit >= 0.4 - 1e-9
    limingAction = urgent ? 'buildup_urgent' : deficit > 0.05 + 1e-9 ? 'maintenance' : 'none'
    caoLimeKgHa = limingAction === 'none' ? 0 : Math.min(urgent ? 4500 : 2000, Math.round((deficit / 0.1) * LIME_FACTOR_PER_01_PH[texture]))
  }
  const phDeficit = deficit === null ? null : Number(deficit.toFixed(2))

  const duevNotes: string[] = []
  if (pClass === null)
    duevNotes.push('Soil P2O5 was not measured: no phosphate dose can be given.')
  else if (pClass === 'D' || pClass === 'E')
    duevNotes.push(`DüV § 3 (6): above 20 mg P2O5 per 100 g (CAL), spread no more phosphate than the crop removes. Class ${pClass}: ${pClass === 'E' ? 'no mineral phosphate recommended' : 'half the crop removal recommended'}.`)
  else if (pKgHa === null)
    duevNotes.push(`Soil P2O5 is Class ${pClass}: give the crop's expected P2O5 removal to work out a dose.`)
  else
    duevNotes.push(`Soil P2O5 is Class ${pClass}: ${pKgHa} kg/ha P2O5 recommended.`)

  if (limingAction === 'not_assessed')
    duevNotes.push('Soil pH was not measured: liming not assessed.')
  else if (limingAction === 'buildup_urgent')
    duevNotes.push(`pH ${ph} is ${phDeficit} below target ${targetPh} for ${texture}: apply ${caoLimeKgHa} kg/ha CaO (split if > 3000 kg/ha).`)
  else if (limingAction === 'maintenance')
    duevNotes.push(`Apply ${caoLimeKgHa} kg/ha CaO maintenance liming to hold target pH ${targetPh}.`)
  else
    duevNotes.push(`Soil pH ${ph} meets target (${targetPh}) for ${texture}.`)

  return {
    fieldName: (input.fieldName ?? 'Sampled Parcel').trim().slice(0, 120),
    soilTexture: texture,
    targetPh,
    phDeficit,
    caoLimeKgHa,
    limingAction,
    classes: { p2o5: pClass, k2o: kClass, mg: mgClass },
    recommendedKgHa: { p2o5: pKgHa, k2o: kKgHa, mgo: mgClass === null ? null : MGO_KG_HA[mgClass] },
    duevNotes,
  }
}
