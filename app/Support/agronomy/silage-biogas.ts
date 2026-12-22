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
  /** Organic share of the dry matter (oDM, oTS) in %, from the lab report; KTBL's typical share for the substrate when absent. */
  organicDmPct?: number
}

export interface SilageBiogasVerdict {
  substrate: string
  clampVolumeM3: number
  compactionDensityKgDmM3: number
  compactionStatus: 'optimal' | 'undercompacted_heating_risk'
  weeklyFaceAdvanceM: number
  minRequiredAdvanceM: number
  aerobicSpoilageRisk: 'low' | 'high_increase_feedout'
  /** Organic dry matter the methane estimate is based on, and the share of the dry matter used for it. */
  organicDryMatterTonnes: number
  organicDmPct: number
  organicDmPctSource: 'input' | 'ktbl_typical'
  estimatedMethaneNm3: number
  estimatedChpElectricKwh: number
  advisory: string
}

// KTBL indicative methane yields in Nm^3 CH4 per tonne of organic dry matter (oDM, oTS), the
// basis KTBL publishes them on. Multiplying them by the whole dry matter, ash included,
// overstates the methane by the ash share.
const METHANE_YIELD_NM3_PER_T_ODM: Record<SilageBiogasInput['substrate'], number> = {
  maize_silage: 340,
  grass_silage: 306,
  whole_crop_cereal: 318,
}

// KTBL typical organic share of the dry matter, for when the lab report gives none.
const TYPICAL_ORGANIC_DM_PCT: Record<SilageBiogasInput['substrate'], number> = {
  maize_silage: 95,
  grass_silage: 90,
  whole_crop_cereal: 95,
}

const VALID_SEASONS = new Set<SilageBiogasInput['season']>(['winter', 'summer'])

export function evaluateSilageAndBiogas(input: SilageBiogasInput): SilageBiogasVerdict {
  const validSubstrate = Object.prototype.hasOwnProperty.call(METHANE_YIELD_NM3_PER_T_ODM, input.substrate)
  const validSeason = VALID_SEASONS.has(input.season)
  const width = Number(input.clampWidthM)
  const height = Number(input.clampHeightM)
  const length = Number(input.clampLengthM)
  const fmT = Number(input.freshMassTonnes)
  const dmPct = Number(input.dryMatterPct)
  const dailyT = Number(input.dailyFeedOutTonnes)
  const organicGiven = input.organicDmPct !== undefined && input.organicDmPct !== null
  const organicPct = organicGiven ? Number(input.organicDmPct) : (validSubstrate ? TYPICAL_ORGANIC_DM_PCT[input.substrate] : Number.NaN)

  const invalid = !validSubstrate
    || !validSeason
    || !Number.isFinite(width) || width <= 0
    || !Number.isFinite(height) || height <= 0
    || !Number.isFinite(length) || length <= 0
    || !Number.isFinite(fmT) || fmT <= 0
    || !Number.isFinite(dmPct) || dmPct <= 0 || dmPct > 100
    || !Number.isFinite(dailyT) || dailyT <= 0
    || !Number.isFinite(organicPct) || organicPct <= 0 || organicPct > 100

  if (invalid) {
    return {
      substrate: validSubstrate ? input.substrate : 'invalid',
      clampVolumeM3: 0,
      compactionDensityKgDmM3: 0,
      compactionStatus: 'undercompacted_heating_risk',
      weeklyFaceAdvanceM: 0,
      minRequiredAdvanceM: input.season === 'summer' ? 2.5 : 1.5,
      aerobicSpoilageRisk: 'high_increase_feedout',
      organicDryMatterTonnes: 0,
      organicDmPct: 0,
      organicDmPctSource: organicGiven ? 'input' : 'ktbl_typical',
      estimatedMethaneNm3: 0,
      estimatedChpElectricKwh: 0,
      advisory: 'Invalid or non-positive silage clamp, dry matter, substrate, or feed-out parameters: verify clamp survey before projecting biogas yield.',
    }
  }

  const clampVolumeM3 = Number((width * height * length).toFixed(1))
  const totalDmTonnes = fmT * (dmPct / 100)
  const totalDmKg = totalDmTonnes * 1000
  // The raw figures decide; the rounded ones are for reading.
  const density = totalDmKg / (width * height * length)
  const compactionDensityKgDmM3 = Number(density.toFixed(1))
  const compactionStatus: SilageBiogasVerdict['compactionStatus'] = density >= 220
    ? 'optimal'
    : 'undercompacted_heating_risk'

  const fmPerMeterLength = fmT / length
  const weeklyAdvance = (dailyT * 7) / fmPerMeterLength
  const weeklyFaceAdvanceM = Number(weeklyAdvance.toFixed(2))
  const minRequiredAdvanceM = input.season === 'summer' ? 2.5 : 1.5
  const aerobicSpoilageRisk: SilageBiogasVerdict['aerobicSpoilageRisk'] = weeklyAdvance >= minRequiredAdvanceM
    ? 'low'
    : 'high_increase_feedout'

  const organicDryMatterTonnes = Number(((totalDmTonnes * organicPct) / 100).toFixed(2))
  const estimatedMethaneNm3 = Math.round(organicDryMatterTonnes * METHANE_YIELD_NM3_PER_T_ODM[input.substrate])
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
    organicDryMatterTonnes,
    organicDmPct: organicPct,
    organicDmPctSource: organicGiven ? 'input' : 'ktbl_typical',
    estimatedMethaneNm3,
    estimatedChpElectricKwh,
    advisory: notes.join(' '),
  }
}
