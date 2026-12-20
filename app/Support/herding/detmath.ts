/**
 * Platform-independent elementary functions for the herding simulation.
 *
 * Bun's JavaScriptCore takes Math.sin, cos, tan, acos, atan2, exp, log, log10,
 * hypot and pow from the operating system's maths library, and glibc and
 * macOS round some results differently in the last bit. The simulation is
 * chaotic enough that one bit grows into a different trajectory, so the same
 * scenario scored differently on Linux and macOS.
 *
 * Everything here is built only from operations IEEE 754 defines exactly
 * (+, -, *, /, Math.sqrt, Math.floor, Math.round, Math.abs) and from reading or
 * writing a double's bits, so every platform computes the same result. The
 * algorithms and coefficients are those of fdlibm (Sun Microsystems, 1993),
 * the reference libm also behind V8 and Java's StrictMath. Measured against
 * 70- and 80-digit references: sin, cos, tan, atan, atan2, exp and log within
 * one unit in the last place, acos, log10 and hypot within two, pow within one
 * while |exponent * ln(base)| <= 100 and two up to the overflow limit, and
 * integer powers correctly rounded in every sampled case. (macOS's own tan is three
 * ulps out near -839.58, and Bun's Math.pow multiplies integer powers out and
 * drifts by a hundred ulps at x^233, so neither platform is the reference.)
 */

const view = new DataView(new ArrayBuffer(8))

function highWord(x: number): number {
  view.setFloat64(0, x)
  return view.getUint32(0)
}

/** 2^k for an integer k in [-1022, 1023], built exactly from its bits. */
function twoPow(k: number): number {
  view.setUint32(0, ((k + 1023) << 20) >>> 0)
  view.setUint32(4, 0)
  return view.getFloat64(0)
}

/** x * 2^k for any integer k, without double rounding of normal results. */
function scale(x: number, k: number): number {
  let result = x
  let n = k
  while (n > 1023) {
    result *= twoPow(1023)
    n -= 1023
  }
  while (n < -1022) {
    // Two steps through 2^-1022 keep a subnormal result to one rounding.
    result *= twoPow(-1022)
    n += 1022
    if (n >= -1022) {
      result *= twoPow(n)
      return result
    }
  }
  return result * twoPow(n)
}

// Argument reduction by pi/2 (fdlibm __ieee754_rem_pio2, medium range).
const INV_PIO2 = 6.36619772367581382433e-01
const PIO2_1 = 1.57079632673412561417e+00
const PIO2_1T = 6.07710050650619224932e-11
const PIO2_2 = 6.07710050630396597660e-11
const PIO2_2T = 2.02226624879595063154e-21
const PIO2_3 = 2.02226624871116645580e-21
const PIO2_3T = 8.47842766036889956997e-32

/** The largest |x| the medium-range reduction below keeps exact (2^20 * pi/2). */
const REDUCIBLE = 1.6470993291652855e6

function exponentOf(x: number): number {
  return (highWord(x) >>> 20) & 0x7FF
}

/**
 * [quadrant, head, tail] with x = quadrant * pi/2 + head + tail: fdlibm's
 * medium-range reduction (e_rem_pio2.c), which subtracts pi/2 in 33-bit
 * pieces and takes a further piece only when the last step cancelled enough
 * bits to need it.
 */
function reducePio2(x: number): [number, number, number] {
  if (Math.abs(x) <= 7.85398163397448278999e-01)
    return [0, x, 0]
  if (Math.abs(x) > REDUCIBLE)
    throw new RangeError(`detmath: angle ${x} is outside the reducible range of +-${REDUCIBLE}`)
  const n = Math.round(x * INV_PIO2)
  const j = exponentOf(x)
  // Exact: PIO2_1 has 33 significant bits, |n| < 2^21 and x is within pi/4 of n * pi/2.
  let r = x - n * PIO2_1
  let w = n * PIO2_1T
  let head = r - w
  if (j - exponentOf(head) > 16) {
    let t = r
    w = n * PIO2_2
    r = t - w
    w = n * PIO2_2T - ((t - r) - w)
    head = r - w
    if (j - exponentOf(head) > 49) {
      t = r
      w = n * PIO2_3
      r = t - w
      w = n * PIO2_3T - ((t - r) - w)
      head = r - w
    }
  }
  const tail = (r - head) - w
  return [n, head, tail]
}

