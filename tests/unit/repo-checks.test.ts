import { describe, expect, it } from 'bun:test'
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { postureWarnings } from '../../.github/scripts/posture-warnings'
import { CHECKS, CONTRACT_TESTS, runCheck } from '../../scripts/check'
import { BUDDY } from '../support/processes'

const ROOT = resolve(import.meta.dir, '../..')
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8')
interface Workflow { on: { schedule?: Array<{ cron: string }> }, jobs: Record<string, { strategy?: { matrix: Record<string, any> }, steps: Array<{ run?: string, uses?: string }> }> }
const workflow = (name: string) => Bun.YAML.parse(read(`.github/workflows/${name}`)) as Workflow

describe('bun run check', () => {
  it('is what CI and the pre-push hook run', () => {
    const project = JSON.parse(read('package.json')) as { 'scripts': Record<string, string>, 'git-hooks': Record<string, unknown> }
    expect(project.scripts.check).toBe('bun scripts/check.ts')
    expect(project['git-hooks']['pre-push']).toBe('bun run check')
    expect(workflow('ci.yml').jobs.lint!.steps.some(step => step.run === 'bun run check')).toBe(true)
    expect(CHECKS.map(check => check.name)).toEqual(['types', 'lint', 'i18n', 'docs', 'migrations', 'contracts', 'integrity', 'dependencies', 'sunsets', 'discovery'])
  })

  it('runs contract tests that exist, and none that starts a process or database of its own', () => {
    // bun test passes over a file that is not there, so a renamed one would go unrun.
    for (const file of CONTRACT_TESTS)
      expect([file, /runPrivateDatabaseFixture|Bun\.(?:serve|spawn)/.test(read(file))]).toEqual([file, false])
  })

  it('fails on a failed command and on a generated file that was stale', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'open-farming-check-'))
    try {
      writeFileSync(join(directory, 'made.txt'), 'old')
      const make = (text: string) => ({ name: 'made', command: ['sh', '-c', `printf ${text} > made.txt`], generates: ['*.txt'] })
      expect((await runCheck(make('new'), directory, directory)).ok).toBe(false)
      expect((await runCheck(make('new'), directory, directory)).ok).toBe(true)
      // A fresh checkout has no ignored files; making them is not a change to commit.
      expect(Bun.spawnSync(['git', 'init', '-q'], { cwd: directory }).exitCode).toBe(0)
      writeFileSync(join(directory, '.gitignore'), 'map.txt\n')
      const both = { name: 'both', command: ['sh', '-c', 'printf new > made.txt; printf map > map.txt'], generates: ['*.txt'] }
      expect((await runCheck(both, directory, directory)).ok).toBe(true)
      writeFileSync(join(directory, 'made.txt'), 'old')
      expect((await runCheck(both, directory, directory)).ok).toBe(false)
      expect(await runCheck({ name: 'broken', command: ['sh', '-c', 'echo why >&2; exit 3'] }, directory, directory)).toEqual({ ok: false, output: 'why' })
    }
    finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
})

describe('the docs audit', () => {
  it('exits non-zero from docs:audit when the docs have a gap, and says which', () => {
    // The project with its own copy of the docs, so one can be broken.
    const project = mkdtempSync(join(tmpdir(), 'open-farming-docs-audit-'))
    try {
      for (const entry of readdirSync(ROOT).filter(name => name !== 'docs'))
        symlinkSync(join(ROOT, entry), join(project, entry))
      cpSync(join(ROOT, 'docs'), join(project, 'docs'), { recursive: true, filter: path => !path.includes('node_modules') })
      const audit = () => {
        const run = Bun.spawnSync([process.execPath, '--no-install', '--no-env-file', BUDDY, 'docs:audit'], { cwd: project, stdout: 'pipe', stderr: 'pipe', timeout: 60_000 })
        return { exitCode: run.exitCode, output: run.stdout.toString() + run.stderr.toString() }
      }

      const clean = audit()
      expect(clean.output).toContain('passed=true')
      expect(clean.exitCode).toBe(0)

      writeFileSync(join(project, 'docs/guide/forgotten.md'), '# Forgotten\n')
      const broken = audit()
      expect(broken.output).toContain('forgotten')
      expect(broken.exitCode).toBe(1)
    }
    finally {
      rmSync(project, { recursive: true, force: true })
    }
  }, 60_000)
})

