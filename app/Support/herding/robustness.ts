import type { MonteCarloOptions, MonteCarloSummary } from './monte-carlo'
import type { World } from './sim'
import { verifyAcrossSeeds, verifyAcrossSeedsInSlices } from './monte-carlo'
import { precomputedRunsDir, readPrecomputedRobustness, writePrecomputedRobustness } from './precomputed-runs'
import { scenarios } from './scenarios'

/** The six trials the playground's robustness proof is made of. */
function trialsFor(world: World): MonteCarloOptions {
  return { trials: 6, windJitterMs: 0.9, slopeJitterDeg: 1.5, randomFormations: world.slug === 'rotation' }
}

const summaries = new Map<string, Promise<MonteCarloSummary>>()
let lastSweep: Promise<unknown> = Promise.resolve()

/**
 * A built-in scenario's robustness proof. The deploy stored it; without that
 * file it is simulated here, which takes seconds, so in slices that let other
 * requests through, one scenario at a time, and once however many ask.
 */
export function robustnessOf(world: World): Promise<MonteCarloSummary> {
  let summary = summaries.get(world.slug)
  if (!summary) {
    const dir = precomputedRunsDir()
    const stored = dir ? readPrecomputedRobustness(dir, world) : null
    summary = stored ? Promise.resolve(stored) : lastSweep.then(() => verifyAcrossSeedsInSlices(world, trialsFor(world)))
    summaries.set(world.slug, summary)
    lastSweep = summary.catch(() => summaries.delete(world.slug))
  }
  return summary
}

/** Work out every built-in scenario's proof and store it in `dir`, for `buddy herding:precompute`. */
export function precomputeRobustness(dir: string, onStored?: (slug: string, ms: number) => void): number {
  for (const world of scenarios) {
    const started = performance.now()
    writePrecomputedRobustness(dir, world, verifyAcrossSeeds(world, trialsFor(world)))
    onStored?.(world.slug, performance.now() - started)
  }
  return scenarios.length
}