const S1 = -1.66666666666666324348e-01
const S2 = 8.33333333332248946124e-03
const S3 = -1.98412698298579493134e-04
const S4 = 2.75573137070700676789e-06
const S5 = -2.50507602534068634195e-08
const S6 = 1.58969099521155010221e-10

function kernelSin(x: number, y: number): number {
  const z = x * x
  const v = z * x
  const r = S2 + z * (S3 + z * (S4 + z * (S5 + z * S6)))
  return x - ((z * (0.5 * y - v * r) - y) - v * S1)
}

const C1 = 4.16666666666666019037e-02
const C2 = -1.38888888888741095749e-03
const C3 = 2.48015872894767294178e-05
const C4 = -2.75573143513906633035e-07
const C5 = 2.08757232129817482790e-09
const C6 = -1.13596475577881948265e-11

function kernelCos(x: number, y: number): number {
  const z = x * x
  const r = z * (C1 + z * (C2 + z * (C3 + z * (C4 + z * (C5 + z * C6)))))
  const hz = 0.5 * z
  const w = 1 - hz
  return w + (((1 - w) - hz) + (z * r - x * y))
}

export function sin(x: number): number {
  if (!Number.isFinite(x))
    return Number.NaN
  if (x === 0)
    return x
  const [n, a, b] = reducePio2(x)
  switch (((n % 4) + 4) % 4) {
    case 0: return kernelSin(a, b)
    case 1: return kernelCos(a, b)
    case 2: return -kernelSin(a, b)
    default: return -kernelCos(a, b)
  }
}

export function cos(x: number): number {
  if (!Number.isFinite(x))
    return Number.NaN
  const [n, a, b] = reducePio2(x)
  switch (((n % 4) + 4) % 4) {
    case 0: return kernelCos(a, b)
    case 1: return -kernelSin(a, b)
    case 2: return -kernelCos(a, b)
    default: return kernelSin(a, b)
  }
}

/** x with its low 32 bits cleared, exactly. */
function clearLow(x: number): number {
  view.setFloat64(0, x)
  view.setUint32(4, 0)
  return view.getFloat64(0)
}

// fdlibm k_tan.c
const T = [
  3.33333333333334091986e-01,
  1.33333333333201242699e-01,
  5.39682539762260521377e-02,
  2.18694882948595424599e-02,
  8.86323982359930005737e-03,
  3.59207910759131235356e-03,
  1.45620945432529025516e-03,
  5.88041240820264096874e-04,
  2.46463134818469906812e-04,
  7.81794442939557092300e-05,
  7.14072491382608190305e-05,
  -1.85586374855275456654e-05,
  2.59073051863633712884e-05,
] as const
const PIO4_HI = 7.85398163397448278999e-01
const PIO4_LO = 3.06161699786838301793e-17

/** tan(x + y) when odd is false, -1/tan(x + y) when it is true, for |x + y| <= pi/4. */
function kernelTan(xIn: number, yIn: number, odd: boolean): number {
  let x = xIn
  let y = yIn
  const negative = x < 0
  const big = Math.abs(x) >= 0.6744
  if (big) {
    if (negative) {
      x = -x
      y = -y
    }
    x = (PIO4_HI - x) + (PIO4_LO - y)
    y = 0
  }
  let z = x * x
  let w = z * z
  let r = T[1] + w * (T[3] + w * (T[5] + w * (T[7] + w * (T[9] + w * T[11]))))
  let v = z * (T[2] + w * (T[4] + w * (T[6] + w * (T[8] + w * (T[10] + w * T[12])))))
  const s = z * x
  r = y + z * (s * (r + v) + y)
  r += T[0] * s
  w = x + r
  if (big) {
    v = odd ? -1 : 1
    return (negative ? -1 : 1) * (v - 2 * (x - (w * w / (w + v) - r)))
  }
  if (!odd)
    return w
  // -1 / (x + r), with the quotient's error compensated.
  z = clearLow(w)
  v = r - (z - x)
  const a = -1 / w
  const t = clearLow(a)
  return t + a * ((1 + t * z) + t * v)
}

