/**
 * Grain Drying, Psychrometric Equilibrium Moisture (EMC) & Shrinkage Calculator (Getreidetrocknung).
 *
 * Computes wet-to-dry weight shrinkage (Trocknungsschwund), thermal drying kWh, its cost
 * when the energy price is known, and whether ambient air may be blown through the grain
 * (never when that air would re-wet it, and not assessed without a temperature and
 * humidity reading).
 */

import { calcCerealEmcWetBasisPct } from './silo-co2-aeration'

export const DRYING_CROPS = ['wheat', 'barley', 'maize', 'rapeseed'] as const

export interface GrainDryingInput {
  crop: typeof DRYING_CROPS[number]
  wetTonnes: number
  initialMoisturePct: number
  /** Defaults to the storage target of the crop, which the result names. */
  targetMoisturePct?: number
  energyPriceEurPerKwh?: number
  ambientTempC?: number
  ambientRhPct?: number
}

export interface GrainDryingResult {
  crop: string
  wetTonnes: number | null
  targetMoisturePct: number | null
  dryTonnes: number | null
  waterRemovedTonnes: number | null
  shrinkagePercent: number | null
  estimatedThermalKwh: number | null
  /** null without an energy price. */
  estimatedDryingCostEur: number | null
  /** null without a readable air temperature and humidity. */
  ambientEquilibriumMoisturePct: number | null
  /** null when the outside air was not measured. */
  ambientAerationSafe: boolean | null
  advisory: string
}

const DEFAULT_TARGET_MOISTURE: Record<GrainDryingInput['crop'], number> = {
  wheat: 14.0,
  barley: 14.0,
  maize: 14.5,
  rapeseed: 8.5,
}

/**
 * Equilibrium moisture (% wet basis) of grain in this air. Cereals use the same ASAE D245.6
 * wheat equation as the silo aeration check, so both answer the same; rapeseed holds about
 * 0.58 of that.
 */
export function estimateGrainEmcPct(ambientTempC: number, ambientRhPct: number, isOilseed = false): number {
  const cereal = calcCerealEmcWetBasisPct(ambientTempC, ambientRhPct)
  return isOilseed ? cereal * 0.58 : cereal
}

function within(value: number | undefined, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

export function calculateGrainDrying(input: GrainDryingInput): GrainDryingResult {
  const cropValid = Object.hasOwn(DEFAULT_TARGET_MOISTURE, input.crop)
  const target = input.targetMoisturePct ?? (cropValid ? DEFAULT_TARGET_MOISTURE[input.crop] : undefined)
  const { wetTonnes: wet, initialMoisturePct: initial, energyPriceEurPerKwh: price } = input

  if (!cropValid || !within(wet, 0, Number.MAX_VALUE) || wet === 0 || !within(initial, 5, 45) || !within(target, 5, 25)) {
    return {
      crop: String(input.crop ?? 'unknown'),
      wetTonnes: null,
      targetMoisturePct: null,
      dryTonnes: null,
      waterRemovedTonnes: null,
      shrinkagePercent: null,
      estimatedThermalKwh: null,
      estimatedDryingCostEur: null,
      ambientEquilibriumMoisturePct: null,
      ambientAerationSafe: null,
      advisory: 'Not assessed: a known crop, its wet weight and its moisture (5 to 45 %) are needed.',
    }
  }

  const dry = initial <= target ? wet : wet * ((100 - initial) / (100 - target))
  const water = wet - dry
  // ~1.35 kWh thermal energy required per kg of water evaporated in continuous-flow grain dryers.
  const thermalKwh = water * 1000 * 1.35
  const dryTonnes = Number(dry.toFixed(2))
  const waterRemovedTonnes = Number(water.toFixed(2))

  let emc: number | null = null
  let ambientAerationSafe: boolean | null = null
  if (within(input.ambientTempC, -40, 60) && within(input.ambientRhPct, 0, 100)) {
    emc = estimateGrainEmcPct(input.ambientTempC, input.ambientRhPct, input.crop === 'rapeseed')
    // Never at 80 % humidity or more, nor when the air would bring the grain within half a point of its own moisture.
    ambientAerationSafe = input.ambientRhPct < 80 && emc <= initial - 0.5
  }
  const shownEmc = emc === null ? null : Number(emc.toFixed(1))

  const drying = initial <= target
    ? `Grain (${initial} %) is already at or below the storage target (${target} %).`
    : `Dry ${wet} t to ${dryTonnes} t (${waterRemovedTonnes} t water) in a heated dryer.`
  const aeration = ambientAerationSafe === null
    ? 'Aeration with outside air not assessed: air temperature and humidity are needed.'
    : ambientAerationSafe
      ? `Aeration with outside air is safe (air holds grain at ${shownEmc} %, grain is at ${initial} %).`
      : `Do not aerate with outside air now (${input.ambientRhPct} % humidity, air holds grain at ${shownEmc} %): it could re-wet the grain.`

  return {
    crop: input.crop,
    wetTonnes: wet,
    targetMoisturePct: target,
    dryTonnes,
    waterRemovedTonnes,
    shrinkagePercent: Number(((water / wet) * 100).toFixed(2)),
    estimatedThermalKwh: Math.round(thermalKwh),
    estimatedDryingCostEur: within(price, 0, Number.MAX_VALUE) ? Number((thermalKwh * price).toFixed(2)) : null,
    ambientEquilibriumMoisturePct: shownEmc,
    ambientAerationSafe,
    advisory: `${drying} ${aeration}`,
  }
}
