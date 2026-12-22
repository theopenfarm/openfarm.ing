/**
 * Milliseconds for a stored timestamp. Rows written by the column default
 * hold SQLite's `2026-12-20 14:52:10` (UTC, no zone) and rows written by the
 * ORM may hold ISO 8601 with a zone, so both are read here.
 */
export function parseStoredTimestamp(value: string | null | undefined): number | null {
  const text = String(value ?? '').trim()
  if (!text)
    return null
  const iso = text.replace(' ', 'T')
  const ms = Date.parse(/(?:Z|[+-]\d\d:?\d\d)$/i.test(iso) ? iso : `${iso}Z`)
  return Number.isFinite(ms) ? ms : null
}
