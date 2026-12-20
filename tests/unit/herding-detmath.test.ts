import { readFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import { describe, expect, it } from 'bun:test'
import * as dmath from '../../app/Support/herding/detmath'

/**
 * The herding simulation's maths, held to two standards.
 *
 * Correct: each function returns the correctly rounded result (hypot within
 * two ulps of it), checked against values computed to 80 digits (not against
 * Math, whose own results differ between macOS and Linux).
 *
 * Identical everywhere: the golden table pins exact bits. It was recorded on
 * macOS and CI checks it on Linux, which is the whole point of the module:
 * one changed bit grows into a different trajectory, so a scenario scored 100
 * on one platform and 98 on the other while Math came from the system libm.
 */

type Fn = 'sin' | 'cos' | 'tan' | 'acos' | 'atan2' | 'exp' | 'log' | 'log10' | 'hypot' | 'pow'

const view = new DataView(new ArrayBuffer(8))

function bitsOf(x: number): string {
  view.setFloat64(0, x)
  return view.getBigUint64(0).toString(16).padStart(16, '0')
}

function fromBits(hex: string): number {
  view.setBigUint64(0, BigInt(`0x${hex}`))
  return view.getFloat64(0)
}

/** The distance between two doubles in units in the last place. */
function ulps(a: number, b: number): number {
  const ordered = (x: number) => {
    view.setFloat64(0, x)
    const raw = view.getBigInt64(0)
    return raw < 0n ? -(raw & 0x7FFFFFFFFFFFFFFFn) : raw
  }
  const gap = ordered(a) - ordered(b)
  return Number(gap < 0n ? -gap : gap)
}

function call(fn: Fn, args: number[]): number {
  return (dmath[fn] as (...values: number[]) => number)(...args)
}

/** Correctly rounded results, from Python's decimal and fractions modules. */
const EXACT: [Fn, number[], string][] = [
  ['sin', [0.5], '3fdeaee8744b05f0'],
  ['cos', [0.5], '3fec1528065b7d50'],
  ['sin', [-2.75], 'bfd86d2239c183fb'],
  ['cos', [-2.75], 'bfed93e294faed14'],
  ['sin', [1309.2079162597656], '3fe7bf67ef0373ba'],
  ['cos', [1309.2079162597656], 'bfe572df7fe49395'],
  ['sin', [1e-09], '3e112e0be826d695'],
  ['cos', [1e-09], '3ff0000000000000'],
  ['sin', [100000.0], '3fa24daa9c527e96'],
  ['cos', [100000.0], 'bfeffac3841b3da7'],
  ['sin', [-877.7122497558594], '3fedea797ef02bcc'],
  ['cos', [-877.7122497558594], 'bfd6b80eb171b89b'],
  ['sin', [3.0], '3fc210386db6d55b'],
  ['cos', [3.0], 'bfefae04be85e5d2'],
  ['tan', [0.7], '3feaf406c2fc78ae'],
  ['tan', [-1.5], 'c02c33ed50b88777'],
  ['tan', [-839.5838737487793], 'bfef91f05d5dfa24'],
  ['tan', [798.6416816711426], '3fe9b9ff13a19fed'],
  ['tan', [1.5707963267948966], '434d02967c31cdb5'],
  ['atan2', [1.0, 1.0], '3fe921fb54442d18'],
  ['atan2', [-3.0, -4.0], 'c003fc176b7a8560'],
  ['atan2', [429.87632751464844, -122.96676635742188], '3ffd972c8c1c2c5b'],
  ['atan2', [1e-12, 5.0], '3d4c25c268497682'],
  ['atan2', [2.5, -0.001], '3ff9239ec2716790'],
  ['acos', [0.3], '3ff441f5ecbeef59'],
  ['acos', [-0.8922271728515625], '40056267d42ca54b'],
  ['acos', [0.999999], '3f572ba46065af16'],
  ['exp', [1.0], '4005bf0a8b145769'],
  ['exp', [-0.25], '3fe8ebef9eac820b'],
  ['exp', [526.638931035995], '6f6b76514c726d37'],
  ['exp', [-700.5], '00c4ff475c68ca02'],
  ['exp', [1e-10], '3ff000000006df38'],
  ['exp', [-708.3], '00119e98b83de7a3'],
  ['exp', [-710.7488913536072], '000185aad5612761'],
  ['exp', [-744.4], '0000000000000001'],
  ['log', [2.0], '3fe62e42fefa39ef'],
  ['log', [0.5687216225038981], 'bfe20f4585261801'],
  ['log', [1e+300], '4085963447f87fb5'],
  ['log', [1.3527071118354796], '3fd355bc2cb4e81f'],
  ['log', [5e-324], 'c0874385446d71c3'],
  ['log10', [2.0], '3fd34413509f79ff'],
  ['log10', [1.292778503894806], '3fbc8cd8493247c9'],
  ['log10', [3.7e-200], 'c068edd14a9e333f'],
  ['log10', [6.02e+23], '4037c793a2ba0759'],
  ['log10', [1000.0], '4008000000000000'],
  ['hypot', [3.1, 4.7], '40168566e3aa6849'],
  ['hypot', [-6332.933902740479, -7251.350283622742], '40c2cdbbdaef57ff'],
  ['hypot', [1.5, -2.5, 0.75], '4008154be2773526'],
  ['hypot', [1e-200, 3e-200], '16835d5244b69495'],
  ['hypot', [1e+300, 1e+300], '7e40e4d50f99b211'],
  ['pow', [1.4502380101906023, 233], '47bf072a2fa58498'],
  ['pow', [1.4502380101906023, 17], '408159c9ae834d3e'],
  ['pow', [-0.03130345231306996, -14], '444f3e52ad03f785'],
  ['pow', [10.0, 22], '4480f0cf064dd592'],
  ['pow', [10.0, -3], '3f50624dd2f1a9fc'],
  ['pow', [0.1, 2], '3f847ae147ae147c'],
  ['pow', [7.0, 17], '42ea727064cdd0e0'],
  ['pow', [1.0001, 10000], '4005bec34aabbfd3'],
  ['pow', [0.08807470011520539, 274], '03e829f62a78f472'],
  ['pow', [-2.0, 1023], 'ffe0000000000000'],
  ['pow', [0.8, 0.1], '3fef4b39a9528405'],
  ['pow', [10.0, 6.25], '413b226768f84f94'],
  ['pow', [2.2, 0.18], '3ff27096570f1f94'],
  ['pow', [0.12086516237529364, -3.433208465576172], '40961aa1e93b613a'],
  ['pow', [1.4017712374811457, -1459.2956931178835], '137f0e722e2aaf8d'],
  ['pow', [1.4917067592383093, 950.5906169704124], '6235f4a96b7b7c4c'],
]

/** The documented bounds, in ulps, from the module's header. */
const BOUND: Record<Fn, number> = { sin: 0, cos: 0, tan: 0, atan2: 0, exp: 0, log: 0, acos: 0, log10: 0, hypot: 2, pow: 0 }

/** Bit patterns this implementation produces, recorded on macOS arm64. */
const GOLDEN: [Fn, number[], string][] = [
  ['sin', [0.5], '3fdeaee8744b05f0'],
  ['sin', [-2.75], 'bfd86d2239c183fb'],
  ['sin', [1309.2079162597656], '3fe7bf67ef0373ba'],
  ['sin', [1e-9], '3e112e0be826d695'],
  ['sin', [100000], '3fa24daa9c527e96'],
  ['cos', [0.5], '3fec1528065b7d50'],
  ['cos', [3.141592653589793], 'bff0000000000000'],
  ['cos', [-877.7122497558594], 'bfd6b80eb171b89b'],
  ['cos', [100000], 'bfeffac3841b3da7'],
  ['tan', [0.7], '3feaf406c2fc78ae'],
  ['tan', [-1.5], 'c02c33ed50b88777'],
  ['tan', [-839.5838737487793], 'bfef91f05d5dfa24'],
  ['tan', [798.6416816711426], '3fe9b9ff13a19fed'],
  ['acos', [0.3], '3ff441f5ecbeef59'],
  ['acos', [-0.8922271728515625], '40056267d42ca54b'],
  ['acos', [0.999999], '3f572ba46065af16'],
  ['atan2', [1, 1], '3fe921fb54442d18'],
  ['atan2', [-3, -4], 'c003fc176b7a8560'],
  ['atan2', [429.87632751464844, -122.96676635742188], '3ffd972c8c1c2c5b'],
  ['atan2', [1e-12, 5], '3d4c25c268497682'],
  ['exp', [1], '4005bf0a8b145769'],
  ['exp', [-0.25], '3fe8ebef9eac820b'],
  ['exp', [526.6389310359955], '6f6b76514c727af3'],
  ['exp', [-700.5], '00c4ff475c68ca02'],
  ['log', [2], '3fe62e42fefa39ef'],
  ['log', [0.5687216225038981], 'bfe20f4585261801'],
  ['log', [1e+300], '4085963447f87fb5'],
  ['log', [1.3527071118354796], '3fd355bc2cb4e81f'],
  ['log10', [2], '3fd34413509f79ff'],
  ['log10', [1.2927785038948059], '3fbc8cd8493247c4'],
  ['log10', [3.7e-200], 'c068edd14a9e333f'],
  ['log10', [6.02e+23], '4037c793a2ba0759'],
  ['hypot', [3.1, 4.7], '40168566e3aa6849'],
  ['hypot', [-6332.9339027404785, -7251.350283622742], '40c2cdbbdaef57ff'],
  ['hypot', [1.5, -2.5, 0.75], '4008154be2773526'],
  ['hypot', [1e-200, 3e-200], '16835d5244b69495'],
  ['pow', [0.8, 0.1], '3fef4b39a9528405'],
  ['pow', [0.75, 0.05], '3fef8b0243c6fafe'],
  ['pow', [10, 6.25], '413b226768f84f94'],
  ['pow', [2.2, 0.18], '3ff27096570f1f94'],
  ['pow', [1.4502380101906023, 233], '47bf072a2fa58498'],
  ['pow', [0.12086516237529364, -3.433208465576172], '40961aa1e93b613a'],
  ['pow', [1.4917067592383093, 950.5906169704124], '6235f4a96b7b7c4c'],
]

describe('deterministic maths for the herding simulation', () => {
  it('returns the correctly rounded result, hypot within its documented bound', () => {
    for (const [fn, args, hex] of EXACT)
      expect({ fn, args, ulps: ulps(call(fn, args), fromBits(hex)) <= BOUND[fn] }).toEqual({ fn, args, ulps: true })
  })

  it('produces the same bits on every platform', () => {
    for (const [fn, args, hex] of GOLDEN)
      expect({ fn, args, bits: bitsOf(call(fn, args)) }).toEqual({ fn, args, bits: hex })
  })

  it('keeps Math\'s special cases', () => {
    const specials = [0, -0, 1, -1, 0.5, -0.5, 2, -2, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN]
    for (const x of specials) {
      if (!Number.isFinite(x) || x === 0) {
        for (const fn of ['sin', 'cos', 'tan', 'exp', 'log', 'log10'] as const)
          expect({ fn, x, value: dmath[fn](x) }).toEqual({ fn, x, value: Math[fn](x) })
      }
      for (const y of specials) {
        expect({ y, x, value: dmath.atan2(y, x) }).toEqual({ y, x, value: Math.atan2(y, x) })
        expect({ x, y, value: dmath.hypot(x, y) }).toEqual({ x, y, value: Math.hypot(x, y) })
        // Away from these operands Math.pow is not exact itself, so only the
        // cases the specification defines are compared.
        const defined = [x, y].some(v => v === 0 || !Number.isFinite(v)) || Math.abs(x) === 1
        if (defined)
          expect({ x, y, value: dmath.pow(x, y) }).toEqual({ x, y, value: Math.pow(x, y) })
      }
    }
    for (const x of [1, -1, 1.5, -1.5])
      expect(Object.is(dmath.acos(x), Math.acos(x))).toBe(true)
    expect(Object.is(dmath.sin(-0), -0)).toBe(true)
    expect(Object.is(dmath.tan(-0), -0)).toBe(true)
    expect(dmath.hypot(3, 4, 12)).toBe(13)
    expect(dmath.pow(10, 3)).toBe(1000)
    expect(dmath.pow(10, -3)).toBe(0.001)
  })

  it('tracks the platform\'s Math closely across sampled inputs', () => {
    // A loose cross-check on top of the exact table: it catches a wrong
    // coefficient or branch, which would be off by far more than a few ulps.
    let seed = 20261220
    const next = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed / 2147483648
    }
    const span = (lo: number, hi: number) => lo + (hi - lo) * next()
    const samples: [Fn, () => number[]][] = [
      ['sin', () => [span(-2000, 2000)]],
      ['cos', () => [span(-2000, 2000)]],
      ['tan', () => [span(-2000, 2000)]],
      ['acos', () => [span(-1, 1)]],
      ['atan2', () => [span(-500, 500), span(-500, 500)]],
      ['exp', () => [span(-700, 700)]],
      ['log', () => [Math.exp(span(-690, 690))]],
      ['log10', () => [Math.exp(span(-690, 690))]],
      ['hypot', () => [span(-1e4, 1e4), span(-1e4, 1e4)]],
      ['pow', () => [Math.exp(span(-7, 7)), span(-20, 20)]],
    ]
    for (const [fn, sample] of samples) {
      let worst = 0
      for (let i = 0; i < 4000; i++) {
        const args = sample()
        worst = Math.max(worst, ulps(call(fn, args), (Math[fn] as (...values: number[]) => number)(...args)))
      }
      expect({ fn, withinFour: worst <= 4 }).toEqual({ fn, withinFour: true })
    }
  })

  it('refuses an angle beyond the exact reduction rather than guessing', () => {
    expect(() => dmath.sin(2e6)).toThrow(RangeError)
    expect(() => dmath.cos(-2e6)).toThrow(RangeError)
    expect(dmath.sin(1.6e6)).toBeCloseTo(Math.sin(1.6e6), 12)
  })
})

