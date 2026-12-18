/**
 * Drone Fleet Acoustic Community Noise Budget (German TA Laerm dB(A) Attenuation).
 *
 * Models hemispherical free-field geometric spreading + air absorption from
 * aircraft sound power level LwA to the nearest village dwelling and enforces
 * TA Laerm daytime (55 dB(A)) vs nighttime (40 dB(A) / 22:00-06:00) ceilings.
 */

export interface NoiseBudgetInput {
  aircraftSourceLwaDb: number // typical agricultural quad/hex 82-92 dB(A) LwA
  distanceToNearestDwellingM: number
  localHour24: number
  flightMinutesPerDay?: number
  villageZone?: 'pure_residential' | 'mixed_rural_dorfgebiet'
}

export interface NoiseBudgetVerdict {
  estimatedDwellingSplDbA: number
  taLaermLimitDbA: number
  isNightQuietHours: boolean
  permitted: boolean
  minCompliantStandoffM: number
  advisory: string
}

export function evaluateDroneNoiseBudget(input: NoiseBudgetInput): NoiseBudgetVerdict {
  const lwa = Math.max(50, Number(input.aircraftSourceLwaDb))
  const distM = Math.max(1, Number(input.distanceToNearestDwellingM))
  const hour = ((Math.floor(Number(input.localHour24)) % 24) + 24) % 24
  const isNightQuietHours = hour >= 22 || hour < 6

  // German TA Laerm limits: Dorfgebiet (mixed rural) 60/45 dB(A), pure residential 55/40 dB(A)
  const isPureRes = (input.villageZone ?? 'mixed_rural_dorfgebiet') === 'pure_residential'
  const taLaermLimitDbA = isNightQuietHours ? (isPureRes ? 40 : 45) : (isPureRes ? 55 : 60)

  // Hemispherical spreading: Lp = LwA - 20*log10(r) - 8 - 0.005*r
  const spl = lwa - 20 * Math.log10(distM) - 8 - 0.005 * distM
  const estimatedDwellingSplDbA = Number(Math.max(20, spl).toFixed(1))
  const permitted = estimatedDwellingSplDbA <= taLaermLimitDbA

  // Solve minimum compliant standoff ignoring small absorption term
  const minCompliantStandoffM = Math.max(10, Math.ceil(10 ** ((lwa - 8 - taLaermLimitDbA) / 20)))

  const advisory = permitted
    ? `Estimated ${estimatedDwellingSplDbA} dB(A) at ${distM} m complies with TA Laerm (${taLaermLimitDbA} dB(A)).`
    : `Estimated ${estimatedDwellingSplDbA} dB(A) exceeds TA Laerm limit (${taLaermLimitDbA} dB(A)): widen village standoff to >= ${minCompliantStandoffM} m or shift outside 22:00-06:00 quiet hours.`

  return {
    estimatedDwellingSplDbA,
    taLaermLimitDbA,
    isNightQuietHours,
    permitted,
    minCompliantStandoffM,
    advisory,
  }
}
