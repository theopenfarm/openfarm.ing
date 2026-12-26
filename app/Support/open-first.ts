/**
 * What a list on a page shows: everything still open, then the newest of the
 * rest up to `limit`. Something waiting for an answer is never below the cut,
 * and `hidden` says how many finished ones were left out.
 */
export function openFirst<T>(rows: readonly T[], isOpen: (row: T) => boolean, limit: number): { rows: T[], hidden: number } {
  const open = rows.filter(isOpen)
  const rest = rows.filter(row => !isOpen(row))
  const shown = rest.slice(0, Math.max(0, limit - open.length))
  return { rows: [...open, ...shown], hidden: rest.length - shown.length }
}
