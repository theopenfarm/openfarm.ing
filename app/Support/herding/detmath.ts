/**
 * Platform-independent elementary functions for the herding simulation.
 *
 * Bun's JavaScriptCore takes Math.sin, cos, tan, acos, atan2, exp, log, log10,
 * hypot and non-integer pow from the operating system's maths library, and
 * glibc and macOS round some results differently in the last bit. The
 * simulation is chaotic enough that one bit grows into a different trajectory,
 * so the same scenario scored differently on Linux and macOS.
 *
 * Everything here is built only from operations IEEE 754 defines exactly
 * (+, -, *, /, Math.sqrt, Math.floor, Math.round, Math.abs) and from reading or
 * writing a double's bits, so every platform computes the same result.
 *
 * The functions are correctly rounded: each is evaluated in double-double
 * arithmetic (about 106 bits) and rounded once, so it returns the double
 * nearest the true value, the one answer that does not depend on whose
 * algorithm computed it. fdlibm (Sun Microsystems, 1993) supplies the first
 * guess that log and atan refine. hypot alone is the plain square root of the
 * summed squares, within two ulps, which is how close the system libraries
 * themselves keep it. Integer powers are multiplied out in double-double and
 * rounded once too. (Neither platform is the reference: macOS's own sin, tan
 * and acos are one ulp out on a few per cent of inputs, and Bun's Math.pow
 * multiplies integer powers out in plain doubles, a hundred ulps out at x^233.)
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

function exponentOf(x: number): number {
  return (highWord(x) >>> 20) & 0x7FF
}

// Double-double arithmetic (Dekker 1971, Knuth's two-sum, Bailey's QD
// library): a value hi + lo carries about 106 bits, and each operation below
// is within a few units of 2^-104 relative. The simulation calls these
// hundreds of thousands of times a run, so instead of allocating a pair per
// result every operation leaves its result in the two registers H and L.

let H = 0
let L = 0

/** H + L = a + b exactly. */
function twoSum(a: number, b: number): void {
  const s = a + b
  const bb = s - a
  L = (a - (s - bb)) + (b - bb)
  H = s
}

/** H + L = a + b exactly, for |a| >= |b|. */
function quickTwoSum(a: number, b: number): void {
  const s = a + b
  L = b - (s - a)
  H = s
}

const SPLITTER = 134217729 // 2^27 + 1

/** H + L = a * b exactly, for |a|, |b| < 2^996. */
function twoProduct(a: number, b: number): void {
  const p = a * b
  let c = SPLITTER * a
  const aHi = c - (c - a)
  const aLo = a - aHi
  c = SPLITTER * b
  const bHi = c - (c - b)
  const bLo = b - bHi
  L = ((aHi * bHi - p) + aHi * bLo + aLo * bHi) + aLo * bLo
  H = p
}

/** (ah + al) + (bh + bl). */
function add(ah: number, al: number, bh: number, bl: number): void {
  const s = ah + bh
  let bb = s - ah
  let e1 = (ah - (s - bb)) + (bh - bb)
  const t = al + bl
  bb = t - al
  const e2 = (al - (t - bb)) + (bl - bb)
  e1 += t
  const u = s + e1
  let e3 = e1 - (u - s)
  e3 += e2
  const v = u + e3
  L = e3 - (v - u)
  H = v
}

/** (ah + al) * (bh + bl). */
function multiply(ah: number, al: number, bh: number, bl: number): void {
  const p = ah * bh
  let c = SPLITTER * ah
  const aHi = c - (c - ah)
  const aLo = ah - aHi
  c = SPLITTER * bh
  const bHi = c - (c - bh)
  const bLo = bh - bHi
  let e = ((aHi * bHi - p) + aHi * bLo + aLo * bHi) + aLo * bLo
  e += ah * bl + al * bh
  const s = p + e
  L = e - (s - p)
  H = s
}

