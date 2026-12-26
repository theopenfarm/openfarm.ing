/**
 * bun .github/scripts/deploy/rollback.ts record --github-output <file>
 * bun .github/scripts/deploy/rollback.ts restore
 *
 * `record` runs before a deploy and notes which release each site serves.
 * `restore` runs after a failed one (RELEASES holds what `record` noted) and
 * puts every site this commit made live back on exactly that release. Without
 * a name the framework picks the newest release that is not live, and after two
 * failed deploys in a row that is the first broken one.
 */
import { appendFileSync } from 'node:fs'
import process from 'node:process'

export type Releases = Record<string, string>
export interface Ran { code: number, output: string }
export type Buddy = (args: string[]) => Ran | Promise<Ran>

/** Never the start of a commit, so every site answers with what it serves instead of a plan. */
export const NOT_A_RELEASE = 'none-just-asking'

/** The release each site serves, from the answers of `deploy:rollback --only-if-live`. */
export function liveReleases(output: string): Releases {
  const releases: Releases = {}
  const disagreeing = new Set<string>()
  for (const [, site, release] of output.matchAll(/(?<![\w-])([\w-]+) serves ([\w.-]+), not /g)) {
    if (releases[site!] && releases[site!] !== release)
      disagreeing.add(site!)
    releases[site!] = release!
  }
  // Two servers on different releases have no single one to go back to.
  for (const site of disagreeing)
    delete releases[site]
  return releases
}

export async function record(buddy: Buddy): Promise<Releases> {
  const { output } = await buddy(['deploy:rollback', '--all', '--env', 'production', '--only-if-live', NOT_A_RELEASE, '--dry-run'])
  return liveReleases(output)
}

/** Put each site back on its recorded release. Returns what went wrong; empty when all is well. */
export async function restore(releases: Releases, commit: string, buddy: Buddy): Promise<string[]> {
  if (Object.keys(releases).length === 0)
    return ['Nothing was rolled back: the releases that were live before this deploy are not known. Choose one by hand (docs/guide/operations.md).']
  const problems: string[] = []
  for (const [site, release] of Object.entries(releases)) {
    // A rerun for a commit that was already live: there is no other release to go back to.
    if (commit.startsWith(release)) {
      console.log(`${site} served ${release} before this deploy too; left alone`)
      continue
    }
    const { code } = await buddy(['deploy:rollback', site, '--env', 'production', '--only-if-live', commit, '--to', release])
    if (code !== 0)
      problems.push(`${site} could not be put back on ${release}.`)
  }
  return problems
}

/** Ask every site for its page, a few times: a service that was just switched needs a moment. */
export async function unanswered(origin: string, paths = ['/', '/api/health/ready', '/docs/'], attempts = 6, pauseMs = 5_000): Promise<string[]> {
  const problems: string[] = []
  for (const path of paths) {
    let answer = ''
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        const response = await fetch(`${origin}${path}`, { headers: { 'User-Agent': 'OpenFarming-Deploy-Smoke/1.0' }, redirect: 'manual', signal: AbortSignal.timeout(15_000) })
        answer = `HTTP ${response.status}`
        if (response.status === 200)
          break
      }
      catch (error) {
        answer = error instanceof Error ? error.message : String(error)
      }
      if (attempt < attempts)
        await Bun.sleep(pauseMs)
    }
    console.log(`${path}: ${answer}`)
    if (answer !== 'HTTP 200')
      problems.push(`${path} does not answer after the rollback: ${answer}.`)
  }
  return problems
}

const buddy: Buddy = async (args) => {
  const child = Bun.spawn(['./buddy', ...args], { stdout: 'pipe', stderr: 'inherit' })
  const output = await new Response(child.stdout).text()
  process.stdout.write(output)
  return { code: await child.exited, output }
}

if (import.meta.main) {
  const command = process.argv[2]
  if (command === 'record') {
    const releases = await record(buddy)
    // The deploy goes ahead without it: on a new server nothing is live yet.
    if (Object.keys(releases).length === 0)
      console.log('::warning title=No live release recorded::If this deploy fails, it cannot be rolled back by itself.')
    const file = process.argv[process.argv.indexOf('--github-output') + 1]
    if (process.argv.includes('--github-output') && file)
      appendFileSync(file, `releases=${JSON.stringify(releases)}\n`)
    console.log(JSON.stringify(releases))
  }
  else if (command === 'restore') {
    const commit = process.env.GITHUB_SHA
    if (!commit)
      throw new Error('GITHUB_SHA is not set')
    const problems = [
      ...await restore(JSON.parse(process.env.RELEASES || '{}') as Releases, commit, buddy),
      ...await unanswered('https://openfarm.ing'),
    ]
    for (const problem of problems)
      console.log(`::error title=Production needs a person::${problem}`)
    process.exit(problems.length > 0 ? 1 : 0)
  }
  else {
    console.error('Usage: bun .github/scripts/deploy/rollback.ts record --github-output <file> | restore')
    process.exit(2)
  }
}
