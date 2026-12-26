import type { Buddy } from '../../.github/scripts/deploy/rollback'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { liveReleases, record, restore, unanswered } from '../../.github/scripts/deploy/rollback'

const commit = '41e57cce6474f0e89d1cc758961bd0244603366a'
let www: string

type Rollback = (context: object, options: { siteName: string, to?: string, onlyIfLive?: string, dryRun: boolean }) => Promise<{ success: boolean, perInstance?: Array<{ instanceId: string, output?: string }> }>
let rollbackComputeSite: Rollback

/** The function behind `buddy deploy:rollback`. The package does not export it, so take it where its command does. */
async function frameworkRollback(): Promise<Rollback> {
  const directory = resolve(import.meta.dir, '../../node_modules/@stacksjs/ts-cloud/dist/bin')
  const file = [...new Bun.Glob('*.js').scanSync({ cwd: directory, absolute: true })]
    .find(path => /export\{[^}]*\bas rollbackComputeSite\b/.test(readFileSync(path, 'utf8')))
  return (await import(file!) as { rollbackComputeSite: Rollback }).rollbackComputeSite
}

/** Runs the framework's own rollback script, without the switch, on folders laid out like the server's. */
const buddy: Buddy = async (args) => {
  const value = (flag: string) => args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined
  let output = ''
  let code = 0
  const driver = {
    findComputeTargets: async () => [{ id: '1' }],
    runRemoteDeploy: async ({ commands }: { commands: string[] }) => {
      const ran = Bun.spawnSync(['bash', '-c', commands.join('\n').replaceAll('/var/www', www)], { stdout: 'pipe', stderr: 'pipe', timeout: 20_000 })
      return { success: ran.exitCode === 0, perInstance: [{ instanceId: '1', status: 'done', output: ran.stdout.toString() }] }
    },
  }
  for (const site of args.includes('--all') ? ['main', 'api', 'docs'] : [args[1]!]) {
    const result = await rollbackComputeSite({ driver, slug: 'openfarming', environment: 'production' }, { siteName: site, to: value('--to'), onlyIfLive: value('--only-if-live'), dryRun: true })
    // As the command prints it, colours included.
    for (const instance of result.perInstance ?? [])
      output += `\u001B[34mℹ\u001B[0m   ${site} ${instance.instanceId}: ${instance.output?.trim()}\n`
    code ||= result.success ? 0 : 1
  }
  return { code, output }
}

function serve(site: string, live: string, releases: string[]): void {
  const base = join(www, `openfarming-${site}`)
  rmSync(base, { recursive: true, force: true })
  releases.forEach((release, age) => {
    mkdirSync(join(base, 'releases', release), { recursive: true })
    utimesSync(join(base, 'releases', release), 1_000_000 - age, 1_000_000 - age)
  })
  symlinkSync(join(base, 'releases', live), join(base, 'current'))
}

beforeAll(async () => {
  rollbackComputeSite = await frameworkRollback()
  www = mkdtempSync(join(tmpdir(), 'rollback-'))
})
afterAll(() => rmSync(www, { recursive: true, force: true }))

describe('rollback of a failed deploy', () => {
  it('goes back to the release that was live, not to the newest one that failed', async () => {
    // Run 51819648894: 564b431 had failed as well, and is newer than 02263ef.
    for (const site of ['main', 'api', 'docs'])
      serve(site, '02263ef', ['564b431', '02263ef'])
    const before = await record(buddy)
    expect(before).toEqual({ main: '02263ef', api: '02263ef', docs: '02263ef' })

    for (const site of ['main', 'api', 'docs'])
      serve(site, '41e57cc', ['41e57cc', '564b431', '02263ef'])
    const plans: string[] = []
    const problems = await restore(before, commit, async (args) => {
      const ran = await buddy(args)
      plans.push(ran.output)
      return ran
    })
    expect(problems).toEqual([])
    expect(plans.map(plan => /from \w+ to \w+/.exec(plan)?.[0])).toEqual(Array.from({ length: 3 }, () => 'from 41e57cc to 02263ef'))
  })

  it('reads the release of a site that already serves this commit, and leaves it there', async () => {
    serve('main', '41e57cc', ['41e57cc', '02263ef'])
    serve('api', '02263ef', ['02263ef'])
    serve('docs', '02263ef', ['02263ef'])
    const before = await record(buddy)
    expect(before.main).toBe('41e57cc')
    const asked: string[] = []
    expect(await restore(before, commit, async (args) => {
      asked.push(args[1]!)
      return { code: 0, output: '' }
    })).toEqual([])
    expect(asked).toEqual(['api', 'docs'])
  })

  it('goes on with the other sites and says which one failed', async () => {
    serve('main', '41e57cc', ['41e57cc'])
    serve('docs', '41e57cc', ['41e57cc', '02263ef'])
    expect(await restore({ main: '02263ef', docs: '02263ef' }, commit, buddy)).toEqual(['main could not be put back on 02263ef.'])
  })

  it('says so when nothing was recorded', async () => {
    expect(await restore({}, commit, buddy)).toHaveLength(1)
    expect(liveReleases('docs 1: docs: no live release here; left alone')).toEqual({})
    expect(liveReleases('docs 1: docs serves a1, not x; left alone\ndocs 2: docs serves b2, not x; left alone')).toEqual({})
  })

  it('names a site that does not answer afterwards', async () => {
    let calls = 0
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch(request) {
        const { pathname } = new URL(request.url)
        if (pathname === '/')
          return new Response(null, { status: ++calls === 1 ? 502 : 200 })
        return new Response(null, { status: pathname === '/docs/' ? 403 : 200 })
      },
    })
    expect(await unanswered(server.url.origin, undefined, 2, 1)).toEqual(['/docs/ does not answer after the rollback: HTTP 403.'])
    server.stop(true)
  })
})
