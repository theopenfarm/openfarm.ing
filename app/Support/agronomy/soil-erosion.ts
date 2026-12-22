/**
 * Soil Erosion Risk (ABAG / RUSLE Universal Soil Loss Equation)
 * & German GAEC 5 (KWasser1 / KWasser2) Slope Protection Guard.
 *
 * A = R * K * L * S * C * P (tonnes soil lost / ha / year)
 */

export const EROSION_TILLAGE_MODES = ['moldboard_plow', 'mulch_till', 'strip_till', 'no_till_direct'] as const
export const DESIGNATED_EROSION_CLASSES = ['none', 'KWasser1', 'KWasser2'] as const

export interface SoilErosionInput {
  fieldName: string
  slopePercent: number
  slopeLengthM: number
  /** Rainfall erosivity R of the site, typically 60-110 in Central Europe. */
  rainfallErosivityR?: number
  /** Soil erodibility K: silt loam about 0.45, clay 0.25, sand 0.15. */
  soilErodibilityK?: number
  /**
   * The water erosion class the federal state designated for the field
   * (GAPKondV sec. 16). When given it decides; otherwise the class is
   * estimated from the site's slope, R and K.
   */
  designatedErosionClass?: typeof DESIGNATED_EROSION_CLASSES[number]
  tillageMode: typeof EROSION_TILLAGE_MODES[number]
  /** Ploughing across the slope. */
  contourFarming?: boolean
  winterCoverCrop?: boolean
  /** Sowing follows the ploughing immediately. */
  immediateSowing?: boolean
  /** The next crop is a row crop on rows of 45 cm or more. Ploughing KWasser2 land is refused until this is known. */
  wideRowCrop?: boolean
  /** Month and day of the planned ploughing. Ploughing land with an erosion class is refused without them. */
  monthNumber?: number
  dayOfMonth?: number
}

export interface SoilErosionVerdict {
  fieldName: string
  /** Estimated loss under the chosen management, or null without the site's R and K. */
  estimatedSoilLossTonnesHaYr: number | null
  /** The field's erosion class, or null when it can be neither read nor estimated. */
  kwasserClass: 'KWasser0_low' | 'KWasser1_moderate' | 'KWasser2_high' | null
  kwasserClassSource: 'designated' | 'estimated' | null
  gaec5PlowingPermitted: boolean
  blocks: string[]
  recommendations: string[]
}

const TILLAGE_C_FACTOR: Record<SoilErosionInput['tillageMode'], number> = {
  moldboard_plow: 0.35,
  mulch_till: 0.16,
  strip_till: 0.10,
  no_till_direct: 0.05,
}
/** The class belongs to the field, not to how it is worked: it is estimated for ploughed bare soil. */
const REFERENCE_C = TILLAGE_C_FACTOR.moldboard_plow

const DESIGNATED: Record<NonNullable<SoilErosionInput['designatedErosionClass']>, NonNullable<SoilErosionVerdict['kwasserClass']>> = {
  none: 'KWasser0_low',
  KWasser1: 'KWasser1_moderate',
  KWasser2: 'KWasser2_high',
}

const finite = (value: unknown): number | null => value === undefined || value === null ? null : (Number.isFinite(Number(value)) ? Number(value) : Number.NaN)

