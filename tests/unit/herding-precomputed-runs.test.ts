import { afterAll, describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { runBoundedProcess } from '@stacksjs/cli/process'
import { playgroundRun, runScenario } from '../../app/Support/herding/playground'
import { HERDING_RUNS_DIR_ENV, precomputedRunsDir, readPrecomputedRun, writePrecomputedRun } from '../../app/Support/herding/precomputed-runs'
import { scenario } from '../../app/Support/herding/scenarios'

/**
 * The deploy simulates the playground's built-in scenarios ahead of time and
 * the server reads them back (app/Support/herding/precomputed-runs.ts). What
 * has to hold is that a visitor cannot tell: the page built from a stored run
 * is the page built from a fresh one. noisy-tracker is the scenario whose
 * states carry a track filter, the one part of a run that is left out.
 */
const SLUG = 'noisy-tracker'
const dir = mkdtempSync(join(tmpdir(), 'open-farming-herding-runs-'))

afterAll(() => rmSync(dir, { recursive: true, force: true }))

const MARKER = 'stored run marker'

function digest(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

/**
 * Render the playground page for SLUG in a fresh process reading runs from
 * `runsDir`. The page is megabytes, so the process reports its digest and
 * whether it carries MARKER rather than the page itself.
 */
async function renderWithStoredRuns(runsDir: string): Promise<{ digest: string, marked: boolean }> {
  const script = `
    const { createHash } = await import('node:crypto')
    const { playgroundRun } = await import(${JSON.stringify(join(process.cwd(), 'app/Support/herding/playground.ts'))})
    const page = JSON.stringify(playgroundRun(${JSON.stringify(SLUG)}, undefined, 'de'))
    process.stdout.write(JSON.stringify({ digest: createHash('sha256').update(page).digest('hex'), marked: page.includes(${JSON.stringify(MARKER)}) }))
  `
  const result = await runBoundedProcess([process.execPath, '--no-install', '--no-env-file', '-e', script], {
    cwd: process.cwd(),
    env: { ...process.env, [HERDING_RUNS_DIR_ENV]: runsDir },
    timeoutMs: 60_000,
    stdoutBytes: 4096,
    stderrBytes: 262_144,
    label: 'herding precomputed run render',
  })
  expect(result.exitCode, result.stderr).toBe(0)
  return JSON.parse(result.stdout.trim().split('\n').at(-1)!)
}

describe('precomputed herding runs', () => {
  const world = scenario(SLUG)!

  it('are read only where the deploy says they are', () => {
    expect(precomputedRunsDir({})).toBeNull()
    expect(precomputedRunsDir({ [HERDING_RUNS_DIR_ENV]: '  ' })).toBeNull()
    expect(precomputedRunsDir({ [HERDING_RUNS_DIR_ENV]: dir })).toBe(dir)
  })

  it('come back as the run that was stored, and only for the world they were computed for', () => {
    expect(readPrecomputedRun(dir, world)).toBeNull()
    const run = runScenario(world)
    expect(writePrecomputedRun(dir, world, run)).toBeGreaterThan(0)

    const stored = readPrecomputedRun(dir, world)!
    expect(stored.frames.length).toBe(run.frames.length)
    expect(stored.last.tick).toBe(run.last.tick)
    expect(stored.last.trackFilter).toBeUndefined()
    expect(stored.telemetry).toBeInstanceOf(Map)
    expect(stored.aggregates).toEqual(run.aggregates)

    expect(readPrecomputedRun(dir, { ...world, seed: world.seed + 1 })).toBeNull()
  })

  it('ignore a file that is not a stored run', () => {
    const other = mkdtempSync(join(tmpdir(), 'open-farming-herding-runs-bad-'))
    try {
      writeFileSync(join(other, `${SLUG}.run`), 'not a run')
      expect(readPrecomputedRun(other, world)).toBeNull()
    }
    finally {
      rmSync(other, { recursive: true, force: true })
    }
  })

  it('build the same page a fresh simulation does, and are what the page is built from', async () => {
    const fresh = JSON.stringify(playgroundRun(SLUG, undefined, 'de'))
    expect(fresh.includes(MARKER)).toBe(false)
    expect(await renderWithStoredRuns(dir)).toEqual({ digest: digest(fresh), marked: false })

    // A stored run that says something else shows up on the page, so the page
    // above really was built from the file and not simulated again.
    const tampered = mkdtempSync(join(tmpdir(), 'open-farming-herding-runs-tampered-'))
    try {
      const run = readPrecomputedRun(dir, world)!
      writePrecomputedRun(tampered, world, { ...run, timeline: [MARKER] })
      expect((await renderWithStoredRuns(tampered)).marked).toBe(true)
    }
    finally {
      rmSync(tampered, { recursive: true, force: true })
    }
  }, 120_000)
})
