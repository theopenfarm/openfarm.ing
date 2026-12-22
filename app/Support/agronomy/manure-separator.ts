/**
 * Manure Solid-Liquid Separator (Screw-Press / Decanter) & Nutrient Partitioning
 * with Dry-Matter Conservation of Mass.
 */

import { AssessmentRefusal } from '../assessment-refusal'

export interface ManureSeparatorInput {
  rawSlurryM3: number
  rawDryMatterPct: number
  rawTotalNKgPerM3: number
  rawP2o5KgPerM3: number
  separatorType: 'screw_press' | 'decanter_centrifuge'
  holdingPhosphorusSurplusKgP2o5: number
}

export interface ManureSeparatorEvaluation {
  solidCakeTonnes: number
  liquidPhaseM3: number
  solidPhosphorusKgP2o5: number
  liquidNitrogenKgN: number
  phosphorusExportCoveragePct: number
  tankerTripsSaved: number
  summary: string
}

export function evaluateManureSeparator(input: ManureSeparatorInput): ManureSeparatorEvaluation {
  // Unreadable figures are refused: a stand-in volume or surplus would become an export plan.
  const { rawSlurryM3: vol, rawDryMatterPct: rawDmPct, rawTotalNKgPerM3: rawN, rawP2o5KgPerM3: rawP, holdingPhosphorusSurplusKgP2o5: surplus } = input
  if (![vol, rawDmPct, rawN, rawP, surplus].every(v => typeof v === 'number' && Number.isFinite(v))
    || vol <= 0 || rawDmPct < 0.5 || rawDmPct > 25 || rawN < 0 || rawP < 0 || surplus < 0
    || (input.separatorType !== 'screw_press' && input.separatorType !== 'decanter_centrifuge'))
    throw new AssessmentRefusal('Separator figures must be numbers: slurry above 0 m3, dry matter 0.5-25 %, nutrients and surplus of 0 or more, and a known separator type.')

  const totalN = vol * rawN
  const totalP = vol * rawP

  // Conservation of dry matter: solid cake mass = (vol * rawDM% * dmCapture) / cakeDM%
  // Decanter achieves ~60% DM capture into 26% DM cake; screw-press ~40% DM capture into 24% DM cake
  const isDecanter = input.separatorType === 'decanter_centrifuge'
  const dmCapture = isDecanter ? 0.60 : 0.40
  const cakeDmPct = isDecanter ? 26.0 : 24.0
  const pCapture = isDecanter ? 0.65 : 0.35
  const nCapture = isDecanter ? 0.25 : 0.15

  const rawMassSplit = (rawDmPct * dmCapture) / cakeDmPct
  const massSplitSolid = Math.min(0.45, Math.max(0.01, rawMassSplit))

  const solidCakeTonnes = Number((vol * massSplitSolid).toFixed(1))
  const liquidPhaseM3 = Number(Math.max(0, vol - solidCakeTonnes).toFixed(1))
  const solidPhosphorusKgP2o5 = Math.round(totalP * pCapture)
  const liquidNitrogenKgN = Math.round(totalN * (1 - nCapture))

  // With no surplus there is nothing left to export.
  const phosphorusExportCoveragePct = surplus === 0 ? 100 : Number(Math.min(100, (totalP * pCapture / surplus) * 100).toFixed(1))

  const rawTripsForSameP = Math.ceil((solidPhosphorusKgP2o5 / Math.max(0.5, rawP)) / 24)
  const solidTrips = Math.ceil(solidCakeTonnes / 24)
  const tankerTripsSaved = Math.max(0, rawTripsForSameP - solidTrips)

  return {
    solidCakeTonnes,
    liquidPhaseM3,
    solidPhosphorusKgP2o5,
    liquidNitrogenKgN,
    phosphorusExportCoveragePct,
    tankerTripsSaved,
    summary: `${input.separatorType} (${rawDmPct}% raw DM -> ${cakeDmPct}% cake DM) yields ${solidCakeTonnes} t exportable P-rich cake (${solidPhosphorusKgP2o5} kg P2O5, saving ${tankerTripsSaved} tanker trips) and ${liquidPhaseM3} m^3 low-viscosity N-rich liquid.`,
  }
}
