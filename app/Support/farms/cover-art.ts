import type { FarmProfileRecord } from './profiles'

/**
 * A drawn landscape for a farm that has no cover photo yet.
 *
 * Every farm gets its own: the fields, the light and what stands in them come
 * from its address on the site and from what it grows. Always the same for the
 * same farm, so no clock and no chance (`Math.random`) in here.
 */

export type Scene = 'arable' | 'orchard' | 'pasture' | 'garden'

const WORDS: Record<Exclude<Scene, 'arable'>, RegExp> = {
  orchard: /apple|apfel|äpfel|appel|pear|birne|peer|peren|cherr|kirsch|kers|plum|zwetsch|pflaum|pruim|fruit|obst|wine|wein|wijn|nut|nuss|noten|juice|saft|sap/i,
  pasture: /beef|rind|rund|lamb|lamm|lam|milk|milch|melk|cheese|käse|kaas|butter|yog|joghurt|egg|eier|eieren|hen|huhn|kip|wool|wolle|wol|hay|heu|hooi|pork|schwein|varken|meat|fleisch|vlees|goat|ziege|geit/i,
  garden: /vegetable|gemüse|groent|potato|kartoffel|aardappel|carrot|möhre|karotte|wortel|salad|salat|sla|herb|kräuter|kruiden|tomat|asparagus|spargel|asperge|pumpkin|kürbis|pompoen|flower|blume|bloem/i,
}

export function sceneOf(farm: Pick<FarmProfileRecord, 'products' | 'practices' | 'name' | 'tagline'>): Scene {
  const words = [farm.name, farm.tagline, ...farm.products].join(' ')
  const scored = (Object.keys(WORDS) as (keyof typeof WORDS)[])
    .map(scene => ({ scene, hits: (words.match(new RegExp(WORDS[scene].source, 'gi')) ?? []).length + (scene === 'pasture' && farm.practices.includes('pasture') ? 1 : 0) }))
    .sort((a, b) => b.hits - a.hits)
  return scored[0]!.hits > 0 ? scored[0]!.scene : 'arable'
}