/** (ah + al) * b. */
function multiplyBy(ah: number, al: number, b: number): void {
  const p = ah * b
  let c = SPLITTER * ah
  const aHi = c - (c - ah)
  const aLo = ah - aHi
  c = SPLITTER * b
  const bHi = c - (c - b)
  const bLo = b - bHi
  let e = ((aHi * bHi - p) + aHi * bLo + aLo * bHi) + aLo * bLo
  e += al * b
  const s = p + e
  L = e - (s - p)
  H = s
}

/** (ah + al) / (bh + bl): three quotient digits, each from the remainder. */
function divide(ah: number, al: number, bh: number, bl: number): void {
  const q1 = ah / bh
  multiplyBy(bh, bl, -q1)
  add(ah, al, H, L)
  const rh = H
  const rl = L
  const q2 = rh / bh
  multiplyBy(bh, bl, -q2)
  add(rh, rl, H, L)
  const q3 = H / bh
  quickTwoSum(q1, q2)
  add(H, L, q3, 0)
}

/** The square root of a positive (ah + al): one Newton step from the double root. */
function squareRoot(ah: number, al: number): void {
  const q = Math.sqrt(ah)
  twoProduct(q, q)
  add(ah, al, -H, -L)
  quickTwoSum(q, H / (2 * q))
}

// ln 2, ln 10, pi and pi/2 as pairs, and ln 2's next 53 bits (Bailey's QD constants).
const LN2_HI = 6.931471805599452862e-01
const LN2_LO = 2.319046813846299558e-17
const LN2_TAIL = 5.707708438416212066e-34
const PI_HI = 3.141592653589793116e+00
const PI_LO = 1.224646799147353207e-16
const PI_O_2_HI = 1.570796326794896558e+00
const PI_O_2_LO = 6.123233995736766036e-17
const INV_LN2 = 1.4426950408889634

divide(1, 0, 2.302585092994045901e+00, -2.170756223382249351e-16)
const INV_LN10_HI = H
const INV_LN10_LO = L

/** 1/n! as pairs, n = 0..31. */
const INV_FACTORIAL_HI = new Float64Array(32)
const INV_FACTORIAL_LO = new Float64Array(32)
INV_FACTORIAL_HI[0] = 1
for (let n = 1; n < 32; n++) {
  divide(INV_FACTORIAL_HI[n - 1]!, INV_FACTORIAL_LO[n - 1]!, n, 0)
  INV_FACTORIAL_HI[n] = H
  INV_FACTORIAL_LO[n] = L
}