export function tan(x: number): number {
  if (!Number.isFinite(x))
    return Number.NaN
  if (x === 0)
    return x
  const [n, a, b] = reducePio2(x)
  return kernelTan(a, b, n % 2 !== 0)
}

// fdlibm s_atan.c
const ATAN_HI = [4.63647609000806093515e-01, 7.85398163397448278999e-01, 9.82793723247329054082e-01, 1.57079632679489655800e+00]
const ATAN_LO = [2.26987774529616870924e-17, 3.06161699786838301793e-17, 1.39033110312309984516e-17, 6.12323399573676603587e-17]
const AT = [
  3.33333333333329318027e-01,
  -1.99999999998764832476e-01,
  1.42857142725034663711e-01,
  -1.11111104054623557880e-01,
  9.09088713343650656196e-02,
  -7.69187620504482999495e-02,
  6.66107313738753120669e-02,
  -5.83357013379057348645e-02,
  4.97687799461593236017e-02,
  -3.65315727442169155270e-02,
  1.62858201153657823623e-02,
] as const

export function atan(x: number): number {
  if (Number.isNaN(x))
    return Number.NaN
  const negative = x < 0 || Object.is(x, -0)
  let ax = Math.abs(x)
  if (ax >= 7.378697629483821e19)
    return negative ? -(ATAN_HI[3]! + ATAN_LO[3]!) : ATAN_HI[3]! + ATAN_LO[3]!
  let id: number
  if (ax < 0.4375) {
    if (ax < 7.450580596923828e-9)
      return x
    id = -1
  }
  else if (ax < 1.1875) {
    if (ax < 0.6875) {
      id = 0
      ax = (2 * ax - 1) / (2 + ax)
    }
    else {
      id = 1
      ax = (ax - 1) / (ax + 1)
    }
  }
  else if (ax < 2.4375) {
    id = 2
    ax = (ax - 1.5) / (1 + 1.5 * ax)
  }
  else {
    id = 3
    ax = -1 / ax
  }
  const z = ax * ax
  const w = z * z
  const s1 = z * (AT[0] + w * (AT[2] + w * (AT[4] + w * (AT[6] + w * (AT[8] + w * AT[10])))))
  const s2 = w * (AT[1] + w * (AT[3] + w * (AT[5] + w * (AT[7] + w * AT[9]))))
  if (id < 0) {
    const r = ax - ax * (s1 + s2)
    return negative ? -r : r
  }
  const r = ATAN_HI[id]! - ((ax * (s1 + s2) - ATAN_LO[id]!) - ax)
  return negative ? -r : r
}

const PI = 3.1415926535897931160e+00
const PI_LO = 1.2246467991473531772e-16
const PI_O_2 = 1.5707963267948965580e+00
const PI_O_4 = 7.8539816339744827900e-01

/** atan2 with the special cases ECMAScript and C99 give it. */
export function atan2(y: number, x: number): number {
  if (Number.isNaN(x) || Number.isNaN(y))
    return Number.NaN
  const yNegative = y < 0 || Object.is(y, -0)
  const signed = (v: number) => (yNegative ? -v : v)
  const xNegative = x < 0 || Object.is(x, -0)
  if (y === 0)
    return xNegative ? signed(PI) : y
  if (x === 0)
    return signed(PI_O_2)
  if (!Number.isFinite(x)) {
    if (!Number.isFinite(y))
      return signed(xNegative ? 3 * PI_O_4 : PI_O_4)
    return xNegative ? signed(PI) : signed(0)
  }
  if (!Number.isFinite(y))
    return signed(PI_O_2)
  const z = atan(Math.abs(y / x))
  if (!xNegative)
    return signed(z)
  return signed(PI - (z - PI_LO))
}

export function acos(x: number): number {
  if (Number.isNaN(x) || x > 1 || x < -1)
    return Number.NaN
  if (x === 1)
    return 0
  if (x === -1)
    return PI
  return atan2(Math.sqrt((1 - x) * (1 + x)), x)
}

