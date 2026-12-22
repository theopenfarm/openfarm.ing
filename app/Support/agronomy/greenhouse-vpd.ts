/**
 * Controlled-Environment Agriculture (CEA) / Greenhouse Climate VPD,
 * Dew-Point Botrytis Condensation & CO2 Enrichment Guard.
 */

import { dewPointC, saturationVapourPressureKpa } from './psychrometrics'

export const GREENHOUSE_CROPS = ['tomato', 'cucumber', 'strawberry', 'lettuce', 'herbs'] as const

export interface GreenhouseClimateInput {
  houseName: string
  /** A label: the limits are the same for every crop. */
  crop?: typeof GREENHOUSE_CROPS[number]
  airTempC: number
  /** Measured. On a clear night a leaf can be far colder than the air, which is when water condenses on it. */
  leafTempC: number
  relativeHumidityPct: number
  co2Ppm: number
  roofVentOpenPct: number
}

export interface GreenhouseClimateVerdict {
  houseName: string
  /** Null when a reading is missing or cannot be read. */
  vpdKpa: number | null
  dewPointC: number | null
  condensationMarginC: number | null
  vpdBand: 'not_assessed' | 'too_humid_fungal_risk' | 'optimal_transpiration' | 'high_water_stress'
  botrytisRisk: 'not_assessed' | 'low' | 'high_heat_and_vent'
  co2DosingAction: 'not_assessed' | 'dose_to_target' | 'pause_vents_open' | 'hold_at_target'
  actions: string[]
}

export function evaluateGreenhouseClimate(input: GreenhouseClimateInput): GreenhouseClimateVerdict {
  const { airTempC, leafTempC, relativeHumidityPct: rh, co2Ppm, roofVentOpenPct } = input
  const safeHouseName = typeof input.houseName === 'string' && input.houseName.trim()
    ? input.houseName.trim().slice(0, 120)
    : 'Greenhouse'

  if (
    !Number.isFinite(airTempC) || airTempC < -40 || airTempC > 70
    || !Number.isFinite(leafTempC) || leafTempC < -40 || leafTempC > 70
    || !Number.isFinite(rh) || rh < 1 || rh > 100
    || !Number.isFinite(co2Ppm) || co2Ppm < 0 || co2Ppm > 10_000
    || !Number.isFinite(roofVentOpenPct) || roofVentOpenPct < 0 || roofVentOpenPct > 100
  ) {
    return {
      houseName: safeHouseName,
      vpdKpa: null,
      dewPointC: null,
      condensationMarginC: null,
      vpdBand: 'not_assessed',
      botrytisRisk: 'not_assessed',
      co2DosingAction: 'not_assessed',
      actions: ['A climate reading is missing or cannot be read (air, leaf, humidity, CO2 or vent position): check the probes before automating vents or CO2.'],
    }
  }
  const avpAir = saturationVapourPressureKpa(airTempC) * (rh / 100)
  const vpd = Math.max(0, saturationVapourPressureKpa(leafTempC) - avpAir)
  const dewPoint = dewPointC(airTempC, rh)
  const margin = leafTempC - dewPoint
  const vpdKpa = Number(vpd.toFixed(2))
  const condensationMarginC = Number(margin.toFixed(1))

  let vpdBand: GreenhouseClimateVerdict['vpdBand'] = 'optimal_transpiration'
  if (vpd < 0.45)
    vpdBand = 'too_humid_fungal_risk'
  else if (vpd > 1.45)
    vpdBand = 'high_water_stress'

  const botrytisRisk: GreenhouseClimateVerdict['botrytisRisk'] = margin < 1.5 || rh >= 88
    ? 'high_heat_and_vent'
    : 'low'

  let co2DosingAction: GreenhouseClimateVerdict['co2DosingAction'] = 'hold_at_target'
  if (roofVentOpenPct > 20)
    co2DosingAction = 'pause_vents_open'
  else if (co2Ppm < 750)
    co2DosingAction = 'dose_to_target'

  const actions: string[] = []
  if (botrytisRisk === 'high_heat_and_vent')
    actions.push(`Botrytis condensation risk (leaf-to-dew margin ${condensationMarginC} C, RH ${rh}%): pulse minimum pipe heat + crack roof vents.`)
  if (vpdBand === 'high_water_stress')
    actions.push(`High VPD (${vpdKpa} kPa): engage fogging/shade screen to prevent stomatal closure.`)
  if (co2DosingAction === 'pause_vents_open')
    actions.push(`Roof vents ${roofVentOpenPct}% open: pause CO2 enrichment to avoid venting gas outdoors.`)
  else if (co2DosingAction === 'dose_to_target')
    actions.push(`CO2 at ${co2Ppm} ppm with vents closed: enrich toward 850-1000 ppm.`)
  if (actions.length === 0)
    actions.push(`Greenhouse VPD (${vpdKpa} kPa) and dew-point margin (${condensationMarginC} C) are optimal.`)

  return {
    houseName: safeHouseName,
    vpdKpa,
    dewPointC: Number(dewPoint.toFixed(1)),
    condensationMarginC,
    vpdBand,
    botrytisRisk,
    co2DosingAction,
    actions,
  }
}