export function evaluateSoilErosion(input: SoilErosionInput): SoilErosionVerdict {
  const fieldName = String(input.fieldName ?? '').trim().slice(0, 120)
  const slope = Number(input.slopePercent)
  const length = Number(input.slopeLengthM)
  const R = finite(input.rainfallErosivityR)
  const K = finite(input.soilErodibilityK)
  const month = finite(input.monthNumber)
  const day = finite(input.dayOfMonth)
  const validTillage = Object.prototype.hasOwnProperty.call(TILLAGE_C_FACTOR, input.tillageMode)
  const validDesignation = input.designatedErosionClass === undefined || Object.prototype.hasOwnProperty.call(DESIGNATED, input.designatedErosionClass)
  const validInputs = validTillage && validDesignation
    && Number.isFinite(slope) && slope >= 0
    && Number.isFinite(length) && length > 0
    && (R === null || (Number.isFinite(R) && R > 0))
    && (K === null || (Number.isFinite(K) && K > 0 && K <= 1))
    && (month === null || (Number.isInteger(month) && month >= 1 && month <= 12))
    && (day === null || (Number.isInteger(day) && day >= 1 && day <= 31))

  if (!validInputs) {
    return {
      fieldName,
      estimatedSoilLossTonnesHaYr: null,
      kwasserClass: null,
      kwasserClassSource: null,
      gaec5PlowingPermitted: false,
      blocks: ['Fail-closed GAEC 5 erosion block: invalid tillage mode, erosion class, date, slope, or RUSLE parameters.'],
      recommendations: ['Verify field slope, length, date, and tillage mode before soil cultivation.'],
    }
  }

  // Standard RUSLE LS approximation
  const theta = Math.atan(slope / 100)
  const L = (length / 22.13) ** 0.4
  const S = slope < 9 ? 10.8 * Math.sin(theta) + 0.03 : 16.8 * Math.sin(theta) - 0.5
  const site = R !== null && K !== null ? R * K * L * S : null

  let kwasserClass: SoilErosionVerdict['kwasserClass'] = null
  let kwasserClassSource: SoilErosionVerdict['kwasserClassSource'] = null
  if (input.designatedErosionClass) {
    kwasserClass = DESIGNATED[input.designatedErosionClass]
    kwasserClassSource = 'designated'
  }
  else if (slope >= 9) {
    kwasserClass = 'KWasser2_high'
    kwasserClassSource = 'estimated'
  }
  else if (site !== null) {
    const referenceLoss = site * REFERENCE_C
    kwasserClass = referenceLoss >= 10 ? 'KWasser2_high' : slope >= 4 || referenceLoss >= 4 ? 'KWasser1_moderate' : 'KWasser0_low'
    kwasserClassSource = 'estimated'
  }

  const C = TILLAGE_C_FACTOR[input.tillageMode] * (input.winterCoverCrop ? 0.65 : 1.0)
  const P = input.contourFarming ? 0.6 : 1.0
  const siteLoss = site === null ? null : site * C * P
  const loss = siteLoss === null ? null : Number(siteLoss.toFixed(2))

  // GAPKondV sec. 16: no ploughing from 1 December to 15 February on erosion class land.
  const inWinterBanWindow: boolean | null = month === null ? null : month === 12 || month === 1 ? true : month === 2 ? (day === null ? null : day <= 15) : false
  const plough = input.tillageMode === 'moldboard_plow'
  const blocks: string[] = []
  const recs: string[] = []

  if (kwasserClass === null) {
    if (plough)
      blocks.push('GAEC 5: the field\'s water erosion class is unknown. Give its designated class, or its R and K factors to estimate one, before ploughing.')
  }
  else if (plough && kwasserClass !== 'KWasser0_low') {
    const label = kwasserClass === 'KWasser2_high' ? 'KWasser2' : 'KWasser1'
    if (inWinterBanWindow === null)
      blocks.push(`GAEC 5 (${label}): ploughing is barred from 1 December to 15 February; give the ${month === null ? 'month' : 'day in February'} to check it.`)
    else if (inWinterBanWindow && !(kwasserClass === 'KWasser1_moderate' && input.contourFarming))
      blocks.push(`GAEC 5 (${label}): ploughing is barred from 1 December to 15 February${kwasserClass === 'KWasser1_moderate' ? ' unless across the slope' : ''}.`)
    if (kwasserClass === 'KWasser2_high' && inWinterBanWindow === false) {
      if (input.wideRowCrop)
        blocks.push('GAEC 5 (KWasser2): no ploughing before a row crop on rows of 45 cm or more.')
      else if (!input.immediateSowing)
        blocks.push('GAEC 5 (KWasser2): from 16 February to 30 November ploughing is allowed only when sowing follows immediately.')
      else if (input.wideRowCrop !== false)
        blocks.push('GAEC 5 (KWasser2): say whether the next crop stands on rows of 45 cm or more, before which ploughing is barred.')
    }
  }

  if (siteLoss === null)
    recs.push('Give the site\'s rainfall erosivity R and soil erodibility K to estimate soil loss.')
  else if (siteLoss > 4)
    recs.push(`Estimated loss ${loss} t/ha/yr: adopt mulch/strip tillage, winter cover crop, and contour tracks to hold soil loss < 3 t/ha/yr.`)
  else
    recs.push(`Low erosion risk (${loss} t/ha/yr${kwasserClass ? `, ${kwasserClass}` : ''}).`)

  return {
    fieldName,
    estimatedSoilLossTonnesHaYr: loss,
    kwasserClass,
    kwasserClassSource,
    gaec5PlowingPermitted: blocks.length === 0,
    blocks,
    recommendations: recs,
  }
}
