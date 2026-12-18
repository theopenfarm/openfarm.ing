/**
 * Controlled-Environment Agriculture (CEA) / Greenhouse Climate VPD,
 * Dew-Point Botrytis Condensation & CO2 Enrichment Guard.
 */

export interface GreenhouseClimateInput {
  houseName: string
  crop: 'tomato' | 'cucumber' | 'strawberry' | 'lettuce' | 'herbs'
  airTempC: number
  leafTempC?: number
  relativeHumidityPct: number
  co2Ppm: number
  roofVentOpenPct: number
}

export interface GreenhouseClimateVerdict {
  houseName: string
  vpdKpa: number
  dewPointC: number
  condensationMarginC: number
  vpdBand: 'too_humid_fungal_risk' | 'optimal_transpiration' | 'high_water_stress'
  botrytisRisk: 'low' | 'high_heat_and_vent'
  co2DosingAction: 'dose_to_target' | 'pause_vents_open' | 'hold_at_target'
  actions: string[]
}

function saturationVaporPressureKpa(tempC: number): number {
  return 0.6108 * Math.exp((17.27 * tempC) / (tempC + 237.3))
}

export function evaluateGreenhouseClimate(input: GreenhouseClimateInput): GreenhouseClimateVerdict {
  const rawAir = Number(input.airTempC)
  const rawRh = Number(input.relativeHumidityPct)
  const rawCo2 = Number(input.co2Ppm)
  const rawVent = Number(input.roofVentOpenPct)
  const safeHouseName = typeof input.houseName === 'string' && input.houseName.trim()
    ? input.houseName.trim().slice(0, 120)
    : 'Greenhouse'

  if (
    !Number.isFinite(rawAir) || rawAir < -40 || rawAir > 70
    || !Number.isFinite(rawRh) || rawRh < 0 || rawRh > 100
    || !Number.isFinite(rawCo2) || rawCo2 < 0 || rawCo2 > 10_000
    || !Number.isFinite(rawVent) || rawVent < 0 || rawVent > 100
  ) {
    return {
      houseName: safeHouseName,
      vpdKpa: 0,
      dewPointC: 0,
      condensationMarginC: 0,
      vpdBand: 'too_humid_fungal_risk',
      botrytisRisk: 'high_heat_and_vent',
      co2DosingAction: 'pause_vents_open',
      actions: ['Invalid greenhouse sensor telemetry (airTempC / relativeHumidityPct / co2Ppm / roofVentOpenPct); check climate probe calibration before automating vents or CO2.'],
    }
  }
  const tAir = rawAir
  const rawLeaf = input.leafTempC !== undefined ? Number(input.leafTempC) : tAir - 0.8
  const tLeaf = Number.isFinite(rawLeaf) ? Math.max(-40, Math.min(70, rawLeaf)) : tAir - 0.8
  const rh = Math.max(5, Math.min(100, rawRh))

  const svpAir = saturationVaporPressureKpa(tAir)
  const avpAir = svpAir * (rh / 100)
  const svpLeaf = saturationVaporPressureKpa(tLeaf)
  const vpdKpa = Number(Math.max(0, svpLeaf - avpAir).toFixed(2))

  // Magnus dew-point formula
  const gamma = Math.log(rh / 100) + (17.27 * tAir) / (237.3 + tAir)
  const denom = Math.abs(17.27 - gamma) < 1e-6 ? 1e-6 : 17.27 - gamma
  const dewPointC = Number(((237.3 * gamma) / denom).toFixed(1))
  const condensationMarginC = Number((tLeaf - dewPointC).toFixed(1))

  let vpdBand: GreenhouseClimateVerdict['vpdBand'] = 'optimal_transpiration'
  if (vpdKpa < 0.45)
    vpdBand = 'too_humid_fungal_risk'
  else if (vpdKpa > 1.45)
    vpdBand = 'high_water_stress'

  const botrytisRisk: GreenhouseClimateVerdict['botrytisRisk'] = condensationMarginC < 1.5 || rh >= 88
    ? 'high_heat_and_vent'
    : 'low'

  let co2DosingAction: GreenhouseClimateVerdict['co2DosingAction'] = 'hold_at_target'
  if (rawVent > 20)
    co2DosingAction = 'pause_vents_open'
  else if (rawCo2 < 750)
    co2DosingAction = 'dose_to_target'

  const actions: string[] = []
  if (botrytisRisk === 'high_heat_and_vent')
    actions.push(`Botrytis condensation risk (leaf-to-dew margin ${condensationMarginC} C, RH ${rh}%): pulse minimum pipe heat + crack roof vents.`)
  if (vpdBand === 'high_water_stress')
    actions.push(`High VPD (${vpdKpa} kPa): engage fogging/shade screen to prevent stomatal closure.`)
  if (co2DosingAction === 'pause_vents_open')
    actions.push(`Roof vents ${rawVent}% open: pause CO2 enrichment to avoid venting gas outdoors.`)
  else if (co2DosingAction === 'dose_to_target')
    actions.push(`CO2 at ${rawCo2} ppm with vents closed: enrich toward 850-1000 ppm.`)
  if (actions.length === 0)
    actions.push(`Greenhouse VPD (${vpdKpa} kPa) and dew-point margin (${condensationMarginC} C) are optimal.`)

  return {
    houseName: safeHouseName,
    vpdKpa,
    dewPointC,
    condensationMarginC,
    vpdBand,
    botrytisRisk,
    co2DosingAction,
    actions,
  }
}
