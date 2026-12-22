import { randomBytes } from 'node:crypto'
import { AssessmentRefusal } from '../assessment-refusal'

/**
 * K-Anonymity (k >= 5) & Epsilon-Laplace Differential-Privacy Guard
 * for Cooperative Multi-Farm Yield & Input Benchmarks.
 */

export interface CoopBenchmarkBucket {
  regionGeohash5: string
  metric: string
  distinctHoldings: number
  rawAverage: number
}

export interface ProtectedCoopBucket {
  regionGeohash5: string
  metric: string
  suppressed: boolean
  distinctHoldings: number | null
  publishedValue: number | null
  privacyGuarantee: string
}

export const MAX_BENCHMARK_BUCKETS = 100

function laplaceNoise(sensitivity: number, epsilon: number, uOverride?: number): number {
  const safeU = uOverride !== undefined && Number.isFinite(uOverride)
    ? Math.max(-0.499999, Math.min(0.499999, uOverride))
    : (Math.min(0.999999, Math.max(0.000001, randomBytes(4).readUInt32BE(0) / 0x1_0000_0000)) - 0.5)
  const scale = sensitivity / Math.max(0.1, epsilon)
  return -scale * Math.sign(safeU) * Math.log(1 - 2 * Math.abs(safeU))
}

export function protectCooperativeBenchmarks(
  buckets: readonly CoopBenchmarkBucket[],
  options: { minK?: number, epsilon?: number, sensitivity?: number, deterministicU?: number } = {},
): {
  minK: number
  epsilon: number
  publishedCount: number
  suppressedCount: number
  buckets: ProtectedCoopBucket[]
} {
  const rawMinK = options.minK
  const minK = typeof rawMinK === 'number' && Number.isFinite(rawMinK)
    ? Math.max(5, Math.min(1000, Math.floor(rawMinK)))
    : 5
  const rawEps = options.epsilon
  const epsilon = typeof rawEps === 'number' && Number.isFinite(rawEps)
    ? Math.max(0.1, Math.min(2.0, rawEps))
    : 1.0
  const rawSens = options.sensitivity
  const sensitivity = typeof rawSens === 'number' && Number.isFinite(rawSens) && rawSens > 0
    ? rawSens
    : 0.35

  if (buckets.length > MAX_BENCHMARK_BUCKETS)
    throw new AssessmentRefusal(`At most ${MAX_BENCHMARK_BUCKETS} benchmarks are protected at a time and ${buckets.length} were given.`)
  const protectedList: ProtectedCoopBucket[] = buckets.map((b) => {
    const region = String(b?.regionGeohash5 ?? 'unknown').slice(0, 12)
    const metric = String(b?.metric ?? 'unknown').slice(0, 64)
    const distinct = Number(b?.distinctHoldings)
    const rawAvg = Number(b?.rawAverage)
    if (!Number.isFinite(distinct) || !Number.isFinite(rawAvg) || distinct < minK) {
      return {
        regionGeohash5: region,
        metric,
        suppressed: true,
        distinctHoldings: null,
        publishedValue: null,
        privacyGuarantee: `Suppressed: requires finite values and at least k=${minK} distinct holdings.`,
      }
    }
    const noisy = Number((rawAvg + laplaceNoise(sensitivity, epsilon, options.deterministicU)).toFixed(2))
    return {
      regionGeohash5: region,
      metric,
      suppressed: false,
      distinctHoldings: Math.floor(distinct),
      publishedValue: noisy,
      privacyGuarantee: `k>=${minK} anonymity + epsilon=${epsilon} Laplace DP, for one holding moving the average by at most ${sensitivity}`,
    }
  })

  const suppressedCount = protectedList.filter(b => b.suppressed).length
  return {
    minK,
    epsilon,
    publishedCount: protectedList.length - suppressedCount,
    suppressedCount,
    buckets: protectedList,
  }
}
