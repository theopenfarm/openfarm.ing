import { describe, expect, it } from 'bun:test'
import { advisoryPosition, mayUseRegionalWatch, PER_PUBLISHER_PER_CELL, publishRegionalAdvisory, queryRegionalAdvisories, reportRegionalAdvisory, REPORTS_TO_HIDE, withdrawRegionalAdvisory } from '../../app/Support/security/regional-watch'

describe('regional watch', () => {
  it('places an advisory only near one of the holding\'s own mapped fields', () => {
    const fields = [{ latitude: 0, longitude: 0 }, { latitude: 52.1, longitude: 5.2 }]
    expect(advisoryPosition(fields)).toEqual({ latitude: 52.1, longitude: 5.2 })
    expect(advisoryPosition(fields, { latitude: 52.15, longitude: 5.25 })).toEqual({ latitude: 52.15, longitude: 5.25 })
    expect(advisoryPosition(fields, { latitude: 48.6, longitude: 12.2 })).toBeNull()
    expect(advisoryPosition([{ latitude: 0, longitude: 0 }])).toBeNull()
    expect(advisoryPosition([], { latitude: 52.1, longitude: 5.2 })).toBeNull()
  })

  it('keeps each holding to a few advisories per cell, so one cannot push out its neighbours', () => {
    const at = { latitude: -33.912, longitude: 18.421 }
    const base = Date.parse('2026-06-01T08:00:00Z')
    const neighbour = publishRegionalAdvisory({ farmId: 1, ...at, category: 'predator_sighting', severity: 'warning', summary: 'Jackal near the lambing pens.', now: new Date(base) })
    const flood = Array.from({ length: 40 }, (_, i) => publishRegionalAdvisory({ farmId: 2, ...at, category: 'rural_theft_pattern', severity: 'info', summary: `Advisory number ${i}`, now: new Date(base + (i + 1) * 1000) }))

    const { advisories } = queryRegionalAdvisories(at.latitude, at.longitude, new Date(base + 60_000))
    const ids = advisories.map(a => a.advisoryId)
    expect(ids).toContain(neighbour.advisoryId)
    expect(advisories.filter(a => a.category === 'rural_theft_pattern')).toHaveLength(PER_PUBLISHER_PER_CELL)
    expect(ids).toContain(flood.at(-1)!.advisoryId)
    expect(advisories.every(a => !('publisher' in a))).toBe(true)
  })

  it('lets a holding warn others once its address is confirmed and it is three days old', () => {
    const now = Date.parse('2026-06-10T12:00:00Z')
    const day = 86_400_000
    expect(mayUseRegionalWatch({ createdAtMs: now - 3 * day, emailConfirmed: true }, now)).toBe('ok')
    expect(mayUseRegionalWatch({ createdAtMs: now - 3 * day + 1, emailConfirmed: true }, now)).toBe('new')
    expect(mayUseRegionalWatch({ createdAtMs: null, emailConfirmed: true }, now)).toBe('new')
    expect(mayUseRegionalWatch({ createdAtMs: 0, emailConfirmed: false }, now)).toBe('email')
  })

  it('hides a warning from whoever reported it, and from everybody after three holdings did', () => {
    const at = { latitude: -34.412, longitude: 19.121 }
    const now = new Date('2026-06-02T08:00:00Z')
    const seenBy = (farmId?: number) => queryRegionalAdvisories(at.latitude, at.longitude, now, farmId).advisories
    const { advisoryId } = publishRegionalAdvisory({ farmId: 11, ...at, category: 'predator_sighting', severity: 'warning', summary: 'Wolves at the ridge.', now })

    expect(reportRegionalAdvisory(11, at, advisoryId, now)).toBe(false)
    expect(reportRegionalAdvisory(12, { latitude: 48.1, longitude: 11.5 }, advisoryId, now)).toBe(false)
    expect(reportRegionalAdvisory(12, at, 'no-such-advisory', now)).toBe(false)
    // The same holding twice is one report.
    expect([1, 2].map(() => reportRegionalAdvisory(12, at, advisoryId, now))).toEqual([true, true])
    expect(seenBy(12)).toHaveLength(0)
    expect(seenBy(13).map(a => a.own)).toEqual([false])
    expect(seenBy(11).map(a => a.own)).toEqual([true])
    expect(JSON.stringify(seenBy(13))).not.toContain('reports')
    for (let farmId = 13; farmId < 11 + REPORTS_TO_HIDE; farmId++)
      reportRegionalAdvisory(farmId, at, advisoryId, now)
    expect(seenBy()).toHaveLength(1)
    reportRegionalAdvisory(11 + REPORTS_TO_HIDE, at, advisoryId, now)
    expect(seenBy()).toHaveLength(0)
  })

  it('lets only the holding that published a warning take it back', () => {
    const at = { latitude: -35.412, longitude: 20.121 }
    const now = new Date('2026-06-03T08:00:00Z')
    const { advisoryId } = publishRegionalAdvisory({ farmId: 21, ...at, category: 'rural_theft_pattern', severity: 'info', summary: 'Diesel theft at night.', now })
    expect(withdrawRegionalAdvisory(22, advisoryId, now)).toBe(false)
    expect(queryRegionalAdvisories(at.latitude, at.longitude, now).advisories).toHaveLength(1)
    expect(withdrawRegionalAdvisory(21, advisoryId, now)).toBe(true)
    expect(queryRegionalAdvisories(at.latitude, at.longitude, now).advisories).toHaveLength(0)
  })
})
