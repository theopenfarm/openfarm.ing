import { expect, test } from 'bun:test'
import { openFirst } from '../../app/Support/open-first'

const rows = Array.from({ length: 12 }, (_, id) => ({ id, open: id >= 9 }))

test('an open row is never below the cut, and the rest says how many are left out', () => {
  expect(openFirst(rows, row => row.open, 5)).toEqual({ rows: [rows[9]!, rows[10]!, rows[11]!, rows[0]!, rows[1]!], hidden: 7 })
  expect(openFirst(rows, row => row.open, 2)).toEqual({ rows: [rows[9]!, rows[10]!, rows[11]!], hidden: 9 })
  expect(openFirst(rows, row => row.open, 50).hidden).toBe(0)
})
