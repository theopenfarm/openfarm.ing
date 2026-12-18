/**
 * Silage Clamp (Fahrsilo) Aerobic Stability & Biogas Methane-Yield Optimizer.
 *
 * Evaluates compaction density (kg DM/m^3), weekly feed-out face advance (m/week)
 * to prevent aerobic yeast/mold heating, and biogas CH4 + electrical kWh output.
 */

export interface SilageBiogasInput {
  substrate: 'maize_silage' | 'grass_silage' | 'whole_crop_cereal'
  clampWidthM: number
  clampHeightM: number
  clampLengthM: number
  freshMassTonnes: number
  dryMatterPct: number
  dailyFeedOutTonnes: number
  season: 'winter' | 'summer'
}

export interface SilageBiogasVerdict {
  substrate: string
  clampVolumeM3: number
  compactionDensityKgDmM3: number
  compactionStatus: 'optimal' | 'undercompacted_heating_risk'
  weeklyFaceAdvanceM: number
  minRequiredAdvanceM: number
  aerobicSpoilageRisk: 'low' | 'high_increase_feedout'
  estimatedMethaneNm3: number
  estimatedChpElectricKwh: number
  advisory: string
}

const METHANE_YIELD_NM3_PER_T_FM: Record<SilageBiogasInput['substrate'], number> = {
  maize_silage: 112,
  grass_silage: 98,
  whole_crop_cereal: 102,
}

export function evaluateSilageAndBiogas(input: SilageBiogasInput): SilageBiogasVerdict {
  const width = Math.max(2, Number.isFinite(Number(input.clampWidthM)) ? Number(input.clampWidthM) : 10)
  const height = Math.max(1, Number.isFinite(Number(input.clampHeightM)) ? Number(input.clampHeightM) : 3)
  const length = Math.max(5, Number.isFinite(Number(input.clampLengthM)) ? Number(input.clampLengthM) : 30)
  const fmT = Math.max(1, Number.isFinite(Number(input.freshMassTonnes)) ? Number(input.freshMassTonnes) : 100)
  const dmPct = Math.max(15, Math.min(60, Number.isFinite(Number(input.dryMatterPct)) ? Number(input.dryMatterPct) : 32))
  const dailyT = Math.max(0.1, Number.isFinite(Number(input.dailyFeedOutTonnes)) ? Number(input.dailyFeedOutTonnes) : 5)

  const clampVolumeM3 = Number((width * height * length).toFixed(1))
  const totalDmKg = fmT * 1000 * (dmPct / 100)
  const compactionDensityKgDmM3 = Math.round(totalDmKg / clampVolumeM3)
  const compactionStatus: SilageBiogasVerdict['compactionStatus'] = compactionDensityKgDmM3 >= 220
    ? 'optimal'
    : 'undercompacted_heating_risk'

  const fmPerMeterLength = fmT / length
  const weeklyFaceAdvanceM = Number(((dailyT * 7) / Math.max(0.1, fmPerMeterLength)).toFixed(2))
  const minRequiredAdvanceM = input.season === 'summer' ? 2.5 : 1.5
  const aerobicSpoilageRisk: SilageBiogasVerdict['aerobicSpoilageRisk'] = weeklyFaceAdvanceM >= minRequiredAdvanceM
    ? 'low'
    : 'high_increase_feedout'

  const yieldPerT = Object.prototype.hasOwnProperty.call(METHANE_YIELD_NM3_PER_T_FM, input.substrate)
    ? METHANE_YIELD_NM3_PER_T_FM[input.substrate]
    : METHANE_YIELD_NM3_PER_T_FM.maize_silage
  const estimatedMethaneNm3 = Math.round(fmT * yieldPerT)
  // 1 Nm^3 CH4 ~ 9.97 kWh thermal; 40% CHP electrical efficiency ~ 4.0 kWh_el
  const estimatedChpElectricKwh = Math.round(estimatedMethaneNm3 * 4.0)

  const notes: string[] = []
  if (compactionStatus !== 'optimal')
    notes.push(`Compaction ${compactionDensityKgDmM3} kg DM/m^3 (< 220 target): air ingress risk on clamp shoulders.`)
  if (aerobicSpoilageRisk !== 'low')
    notes.push(`Face advance ${weeklyFaceAdvanceM} m/wk is below ${minRequiredAdvanceM} m/wk (${input.season}) minimum: yeast heating risk.`)
  if (notes.length === 0)
    notes.push(`Clamp well compacted (${compactionDensityKgDmM3} kg DM/m^3) with clean ${weeklyFaceAdvanceM} m/wk feed-out face.`)

  return {
    substrate: input.substrate,
    clampVolumeM3,
    compactionDensityKgDmM3,
    compactionStatus,
    weeklyFaceAdvanceM,
    minRequiredAdvanceM,
    aerobicSpoilageRisk,
    estimatedMethaneNm3,
    estimatedChpElectricKwh,
    advisory: notes.join(' '),
  }
}