// fdlibm e_exp.c
const LN2_HI = 6.93147180369123816490e-01
const LN2_LO = 1.90821492927058770002e-10
const INV_LN2 = 1.44269504088896338700e+00
const P1 = 1.66666666666666019037e-01
const P2 = -2.77777777770155933842e-03
const P3 = 6.61375632143793436117e-05
const P4 = -1.65339022054652515390e-06
const P5 = 4.13813679705723846039e-08

export function exp(x: number): number {
  if (Number.isNaN(x))
    return Number.NaN
  if (x > 7.09782712893383973096e+02)
    return Number.POSITIVE_INFINITY
  if (x < -7.45133219101941108420e+02)
    return 0
  if (Math.abs(x) < 3.725290298461914e-9)
    return 1 + x
  const k = Math.round(x * INV_LN2)
  const hi = x - k * LN2_HI
  const lo = k * LN2_LO
  const r = hi - lo
  const t = r * r
  const c = r - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))))
  const y = 1 - ((lo - (r * c) / (2 - c)) - hi)
  return k === 0 ? y : scale(y, k)
}

// fdlibm e_log.c
const LG1 = 6.666666666666735130e-01
const LG2 = 3.999999999940941908e-01
const LG3 = 2.857142874366239149e-01
const LG4 = 2.222219843214978396e-01
const LG5 = 1.818357216161805012e-01
const LG6 = 1.531383769920937332e-01
const LG7 = 1.479819860511658591e-01

/** [k, f] with x = 2^k * (1 + f) and sqrt(2)/2 <= 1 + f < sqrt(2), for a finite x > 0. */
function splitLog(x: number): [number, number] {
  let v = x
  let k = 0
  if (highWord(v) < 0x00100000) {
    v *= 1.8014398509481984e16 // 2^54: lift a subnormal into the normal range
    k -= 54
  }
  const hx = highWord(v)
  k += ((hx >>> 20) & 0x7FF) - 1023
  // The mantissa in [1, 2): the same bits with the exponent of 1.
  view.setFloat64(0, v)
  view.setUint32(0, ((hx & 0x800FFFFF) | 0x3FF00000) >>> 0)
  let m = view.getFloat64(0)
  if (m >= Math.SQRT2) {
    m *= 0.5
    k += 1
  }
  return [k, m - 1]
}

/** [s * (hfsq + R), hfsq] for f, so that log(1 + f) = f - (hfsq - s * (hfsq + R)). */
function logKernel(f: number): [number, number] {
  const s = f / (2 + f)
  const z = s * s
  const w = z * z
  const t1 = w * (LG2 + w * (LG4 + w * LG6))
  const t2 = z * (LG1 + w * (LG3 + w * (LG5 + w * LG7)))
  const hfsq = 0.5 * f * f
  return [s * (hfsq + (t2 + t1)), hfsq]
}

export function log(x: number): number {
  if (Number.isNaN(x) || x < 0)
    return Number.NaN
  if (x === 0)
    return Number.NEGATIVE_INFINITY
  if (x === Number.POSITIVE_INFINITY)
    return x
  const [k, f] = splitLog(x)
  const [sR, hfsq] = logKernel(f)
  return k * LN2_HI - ((hfsq - (sR + k * LN2_LO)) - f)
}

const IV_LN10 = 4.34294481903251816668e-01
const LOG10_2HI = 3.01029995663611771306e-01
const LOG10_2LO = 3.69423907715893078616e-13

export function log10(x: number): number {
  if (Number.isNaN(x) || x < 0)
    return Number.NaN
  if (x === 0)
    return Number.NEGATIVE_INFINITY
  if (x === Number.POSITIVE_INFINITY)
    return x
  const [k, f] = splitLog(x)
  const [sR, hfsq] = logKernel(f)
  const lnMantissa = f - (hfsq - sR)
  // k * LOG10_2HI is exact: its low 32 bits are zero.
  return k * LOG10_2HI + (k * LOG10_2LO + IV_LN10 * lnMantissa)
}

/**
 * The Euclidean length of (x, y) or (x, y, z), with Math.hypot's special
 * cases and without overflow or underflow on the way.
 */
