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

  const dayOfYear = (midnightUtc - Date.UTC(year, 0, 1)) / 86_400_000 + 1
  const daysInYear = (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86_400_000
  // The fractional year at 18:00, close to sunset.
  const g = (2 * Math.PI / daysInYear) * (dayOfYear - 1 + 6 / 24)
  const equationOfTimeMin = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g))
  const declination = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g)

  const rad = Math.PI / 180
  // 90.833 degrees: the sun's radius and refraction put its rim on the horizon.
  const cosHourAngle = Math.cos(90.833 * rad) / (Math.cos(latitude * rad) * Math.cos(declination)) - Math.tan(latitude * rad) * Math.tan(declination)
  if (!(Math.abs(cosHourAngle) <= 1))
    return null
  const hourAngleDeg = Math.acos(cosHourAngle) / rad
  const sunset = new Date(midnightUtc + (720 - 4 * (longitude - hourAngleDeg) - equationOfTimeMin) * 60_000)

  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' })
    .formatToParts(sunset).map(part => [part.type, part.value]))
  return Number(parts.hour) + Number(parts.minute) / 60
}