describe('the herding simulation uses only deterministic maths', () => {
  it('calls no platform transcendental and no ** operator anywhere it imports', () => {
    const root = join(import.meta.dir, '../..')
    const entries = ['sim', 'playground', 'scenarios', 'welfare-report'].map(name => `app/Support/herding/${name}.ts`)
    const seen = new Set<string>()
    const offenders: string[] = []
    while (entries.length > 0) {
      const file = entries.pop()!
      if (seen.has(file))
        continue
      seen.add(file)
      const source = readFileSync(join(root, file), 'utf8')
      for (const match of source.matchAll(/from\s+'(\.[^']+)'/g)) {
        const target = normalize(join(dirname(file), match[1]!))
        // Data such as the translation catalogues holds no code to check.
        if (/\.json$/.test(target))
          continue
        entries.push(target.endsWith('.ts') ? target : `${target}.ts`)
      }
      if (file.endsWith('/detmath.ts'))
        continue
      const code = source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '')
        .replace(/'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '\'\'')
      for (const call of code.matchAll(/Math\.(sin|cos|tan|asin|acos|atan2?|sinh|cosh|tanh|asinh|acosh|atanh|exp|expm1|log|log1p|log2|log10|hypot|pow|cbrt)\b/g))
        offenders.push(`${file}: Math.${call[1]}`)
      if (/\*\*/.test(code))
        offenders.push(`${file}: **`)
    }
    expect(seen.size).toBeGreaterThan(10)
    expect(seen.has('app/Support/herding/detmath.ts')).toBe(true)
    expect(offenders).toEqual([])
  })
})
