/**
 * EU Plant Passport (Regulation (EU) 2016/2031) & Seed-Lot Purity Guard.
 *
 * Validates mandatory Part A/B/C/D passport fields, Z-Saatgut vs. farm-saved
 * Nachbau declarations, Pure Live Seed (PLS) rate adjustments, and quarantine
 * pest holds (Xylella, Ralstonia, Clavibacter).
 */

import { seedRate } from './seeding-rate'

export interface SeedPassportInput {
  botanicalName: string // Part A
  memberStateRegistration: string // Part B (e.g. DE-BY-10428)
  traceabilityLotCode: string // Part C
  originCountryIso2: string // Part D
  seedCategory: 'z_saatgut' | 'basis_saatgut' | 'nachbau_farm_saved'
  germinationPct: number
  purityPct: number
  nominalTkwGrams: number
  measuredTkwGrams: number
  targetPlantsPerM2: number
  /** Findings of the quarantine inspection; an empty list says it found none. */
  quarantinePestFlags: string[]
  stvNachbauDeclared?: boolean
}

export interface SeedPassportEvaluation {
  passportValid: boolean
  quarantineClear: boolean
  nachbauCompliant: boolean
  pureLiveSeedPct: number
  tkwDriftPct: number
  adjustedSeedingRateKgPerHa: number
  issues: string[]
}

export function evaluateSeedPassport(input: SeedPassportInput): SeedPassportEvaluation {
  const issues: string[] = []
  const partAOk = input.botanicalName.trim().length >= 4
  const partBOk = /^[A-Z]{2}-[A-Z0-9-]{3,24}$/.test(input.memberStateRegistration.trim().toUpperCase())
  const partCOk = input.traceabilityLotCode.trim().length >= 4
  const partDOk = /^[A-Z]{2}$/.test(input.originCountryIso2.trim().toUpperCase())

  if (!partAOk) issues.push('Missing EU Plant Passport Part A (botanical name).')
  if (!partBOk) issues.push('Invalid EU Plant Passport Part B (ISO member state + operator registration code).')
  if (!partCOk) issues.push('Missing EU Plant Passport Part C (traceability lot code).')
  if (!partDOk) issues.push('Invalid EU Plant Passport Part D (ISO-2 country of origin).')

  const passportValid = partAOk && partBOk && partCOk && partDOk

  const inspected = Array.isArray(input.quarantinePestFlags)
  const flaggedPests = inspected ? input.quarantinePestFlags.map(flag => String(flag).trim()).filter(Boolean) : []
  const quarantineClear = inspected && flaggedPests.length === 0
  if (!inspected) {
    issues.push('Quarantine inspection result not given: the lot is held until it is.')
  }
  else if (!quarantineClear) {
    issues.push(`Quarantine pest holdback triggered (${flaggedPests.join(', ')}): planting prohibited under EU Reg. 2016/2031.`)
  }

  const nachbauCompliant = input.seedCategory !== 'nachbau_farm_saved' || Boolean(input.stvNachbauDeclared)
  if (!nachbauCompliant) {
    issues.push('Farm-saved seed (Nachbau) requires STV / Sortenschutz declaration before sowing.')
  }

  const numericsValid = [
    input.germinationPct,
    input.purityPct,
    input.nominalTkwGrams,
    input.measuredTkwGrams,
    input.targetPlantsPerM2,
  ].every(v => typeof v === 'number' && Number.isFinite(v) && v > 0)
    && input.germinationPct <= 100 && input.purityPct <= 100
  if (!numericsValid) {
    issues.push('Invalid or out-of-range seed germination, purity, TKW, or target plant density.')
  }

  const germ = numericsValid ? input.germinationPct : 0
  const purity = numericsValid ? input.purityPct : 0
  const pureLiveSeedPct = numericsValid ? Number(((germ * purity) / 100).toFixed(1)) : 0
  if (numericsValid && germ < 85) {
    issues.push(`Low seed germination (${germ}%) below standard 85% cereal/crop threshold.`)
  }

  const tkwDriftPct = numericsValid
    ? Number((((input.measuredTkwGrams - input.nominalTkwGrams) / Math.max(1, input.nominalTkwGrams)) * 100).toFixed(1))
    : 0
  // The pure live seed rate for this lot: the variable-rate planner's formula,
  // with the measured TKW and no field emergence loss.
  const adjustedSeedingRateKgPerHa = numericsValid
    ? Number(seedRate({ targetPlantsPerM2: input.targetPlantsPerM2, thousandGrainWeightG: input.measuredTkwGrams, germinationPct: germ, purityPct: purity }).kgPerHa.toFixed(1))
    : 0

  return {
    passportValid: passportValid && numericsValid,
    quarantineClear,
    nachbauCompliant,
    pureLiveSeedPct,
    tkwDriftPct,
    adjustedSeedingRateKgPerHa,
    issues,
  }
}
