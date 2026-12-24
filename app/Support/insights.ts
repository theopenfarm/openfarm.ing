import { db } from '@stacksjs/database'
import { fieldScope, FLOWN, HAPPENED, RESOLVED_DETECTION_STATES } from './dashboard'
import { queryFallback } from './query-fallback'

/** What the charts of the console show: counts over the whole holding, never over one page of a list. */

const safely = queryFallback('insights')

export const SEVERITY_ORDER = ['high', 'medium', 'low'] as const
export type Severity = typeof SEVERITY_ORDER[number]

export interface OpenCount { fieldId: number, kind: string, severity: string, count: number }
export interface SeverityPart { severity: Severity, count: number, /** Of the whole bar, in percent. */ width: number }
export interface SeverityTally { total: number, parts: SeverityPart[] }

const inScope = (ids: number[] | null) => ids ? ` AND field_id IN (${ids.map(() => '?').join(', ')})` : ''

/** Findings nobody has dealt with yet, by field, kind and severity. */
export async function openCounts(farmId: number, allowedFieldIds?: number[] | null): Promise<OpenCount[]> {
  const ids = fieldScope(allowedFieldIds)
  if (ids?.length === 0)
    return []
  const rows = await safely(() => db.unsafe<Record<string, unknown>>(
    `SELECT field_id, kind, severity, COUNT(*) AS count FROM detections
      WHERE farm_id = ? AND status NOT IN (${RESOLVED_DETECTION_STATES.map(() => '?').join(', ')})${inScope(ids)}
      GROUP BY field_id, kind, severity`,
    [farmId, ...RESOLVED_DETECTION_STATES, ...(ids ?? [])],
  ), [] as Record<string, unknown>[])
  return rows.map(row => ({ fieldId: Number(row.field_id), kind: String(row.kind ?? ''), severity: String(row.severity ?? ''), count: Number(row.count) }))
}

/**
 * One bar of findings, worst first. `longest` is what a full-width bar stands
 * for, so bars under each other compare; without it the bar fills its row.
 */
export function severityTally(counts: readonly OpenCount[], longest?: number): SeverityTally {
  const total = counts.reduce((sum, row) => sum + row.count, 0)
  const whole = Math.max(longest ?? total, 1)
  const parts = SEVERITY_ORDER.map((severity) => {
    // A severity nobody named counts as low rather than dropping out of the total.
    const count = counts.filter(row => row.severity === severity || (severity === 'low' && !SEVERITY_ORDER.includes(row.severity as Severity))).reduce((sum, row) => sum + row.count, 0)
    return { severity, count, width: Number((count / whole * 100).toFixed(2)) }
  })
  return { total, parts: parts.filter(part => part.count > 0) }
}

/** The counts split by field or by kind, most findings first, on one scale. */
export function severityRows<K extends 'fieldId' | 'kind'>(counts: readonly OpenCount[], by: K): Array<SeverityTally & { key: OpenCount[K] }> {
  const groups = Map.groupBy(counts, row => row[by])
  const sizes = [...groups].map(([key, rows]) => ({ key, rows, size: rows.reduce((sum, row) => sum + row.count, 0) }))
  const longest = Math.max(1, ...sizes.map(group => group.size))
  return sizes.sort((a, b) => b.size - a.size || String(a.key).localeCompare(String(b.key))).map(group => ({ key: group.key, ...severityTally(group.rows, longest) }))
}

export interface FlightMonth { /** `2026-08` */ month: string, flights: number, hectares: number, /** Of the busiest month, in percent. */ height: number }

/** The flights of the last twelve months, a month without any included. */
export async function flightMonths(farmId: number, allowedFieldIds?: number[] | null, now = new Date()): Promise<FlightMonth[]> {
  const ids = fieldScope(allowedFieldIds)
  const months = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11 + i, 1)).toISOString().slice(0, 7))
  const rows = ids?.length === 0
    ? []
    : await safely(() => db.unsafe<Record<string, unknown>>(
        `SELECT strftime('%Y-%m', ${HAPPENED}) AS month, COUNT(*) AS flights, COALESCE(SUM(hectares_covered), 0) AS hectares
          FROM missions WHERE farm_id = ? AND ${FLOWN}${inScope(ids)} GROUP BY 1`,
        [farmId, ...(ids ?? [])],
      ), [] as Record<string, unknown>[])
  const found = new Map(rows.map(row => [String(row.month), row]))
  const busiest = Math.max(1, ...months.map(month => Number(found.get(month)?.flights ?? 0)))
  return months.map((month) => {
    const flights = Number(found.get(month)?.flights ?? 0)
    return { month, flights, hectares: Math.round(Number(found.get(month)?.hectares ?? 0) * 100) / 100, height: Number((flights / busiest * 100).toFixed(2)) }
  })
}