describe('the test suite in CI', () => {
  it('runs every part of the split, with durations for files that exist', () => {
    const { test } = workflow('ci.yml').jobs
    const parts = test!.strategy!.matrix.part as number[]
    const command = test!.steps.find(step => step.run?.startsWith('bun test'))!.run!
    expect(parts).toEqual(Array.from({ length: parts.length }, (_, at) => at + 1))
    expect(command).toContain(`--shard \${{ matrix.part }}/${parts.length} `)
    // As `buddy test` runs it: each file on its own, with its time limit.
    expect(command).toContain('--isolate --timeout 30000')
    const files = new Set(new Bun.Glob('tests/**/*.test.ts').scanSync(ROOT))
    const timed = Object.keys((JSON.parse(read('tests/timings.json')) as { files: Record<string, number> }).files)
    expect(timed.filter(file => !files.has(file))).toEqual([])
    expect(timed.length).toBeGreaterThan(files.size * 0.8)
  })
})

describe('the deploy\'s warnings', () => {
  const codes = (file: string) => postureWarnings(file).map(line => line.match(/missing \((\w+)\)::/)![1]!)

  it('name every setting production runs without, and stop at the ones that are set', () => {
    const none = codes('APP_ENV=production\nOPS_ALERT_EMAIL=""\n')
    expect(none).toEqual(expect.arrayContaining(['no_offsite_backup', 'default_alert_recipient', 'no_edge_webhook_secret', 'missing_island_signing_key', 'missing_slsa_signing_key', 'no_metrics_token', 'no_mtls_ca']))
    const some = codes(['OPS_ALERT_EMAIL="encrypted:v2:abc"', 'OPENFARM_ISLAND_SIGNING_PRIVATE_KEY_PEM="encrypted:v2:def"', 'METRICS_SCRAPE_TOKEN=\'encrypted:v2:ghi\''].join('\n'))
    for (const code of ['default_alert_recipient', 'missing_island_signing_key', 'invalid_island_signing_key', 'no_metrics_token'])
      expect(some).not.toContain(code)
    expect(some).toContain('no_offsite_backup')
  })

  it('never print a value', () => {
    expect(postureWarnings('OPENFARM_ISLAND_SIGNING_PRIVATE_KEY_PEM="encrypted:v2:secretvalue"\n').join('\n')).not.toContain('secretvalue')
  })
})

describe('the watch on production', () => {
  // The two shell steps run for real, against stand-ins for curl and gh.
  const steps = workflow('watch.yml').jobs.probe!.steps
  const run = async (script: string, tools: Record<string, string>, env: Record<string, string>) => {
    const directory = mkdtempSync(join(tmpdir(), 'open-farming-watch-'))
    try {
      for (const [name, body] of Object.entries(tools))
        writeFileSync(join(directory, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 })
      writeFileSync(join(directory, 'calls'), '')
      writeFileSync(join(directory, 'output'), '')
      const child = Bun.spawn(['bash', '-e', '-c', script], { cwd: directory, stdout: 'pipe', stderr: 'pipe', env: { ...env, PATH: `${directory}:/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin`, GITHUB_OUTPUT: join(directory, 'output') } })
      const code = await child.exited
      return { code, calls: readFileSync(join(directory, 'calls'), 'utf8').trim().split('\n').filter(Boolean), output: readFileSync(join(directory, 'output'), 'utf8') }
    }
    finally {
      rmSync(directory, { recursive: true, force: true })
    }
  }

  it('believes a failure only after three tries', async () => {
    const probe = (curl: string) => run(steps[0]!.run!, { curl: `echo try >> calls\n${curl}`, sleep: 'exit 0' }, { URL: 'https://farm.test/' })
    expect((await probe('printf 200')).output).toContain('ok=true')
    const recovered = await probe('[ "$(wc -l < calls)" -ge 2 ] && printf 200 || printf 503')
    expect([recovered.output.includes('ok=true'), recovered.calls.length]).toEqual([true, 2])
    const down = await probe('printf 000; exit 7')
    expect([down.output.includes('ok=false'), down.calls.length, down.code]).toEqual([true, 3, 0])
  })

  it('opens one issue per problem and closes it when it is over', async () => {
    const issue = (ok: string, open: object[]) => run(steps[1]!.run!, { gh: `[ "$2" = list ] && { printf '%s' '${JSON.stringify(open)}'; exit 0; }\necho "$2 $3" >> calls`, jq: `exec ${Bun.which('jq')} "$@"` }, { OK: ok, TITLE: 'Down', URL: 'https://farm.test/', CODE: '503', RUN: 'run' })
    const known = [{ number: 4, title: 'Something else' }, { number: 7, title: 'Down' }]
    expect((await issue('false', [])).calls).toEqual(['create --title'])
    expect((await issue('false', known)).calls).toEqual([])
    expect((await issue('true', known)).calls).toEqual(['close 7'])
    expect((await issue('true', [])).calls).toEqual([])
  })
})