export function hypot(x: number, y: number, z = 0): number {
  if (Math.abs(x) === Number.POSITIVE_INFINITY || Math.abs(y) === Number.POSITIVE_INFINITY || Math.abs(z) === Number.POSITIVE_INFINITY)
    return Number.POSITIVE_INFINITY
  if (Number.isNaN(x) || Number.isNaN(y) || Number.isNaN(z))
    return Number.NaN
  const a = Math.abs(x)
  const b = Math.abs(y)
  const c = Math.abs(z)
  const largest = Math.max(a, b, c)
  if (largest === 0)
    return 0
  const smallest = Math.min(a === 0 ? largest : a, b === 0 ? largest : b, c === 0 ? largest : c)
  // In this range no square overflows or underflows, and one correctly
  // rounded square root of the summed squares stays within one or two ulps.
  if (largest < 1e150 && smallest > 1e-150)
    return Math.sqrt(a * a + b * b + c * c)
  const ra = a / largest
  const rb = b / largest
  const rc = c / largest
  return largest * Math.sqrt(ra * ra + rb * rb + rc * rc)
}

// Exact arithmetic on pairs (Dekker 1971, Knuth's two-sum): a value hi + lo
// carries about 106 bits, enough that y * log(x) keeps its last bits.

/** [s, e] with s + e = a + b exactly. */
function twoSum(a: number, b: number): [number, number] {
  const s = a + b
  const bb = s - a
  return [s, (a - (s - bb)) + (b - bb)]
}

const SPLITTER = 134217729 // 2^27 + 1

/** [p, e] with p + e = a * b exactly, for |a|, |b| < 2^996. */
function twoProduct(a: number, b: number): [number, number] {
  const p = a * b
  let c = SPLITTER * a
  const aHi = c - (c - a)
  const aLo = a - aHi
  c = SPLITTER * b
  const bHi = c - (c - b)
  const bLo = b - bHi
  return [p, ((aHi * bHi - p) + aHi * bLo + aLo * bHi) + aLo * bLo]
}

/** 1/5, 1/7, ... 1/29: the atanh series past its first term, to 2^-70 for |s| <= 3 - 2 sqrt(2). */
const ATANH_TERMS = Array.from({ length: 13 }, (_, i) => 1 / (2 * i + 5))
const TWO_THIRDS = 2 / 3
/** 2/3 - TWO_THIRDS, from the exact residual 2 - 3 * TWO_THIRDS. */
const TWO_THIRDS_LO = (() => {
  const [p, pe] = twoProduct(3, TWO_THIRDS)
  return ((2 - p) - pe) / 3
})()

/**
 * log(x) as hi + lo, about 2^-64 relative, for a finite x > 0. With
 * x = 2^k (1 + f), log(1 + f) = 2 atanh(s) = 2s + 2s^3/3 + 2s^5 (1/5 + ...)
 * for s = f / (2 + f). s and 2s^3/3 are carried as exact pairs, so only the
 * last part, under 0.02% of the total, is rounded as a plain double. pow
 * multiplies this by its exponent, which can be in the thousands.
 */
function logPair(x: number): [number, number] {
  const [k, f] = splitLog(x)
  const [dh, dl] = twoSum(2, f)
  const sh = f / dh
  const [p, pe] = twoProduct(sh, dh)
  const sl = (((f - p) - pe) - sh * dl) / dh
  const [sq, sqErr] = twoProduct(sh, sh)
  const [cube, cubeErr] = twoProduct(sq, sh)
  const cubeLo = cubeErr + sqErr * sh + 3 * sq * sl
  const [third, thirdErr] = twoProduct(cube, TWO_THIRDS)
  const thirdLo = thirdErr + cubeLo * TWO_THIRDS + cube * TWO_THIRDS_LO
  let series = 0
  for (let i = ATANH_TERMS.length - 1; i >= 0; i--)
    series = ATANH_TERMS[i]! + sq * series
  const rest = 2 * (cube * sq) * series
  const [a, aErr] = twoSum(k * LN2_HI, 2 * sh)
  const [b, bErr] = twoSum(a, third)
  return twoSum(b, (aErr + bErr) + (2 * sl + thirdLo + rest + k * LN2_LO))
}

