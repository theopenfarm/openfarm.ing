/**
 * Precision Drip Fertigation Calculator (EC, pH & Tank A / Tank B Precipitation Guard).
 *
 * Prevents emitter clogging by rejecting concentrated single-tank mixes of
 * Calcium salts with Phosphates or Sulfates (gypsum / Ca3(PO4)2 precipitation)
 * and checks drip-line target EC (mS/cm) and pH (5.5-6.2).
 */

export type FertigationSalt = 'calcium_nitrate' | 'potassium_nitrate' | 'mkp_phosphate' | 'magnesium_sulfate' | 'potassium_sulfate' | 'iron_chelate'

export interface FertigationInput {
  targetEcMsCm: number
  sourceWaterEcMsCm: number
  dripLinePh: number
  injectionRatio1ToN?: number // e.g. 100 = 1:100
  singleStockTankMode: boolean
  salts: FertigationSalt[]
}

export interface FertigationVerdict {
  safeToInject: boolean
  netFertilizerEcMsCm: number
  tankAAssignment: FertigationSalt[]
  tankBAssignment: FertigationSalt[]
  precipitationWarnings: string[]
  phAdvisory: string
}

export function evaluateFertigationMix(input: FertigationInput): FertigationVerdict {
  const salts = Array.isArray(input.salts) ? [...new Set(input.salts)] : []
  const warnings: string[] = []
  if (
    !Number.isFinite(input.targetEcMsCm)
    || !Number.isFinite(input.sourceWaterEcMsCm)
    || !Number.isFinite(input.dripLinePh)
    || input.targetEcMsCm < 0
    || input.sourceWaterEcMsCm < 0
  ) {
    return {
      safeToInject: false,
      netFertilizerEcMsCm: 0,
      tankAAssignment: [],
      tankBAssignment: [],
      precipitationWarnings: ['Non-finite or negative EC/pH telemetry: fertigation injection blocked.'],
      phAdvisory: 'Inspect inline EC/pH sensors before enabling fertigation injector.',
    }
  }
  const hasCa = salts.includes('calcium_nitrate')
  const hasPhos = salts.includes('mkp_phosphate')
  const hasSulf = salts.includes('magnesium_sulfate') || salts.includes('potassium_sulfate')

  if (input.singleStockTankMode && hasCa && (hasPhos || hasSulf)) {
    warnings.push('Drip-emitter clogging hazard: Calcium Nitrate MUST NOT share a concentrated stock tank with Phosphates or Sulfates (forms insoluble CaSO4 / Ca3(PO4)2 precipitate). Use separate Tank A + Tank B.')
  }

  const netEc = Number(Math.max(0, input.targetEcMsCm - input.sourceWaterEcMsCm).toFixed(2))
  if (input.targetEcMsCm > 3.5)
    warnings.push(`High target EC (${input.targetEcMsCm} mS/cm > 3.5): salinity root-burn risk for sensitive crops.`)
  if (input.dripLinePh < 4.0 || input.dripLinePh > 8.5)
    warnings.push(`Extreme drip-line pH (${input.dripLinePh}): acid/base dosing pump lockout triggered.`)

  const tankA = salts.filter(s => s === 'calcium_nitrate' || s === 'iron_chelate' || s === 'potassium_nitrate')
  const tankB = salts.filter(s => s === 'mkp_phosphate' || s === 'magnesium_sulfate' || s === 'potassium_sulfate')

  let phAdvisory = `Drip pH ${input.dripLinePh} is inside the optimal 5.5-6.2 micronutrient availability band.`
  if (input.dripLinePh > 6.5)
    phAdvisory = `Drip pH ${input.dripLinePh} (> 6.5): inject nitric/phosphoric acid to lower pH toward 5.8 and prevent carbonate emitter scaling.`
  else if (input.dripLinePh < 5.2)
    phAdvisory = `Drip pH ${input.dripLinePh} (< 5.2): too acidic; reduce acid injection to avoid root damage and Mn toxicity.`
  else if (input.dripLinePh < 5.5)
    phAdvisory = `Drip pH ${input.dripLinePh} is slightly below the optimal 5.5-6.2 band; ease off the acid injection a little.`
  else if (input.dripLinePh > 6.2)
    phAdvisory = `Drip pH ${input.dripLinePh} is slightly above the optimal 5.5-6.2 band; a little more acid brings it toward 5.8.`

  return {
    safeToInject: warnings.length === 0,
    netFertilizerEcMsCm: netEc,
    tankAAssignment: tankA,
    tankBAssignment: tankB,
    precipitationWarnings: warnings,
    phAdvisory,
  }
}