/** A row of numbers from 0 to 1 that is the same for the same text (FNV-1a into mulberry32). */
function numbersFrom(text: string): () => number {
  let state = 2166136261
  for (const char of text)
    state = Math.imul(state ^ char.codePointAt(0)!, 16777619)
  return () => {
    state = (state + 0x6D2B79F5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface Light { sky: [string, string], sun: string, far: string, middle: string }
const LIGHTS: readonly Light[] = [
  { sky: ['#f6dcc0', '#fbf1e1'], sun: '#f2a65e', far: '#b9c7ac', middle: '#94ab83' },
  { sky: ['#cfe2e4', '#f1f5ea'], sun: '#fbe3ab', far: '#adc2ad', middle: '#86a279' },
  { sky: ['#f3cfae', '#fae8d2'], sun: '#e0703a', far: '#b3b79a', middle: '#8f9d72' },
  { sky: ['#d9e4d2', '#f7f6ea'], sun: '#f6d27c', far: '#b3c6a6', middle: '#8aa57a' },
]
const FIELDS: Record<Scene, readonly string[]> = {
  arable: ['#d9b36a', '#c89b4c', '#7f9a56', '#a8813f', '#93ab62'],
  orchard: ['#7f9f58', '#6c8d4a', '#91ad66', '#5f8045', '#a3b86f'],
  pasture: ['#86a85c', '#74994e', '#9ab86d', '#688b48', '#a9c07a'],
  garden: ['#6f9150', '#8a6a48', '#86a65f', '#75583b', '#5f8246'],
}

const WIDTH = 960
const HEIGHT = 540
const r = (value: number): number => Math.round(value * 10) / 10

/** A soft ridge from edge to edge, filled down to the ground. */
function ridge(next: () => number, base: number, swing: number, fill: string): string {
  const points = Array.from({ length: 5 }, (_, i) => [i * WIDTH / 4, base + (next() - 0.5) * swing] as const)
  let d = `M0 ${r(points[0]![1])}`
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1]!
    const [x1, y1] = points[i]!
    const bend = (x1 - x0) / 2
    d += `C${r(x0 + bend)} ${r(y0)} ${r(x1 - bend)} ${r(y1)} ${r(x1)} ${r(y1)}`
  }
  return `<path d="${d}V${HEIGHT}H0Z" fill="${fill}"/>`
}

const tree = (x: number, y: number, size: number, fill: string, fruit = ''): string =>
  `<g transform="translate(${r(x)} ${r(y)}) scale(${r(size)})"><ellipse cy="1" rx="13" ry="2.6" fill="#2d3a22" opacity=".22"/><path d="M-1.6 0L-1 -15H1L1.6 0Z" fill="#6b4f34"/><circle cy="-22" r="11" fill="${fill}"/><circle cx="-7" cy="-17" r="7" fill="${fill}"/><circle cx="7" cy="-17" r="7.4" fill="${fill}"/><circle cx="-3" cy="-25" r="5" fill="#ffffff" opacity=".13"/>${fruit ? `<g fill="${fruit}"><circle cx="-6" cy="-18" r="1.7"/><circle cx="3" cy="-24" r="1.7"/><circle cx="7" cy="-16" r="1.7"/><circle cx="-1" cy="-15" r="1.7"/></g>` : ''}</g>`

const cow = (x: number, y: number, size: number, coat: string, turned: boolean): string =>
  `<g transform="translate(${r(x)} ${r(y)}) scale(${turned ? -r(size) : r(size)} ${r(size)})"><ellipse cy="1" rx="13" ry="2" fill="#2d3a22" opacity=".25"/><path d="M-10 0V-8M-7 0V-8M6 0V-8M9 0V-8" stroke="#3a2c20" stroke-width="2"/><rect x="-12" y="-16" width="23" height="10" rx="4.5" fill="${coat}"/><path d="M9 -15L13 -20L18 -18L18 -13L12 -10Z" fill="${coat}"/><path d="M-6 -16C-2 -16 0 -12 -4 -10S-10 -13 -6 -16Z" fill="#ffffff" opacity=".7"/></g>`

const barn = (x: number, y: number, size: number): string =>
  `<g transform="translate(${r(x)} ${r(y)}) scale(${r(size)})"><ellipse cx="4" cy="1" rx="50" ry="4" fill="#2d3a22" opacity=".2"/><rect x="-34" y="-26" width="68" height="26" fill="#a84011"/><path d="M-40 -25L-22 -46H22L40 -25Z" fill="#6f4a36"/><rect x="-9" y="-18" width="18" height="18" fill="#f6ecdd"/><path d="M-9 -18L9 0M9 -18L-9 0" stroke="#a84011" stroke-width="1.6"/><rect x="-28" y="-18" width="9" height="8" fill="#f6ecdd"/><rect x="19" y="-18" width="9" height="8" fill="#f6ecdd"/><rect x="42" y="-44" width="13" height="44" rx="1.5" fill="#d9dccf"/><path d="M42 -43A6.5 7 0 0 1 55 -43Z" fill="#aab3a0"/></g>`

/** The landscape as an SVG document, 16 to 9. */
export function coverArt(farm: Pick<FarmProfileRecord, 'slug' | 'products' | 'practices' | 'name' | 'tagline'>): string {
  const next = numbersFrom(farm.slug)
  const scene = sceneOf(farm)
  const light = LIGHTS[Math.floor(next() * LIGHTS.length)]!
  const fields = FIELDS[scene]
  const horizon = 232 + next() * 34
  const vanish = WIDTH * (0.25 + next() * 0.5)
  const shift = Math.floor(next() * fields.length)

  // Strips of land that meet far behind the horizon, as fields do from a hill.
  const edges = Array.from({ length: 7 }, (_, i) => -420 + i * 300 + (next() - 0.5) * 90)
  const at = (edge: number, y: number): number => vanish + (edge - vanish) * ((y - horizon + 70) / (HEIGHT - horizon + 70))
  const strips = edges.slice(1).map((edge, i) => {
    const from = edges[i]!
    const fill = fields[(i + shift) % fields.length]!
    const rows = Array.from({ length: 9 }, (_, n) => from + (edge - from) * (n + 1) / 10)
      .map(row => `M${r(at(row, horizon + 26))} ${r(horizon + 26)}L${r(at(row, HEIGHT))} ${HEIGHT}`).join('')
    const lined = scene === 'pasture' ? i % 3 === 0 : i % 2 === 0 || scene === 'garden'
    return `<path d="M${r(at(from, horizon))} ${r(horizon)}L${r(at(edge, horizon))} ${r(horizon)}L${r(at(edge, HEIGHT))} ${HEIGHT}L${r(at(from, HEIGHT))} ${HEIGHT}Z" fill="${fill}"/>${lined ? `<path d="${rows}" stroke="#2d3a22" stroke-opacity=".13" stroke-width="${scene === 'garden' ? 6 : 3}" fill="none"/>` : ''}`
  }).join('')

  const standing: { y: number, svg: string }[] = []
  const scale = (y: number): number => 0.5 + (y - horizon) / (HEIGHT - horizon) * 2.1
  const crowns = ['#567a3f', '#4a6b3f', '#6b8c4a']
  const fruit = next() > 0.5 ? '#d1462f' : '#e7b33c'
  if (scene === 'orchard') {
    for (let line = 0; line < 4; line++) {
      const y = horizon + 34 + line * line * 15 + line * 26
      for (let i = 0; i < 9 - line; i++) {
        const x = (i + 0.3 + next() * 0.3) * WIDTH / (8.4 - line)
        standing.push({ y, svg: tree(x, y + next() * 5, scale(y) * 0.92, crowns[(i + line) % 3]!, line > 0 ? fruit : '') })
      }
    }
  }
  else {
    // A hedge along the horizon, and a few trees nearer by.
    for (let i = 0; i < 12; i++)
      standing.push({ y: horizon, svg: tree(next() * WIDTH, horizon + 7 + next() * 4, 0.5 + next() * 0.35, crowns[i % 3]!) })
    for (let i = 0; i < 2; i++) {
      const y = horizon + 60 + next() * 90
      standing.push({ y, svg: tree(next() > 0.5 ? 40 + next() * 150 : WIDTH - 40 - next() * 150, y, scale(y), crowns[i]!) })
    }
  }
  if (scene === 'pasture') {
    const coats = ['#6d4430', '#3b2d25', '#c08a56']
    for (let i = 0; i < 6; i++) {
      const y = horizon + 48 + next() * 190
      standing.push({ y, svg: cow(90 + next() * (WIDTH - 180), y, scale(y) * 0.95, coats[i % 3]!, next() > 0.5) })
    }
  }
  if (scene !== 'orchard' || next() > 0.4) {
    const y = horizon + 24 + next() * 16
    standing.push({ y, svg: barn(170 + next() * (WIDTH - 340), y, 0.95 + next() * 0.35) })
  }
  standing.sort((a, b) => a.y - b.y)

  const sun = { x: 120 + next() * (WIDTH - 240), y: 78 + next() * 66, size: 30 + next() * 14 }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" width="${WIDTH}" height="${HEIGHT}" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${light.sky[0]}"/><stop offset="1" stop-color="${light.sky[1]}"/></linearGradient></defs><rect width="${WIDTH}" height="${r(horizon + 30)}" fill="url(#s)"/><circle cx="${r(sun.x)}" cy="${r(sun.y)}" r="${r(sun.size * 1.9)}" fill="${light.sun}" opacity=".18"/><circle cx="${r(sun.x)}" cy="${r(sun.y)}" r="${r(sun.size)}" fill="${light.sun}" opacity=".85"/>${ridge(next, horizon - 46, 70, light.far)}${ridge(next, horizon - 14, 44, light.middle)}${strips}${standing.map(item => item.svg).join('')}</svg>`
}
