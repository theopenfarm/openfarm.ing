/**
 * Somewhere the sun is near its highest right now. A drive is refused after
 * dark at its block, so a fixture that flies one by the real clock puts its
 * field here, and passes at any hour of the day.
 */
export function daylitPlace(now = new Date()): { latitude: number, longitude: number } {
  return { latitude: 10, longitude: Math.max(-179, Math.min(179, 180 - (now.getUTCHours() + now.getUTCMinutes() / 60) * 15)) }
}
