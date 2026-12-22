import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import PlaygroundRobustnessAction from '../../app/Actions/Herding/PlaygroundRobustnessAction'
import { verifyAcrossSeeds, verifyAcrossSeedsInSlices } from '../../app/Support/herding/monte-carlo'
import { HERDING_RUNS_DIR_ENV, readPrecomputedRobustness, writePrecomputedRobustness } from '../../app/Support/herding/precomputed-runs'
import { scenario } from '../../app/Support/herding/scenarios'

const ask = async (slug: string) => {
  const response = await (PlaygroundRobustnessAction.handle as (request: unknown) => Promise<Response>)({ get: (key: string) => key === 'scenario' ? slug : undefined })
  return { status: response.status, body: await response.json() as Record<string, unknown> }
}
const dir = mkdtempSync(join(tmpdir(), 'open-farming-robustness-'))
process.env[HERDING_RUNS_DIR_ENV] = dir

try {
  // A stored proof is what the endpoint answers with.
  const quick = scenario('quiet-rth-failsafe')!
  const options = { trials: 6, windJitterMs: 0.9, slopeJitterDeg: 1.5, randomFormations: false }
  const proof = verifyAcrossSeeds(quick, options)
  assert.deepEqual(await verifyAcrossSeedsInSlices(quick, options), proof, 'slicing changes no figure')
  writePrecomputedRobustness(dir, quick, { ...proof, avgStockmanshipScore: 12.3 })
  assert.equal(readPrecomputedRobustness(dir, { ...quick, seed: quick.seed + 1 }), null, 'only for the world it was computed for')
  assert.equal((await ask(quick.slug)).body.avgStockmanshipScore, 12.3)

  // A damaged file is not an answer; the proof is worked out instead.
  const damaged = scenario('wildlife-predator-alert')!
  writeFileSync(join(dir, `${damaged.slug}.robustness`), 'not a proof')

  // With no file it takes a while, and meanwhile the server goes on
  // answering: the longest the event loop is held stays far below the work.
  let longestGap = 0
  let last = performance.now()
  const pulse = setInterval(() => {
    longestGap = Math.max(longestGap, performance.now() - last)
    last = performance.now()
  }, 1)
  const started = performance.now()
  const [first, again, other] = await Promise.all([ask(damaged.slug), ask(damaged.slug), ask('muddy-gusty-slope')])
  const took = performance.now() - started
  clearInterval(pulse)
  assert.deepEqual([first.status, first.body.trials, first.body.scenario], [200, 6, damaged.slug])
  assert.deepEqual(again, first, 'two visitors get one simulation')
  assert.equal(other.body.scenario, 'muddy-gusty-slope')
  assert(longestGap < took / 5, `the event loop was held ${longestGap.toFixed(0)} of ${took.toFixed(0)} ms`)

  assert.equal((await ask('no-such-scenario')).status, 404)
}
finally {
  rmSync(dir, { recursive: true, force: true })
}
console.log(JSON.stringify({ oracle: 'herding-robustness', stored: true, responsive: true }))
process.exit(0)
