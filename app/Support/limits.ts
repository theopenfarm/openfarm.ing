/**
 * Comparing a calculated figure with a legal or safety limit.
 *
 * The figure is compared as calculated and rounded only for display: 40.04 is
 * over a limit of 40 even though it prints as 40.0. The tolerance covers
 * floating-point noise alone (3 * 1.6 is 4.800000000000001), never a real
 * difference.
 */
function noise(a: number, b: number): number {
  return 1e-9 * Math.max(1, Math.abs(a), Math.abs(b))
}

/** False when either figure is not a number, so check inputs before asking. */
export function isAbove(value: number, limit: number): boolean {
  return value - limit > noise(value, limit)
}

export function isBelow(value: number, limit: number): boolean {
  return limit - value > noise(value, limit)
}

/** Exact on every machine: the herding simulation, which has to replay to the bit, rounds with these too. */
function powerOfTen(digits: number): number {
  return Number(`1e${digits}`)
}

/** For a figure that must stay under a limit: shown rounded up, so the display never looks better than the verdict. */
export function roundUp(value: number, digits: number): number {
  const scale = powerOfTen(digits)
  return Math.ceil(value * scale - noise(value * scale, 0)) / scale
}

/** For a figure that must reach a limit: shown rounded down. */
export function roundDown(value: number, digits: number): number {
  const scale = powerOfTen(digits)
  return Math.floor(value * scale + noise(value * scale, 0)) / scale
}
