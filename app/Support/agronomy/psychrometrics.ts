/**
 * Air moisture: saturation vapour pressure, dew point and wet-bulb temperature.
 *
 * One set of coefficients for the whole app. The dew point is the exact
 * inverse of the vapour pressure curve, so a greenhouse's VPD and its
 * condensation margin come from the same curve. The copies this replaced used
 * three different Magnus coefficient pairs (237.3, 237.7 and 243.04), so the
 * same air gave the store, the silo and the greenhouse different dew points.
 */

// FAO-56 (Allen et al. 1998, eq. 11), the Tetens form of the Magnus curve that
// agronomic VPD and evapotranspiration work is calibrated on.
const MAGNUS_A = 17.27
const MAGNUS_B_C = 237.3
const SATURATION_AT_ZERO_KPA = 0.6108

/** Saturation vapour pressure over water at `tempC`, kPa. */
export function saturationVapourPressureKpa(tempC: number): number {
  return SATURATION_AT_ZERO_KPA * Math.exp((MAGNUS_A * tempC) / (tempC + MAGNUS_B_C))
}

/**
 * Dew point of air at `tempC` and `relativeHumidityPct`, in degrees C: the
 * temperature at which its vapour pressure saturates on the same curve.
 * Humidity is read as at least 1 per cent, where the logarithm stays finite.
 */
export function dewPointC(tempC: number, relativeHumidityPct: number): number {
  const rh = Math.max(1, Math.min(100, relativeHumidityPct))
  const gamma = Math.log(rh / 100) + (MAGNUS_A * tempC) / (MAGNUS_B_C + tempC)
  return (MAGNUS_B_C * gamma) / (MAGNUS_A - gamma)
}

/**
 * Wet-bulb temperature from Stull (2011), "Wet-Bulb Temperature from Relative
 * Humidity and Air Temperature", J. Appl. Meteor. Climatol. 50, 2267-2269.
 * The fit holds for 5 to 99 per cent humidity at sea-level pressure; humidity
 * below 5 per cent is read as 5, where the fit still behaves.
 */
export function wetBulbC(tempC: number, relativeHumidityPct: number): number {
  const rh = Math.max(5, Math.min(100, relativeHumidityPct))
  return tempC * Math.atan(0.151977 * Math.sqrt(rh + 8.313659))
    + Math.atan(tempC + rh)
    - Math.atan(rh - 1.676331)
    + 0.00391838 * (rh ** 1.5) * Math.atan(0.023101 * rh)
    - 4.686035
}
