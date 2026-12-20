import { log } from '@stacksjs/logging'

/** Runs a read and answers `fallback` instead of throwing. */
export type QueryFallback = <T, F>(run: () => T, fallback: F) => Promise<Awaited<T> | F>

/**
 * A runner for reads that must not take a whole page down: one unmigrated or
 * unavailable table answers its fallback, and the failure is logged under
 * `scope` so it is still seen.
 *
 * @example
 * const safely = queryFallback('dashboard')
 * const fields = await safely(() => Field.where('farm_id', id).get(), [])
 */
export function queryFallback(scope: string): QueryFallback {
  return async function withFallback<T, F>(run: () => T, fallback: F): Promise<Awaited<T> | F> {
    try {
      return await run()
    }
    catch (error) {
      log.warn(`[${scope}] query fallback: ${error instanceof Error ? error.message : String(error)}`)
      return fallback
    }
  }
}

/** The UTC calendar day of a stored timestamp, as `YYYY-MM-DD`, or '' when there is none. */
export function isoDay(value: unknown): string {
  if (!value)
    return ''
  const date = new Date(String(value))
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10)
}
