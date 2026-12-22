/**
 * Drone Fleet Acoustic Community Noise Budget (German TA Laerm dB(A) Attenuation).
 *
 * Models hemispherical free-field geometric spreading + air absorption from
 * aircraft sound power level LwA to the nearest village dwelling and enforces
 * the TA Laerm 6.1 limit of its area by day and by night (22:00-06:00).
 */

import { isAbove, roundUp } from '../limits'

export const NOISE_ZONES = ['pure_residential', 'general_residential', 'mixed_rural_dorfgebiet'] as const

/**
 * TA Laerm 6.1, and whether the resting hours of 6.5 count extra. The surcharge covers
 * letters e to g: the ministry corrected the printed "d to f" on 7 July 2017, so village
 * and mixed areas (letter d) have none.
 */
const ZONE_LIMITS: Record<typeof NOISE_ZONES[number], { day: number, night: number, restingHours: boolean }> = {
  pure_residential: { day: 50, night: 35, restingHours: true },
  general_residential: { day: 55, night: 40, restingHours: true },
  mixed_rural_dorfgebiet: { day: 60, night: 45, restingHours: false },
}

/** The hours of TA Laerm 6.5. A day nobody named counts the hours of working days, Sundays and holidays. */
function isRestingHour(hour: number, sundayOrHoliday: boolean | undefined): boolean {
  if (hour === 6 || hour === 20 || hour === 21)
    return true
  return sundayOrHoliday !== false && (hour === 7 || hour === 8 || hour === 13 || hour === 14)
}

export interface NoiseBudgetInput {
  aircraftSourceLwaDb: number // typical agricultural quad/hex 82-92 dB(A) LwA
  distanceToNearestDwellingM: number
  localHour24: number
  /** Without it the noise is rated as if the drone flew the whole time. */
  flightMinutesPerDay?: number
  /** The limit depends on it, by 10 dB, so there is no default. */
  villageZone: typeof NOISE_ZONES[number]
  /** Sundays and holidays have more resting hours. Left out, those count too. */
  sundayOrHoliday?: boolean
}

export interface NoiseBudgetVerdict {
  estimatedDwellingSplDbA: number
  peakDwellingSplDbA: number
  taLaermLimitDbA: number
  isNightQuietHours: boolean
  permitted: boolean
  minCompliantStandoffM: number
  advisory: string
}

export function evaluateDroneNoiseBudget(input: NoiseBudgetInput): NoiseBudgetVerdict {
  const validZone = NOISE_ZONES.includes(input.villageZone)
  const flightMinsProvided = input.flightMinutesPerDay !== undefined && input.flightMinutesPerDay !== null
  const flightMinsValid = !flightMinsProvided
    || (typeof input.flightMinutesPerDay === 'number' && Number.isFinite(input.flightMinutesPerDay) && input.flightMinutesPerDay >= 0 && input.flightMinutesPerDay <= 1440)

  if (
    !validZone
    || !flightMinsValid
    || !Number.isFinite(input.aircraftSourceLwaDb)
    || !Number.isFinite(input.distanceToNearestDwellingM)
    || !Number.isFinite(input.localHour24)
    || input.distanceToNearestDwellingM <= 0
    || input.localHour24 < 0
    || input.localHour24 >= 24
  ) {
    return {
      estimatedDwellingSplDbA: 99,
      peakDwellingSplDbA: 99,
      taLaermLimitDbA: 35,
      isNightQuietHours: true,
      permitted: false,
      minCompliantStandoffM: 500,
      advisory: 'Invalid non-finite or out-of-range acoustic, hour, flightMinutesPerDay, villageZone, or standoff parameters: flight blocked fail-closed under TA Lärm.',
    }
  }

  const lwa = Math.max(50, Number(input.aircraftSourceLwaDb))
  const distM = Number(input.distanceToNearestDwellingM)
  const hour = ((Math.floor(Number(input.localHour24)) % 24) + 24) % 24
  const isNightQuietHours = hour >= 22 || hour < 6

  const zone = ZONE_LIMITS[input.villageZone]
  const taLaermLimitDbA = isNightQuietHours ? zone.night : zone.day

  // Hemispherical spreading without clamping sub-1m distances upward: Lp = LwA - 20*log10(r) - 8 - 0.005*r
  const peakAt = (metres: number) => lwa - 20 * Math.log10(metres) - 8 - 0.005 * metres
  const rawPeakSpl = peakAt(distM)
  const peakDwellingSplDbA = roundUp(Math.max(20, rawPeakSpl), 1)

  // TA Laerm 6.5: +6 dB for noise in the resting hours
  const restingPenaltyDb = zone.restingHours && isRestingHour(hour, input.sundayOrHoliday) ? 6 : 0
  // TA Laerm 6.6 time-averaging over reference period (16h = 960 min day, 1h = 60 min loudest night hour)
  const refMinutes = isNightQuietHours ? 60 : 960
  const activeMinutes = flightMinsProvided ? Math.min(refMinutes, Number(input.flightMinutesPerDay)) : refMinutes
  // Minus infinity when nothing flies: then only the peak limit counts.
  const ratingOffsetDb = restingPenaltyDb + 10 * Math.log10(activeMinutes / refMinutes)
  const ratingSpl = rawPeakSpl + ratingOffsetDb

  const estimatedDwellingSplDbA = roundUp(Math.max(20, ratingSpl), 1)
  // TA Laerm 6.1 short-term peak cap: Lmax <= limit + 30 dB (day) / +20 dB (night)
  const peakLimitDbA = taLaermLimitDbA + (isNightQuietHours ? 20 : 30)
  const complies = (metres: number) => !isAbove(peakAt(metres) + ratingOffsetDb, taLaermLimitDbA) && !isAbove(peakAt(metres), peakLimitDbA)
  const permitted = complies(distM)

  // The nearest whole metre, from 10 m on, at which this same flight complies. Without absorption the distance is enough for sure.
  let tooClose = 9
  let minCompliantStandoffM = Math.max(10, Math.ceil(10 ** ((Math.max(lwa + ratingOffsetDb - taLaermLimitDbA, lwa - peakLimitDbA) - 8) / 20)))
  while (minCompliantStandoffM - tooClose > 1) {
    const middle = Math.floor((tooClose + minCompliantStandoffM) / 2)
    if (complies(middle))
      minCompliantStandoffM = middle
    else
      tooClose = middle
  }

  const advisory = permitted
    ? `Estimated rating ${estimatedDwellingSplDbA} dB(A) (peak ${peakDwellingSplDbA} dB(A)) at ${distM} m complies with TA Lärm (${taLaermLimitDbA} dB(A)).`
    : `Estimated rating ${estimatedDwellingSplDbA} dB(A) (peak ${peakDwellingSplDbA} dB(A)) exceeds TA Lärm limit (${taLaermLimitDbA} dB(A)): widen village standoff to >= ${minCompliantStandoffM} m or shift outside quiet/resting hours.`

  return {
    estimatedDwellingSplDbA,
    peakDwellingSplDbA,
    taLaermLimitDbA,
    isNightQuietHours,
    permitted,
    minCompliantStandoffM,
    advisory,
  }
}
