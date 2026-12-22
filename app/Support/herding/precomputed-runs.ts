/**
 * The playground's built-in scenarios, simulated once at deploy rather than
 * on a visitor's request.
 *
 * Each built-in scenario is a pure function of constants, so its run is the
 * same on every request and could as well be computed before anyone asks.
 * Computing it on the first request costs that visitor up to the better part
 * of a second of solid arithmetic, on a shared box, on the event loop that is
 * meant to be serving everybody else. Computing all of them in the server
 * process once it is up is worse: that was tried, and the burst of allocation
 * crossed the service's memory ceiling and took the site down (26883d6).
 *
 * So `buddy herding:precompute` runs them in a process of its own during the
 * deploy, before the service starts, and writes each run to a file in the
 * release. The server reads a run from disk the first time it is asked for
 * and keeps it, as it kept the one it computed.
 *
 * Two rules keep a stored run from ever being the wrong one:
 *
 *  - The server only looks for stored runs when `OPENFARM_HERDING_RUNS_DIR`
 *    names a directory, which only the deploy sets, and the deploy writes that
 *    directory inside the release it is starting. A run is therefore always
 *    from the same code, computed on the same machine, as the server reading
 *    it. A developer's checkout and the tests never read one.
 *  - Each file records the format, the scenario and the world's seed it was
 *    computed for, and a file that does not match is ignored, so a run is
 *    computed instead.
 *
 * Runs are stored with Bun's structured serializer rather than JSON. A run
 * holds simulator states, and those carry Maps, `Infinity` and `NaN`, which
 * JSON would turn into something else.
 *
 * The robustness proof of each scenario, six more simulations, is stored the
 * same way and by the same rules, as the few figures it comes to.
 */

import type { MonteCarloSummary } from './monte-carlo'
import type { ScenarioRun } from './playground'
import type { SimState, World } from './sim'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { deserialize, serialize } from 'bun:jsc'

/** Bump when the stored shape of a run changes. */
const FORMAT = 1

export const HERDING_RUNS_DIR_ENV = 'OPENFARM_HERDING_RUNS_DIR'

interface StoredRun {
  format: number
  slug: string
  seed: number
  run: ScenarioRun
}

/** Where stored runs live for this process, or null when it should compute its own. */
export function precomputedRunsDir(env: Record<string, string | undefined> = process.env): string | null {
  const dir = env[HERDING_RUNS_DIR_ENV]?.trim()
  return dir ? resolve(dir) : null
}

interface StoredRobustness {
  format: number
  slug: string
  seed: number
  summary: MonteCarloSummary
}

function fileFor(dir: string, slug: string, kind: 'run' | 'robustness' = 'run'): string {
  // Slugs come from the scenario table, but the name is still built from a
  // fixed alphabet so nothing in one can reach outside the directory.
  return join(dir, `${slug.replace(/[^a-z0-9-]/g, '_')}.${kind}`)
}

/** The stored run for a built-in scenario, or null when there is none that fits. */
export function readPrecomputedRun(dir: string, world: World): ScenarioRun | null {
  let bytes: Buffer
  try {
    bytes = readFileSync(fileFor(dir, world.slug))
  }
  catch {
    return null
  }
  try {
    const stored = deserialize(bytes) as StoredRun
    if (stored?.format !== FORMAT || stored.slug !== world.slug || stored.seed !== world.seed)
      return null
    return stored.run
  }
  catch {
    return null
  }
}

/**
 * Store a built-in scenario's run. Written to a temporary name and renamed,
 * so a reader never sees half a file.
 */
export function writePrecomputedRun(dir: string, world: World, run: ScenarioRun): number {
  mkdirSync(dir, { recursive: true })
  // A state's track filter is the simulator's working machinery for the next
  // tick, a class instance that would come back from disk as a plain object
  // without its methods. Nothing draws from it, and a stored run is never
  // stepped, so it is left out rather than stored broken.
  const withoutFilter = (state: SimState): SimState => ({ ...state, trackFilter: undefined })
  const output: ScenarioRun = { ...run, frames: run.frames.map(withoutFilter), last: withoutFilter(run.last) }
  const stored: StoredRun = { format: FORMAT, slug: world.slug, seed: world.seed, run: output }
  const bytes = serialize(stored, { binaryType: 'nodebuffer' })
  replaceFile(fileFor(dir, world.slug), bytes)
  return bytes.byteLength
}

/** The stored robustness proof for a built-in scenario, or null when there is none that fits. */
export function readPrecomputedRobustness(dir: string, world: World): MonteCarloSummary | null {
  try {
    const stored = deserialize(readFileSync(fileFor(dir, world.slug, 'robustness'))) as StoredRobustness
    return stored?.format === FORMAT && stored.slug === world.slug && stored.seed === world.seed ? stored.summary : null
  }
  catch {
    return null
  }
}

export function writePrecomputedRobustness(dir: string, world: World, summary: MonteCarloSummary): void {
  mkdirSync(dir, { recursive: true })
  const stored: StoredRobustness = { format: FORMAT, slug: world.slug, seed: world.seed, summary }
  replaceFile(fileFor(dir, world.slug, 'robustness'), serialize(stored, { binaryType: 'nodebuffer' }))
}

function replaceFile(target: string, bytes: Buffer): void {
  const partial = `${target}.partial`
  writeFileSync(partial, bytes)
  renameSync(partial, target)
}
