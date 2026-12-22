const RAD = Math.PI / 180

/**
 * The equation of time in minutes and the sun's declination in radians, from
 * NOAA's solar equations: https://gml.noaa.gov/grad/solcalc/solareqns.PDF
 */
function solarTerms(at: number): { equationOfTimeMin: number, declination: number } {
  const year = new Date(at).getUTCFullYear()
  const start = Date.UTC(year, 0, 1)
  const daysInYear = (Date.UTC(year + 1, 0, 1) - start) / 86_400_000
  const g = (2 * Math.PI / daysInYear) * ((at - start) / 86_400_000 - 0.5)
  return {
    equationOfTimeMin: 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g)),
    declination: 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g),
  }
}

/** The sun's rim is on the horizon at this elevation, its radius and refraction included. */
export const HORIZON_DEG = -0.833

/** How high the sun's centre stands above the horizon, in degrees; negative once it has set. */
export function sunElevationDeg(at: Date, latitude: number, longitude: number): number {
  const { equationOfTimeMin, declination } = solarTerms(at.getTime())
  const minutesUtc = at.getUTCHours() * 60 + at.getUTCMinutes() + at.getUTCSeconds() / 60
  const hourAngle = ((minutesUtc + equationOfTimeMin + 4 * longitude) / 4 - 180) * RAD
  return Math.asin(Math.sin(latitude * RAD) * Math.sin(declination) + Math.cos(latitude * RAD) * Math.cos(declination) * Math.cos(hourAngle)) / RAD
}

/**
 * Local clock hour of sunset (21.5 is 21:30) on a calendar date, or null where
 * the sun does not set that day or the date cannot be read. NOAA's solar
 * equations, good to about two minutes at European latitudes:
 * https://gml.noaa.gov/grad/solcalc/solareqns.PDF
 */
export function sunsetHourLocal(dateIso: string, latitude: number, longitude: number, timeZone: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso)
  if (!match)
    return null
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const midnightUtc = Date.UTC(year, month - 1, day)
  if (new Date(midnightUtc).toISOString().slice(0, 10) !== dateIso)
    return null

  // Taken at 18:00, close to sunset.
  const { equationOfTimeMin, declination } = solarTerms(midnightUtc + 18 * 3_600_000)
  const cosHourAngle = Math.cos((90 - HORIZON_DEG) * RAD) / (Math.cos(latitude * RAD) * Math.cos(declination)) - Math.tan(latitude * RAD) * Math.tan(declination)
  if (!(Math.abs(cosHourAngle) <= 1))
    return null
  const hourAngleDeg = Math.acos(cosHourAngle) / RAD
  const sunset = new Date(midnightUtc + (720 - 4 * (longitude - hourAngleDeg) - equationOfTimeMin) * 60_000)

  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' })
    .formatToParts(sunset).map(part => [part.type, part.value]))
  return Number(parts.hour) + Number(parts.minute) / 60
}
