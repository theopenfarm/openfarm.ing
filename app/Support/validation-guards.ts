/**
 * Shared fail-closed numeric, enum, date, and bounded-array validation guards
 * for Open Farming agronomy, herding, fleet, and security actions/engines.
 */

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

export function coerceFiniteNumber(
  raw: unknown,
  fallback: number,
  bounds?: { min?: number, max?: number },
): number {
  if (raw === undefined || raw === null || raw === '')
    return fallback
  const n = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(n))
    return Number.NaN
  let out = n
  if (bounds?.min !== undefined && out < bounds.min)
    out = bounds.min
  if (bounds?.max !== undefined && out > bounds.max)
    out = bounds.max
  return out
}

export function parseStrictFiniteNumber(
  raw: unknown,
  bounds?: { min?: number, max?: number },
): number | null {
  if (raw === undefined || raw === null || raw === '')
    return null
  const n = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(n))
    return null
  if (bounds?.min !== undefined && n < bounds.min)
    return null
  if (bounds?.max !== undefined && n > bounds.max)
    return null
  return n
}

export function parseEnumValue<T extends string>(
  raw: unknown,
  allowed: readonly T[],
  fallback?: T,
): T | null {
  if (raw === undefined || raw === null || raw === '')
    return fallback ?? null
  const str = String(raw).trim()
  if ((allowed as readonly string[]).includes(str))
    return str as T
  return null
}

export function clampArray<T>(raw: unknown, maxLength: number): T[] {
  if (!Array.isArray(raw))
    return []
  return raw.slice(0, Math.max(0, maxLength)) as T[]
}

export function isValidIsoTimestamp(raw: unknown): boolean {
  if (typeof raw !== 'string' || raw.trim().length < 8)
    return false
  return Number.isFinite(Date.parse(raw))
}
