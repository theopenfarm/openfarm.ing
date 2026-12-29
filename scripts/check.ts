/**
 * bun run check [name...]
 *
 * Everything CI checks apart from the full test suite and the builds, in one
 * command, with the quick tests that a change elsewhere most often breaks.
 * CI's lint job and the pre-push hook both run this list, so what passes here
 * passes there. Name checks to run only those: `bun run check lint i18n`.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import process from 'node:process'

export interface Check {
  name: string
  command: string[]
  /** What to do about a failure, when the output does not say. */
  hint?: string
  /** Files the command rewrites. It fails when that changes one: the committed copy was stale. */
  generates?: string[]
}

/**
 * Tests that hold one part of the repo to another: a new route to the API guide
 * and its example request, a new job to the watch list, a new text to its
 * translations, a repeated button to its row. The change that breaks one is
 * usually somewhere else, so it used to show only in CI, on main, where it held
 * up every deploy. Only tests that need no database or server of their own.
 */
export const CONTRACT_TESTS = [
  'agronomy-calculators',
  'audit-round4-regressions',
  'catalog',
  'client-script-translations',
  'console-menu',
  'docs-figures',
  'docs-hygiene',
  'docs-notifications-showcase',
  'email-previews',
  'enum-labels',
  'fleet-agronomy-fmis',
  'missed-jobs',
  'native-i18n',
  'openapi-contract',
  'page-meta-translated',
  'redirect-notices',
  'translation-safety',
  'view-rules',
].map(name => `tests/unit/${name}.test.ts`)

export const CHECKS: Check[] = [
  { name: 'types', command: ['bun', 'run', 'typecheck'] },
  { name: 'lint', command: ['bun', 'buddy', 'lint'], hint: 'bun buddy lint --fix settles most of it.' },
  { name: 'i18n', command: ['bun', 'buddy', 'i18n:audit'] },
  { name: 'docs', command: ['bun', 'buddy', 'docs:audit'] },
  // A rollback restores the code and not the database, so the previous
  // release has to run against every new migration (see the script).
  { name: 'migrations', command: ['bun', '.github/scripts/check-migrations.ts'] },
  // One process for all of them: each file on its own starts the framework again.
  { name: 'contracts', command: ['bun', 'test', '--timeout', '60000', ...CONTRACT_TESTS], hint: 'Each failed test names what is missing. A calculator route needs an example in tests/support/calculator-requests.ts, any route a line in docs/guide/api.md.' },
  { name: 'integrity', command: ['bun', 'buddy', 'security:fim-audit'], hint: 'After reviewing the change: bun buddy security:fim-audit --update-baseline' },
  { name: 'dependencies', command: ['bun', 'buddy', 'security:deps-audit'] },
  { name: 'sunsets', command: ['bun', 'buddy', 'security:sunset-audit'] },
  // The deploy regenerates these, so the live site is always current; the
  // committed copies must match too, or they drift unseen (a new route left
  // llms.txt one operation short). Last, because it writes files.
  { name: 'discovery', command: ['bun', 'buddy', 'site:discovery'], generates: ['*.txt', '*.xml'], hint: 'The files under public/ were stale and are up to date now. Commit them.' },
]

const ROOT = resolve(import.meta.dir, '..')

/**
 * The files git ignores among these. A fresh checkout starts without them, so
 * they are never stale. A push from a worktree sets GIT_DIR, with which git takes
 * `directory` for the top of the project and finds nothing ignored.
 */
function ignoredFiles(files: string[], directory: string): Set<string> {
  const { stdout } = Bun.spawnSync(['git', 'check-ignore', '--stdin'], { cwd: directory, stdin: Buffer.from(files.join('\n')), stdout: 'pipe', stderr: 'ignore', env: { ...process.env, GIT_DIR: undefined, GIT_WORK_TREE: undefined } })
  return new Set(stdout.toString().split('\n').filter(Boolean))
}

/** One digest over the committed files a check rewrites. */
export function digestOf(patterns: string[], directory = join(ROOT, 'public')): string {
  const hash = createHash('sha256')
  const files = patterns.flatMap(pattern => [...new Bun.Glob(pattern).scanSync(directory)]).sort()
  const ignored = ignoredFiles(files, directory)
  for (const file of files.filter(file => !ignored.has(file)))
    hash.update(`${file}\0`).update(readFileSync(join(directory, file))).update('\0')
  return hash.digest('hex')
}

export async function runCheck(check: Check, cwd = ROOT, directory = join(cwd, 'public')): Promise<{ ok: boolean, output: string }> {
  const before = check.generates && existsSync(directory) ? digestOf(check.generates, directory) : ''
  const child = Bun.spawn(check.command, { cwd, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  const stale = Boolean(before) && digestOf(check.generates!, directory) !== before
  return { ok: code === 0 && !stale, output: `${stdout}${stderr}`.trim() }
}

if (import.meta.main) {
  const wanted = process.argv.slice(2)
  const unknown = wanted.filter(name => !CHECKS.some(check => check.name === name))
  if (unknown.length > 0) {
    console.error(`No check named ${unknown.join(', ')}. There are: ${CHECKS.map(check => check.name).join(', ')}`)
    process.exit(2)
  }
  const failed: string[] = []
  const chosen = CHECKS.filter(check => wanted.length === 0 || wanted.includes(check.name))
  const perform = async (check: Check): Promise<void> => {
    const started = performance.now()
    const { ok, output } = await runCheck(check)
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${check.name} (${((performance.now() - started) / 1000).toFixed(1)} s)`)
    if (ok)
      return
    failed.push(check.name)
    console.log(output)
    const message = `${check.name} failed.${check.hint ? ` ${check.hint}` : ''}`
    console.log(process.env.GITHUB_ACTIONS ? `::error title=${check.name}::${message}` : message)
  }
  // Two at a time, which a laptop bears, or as many as CHECK_JOBS says: 1 when
  // memory is short. Those that write files come after, alone.
  const reading = chosen.filter(check => !check.generates)
  const worker = async (): Promise<void> => {
    for (let next = reading.shift(); next; next = reading.shift())
      await perform(next)
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(4, Number(process.env.CHECK_JOBS) || 2)) }, worker))
  for (const check of chosen.filter(check => check.generates))
    await perform(check)
  if (failed.length > 0) {
    console.error(`\nFailed: ${failed.join(', ')}. Run one again with: bun run check ${failed[0]}`)
    process.exit(1)
  }
}
