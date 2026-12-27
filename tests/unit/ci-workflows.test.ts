import { describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'

interface Step { name?: string, id?: string, uses?: string, run?: string, if?: string, with?: Record<string, string>, env?: Record<string, string> }
interface Job { needs?: string | string[], if?: string, steps: Step[], outputs?: Record<string, string> }

const directory = resolve(import.meta.dir, '../../.github/workflows')
const workflows = Object.fromEntries([...new Bun.Glob('*.yml').scanSync({ cwd: directory, absolute: true })]
  .map(file => [basename(file), Bun.YAML.parse(readFileSync(file, 'utf8')) as { jobs: Record<string, Job> }]))
const { 'ci.yml': ci, 'release.yml': release } = workflows as { 'ci.yml': { jobs: Record<string, Job> }, 'release.yml': { jobs: Record<string, Job> } }

const needs = (job: Job): string[] => [job.needs ?? []].flat()

/** Every job that must finish before this one starts. */
function ancestors(jobs: Record<string, Job>, name: string): Set<string> {
  const found = new Set<string>()
  const queue = needs(jobs[name]!)
  for (const next of queue) {
    if (!found.has(next)) {
      found.add(next)
      queue.push(...needs(jobs[next]!))
    }
  }
  return found
}

/** Evaluate a GitHub `if:` for a given state. */
function runsWhen(expression: string, context: Record<string, unknown>): boolean {
  const scope = { contains: (list: unknown[], value: unknown) => list.includes(value), fromJSON: JSON.parse, ...context }
  // eslint-disable-next-line no-new-func
  return Boolean(new Function(...Object.keys(scope), `return (${expression.replace(/^\$\{\{|\}\}$/g, '')})`)(...Object.values(scope)))
}

describe('workflows', () => {
  it('names only jobs and step outputs that exist', () => {
    for (const [file, { jobs }] of Object.entries(workflows)) {
      for (const [name, job] of Object.entries(jobs)) {
        for (const need of needs(job))
          expect(jobs[need], `${file}: ${name} needs ${need}`).toBeDefined()
        const text = JSON.stringify(job)
        for (const [, need, output] of text.matchAll(/needs\.([\w-]+)\.outputs\.([\w-]+)/g)) {
          expect(needs(job), `${file}: ${name}`).toContain(need!)
          expect(jobs[need!]!.outputs?.[output!], `${file}: ${name} reads ${need}.${output}`).toBeDefined()
        }
        const ids = job.steps.map(step => step.id)
        for (const [, id] of text.matchAll(/\bsteps\.([\w-]+)\./g))
          expect(ids, `${file}: ${name}`).toContain(id!)
      }
    }
  })

  it('are described in the README, each CI job too', () => {
    const readme = readFileSync(resolve(directory, 'README.md'), 'utf8')
    expect([...readme.matchAll(/^## \[[^\]]+\]\(\.\/([\w-]+\.yml)\)/gm)].map(([, file]) => file).sort()).toEqual(Object.keys(workflows).sort())
    expect([...readme.matchAll(/^- \*\*([\w-]+)\*\*:/gm)].map(([, job]) => job).sort()).toEqual(Object.keys(ci.jobs).sort())
  })

  it('installs the locked dependencies before anything runs Bun', () => {
    // Without node_modules, Bun fetches the newest version of every preload.
    for (const [file, { jobs }] of Object.entries(workflows)) {
      for (const [name, job] of Object.entries(jobs)) {
        const usesBun = job.steps.findIndex(step => /(?:^|[\s(|])(?:bunx?|\.\/buddy)\s/.test(step.run ?? ''))
        const installs = job.steps.findIndex(step => /^\.\/\.github\/actions\/(?:setup|bun-install)$/.test(step.uses ?? '') && !step.with?.['working-directory'])
        if (usesBun !== -1)
          expect(installs !== -1 && installs < usesBun, `${file}: ${name}`).toBe(true)
      }
    }
  })
})

describe('the Bun version', () => {
  it('is named in the setup action and nowhere else', () => {
    const setup = readFileSync(resolve(directory, '../actions/setup/action.yml'), 'utf8')
    const version = /bun-version: '([\d.]+)'/.exec(setup)![1]!
    expect(setup).toContain(`bun.com@${version} `)
    for (const file of Object.keys(workflows))
      expect(readFileSync(resolve(directory, file), 'utf8'), file).not.toMatch(/BUN_VERSION|bun\.com@|bun-version/)
  })
})

describe('deploy', () => {
  it('waits for every check', () => {
    const waitsFor = ancestors(ci.jobs, 'deploy')
    expect(Object.keys(ci.jobs).filter(job => job !== 'deploy' && !waitsFor.has(job))).toEqual([])
  })

  it('rolls back a failed deploy to the releases recorded before it', () => {
    const steps = ci.jobs.deploy!.steps
    const recorded = steps.findIndex(step => step.id === 'before')
    expect(steps[recorded]!.run).toContain('rollback.ts record --github-output')
    expect(recorded).toBeLessThan(steps.findIndex(step => step.id === 'deploy'))
    const rollback = steps.at(-1)!
    expect(rollback.run).toBe('bun .github/scripts/deploy/rollback.ts restore')
    expect(rollback.env?.RELEASES).toBe('${{ steps.before.outputs.releases }}')
    const runs = (outcome: string, state: { failed?: boolean, cancelled?: boolean }) => runsWhen(rollback.if!, {
      failure: () => state.failed === true,
      cancelled: () => state.cancelled === true,
      env: { DEPLOY_ENVIRONMENT: 'production' },
      steps: { deploy: { outcome } },
    })
    expect(runs('success', {})).toBe(false)
    expect(runs('success', { failed: true })).toBe(true)
    expect(runs('failure', { failed: true })).toBe(true)
    expect(runs('cancelled', { cancelled: true })).toBe(true)
    // Nothing was deployed.
    expect(runs('skipped', { failed: true })).toBe(false)
  })
})

describe('release', () => {
  const outside = Object.entries(release.jobs).filter(([, job]) => job.steps.some(step => step.with && ['release', 'release-pantry', 'release-app-store'].some(key => step.with![key] === 'true')))

  it('sends nothing out before both platforms have built', () => {
    expect(outside.map(([name]) => name).sort()).toEqual(['publish', 'registry', 'testflight'])
    for (const [name] of outside) {
      const waitsFor = ancestors(release.jobs, name)
      expect(waitsFor.has('macos') && waitsFor.has('ios'), name).toBe(true)
    }
    // A build that was skipped is not a build.
    const context = { failure: () => false, cancelled: () => false }
    for (const [name, job] of outside) {
      const runs = (ios: string) => runsWhen(job.if!, { ...context, needs: { meta: { outputs: { publish_pantry: 'true', upload_stores: 'true' } }, macos: { result: 'success' }, ios: { result: ios }, testflight: { result: 'success' }, registry: { result: 'success' } } })
      expect([runs('success'), runs('skipped')], name).toEqual([true, false])
    }
    expect([...ancestors(release.jobs, 'publish')]).toEqual(expect.arrayContaining(['registry', 'testflight']))
  })

  it('records the commit that was built in every delivery', () => {
    // The default is the commit the run started on. For a run started by hand that is main, not the tag.
    for (const [name, job] of outside) {
      const step = job.steps.find(step => step.with && ['release', 'release-pantry', 'release-app-store'].some(key => step.with![key] === 'true'))!
      expect(step.with!['release-source-revision'], name).toBe('${{ needs.meta.outputs.sha }}')
    }
  })

  it('gives the registry nothing Apple refused, and still publishes when no store upload was asked for', () => {
    expect(needs(release.jobs.registry!)).toContain('testflight')
    // A job skips itself when one it waits for failed, unless its condition says otherwise.
    const runs = (testflight: string) => runsWhen(release.jobs.registry!.if!, {
      failure: () => testflight === 'failure',
      cancelled: () => false,
      needs: { meta: { outputs: { publish_pantry: 'true' } }, macos: { result: 'success' }, ios: { result: 'success' }, testflight: { result: testflight } },
    })
    expect([runs('success'), runs('skipped'), runs('failure'), runs('cancelled')]).toEqual([true, true, false, false])
  })

  it('does not publish around a delivery that never got a runner', () => {
    // GitHub calls such a job cancelled; failure() and cancelled() are both false.
    const runs = (testflight: string, registry: string) => runsWhen(release.jobs.publish!.if!, {
      failure: () => false,
      cancelled: () => false,
      needs: { macos: { result: 'success' }, ios: { result: 'success' }, testflight: { result: testflight }, registry: { result: registry } },
    })
    expect([runs('success', 'success'), runs('skipped', 'skipped'), runs('success', 'cancelled'), runs('cancelled', 'success')]).toEqual([true, true, false, false])
  })

  it('keeps the release notes within what GitHub accepts', () => {
    const step = release.jobs.publish!.steps.find(step => step.id === 'notes')!
    const notes = (changelog: string) => {
      const dir = mkdtempSync(join(tmpdir(), 'release-notes-'))
      try {
        writeFileSync(join(dir, 'CHANGELOG.md'), changelog)
        const ran = Bun.spawnSync(['bash', '-c', step.run!], { cwd: dir, env: { PATH: '/usr/bin:/bin', TAG: 'v2.0.0', RUNNER_TEMP: dir, GITHUB_OUTPUT: join(dir, 'output'), GITHUB_REPOSITORY: 'owner/repo' }, timeout: 10_000 })
        expect(ran.exitCode).toBe(0)
        return readFileSync(join(dir, 'output'), 'utf8').split('\n').slice(1, -2).join('\n')
      }
      finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }
    const part = (from: string, to: string, lines: string) => `[Compare changes](https://example.test/${from}...${to})\n\n${lines}\n\n`
    const older = part('v1.0.0', 'v1.1.0', '- old change')

    const short = notes(`# Changelog\n\n${part('v1.1.0', 'v2.0.0', '- new change ✨')}${older}`)
    expect(short).toContain('- new change ✨')
    expect(short).not.toContain('- old change')

    const long = notes(`# Changelog\n\n${part('v1.1.0', 'v2.0.0', '- a change ✨\n'.repeat(20_000))}${older}`)
    expect(long.length).toBeLessThan(125_000)
    expect(long).toEndWith('- a change ✨\n\nThe rest is in [CHANGELOG.md](https://github.com/owner/repo/blob/v2.0.0/CHANGELOG.md).')

    // A changelog that stops at an earlier version says nothing about this one.
    expect(notes(`# Changelog\n\n${older}`)).toBe('See [CHANGELOG.md](https://github.com/owner/repo/blob/v2.0.0/CHANGELOG.md).')
  })

  it('warns when the catalog cannot be told about the release', () => {
    const step = release.jobs.publish!.steps.find(step => step.env?.DISPATCH_TOKEN)!
    const ran = Bun.spawnSync(['bash', '-c', step.run!], { env: { PATH: '/usr/bin:/bin', DISPATCH_TOKEN: '' }, stdout: 'pipe', timeout: 10_000 })
    expect(ran.stdout.toString()).toStartWith('::warning ')
  })

  it('builds the tagged commit in every job, after CI and the store check', () => {
    for (const [name, job] of Object.entries(release.jobs)) {
      for (const step of job.steps.filter(step => step.uses?.startsWith('actions/checkout@')))
        expect(step.with?.ref, name).toBe('${{ needs.meta.outputs.sha }}')
    }
    for (const build of ['macos', 'ios'])
      expect([...ancestors(release.jobs, build)]).toEqual(expect.arrayContaining(['ci', 'store']))
  })
})
