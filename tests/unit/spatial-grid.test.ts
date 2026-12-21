import { expect, test } from 'bun:test'
import { SpatialGrid } from '../../app/Support/herding/geometry'

let seed = 7
function random(): number {
  seed = (seed * 1103515245 + 12345) % 2147483648
  return seed / 2147483648
}

const cellSize = 8
const points = Array.from({ length: 1000 }, () => ({ x: random() * 600, y: random() * 400 }))
const grid = new SpatialGrid(points, cellSize)
const cell = (v: number) => Math.floor(v / cellSize)

test('neighbour queries return exactly the points in the 3x3 cells', () => {
  for (let i = 0; i < 300; i++) {
    const query = { x: random() * 620 - 10, y: random() * 420 - 10 }
    const expected = points
      .map((p, index) => ({ p, index }))
      .filter(({ p }) => Math.abs(cell(p.x) - cell(query.x)) <= 1 && Math.abs(cell(p.y) - cell(query.y)) <= 1)
      .map(({ index }) => index)
    // Cells are visited in a fixed order, ascending within each cell.
    expect(grid.queryIndices(query).sort((a, b) => a - b)).toEqual(expected)
  }
})

test('cells spread across the table instead of piling into a few slots', () => {
  const { keys, mask, shift } = grid as unknown as { keys: Int32Array, mask: number, shift: number }
  let probes = 0
  let cells = 0
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!
    if (key === -1)
      continue
    cells++
    let slot = Math.imul(key, 0x9E3779B1) >>> shift
    while (keys[slot] !== key) {
      slot = (slot + 1) & mask
      probes++
    }
  }
  // At about a quarter full, linear probing averages well under one extra step per cell.
  expect(probes / cells).toBeLessThan(1)
})
