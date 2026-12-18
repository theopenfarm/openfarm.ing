import { randomBytes } from 'node:crypto'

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

function laplaceNoise(sensitivity: number, epsilon: number, uOverride?: number): number {
  const rawU = uOverride !== undefined
    ? uOverride
    : (Math.min(0.999999, Math.max(0.000001, randomBytes(4).readUInt32BE(0) / 0x1_0000_0000)) - 0.5)
  const scale = sensitivity / Math.max(0.05, epsilon)
  return -scale * Math.sign(rawU) * Math.log(1 - 2 * Math.abs(rawU))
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
  const minK = Math.max(5, options.minK ?? 5)
  const epsilon = Math.max(0.1, options.epsilon ?? 1.0)
  const sensitivity = Math.max(0, options.sensitivity ?? 0.35)

  const protectedList: ProtectedCoopBucket[] = buckets.map((b) => {
    if (b.distinctHoldings < minK) {
      return {
        regionGeohash5: b.regionGeohash5,
        metric: b.metric,
        suppressed: true,
        distinctHoldings: null,
        publishedValue: null,
        privacyGuarantee: `Suppressed: fewer than k=${minK} distinct holdings.`,
      }
    }
    const noisy = Number((b.rawAverage + laplaceNoise(sensitivity, epsilon, options.deterministicU)).toFixed(2))
    return {
      regionGeohash5: b.regionGeohash5,
      metric: b.metric,
      suppressed: false,
      distinctHoldings: b.distinctHoldings,
      publishedValue: noisy,
      privacyGuarantee: `k>=${minK} anonymity + epsilon=${epsilon} Laplace DP`,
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
