/**
 * Drone Fleet Acoustic Community Noise Budget (German TA Laerm dB(A) Attenuation).
 *
 * Models hemispherical free-field geometric spreading + air absorption from
 * aircraft sound power level LwA to the nearest village dwelling and enforces
 * TA Laerm daytime (55 dB(A)) vs nighttime (40 dB(A) / 22:00-06:00) ceilings.
 */

import { isAbove, roundUp } from '../limits'

export const NOISE_ZONES = ['pure_residential', 'mixed_rural_dorfgebiet'] as const

export interface NoiseBudgetInput {
  aircraftSourceLwaDb: number // typical agricultural quad/hex 82-92 dB(A) LwA
  distanceToNearestDwellingM: number
  localHour24: number
  /** Without it the noise is rated as if the drone flew the whole time. */
  flightMinutesPerDay?: number
  /** The limit depends on it, by 10 dB, so there is no default. */
  villageZone: typeof NOISE_ZONES[number]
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

  // German TA Laerm 6.1 limits: Dorfgebiet (MI/MD) 60/45 dB(A), pure residential (WR) 50/35 dB(A)
  const isPureRes = input.villageZone === 'pure_residential'
  const taLaermLimitDbA = isNightQuietHours ? (isPureRes ? 35 : 45) : (isPureRes ? 50 : 60)

  // Hemispherical spreading without clamping sub-1m distances upward: Lp = LwA - 20*log10(r) - 8 - 0.005*r
  const rawPeakSpl = lwa - 20 * Math.log10(distM) - 8 - 0.005 * distM
  const peakDwellingSplDbA = roundUp(Math.max(20, rawPeakSpl), 1)

  // TA Laerm 6.5: +6 dB resting-time penalty in WR (pure residential) during 06:00-07:00 & 20:00-22:00
  const wrRestingPenaltyDb = isPureRes && !isNightQuietHours && (hour === 6 || (hour >= 20 && hour < 22)) ? 6 : 0
  // TA Laerm 6.6 time-averaging over reference period (16h = 960 min day, 1h = 60 min loudest night hour)
  let ratingSpl = rawPeakSpl + wrRestingPenaltyDb
  if (flightMinsProvided) {
    const refMinutes = isNightQuietHours ? 60 : 960
    const activeMinutes = Math.min(refMinutes, Number(input.flightMinutesPerDay))
    ratingSpl = activeMinutes <= 0
      ? 20
      : rawPeakSpl + wrRestingPenaltyDb + 10 * Math.log10(activeMinutes / refMinutes)
  }

  const estimatedDwellingSplDbA = roundUp(Math.max(20, ratingSpl), 1)
  // TA Laerm 6.1 short-term peak cap: Lmax <= limit + 30 dB (day) / +20 dB (night)
  const peakLimitDbA = taLaermLimitDbA + (isNightQuietHours ? 20 : 30)
  const permitted = !isAbove(ratingSpl, taLaermLimitDbA) && !isAbove(rawPeakSpl, peakLimitDbA)

  // Solve minimum compliant standoff ignoring small absorption term
  const minCompliantStandoffM = Math.max(10, Math.ceil(10 ** ((lwa + wrRestingPenaltyDb - 8 - taLaermLimitDbA) / 20)))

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
