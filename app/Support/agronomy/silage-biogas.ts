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

// KTBL indicative methane yields in Nm^3 CH4 per tonne Dry Matter (DM).
const METHANE_YIELD_NM3_PER_T_DM: Record<SilageBiogasInput['substrate'], number> = {
  maize_silage: 340,
  grass_silage: 306,
  whole_crop_cereal: 318,
}

const VALID_SEASONS = new Set<SilageBiogasInput['season']>(['winter', 'summer'])

export function evaluateSilageAndBiogas(input: SilageBiogasInput): SilageBiogasVerdict {
  const validSubstrate = Object.prototype.hasOwnProperty.call(METHANE_YIELD_NM3_PER_T_DM, input.substrate)
  const validSeason = VALID_SEASONS.has(input.season)
  const width = Number(input.clampWidthM)
  const height = Number(input.clampHeightM)
  const length = Number(input.clampLengthM)
  const fmT = Number(input.freshMassTonnes)
  const dmPct = Number(input.dryMatterPct)
  const dailyT = Number(input.dailyFeedOutTonnes)

  const invalid = !validSubstrate
    || !validSeason
    || !Number.isFinite(width) || width <= 0
    || !Number.isFinite(height) || height <= 0
    || !Number.isFinite(length) || length <= 0
    || !Number.isFinite(fmT) || fmT <= 0
    || !Number.isFinite(dmPct) || dmPct <= 0 || dmPct > 100
    || !Number.isFinite(dailyT) || dailyT <= 0

  if (invalid) {
    return {
      substrate: validSubstrate ? input.substrate : 'invalid',
      clampVolumeM3: 0,
      compactionDensityKgDmM3: 0,
      compactionStatus: 'undercompacted_heating_risk',
      weeklyFaceAdvanceM: 0,
      minRequiredAdvanceM: input.season === 'summer' ? 2.5 : 1.5,
      aerobicSpoilageRisk: 'high_increase_feedout',
      estimatedMethaneNm3: 0,
      estimatedChpElectricKwh: 0,
      advisory: 'Invalid or non-positive silage clamp, dry matter, substrate, or feed-out parameters: verify clamp survey before projecting biogas yield.',
    }
  }

  const clampVolumeM3 = Number((width * height * length).toFixed(1))
  const totalDmTonnes = fmT * (dmPct / 100)
  const totalDmKg = totalDmTonnes * 1000
  const compactionDensityKgDmM3 = Math.round(totalDmKg / clampVolumeM3)
  const compactionStatus: SilageBiogasVerdict['compactionStatus'] = compactionDensityKgDmM3 >= 220
    ? 'optimal'
    : 'undercompacted_heating_risk'

  const fmPerMeterLength = fmT / length
  const weeklyFaceAdvanceM = Number(((dailyT * 7) / Math.max(0.01, fmPerMeterLength)).toFixed(2))
  const minRequiredAdvanceM = input.season === 'summer' ? 2.5 : 1.5
  const aerobicSpoilageRisk: SilageBiogasVerdict['aerobicSpoilageRisk'] = weeklyFaceAdvanceM >= minRequiredAdvanceM
    ? 'low'
    : 'high_increase_feedout'

  const yieldPerTonneDm = METHANE_YIELD_NM3_PER_T_DM[input.substrate]
  const estimatedMethaneNm3 = Math.round(totalDmTonnes * yieldPerTonneDm)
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
