/**
 * Soil Laboratory Evaluator & VDLUFA Gehaltsklassen (A-E) + Variable-Rate Liming (CaO).
 *
 * Implements German VDLUFA soil fertility classes (A = very low through E = very high),
 * DueV §4 phosphorus compliance (zero P build-up on Class E fields), and texture-specific
 * CaO liming prescriptions to maximize nutrient availability.
 */

export type SoilTexture = 'sand' | 'loamy_sand' | 'silt' | 'loam' | 'clay' | 'peat'
export type VdlufaClass = 'A' | 'B' | 'C' | 'D' | 'E'

export interface SoilLabSampleInput {
  fieldName?: string
  soilTexture: SoilTexture
  ph: number
  p2o5MgPer100g: number
  k2oMgPer100g: number
  mgMgPer100g: number
  humusPct?: number
  expectedRemovalP2o5KgHa?: number
  expectedRemovalK2oKgHa?: number
}

export interface SoilLabRecommendation {
  fieldName: string
  soilTexture: SoilTexture
  targetPh: number
  phDeficit: number
  caoLimeKgHa: number
  limingAction: 'none' | 'maintenance' | 'buildup_urgent'
  classes: {
    p2o5: VdlufaClass
    k2o: VdlufaClass
    mg: VdlufaClass
  }
  recommendedKgHa: {
    p2o5: number
    k2o: number
    mgo: number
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

const VALID_TEXTURES = new Set<SoilTexture>(['sand', 'loamy_sand', 'silt', 'loam', 'clay', 'peat'])

function classifyVdlufa(value: number, thresholds: [number, number, number, number]): VdlufaClass {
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

function factorForClass(cls: VdlufaClass): number {
  switch (cls) {
    case 'A': return 1.5
    case 'B': return 1.25
    case 'C': return 1.0
    case 'D': return 0.5
    case 'E': return 0
  }
}

export function evaluateSoilLabReport(input: SoilLabSampleInput): SoilLabRecommendation {
  const normalizedTexture = String(input.soilTexture ?? '').trim().toLowerCase() as SoilTexture
  const texture: SoilTexture = VALID_TEXTURES.has(normalizedTexture) ? normalizedTexture : 'loam'
  const rawPh = Number(input.ph)
  const ph = Number.isFinite(rawPh) ? Math.max(3, Math.min(9.5, rawPh)) : 6.0
  const p2o5 = Number.isFinite(Number(input.p2o5MgPer100g)) ? Math.max(0, Number(input.p2o5MgPer100g)) : 0
  const k2o = Number.isFinite(Number(input.k2oMgPer100g)) ? Math.max(0, Number(input.k2oMgPer100g)) : 0
  const mg = Number.isFinite(Number(input.mgMgPer100g)) ? Math.max(0, Number(input.mgMgPer100g)) : 0

  const targetPh = TARGET_PH[texture]
  const phDeficit = Number(Math.max(0, targetPh - ph).toFixed(2))

  // VDLUFA CAL thresholds (mg/100g soil)
  const pClass = classifyVdlufa(p2o5, [5, 10, 20, 30])
  const kThresholds: [number, number, number, number] = texture === 'sand'
    ? [4, 9, 15, 22]
    : texture === 'clay'
      ? [8, 15, 28, 38]
      : [6, 12, 22, 32]
  const kClass = classifyVdlufa(k2o, kThresholds)
  const mgClass = classifyVdlufa(mg, [3, 6, 12, 18])

  const removalP = Number.isFinite(Number(input.expectedRemovalP2o5KgHa ?? 65)) ? Math.max(0, Number(input.expectedRemovalP2o5KgHa ?? 65)) : 65
  const removalK = Number.isFinite(Number(input.expectedRemovalK2oKgHa ?? 90)) ? Math.max(0, Number(input.expectedRemovalK2oKgHa ?? 90)) : 90

  const pKgHa = Math.round(removalP * factorForClass(pClass))
  const kKgHa = Math.round(removalK * factorForClass(kClass))
  const mgKgHa = mgClass === 'A' ? 60 : mgClass === 'B' ? 40 : mgClass === 'C' ? 25 : 0

  let caoLimeKgHa = 0
  let limingAction: 'none' | 'maintenance' | 'buildup_urgent' = 'none'
  if (phDeficit >= 0.4) {
    limingAction = 'buildup_urgent'
    caoLimeKgHa = Math.min(4500, Math.round((phDeficit / 0.1) * LIME_FACTOR_PER_01_PH[texture]))
  }
  else if (phDeficit > 0.05) {
    limingAction = 'maintenance'
    caoLimeKgHa = Math.min(2000, Math.round((phDeficit / 0.1) * LIME_FACTOR_PER_01_PH[texture]))
  }

  const duevNotes: string[] = []
  if (pClass === 'E')
    duevNotes.push('DueV §4: Soil P2O5 is Class E (very high); set mineral P fertilization to 0 kg/ha and prioritize export/reduction.')
  else if (pClass === 'D')
    duevNotes.push('DueV §4: Soil P2O5 is Class D; restrict P application to 50% of crop removal.')
  else
    duevNotes.push(`Soil P2O5 is Class ${pClass}: balanced crop-removal fertilization (${pKgHa} kg/ha P2O5) permitted.`)

  if (limingAction === 'buildup_urgent')
    duevNotes.push(`pH ${input.ph} is ${phDeficit} below target ${targetPh} for ${texture}: apply ${caoLimeKgHa} kg/ha CaO (split if > 3000 kg/ha).`)
  else if (limingAction === 'maintenance')
    duevNotes.push(`Apply ${caoLimeKgHa} kg/ha CaO maintenance liming to hold target pH ${targetPh}.`)
  else
    duevNotes.push(`Soil pH ${input.ph} meets target (${targetPh}) for ${texture}.`)

  return {
    fieldName: (input.fieldName ?? 'Sampled Parcel').trim().slice(0, 120),
    soilTexture: texture,
    targetPh,
    phDeficit,
    caoLimeKgHa,
    limingAction,
    classes: { p2o5: pClass, k2o: kClass, mg: mgClass },
    recommendedKgHa: { p2o5: pKgHa, k2o: kKgHa, mgo: mgKgHa },
    duevNotes,
  }
}
