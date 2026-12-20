import { expect, it, spyOn } from 'bun:test'
import { log } from '@stacksjs/logging'
import { isoDay, queryFallback } from '../../app/Support/query-fallback'

it('answers the read, or its fallback with the failure logged under the scope', async () => {
  const safely = queryFallback('dashboard')
  expect(await safely(async () => [1, 2], [])).toEqual([1, 2])
  expect(await safely(() => 'sync', 'fallback')).toBe('sync')

  const warn = spyOn(log, 'warn').mockImplementation(async () => {})
  try {
    expect(await safely(async () => { throw new Error('no such table: fields') }, [])).toEqual([])
    expect(warn).toHaveBeenCalledWith('[dashboard] query fallback: no such table: fields')
  }
  finally { warn.mockRestore() }
})

it('reads the UTC day of a stored timestamp', () => {
  expect(isoDay('2026-06-01T23:30:00Z')).toBe('2026-06-01')
  expect(isoDay('2026-06-01T23:30:00-02:00')).toBe('2026-06-02')
  expect(isoDay(null)).toBe('')
  expect(isoDay('')).toBe('')
  expect(isoDay('not a date')).toBe('')
})
