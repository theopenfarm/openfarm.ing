/**
 * Manure Solid-Liquid Separator (Screw-Press / Decanter) & Nutrient Partitioning.
 */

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
  const vol = Math.max(1, input.rawSlurryM3)
  const totalN = vol * Math.max(0, input.rawTotalNKgPerM3)
  const totalP = vol * Math.max(0, input.rawP2o5KgPerM3)

  // Decanters capture ~65% P2O5 and ~25% N into compact 26% DM solid cake; screw-press ~35% P2O5 and ~15% N
  const pCapture = input.separatorType === 'decanter_centrifuge' ? 0.65 : 0.35
  const nCapture = input.separatorType === 'decanter_centrifuge' ? 0.25 : 0.15
  const massSplitSolid = input.separatorType === 'decanter_centrifuge' ? 0.18 : 0.13

  const solidCakeTonnes = Number((vol * massSplitSolid).toFixed(1))
  const liquidPhaseM3 = Number((vol - solidCakeTonnes).toFixed(1))
  const solidPhosphorusKgP2o5 = Math.round(totalP * pCapture)
  const liquidNitrogenKgN = Math.round(totalN * (1 - nCapture))

  const surplus = Math.max(1, input.holdingPhosphorusSurplusKgP2o5)
  const phosphorusExportCoveragePct = Number(Math.min(100, (solidPhosphorusKgP2o5 / surplus) * 100).toFixed(1))

  // Exporting raw slurry for the same P2O5 would take 1 / massSplitSolid more 24 m^3 tanker loads
  const rawTripsForSameP = Math.ceil((solidPhosphorusKgP2o5 / Math.max(0.5, input.rawP2o5KgPerM3)) / 24)
  const solidTrips = Math.ceil(solidCakeTonnes / 24)
  const tankerTripsSaved = Math.max(0, rawTripsForSameP - solidTrips)

  return {
    solidCakeTonnes,
    liquidPhaseM3,
    solidPhosphorusKgP2o5,
    liquidNitrogenKgN,
    phosphorusExportCoveragePct,
    tankerTripsSaved,
    summary: `${input.separatorType} yields ${solidCakeTonnes} t exportable P-rich cake (${solidPhosphorusKgP2o5} kg P2O5, saving ${tankerTripsSaved} tanker trips) and ${liquidPhaseM3} m^3 low-viscosity N-rich liquid.`,
  }
}
