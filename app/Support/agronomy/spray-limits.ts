import { wetBulbC } from './psychrometrics'

/**
 * The weather limits every spray check in the app holds a pass to: the Delta-T
 * window, the weather window and the inversion check. They are kept in one
 * place because each check once had its own set, so the same air was open for
 * one and closed for another. Where the sets differed the stricter limit won.
 *
 * Readings are compared as measured. Only the figure shown is rounded.
 */
export const SPRAY_LIMITS = {
  /** Below this Delta-T droplets hang in damp air and drift. */
  deltaTMinC: 2,
  /** Above this Delta-T evaporation is a concern: coarse nozzles only. */
  deltaTCautionC: 8,
  deltaTMaxC: 10,
  temperatureMaxC: 25,
  humidityMinPct: 35,
  humidityMaxPct: 90,
  windMaxMs: 5,
  gustMaxMs: 7,
} as const

export type SprayLimitBreach =
  | 'delta_t_low'
  | 'delta_t_high'
  | 'temperature_high'
  | 'humidity_low'
  | 'humidity_high'
  | 'wind_high'
  | 'gust_high'

export interface SprayReadings {
  temperatureC: number
  humidityPct: number
  /** Left out where the check does not judge wind. */
  windSpeedMs?: number
  gustSpeedMs?: number
}

/** Wet-bulb depression (dry minus wet bulb) in degrees C, unrounded and never below 0. */
export function deltaTOf(temperatureC: number, humidityPct: number): number {
  return Math.max(0, temperatureC - wetBulbC(temperatureC, humidityPct))
}

/** Every limit the readings break. The readings must be finite; callers refuse others first. */
export function sprayLimitBreaches(readings: SprayReadings): SprayLimitBreach[] {
  const { temperatureC, humidityPct, windSpeedMs, gustSpeedMs } = readings
  const deltaT = deltaTOf(temperatureC, humidityPct)
  const breaches: SprayLimitBreach[] = []
  if (deltaT < SPRAY_LIMITS.deltaTMinC)
    breaches.push('delta_t_low')
  if (deltaT > SPRAY_LIMITS.deltaTMaxC)
    breaches.push('delta_t_high')
  if (temperatureC > SPRAY_LIMITS.temperatureMaxC)
    breaches.push('temperature_high')
  if (humidityPct < SPRAY_LIMITS.humidityMinPct)
    breaches.push('humidity_low')
  if (humidityPct > SPRAY_LIMITS.humidityMaxPct)
    breaches.push('humidity_high')
  if (windSpeedMs !== undefined && windSpeedMs > SPRAY_LIMITS.windMaxMs)
    breaches.push('wind_high')
  if (gustSpeedMs !== undefined && gustSpeedMs > SPRAY_LIMITS.gustMaxMs)
    breaches.push('gust_high')
  return breaches
}

/** One English sentence per breach, naming the reading and the limit it broke. */
export function sprayBreachReason(breach: SprayLimitBreach, readings: SprayReadings): string {
  const deltaT = Number(deltaTOf(readings.temperatureC, readings.humidityPct).toFixed(2))
  switch (breach) {
    case 'delta_t_low':
      return `Delta-T ${deltaT} C is below ${SPRAY_LIMITS.deltaTMinC} C: damp air keeps fine droplets airborne.`
    case 'delta_t_high':
      return `Delta-T ${deltaT} C is above ${SPRAY_LIMITS.deltaTMaxC} C: droplets evaporate before they reach the leaf.`
    case 'temperature_high':
      return `Air temperature ${readings.temperatureC} C is above the ${SPRAY_LIMITS.temperatureMaxC} C spraying limit.`
    case 'humidity_low':
      return `Relative humidity ${readings.humidityPct}% is below the ${SPRAY_LIMITS.humidityMinPct}% spraying limit.`
    case 'humidity_high':
      return `Relative humidity ${readings.humidityPct}% is above the ${SPRAY_LIMITS.humidityMaxPct}% spraying limit.`
    case 'wind_high':
      return `Wind ${readings.windSpeedMs} m/s is above the ${SPRAY_LIMITS.windMaxMs} m/s spraying limit.`
    case 'gust_high':
      return `Gusts of ${readings.gustSpeedMs} m/s are above the ${SPRAY_LIMITS.gustMaxMs} m/s spraying limit.`
  }
}
