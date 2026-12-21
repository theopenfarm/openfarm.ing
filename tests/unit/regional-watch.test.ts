import { describe, expect, it } from 'bun:test'
import { advisoryPosition, PER_PUBLISHER_PER_CELL, publishRegionalAdvisory, queryRegionalAdvisories } from '../../app/Support/security/regional-watch'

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
})
