import { describe, expect, test } from 'bun:test'
import { readSeason, seasonMargin } from '../../app/Support/agronomy/field-seasons'

const now = new Date('2026-12-22T12:00:00Z')
const read = (body: Record<string, unknown>) => readSeason(key => body[key], now)

describe('reading a season', () => {
  test('an empty figure is not entered, and zero is zero', () => {
    expect(read({ year: '2026', crop: '  Winter   wheat ', yield_t_ha: '7.8', price_eur_t: '', other_eur_ha: '0' })).toEqual({
      year: 2026, crop: 'Winter wheat', yield_t_ha: 7.8, price_eur_t: null, seed_eur_ha: null, fertiliser_eur_ha: null, protection_eur_ha: null, machinery_eur_ha: null, other_eur_ha: 0,
    })
  })

  test('refuses years, crops and figures that cannot be right', () => {
    expect(read({ year: 2027, crop: 'Barley' })?.year).toBe(2027)
    for (const wrong of [{ year: 2028 }, { year: 1949 }, { year: 2026.5 }, { year: '' }, { crop: ' ' }, { crop: 'x'.repeat(81) }, { yield_t_ha: -1 }, { yield_t_ha: 201 }, { seed_eur_ha: 'abc' }, { seed_eur_ha: 'Infinity' }])
      expect({ wrong, read: read({ year: 2026, crop: 'Barley', ...wrong }) }).toEqual({ wrong, read: null })
  })
})

test('a margin needs every figure but the other costs', () => {
  const season = { yield_t_ha: 8, price_eur_t: 200, seed_eur_ha: 90, fertiliser_eur_ha: 260, protection_eur_ha: 150, machinery_eur_ha: 300, other_eur_ha: null }
  expect(seasonMargin(season)).toEqual({ incomeEurHa: 1600, costsEurHa: 800, marginEurHa: 800, missing: [] })
  expect(seasonMargin({ ...season, other_eur_ha: 900 }).marginEurHa).toBe(-100)
  expect(seasonMargin({ ...season, seed_eur_ha: null })).toEqual({ incomeEurHa: 1600, costsEurHa: null, marginEurHa: null, missing: ['seed_eur_ha'] })
  expect(seasonMargin({ ...season, price_eur_t: null })).toEqual({ incomeEurHa: null, costsEurHa: 800, marginEurHa: null, missing: ['price_eur_t'] })
})