/** 1/(2n + 1) as pairs, n = 0..6: the atanh series. */
const INV_ODD_HI = new Float64Array(7)
const INV_ODD_LO = new Float64Array(7)
for (let n = 0; n < 7; n++) {
  divide(1, 0, 2 * n + 1, 0)
  INV_ODD_HI[n] = H
  INV_ODD_LO[n] = L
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

/** Taylor coefficients of sin r / r and cos r in r^2, to 2^-110 for |r| <= pi/4. */
const SIN_TERMS = 15
const COS_TERMS = 16

// sinCos leaves sin x in SH + SL and cos x in CH + CL.
let SH = 0
let SL = 0
let CH = 0
let CL = 0

function sinCos(x: number): void {
  const [n, head, tail] = reducePio2(x)
  quickTwoSum(head, tail)
  const rh = H
  const rl = L
  multiply(rh, rl, rh, rl)
  const r2h = H
  const r2l = L
  // sin r = r (1 - r^2/3! + r^4/5! - ...), Horner in r^2.
  let ph = INV_FACTORIAL_HI[2 * SIN_TERMS - 1]! * (SIN_TERMS % 2 ? 1 : -1)
  let pl = INV_FACTORIAL_LO[2 * SIN_TERMS - 1]! * (SIN_TERMS % 2 ? 1 : -1)
  for (let i = SIN_TERMS - 2; i >= 0; i--) {
    const sign = i % 2 ? -1 : 1
    multiply(ph, pl, r2h, r2l)
    add(H, L, sign * INV_FACTORIAL_HI[2 * i + 1]!, sign * INV_FACTORIAL_LO[2 * i + 1]!)
    ph = H
    pl = L
  }
  multiply(ph, pl, rh, rl)
  const sh = H
  const sl = L
  // cos r = 1 - r^2/2! + r^4/4! - ...
  ph = INV_FACTORIAL_HI[2 * COS_TERMS - 2]! * (COS_TERMS % 2 ? 1 : -1)
  pl = INV_FACTORIAL_LO[2 * COS_TERMS - 2]! * (COS_TERMS % 2 ? 1 : -1)
  for (let i = COS_TERMS - 2; i >= 0; i--) {
    const sign = i % 2 ? -1 : 1
    multiply(ph, pl, r2h, r2l)
    add(H, L, sign * INV_FACTORIAL_HI[2 * i]!, sign * INV_FACTORIAL_LO[2 * i]!)
    ph = H
    pl = L
  }
  const ch = ph
  const cl = pl
  switch (((n % 4) + 4) % 4) {
    case 0:
      SH = sh
      SL = sl
      CH = ch
      CL = cl
      return
    case 1:
      SH = ch
      SL = cl
      CH = -sh
      CL = -sl
      return
    case 2:
      SH = -sh
      SL = -sl
      CH = -ch
      CL = -cl
      return
    default:
      SH = -ch
      SL = -cl
      CH = sh
      CL = sl
  }
}

export function sin(x: number): number {
  if (!Number.isFinite(x))
    return Number.NaN
  if (x === 0)
    return x
  sinCos(x)
  return SH + SL
}

export function cos(x: number): number {
  if (!Number.isFinite(x))
    return Number.NaN
  sinCos(x)
  return CH + CL
}

export function tan(x: number): number {
  if (!Number.isFinite(x))
    return Number.NaN
  if (x === 0)
    return x
  sinCos(x)
  divide(SH, SL, CH, CL)
  return H + L
}

// fdlibm s_atan.c: the first guess atanPair refines.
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

/** fdlibm's atan, within one ulp. */
function atanGuess(x: number): number {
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

/**
 * atan(qh + ql), for |q| <= 1. From the guess y0 = atan(q) + d,
 * atan(q) = y0 + atan((q cos y0 - sin y0) / (cos y0 + q sin y0)), and the
 * argument of that atan is d's own size, about 2^-53, so it equals its atan
 * to far below the pair's precision.
 */
function atanPair(qh: number, ql: number): void {
  const y0 = atanGuess(qh)
  sinCos(y0)
  const sh = SH
  const sl = SL
  const ch = CH
  const cl = CL
  multiply(qh, ql, ch, cl)
  add(H, L, -sh, -sl)
  const nh = H
  const nl = L
  multiply(qh, ql, sh, sl)
  add(ch, cl, H, L)
  divide(nh, nl, H, L)
  add(y0, 0, H, L)
}

export function atan(x: number): number {
  if (Number.isNaN(x))
    return Number.NaN
  if (x === 0)
    return x
  if (Math.abs(x) <= 1) {
    atanPair(x, 0)
    return H + L
  }
  if (!Number.isFinite(x))
    return x > 0 ? PI_O_2_HI : -PI_O_2_HI
  // atan(x) = +-pi/2 - atan(1/x)
  divide(1, 0, x, 0)
  atanPair(H, L)
  if (x > 0)
    add(PI_O_2_HI, PI_O_2_LO, -H, -L)
  else
    add(-PI_O_2_HI, -PI_O_2_LO, -H, -L)
  return H + L
}

/** atan2 with the special cases ECMAScript and C99 give it. */
export function atan2(y: number, x: number): number {
  if (Number.isNaN(x) || Number.isNaN(y))
    return Number.NaN
  const yNegative = y < 0 || Object.is(y, -0)
  const signed = (v: number) => (yNegative ? -v : v)
  const xNegative = x < 0 || Object.is(x, -0)
  if (y === 0)
    return xNegative ? signed(PI_HI) : y
  if (x === 0)
    return signed(PI_O_2_HI)
  if (!Number.isFinite(x)) {
    if (!Number.isFinite(y)) {
      multiplyBy(PI_HI, PI_LO, xNegative ? 0.75 : 0.25)
      return signed(H + L)
    }
    return xNegative ? signed(PI_HI) : signed(0)
  }
  if (!Number.isFinite(y))
    return signed(PI_O_2_HI)
  // Scale both by one power of two so the pair arithmetic stays in range;
  // the angle does not change.
  const shift = 1023 - exponentOf(Math.max(Math.abs(y), Math.abs(x)))
  const ay = scale(Math.abs(y), shift)
  const ax = scale(Math.abs(x), shift)
  if (ay <= ax) {
    divide(ay, 0, ax, 0)
    atanPair(H, L)
  }
  else {
    divide(ax, 0, ay, 0)
    atanPair(H, L)
    add(PI_O_2_HI, PI_O_2_LO, -H, -L)
  }
  if (xNegative)
    add(PI_HI, PI_LO, -H, -L)
  return signed(H + L)
}

export function acos(x: number): number {
  if (Number.isNaN(x) || x > 1 || x < -1)
    return Number.NaN
  if (x === 1)
    return 0
  if (x === -1)
    return PI_HI
  // acos x = atan2(sqrt(1 - x^2), x), with 1 - x^2 exact as a pair.
  twoProduct(x, x)
  add(1, 0, -H, -L)
  squareRoot(H, L)
  const sideH = H
  const sideL = L
  const ax = Math.abs(x)
  if (sideH >= ax) {
    divide(ax, 0, sideH, sideL)
    atanPair(H, L)
    add(PI_O_2_HI, PI_O_2_LO, -H, -L)
  }
  else {
    divide(sideH, sideL, ax, 0)
    atanPair(H, L)
  }
  if (x < 0)
    add(PI_HI, PI_LO, -H, -L)
  return H + L
}

/**
 * exp(xh + xl), the slow way that needs no table. With x = k ln 2 + r and
 * |r| <= ln 2 / 2, exp(x) = 2^k exp(r) and exp(r) = (exp(r / 512))^512: a
 * Taylor series to the tenth power gives expm1(r / 512) to 2^-116, and nine
 * squarings, expm1(2u) = 2 expm1(u) + expm1(u)^2, cost nine of those bits.
 * It only builds the table expPair reads.
 */
function expBySquaring(xh: number, xl: number): void {
  const k = Math.round(xh * INV_LN2)
  multiplyBy(LN2_HI, LN2_LO, k)
  add(xh, xl, -H, -L)
  add(H, L, -k * LN2_TAIL, 0)
  const uh = H / 512
  const ul = L / 512
  let ph = INV_FACTORIAL_HI[10]!
  let pl = INV_FACTORIAL_LO[10]!
  for (let i = 9; i >= 1; i--) {
    multiply(ph, pl, uh, ul)
    add(H, L, INV_FACTORIAL_HI[i]!, INV_FACTORIAL_LO[i]!)
    ph = H
    pl = L
  }
  multiply(ph, pl, uh, ul)
  let th = H
  let tl = L
  for (let i = 0; i < 9; i++) {
    multiply(th, tl, th, tl)
    add(2 * th, 2 * tl, H, L)
    th = H
    tl = L
  }
  add(1, 0, th, tl)
  const mh = H
  const ml = L
  H = scale(mh, k)
  L = scale(ml, k)
}

/** 2^(j/64) as pairs, j = 0..63. */
const EXP_TABLE_HI = new Float64Array(64)
const EXP_TABLE_LO = new Float64Array(64)
for (let j = 0; j < 64; j++) {
  // j/64 is exact, so j ln 2 / 64 keeps the pair's precision.
  multiplyBy(LN2_HI, LN2_LO, j / 64)
  add(H, L, LN2_TAIL * (j / 64), 0)
  expBySquaring(H, L)
  EXP_TABLE_HI[j] = H
  EXP_TABLE_LO[j] = L
}

/**
 * exp(xh + xl). With x = (64k + j) ln 2 / 64 + r and |r| <= ln 2 / 128,
 * exp(x) = 2^k 2^(j/64) exp(r): the power of two is exact, 2^(j/64) comes
 * from the table, and a Taylor series to r^11 gives expm1(r) to 2^-110.
 */
function expPair(xh: number, xl: number): void {
  const n = Math.round(xh * INV_LN2 * 64)
  // ln 2 / 64 as a pair, exactly: dividing by a power of two.
  multiplyBy(LN2_HI / 64, LN2_LO / 64, n)
  add(xh, xl, -H, -L)
  add(H, L, -n * (LN2_TAIL / 64), 0)
  const rh = H
  const rl = L
  let ph = INV_FACTORIAL_HI[11]!
  let pl = INV_FACTORIAL_LO[11]!
  for (let i = 10; i >= 1; i--) {
    multiply(ph, pl, rh, rl)
    add(H, L, INV_FACTORIAL_HI[i]!, INV_FACTORIAL_LO[i]!)
    ph = H
    pl = L
  }
  multiply(ph, pl, rh, rl)
  const j = ((n % 64) + 64) % 64
  const k = (n - j) / 64
  const th = EXP_TABLE_HI[j]!
  const tl = EXP_TABLE_LO[j]!
  // 2^(j/64) (1 + expm1 r) = 2^(j/64) + 2^(j/64) expm1 r
  multiply(th, tl, H, L)
  add(th, tl, H, L)
  const mh = H
  const ml = L
  if (k > -969) {
    // Both scale exactly, or the low part so far below the high one that
    // its own rounding cannot reach the result's last bit.
    H = scale(mh, k)
    L = scale(ml, k)
    return
  }
  // So small a result is only ever rounded, so round it once, here. For a
  // normal result, scaling by 2^k is exact and commutes with the rounding.
  L = 0
  if (k >= -1021) {
    H = scale(mh + ml, k)
    return
  }
  // A subnormal result has a coarser grid than mh: round mh to that grid,
  // then round what remains of mh + ml on the same grid. The remainder is
  // lifted by 2^64 first so only the last multiplication rounds.
  const s = scale(mh, k)
  const remainder = (mh - scale(s, -k)) + ml
  H = s + scale(scale(remainder, 64), k - 64)
}

export function exp(x: number): number {
  if (Number.isNaN(x))
    return Number.NaN
  if (x > 7.09782712893383973096e+02)
    return Number.POSITIVE_INFINITY
  if (x < -7.45133219101941108420e+02)
    return 0
  expPair(x, 0)
  return H + L
}

// fdlibm e_log.c: the first guess logMantissa refines.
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
  // Exact: m is within a factor of two of 1.
  return [k, m - 1]
}

/** fdlibm's log(1 + f), within one ulp, for 1 + f in [sqrt(2)/2, sqrt(2)). */
function logGuess(f: number): number {
  const s = f / (2 + f)
  const z = s * s
  const w = z * z
  const t1 = w * (LG2 + w * (LG4 + w * LG6))
  const t2 = z * (LG1 + w * (LG3 + w * (LG5 + w * LG7)))
  const hfsq = 0.5 * f * f
  return f - (hfsq - s * (hfsq + (t2 + t1)))
}

/**
 * 2 atanh((m - c) / (m + c)) = log(m / c), for m and c within a factor of two
 * of each other and |m - c| / (m + c) < 2^-8: the series 2(u + u^3/3 + ...)
 * carried to u^13, 2^-110 past its first term.
 */
function logRatio(m: number, c: number): void {
  // Exact: m and c are within a factor of two.
  const d = m - c
  twoSum(m, c)
  divide(d, 0, H, L)
  const uh = H
  const ul = L
  multiply(uh, ul, uh, ul)
  const u2h = H
  const u2l = L
  let ph = INV_ODD_HI[6]!
  let pl = INV_ODD_LO[6]!
  for (let i = 5; i >= 0; i--) {
    multiply(ph, pl, u2h, u2l)
    add(H, L, INV_ODD_HI[i]!, INV_ODD_LO[i]!)
    ph = H
    pl = L
  }
  multiply(ph, pl, uh, ul)
  H *= 2
  L *= 2
}

/**
 * log(1 + f) by one Newton step from fdlibm's guess y0:
 * log(1 + f) = y0 + log(1 + t) with t = (1 + f) exp(-y0) - 1, which is y0's
 * own error, about 2^-53, so t - t^2/2 is exact to the pair. Exact but slow,
 * so it only builds the table logMantissa reads.
 */
function logByNewton(f: number): void {
  const y0 = logGuess(f)
  expPair(-y0, 0)
  multiplyBy(H, L, 1 + f)
  add(H, L, -1, 0)
  const th = H
  const tl = L
  multiply(th, tl, th, tl)
  multiplyBy(H, L, -0.5)
  add(th, tl, H, L)
  add(y0, 0, H, L)
}

/** log(1 + j/128) as pairs, for the j logMantissa can need, -37..53. */
const LOG_TABLE_FIRST = -37
const LOG_TABLE_HI = new Float64Array(91)
const LOG_TABLE_LO = new Float64Array(91)
for (let i = 0; i < 91; i++) {
  const j = i + LOG_TABLE_FIRST
  if (j !== 0)
    logByNewton(j / 128)
  else
    H = L = 0
  LOG_TABLE_HI[i] = H
  LOG_TABLE_LO[i] = L
}

/**
 * log(1 + f), for 1 + f in [sqrt(2)/2, sqrt(2)): log c from the table for
 * the nearest c = 1 + j/128, plus log((1 + f) / c), whose atanh series
 * argument is under 2^-8.
 */
function logMantissa(f: number): void {
  const j = Math.round(f * 128)
  logRatio(1 + f, 1 + j / 128)
  add(LOG_TABLE_HI[j - LOG_TABLE_FIRST]!, LOG_TABLE_LO[j - LOG_TABLE_FIRST]!, H, L)
}

/** log(x), for a finite x > 0. */
function logPair(x: number): void {
  const [k, f] = splitLog(x)
  logMantissa(f)
  if (k === 0)
    return
  const mh = H
  const ml = L
  multiplyBy(LN2_HI, LN2_LO, k)
  add(H, L, k * LN2_TAIL, 0)
  add(H, L, mh, ml)
}

export function log(x: number): number {
  if (Number.isNaN(x) || x < 0)
    return Number.NaN
  if (x === 0)
    return Number.NEGATIVE_INFINITY
  if (x === Number.POSITIVE_INFINITY)
    return x
  logPair(x)
  return H + L
}

export function log10(x: number): number {
  if (Number.isNaN(x) || x < 0)
    return Number.NaN
  if (x === 0)
    return Number.NEGATIVE_INFINITY
  if (x === Number.POSITIVE_INFINITY)
    return x
  logPair(x)
  multiply(H, L, INV_LN10_HI, INV_LN10_LO)
  return H + L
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
  let rh = 1
  let rl = 0
  let fh = base
  let fl = 0
  let m = Math.abs(n)
  while (m > 0) {
    if (m % 2 === 1) {
      multiply(rh, rl, fh, fl)
      rh = H
      rl = L
    }
    m = Math.floor(m / 2)
    if (m > 0) {
      multiply(fh, fl, fh, fl)
      fh = H
      fl = L
    }
  }
  if (n > 0)
    return rh + rl
  divide(1, 0, rh, rl)
  return H + L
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
  logPair(magnitude)
  const guess = exponent * H
  if (guess > 709.8)
    return sign * Number.POSITIVE_INFINITY
  if (guess < -745.2)
    return sign * 0
  multiplyBy(H, L, exponent)
  expPair(H, L)
  return sign * (H + L)
}