/** (ah + al) * (bh + bl) as a normalised pair. */
function pairProduct(ah: number, al: number, bh: number, bl: number): [number, number] {
  const [p, e] = twoProduct(ah, bh)
  const err = e + (ah * bl + al * bh)
  const hi = p + err
  return [hi, err - (hi - p)]
}

/**
 * base^n for an integer n, squared and multiplied in double-double and
 * rounded once: exact powers stay exact (10^3 is 1000) and the rest come out
 * correctly rounded. Null when an intermediate could leave the
 * range where the pair arithmetic is exact (2^-990 to 2^990: Dekker's split
 * overflows past 2^996).
 */
function integerPower(base: number, n: number): number | null {
  if (n === 1)
    return base
  if (n === 2)
    return base * base // one correctly rounded product, as the pair would round
  // Every intermediate lies between 1 and base^n, about 2^magnitudeBits.
  const magnitudeBits = Math.abs(n * log(base) * INV_LN2)
  if (!(magnitudeBits < 990))
    return null
  let result: [number, number] = [1, 0]
  let factor: [number, number] = [base, 0]
  let m = Math.abs(n)
  while (m > 0) {
    if (m % 2 === 1)
      result = pairProduct(result[0], result[1], factor[0], factor[1])
    m = Math.floor(m / 2)
    if (m > 0)
      factor = pairProduct(factor[0], factor[1], factor[0], factor[1])
  }
  const [rh, rl] = result
  if (n > 0)
    return rh + rl
  // 1 / (rh + rl): one Newton step from the double quotient.
  const q = 1 / rh
  const [p, pe] = twoProduct(q, rh)
  const remainder = ((1 - p) - pe) - q * rl
  return q + q * remainder
}

function isOddInteger(x: number): boolean {
  return Number.isInteger(x) && Math.abs(x) < 9007199254740992 && Math.abs(x) % 2 === 1
}

/**
 * base^exponent, case for case as ECMAScript's Number::exponentiate defines
 * it. An integer exponent is multiplied out in double-double; any other
 * takes exp of exponent * log(base), with the product carried as a pair.
 */
export function pow(base: number, exponent: number): number {
  if (Number.isNaN(exponent))
    return Number.NaN
  if (exponent === 0)
    return 1
  if (Number.isNaN(base))
    return Number.NaN
  if (base === Number.POSITIVE_INFINITY)
    return exponent > 0 ? Number.POSITIVE_INFINITY : 0
  if (base === Number.NEGATIVE_INFINITY) {
    if (exponent > 0)
      return isOddInteger(exponent) ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY
    return isOddInteger(exponent) ? -0 : 0
  }
  if (base === 0) {
    const negativeZero = Object.is(base, -0) && isOddInteger(exponent)
    if (exponent > 0)
      return negativeZero ? -0 : 0
    return negativeZero ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY
  }
  const magnitude = Math.abs(base)
  if (exponent === Number.POSITIVE_INFINITY)
    return magnitude > 1 ? Number.POSITIVE_INFINITY : magnitude === 1 ? Number.NaN : 0
  if (exponent === Number.NEGATIVE_INFINITY)
    return magnitude > 1 ? 0 : magnitude === 1 ? Number.NaN : Number.POSITIVE_INFINITY
  if (base < 0 && !Number.isInteger(exponent))
    return Number.NaN

  const sign = base < 0 && isOddInteger(exponent) ? -1 : 1
  if (magnitude === 1)
    return sign
  if (Number.isInteger(exponent)) {
    const exact = integerPower(magnitude, exponent)
    if (exact !== null)
      return sign * exact
  }
  const [lHi, lLo] = logPair(magnitude)
  const guess = exponent * lHi
  if (guess > 709.8)
    return sign * Number.POSITIVE_INFINITY
  if (guess < -745.2)
    return sign * 0
  const [p, pErr] = twoProduct(exponent, lHi)
  const [zHi, zLo] = twoSum(p, pErr + exponent * lLo)
  // exp(zHi + zLo) = exp(zHi) * (1 + zLo) to within zLo^2, far below an ulp.
  const head = exp(zHi)
  return sign * (head + head * zLo)
}
