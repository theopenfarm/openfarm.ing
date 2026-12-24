/**
 * Show, on a pull request, which integrity-watched files it changes.
 *
 * `security:fim-audit` proves config/fim-baseline.json matches the files, but a
 * pull request can change a watched file and the baseline together, and then
 * the audit passes with nothing to see. This lists every watched file the
 * change touches (and the baseline itself) as a warning on the pull request
 * and in the job summary, so that change is read rather than waved through.
 * It fails only when it cannot tell, never because a watched file changed.
 *
 *   bun .github/scripts/fim-review.ts <base-sha> <head-sha>
 */
import { appendFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'

const BASELINE = 'config/fim-baseline.json'

/** Watched files (and the baseline) among the changed paths, in baseline order. */
export function watchedChanges(baseline: { files: Record<string, string> }, changed: string[]): string[] {
  const touched = new Set(changed)
  return [...Object.keys(baseline.files), BASELINE].filter(path => touched.has(path))
}

if (import.meta.main) {
  const [base, head] = process.argv.slice(2)
  if (!base || !head) {
    console.error('usage: fim-review.ts <base-sha> <head-sha>')
    process.exit(2)
  }
  const root = join(import.meta.dir, '..', '..')
  const diff = Bun.spawnSync(['git', 'diff', '--name-only', `${base}...${head}`], { cwd: root, stdout: 'pipe', stderr: 'pipe' })
  if (diff.exitCode !== 0) {
    console.error(`git diff ${base}...${head} failed: ${diff.stderr.toString().trim()}`)
    process.exit(1)
  }
  const baseline = JSON.parse(readFileSync(join(root, BASELINE), 'utf8')) as { files: Record<string, string> }
  const hits = watchedChanges(baseline, diff.stdout.toString().split('\n').filter(Boolean))
  if (hits.length === 0) {
    console.log('This change touches no integrity-watched file.')
    process.exit(0)
  }
  for (const path of hits)
    console.log(`::warning file=${path}::${path} is integrity-watched (${BASELINE}); review this change to it with care.`)
  const summary = process.env.GITHUB_STEP_SUMMARY
  if (summary) {
    appendFileSync(summary, `### Integrity-watched files changed\n\nThis pull request changes files whose digests ${BASELINE} pins. The FIM audit passes once the baseline is updated alongside them, so it cannot judge the change itself; review these closely:\n\n${hits.map(path => `- \`${path}\``).join('\n')}\n`)
  }
}
