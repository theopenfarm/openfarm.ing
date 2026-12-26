import { isAbove, isBelow, roundDown, roundUp } from '../limits'
import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * German TierSchG §§ 2, 3 & BMEL Leitlinien Rinderhaltung Dairy / Beef Cattle
 * Barn & Pasture Welfare Compliance Gate.
 */

export interface CattleWelfareInput {
  herdName?: string
  cowCount: number
  /** Usable bedded cubicles (Liegeboxen) available; >= 1:1 ratio required so every cow can lie down simultaneously. */
  usableCubicleCount: number
  /** Separate deep-straw calving boxes (Abkalbeboxen, >= 10 m^2 each, visual contact with herd). */
  calvingBoxCount: number
  calvingBoxMinAreaM2: number
  /** Clean frost-free drinking troughs/positions; BMEL guideline <= 20 cows per trough. */
  drinkingTroughCount: number
  /** Electro-trainer (Kuhtrainer) installed above cubicles (prohibited under TierSchG §3 Nr. 11 / state bans). */
  electroTrainerKuhtrainerInstalled: boolean
  /** True when cows are on summer/winter pasture. */
  onPasture: boolean
  ambientTempC: number
  pastureShadeOrShelterAvailable?: boolean
  /** Months since last preventive herd hoof trimming (Klauenpflege <= 6 months). */
  monthsSinceLastHoofTrimming: number
  /** Share of herd showing clinical lameness (locomotion score >= 3), 0..100 %. */
  lameCowsPercent: number
}

export interface CattleWelfareVerdict {
  standard: 'DE-TierSchG-BMEL-Cattle-Welfare-v1'
  compliant: boolean
  cubicleToCowRatio: number
  cowsPerDrinkingTrough: number
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  certificateSha256: string
}

export function evaluateCattleWelfare(input: CattleWelfareInput): CattleWelfareVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'Tierschutzgesetz (TierSchG) §2 & §3 Nr. 11 (Species-Appropriate Care & Electro-Trainer Ban)',
    'BMEL Leitlinien zur Beurteilung von Rinderhaltungen',
    'Council Directive 98/58/EC (Farm Animal Protection)',
  ]

  const cows = Math.max(1, Math.floor(input.cowCount))
  const cubicleToCowRatio = roundDown(input.usableCubicleCount / cows, 2)
  const cowsPerDrinkingTrough = input.drinkingTroughCount > 0 ? roundUp(cows / input.drinkingTroughCount, 1) : Number.POSITIVE_INFINITY

  if (isBelow(input.usableCubicleCount, cows)) {
    violations.push(`TierSchG §2 / BMEL Rinderhaltung: cubicle-to-cow ratio (${cubicleToCowRatio}:1; ${input.usableCubicleCount} cubicles for ${cows} cows) is below 1.0:1; every animal must be able to lie down simultaneously.`)
  }
  if (input.calvingBoxCount < 1 || input.calvingBoxMinAreaM2 < 10) {
    violations.push(`TierSchG §2 / BMEL Rinderhaltung: at least one deep-straw calving box >= 10 m^2 with herd visual contact is required (recorded: ${input.calvingBoxCount} box(es), min ${input.calvingBoxMinAreaM2} m^2).`)
  }
  else if (cows / input.calvingBoxCount > 25) {
    warnings.push(`Calving box ratio (${Math.round(cows / input.calvingBoxCount)} cows/box > 25:1): expand calving capacity to prevent overcrowding during peak calving.`)
  }

  if (input.drinkingTroughCount < 1 || isAbove(cows, 20 * input.drinkingTroughCount)) {
    violations.push(`TierSchG §2: drinking-water access (${Number.isFinite(cowsPerDrinkingTrough) ? `${cowsPerDrinkingTrough} cows/trough` : 'no troughs'}) exceeds the 20 cows per trough ceiling.`)
  }

  if (input.electroTrainerKuhtrainerInstalled) {
    violations.push('TierSchG §3 Nr. 11: electric cow trainers (Kuhtrainer) deliver painful electric shocks and are strictly prohibited.')
  }

  if (input.onPasture && (input.ambientTempC >= 25 || input.ambientTempC <= 0) && input.pastureShadeOrShelterAvailable !== true) {
    violations.push(`TierSchG §2: pasture weather protection (shade at >= 25 C or windbreak/dry lying area at <= 0 C; current ${input.ambientTempC} C) is mandatory for outdoor cattle.`)
  }

  if (input.monthsSinceLastHoofTrimming > 6) {
    warnings.push(`Preventive hoof trimming overdue (${input.monthsSinceLastHoofTrimming} months > 6 months): schedule Klauenpflege.`)
  }
  if (input.lameCowsPercent > 10) {
    violations.push(`TierSchG §2 / welfare alarm: herd lameness prevalence (${input.lameCowsPercent}% > 10%) requires immediate veterinary and hoof-care intervention.`)
  }
  else if (input.lameCowsPercent > 5) {
    warnings.push(`Elevated lameness prevalence (${input.lameCowsPercent}%): inspect cubicles, alleys, and footbath hygiene.`)
  }

  const core = {
    standard: 'DE-TierSchG-BMEL-Cattle-Welfare-v1' as const,
    herdName: (input.herdName ?? '').trim().slice(0, 120),
    compliant: violations.length === 0,
    cubicleToCowRatio,
    cowsPerDrinkingTrough: Number.isFinite(cowsPerDrinkingTrough) ? cowsPerDrinkingTrough : -1,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    certificateSha256: sha256Hex(canonicalJson(core)),
  }
}
