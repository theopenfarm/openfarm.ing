#!/usr/bin/env bun
/**
 * Automated Open Farming release pipeline (`bun run release` / `bun run release:rc`).
 *
 * Orchestrates:
 *   1. Git branch & clean working tree checks
 *   2. Pre-flight verification gate (typecheck, pickier lint, unit tests, desktop &
 *      mobile STX compilation, encrypted .env.production check, Apple bundle config)
 *   3. Automated version bump, CHANGELOG.md generation, conventional commit, git tag,
 *      and push via `./buddy release --skip-github-release`
 *   4. GitHub Actions Release workflow (macOS Developer ID + notarization + Pantry
 *      binary registry + Mac App Store .pkg TestFlight + iOS Xcode 26 .ipa TestFlight
 *      + GitHub Release via `pantry-pm/pantry/packages/action`)
 *
 * Usage:
 *   bun run release                         # Smart bump (rc.N -> rc.(N+1), or patch)
 *   bun run release:rc                      # Bump prerelease rc (e.g. 1.0.0-rc.1 -> 1.0.0-rc.2)
 *   bun run release:rc -- --watch           # Release + watch CI & print final release assets
 *   bun run release:rc -- --dry-run         # Run pre-flight gate + Buddy dry-run
 *   bun run release:validate                # Run pre-flight release gate only
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import process from 'node:process'

const root = process.cwd()
const argv = process.argv.slice(2)

function hasFlag(flag: string): boolean {
  return argv.includes(flag)
}

function getArg(flag: string): string | undefined {
  const idx = argv.indexOf(flag)
  return idx >= 0 && argv[idx + 1] && !argv[idx + 1]!.startsWith('--') ? argv[idx + 1] : undefined
}

function run(cmd: string, args: string[], opts: { env?: NodeJS.ProcessEnv, capture?: boolean } = {}): string {
  const label = `${cmd} ${args.join(' ')}`
  if (!opts.capture)
    console.log(`\n[release] $ ${label}`)
  const out = execFileSync(cmd, args, {
    cwd: root,
    env: opts.env ?? process.env,
    stdio: opts.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    encoding: 'utf8',
  })
  return typeof out === 'string' ? out.trim() : ''
}

function readPackageVersion(): string {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version?: string }
  return String(pkg.version || '1.0.0').trim()
}

function resolveBumpArgs(currentVersion: string): { bump: string, preid?: string } {
  const explicitBump = getArg('--bump')
  const explicitPreid = getArg('--preid')
  if (explicitBump)
    return { bump: explicitBump, ...(explicitPreid ? { preid: explicitPreid } : {}) }

  const preMatch = currentVersion.match(/-([a-zA-Z]+)\.\d+$/)
  if (preMatch?.[1])
    return { bump: 'prerelease', preid: explicitPreid || preMatch[1] }

  return { bump: 'patch' }
}

async function verifyNativeScreensCompile(): Promise<void> {
  console.log('\n[release] Verifying desktop & mobile STX native screen compilation...')
  const { stx } = await import(resolve(root, 'tests/e2e/besting.ts'))
  const componentsDir = join(root, 'resources/components')

  for (const screen of ['Main', 'Settings']) {
    const compiled = await stx.compileScreen(join(root, `resources/native/desktop/${screen}.stx`), {
      componentsDir,
      platform: 'macos',
    })
    compiled.assertNoErrors()
  }

  for (const screen of ['Detections', 'Fields', 'Herding', 'Security', 'Fleet', 'Briefing', 'Settings']) {
    const compiled = await stx.compileScreen(join(root, `resources/native/mobile/${screen}.stx`), {
      componentsDir,
      platform: 'ios',
    })
    compiled.assertNoErrors()
  }
  console.log('[release] All 9 native STX screens (2 desktop, 7 mobile) compiled with 0 errors.')
}

async function verifyAppleConfig(): Promise<void> {
  const desktopMod = await import(resolve(root, 'config/desktop.ts'))
  const mobileMod = await import(resolve(root, 'config/mobile.ts'))
  const mac = desktopMod.default?.macos
  const ios = mobileMod.default?.ios
  if (!mac?.bundleId || !ios?.bundleId)
    throw new Error('Missing bundleId in config/desktop.ts or config/mobile.ts')
  if (mac.bundleId !== ios.bundleId)
    throw new Error(`Universal bundleId mismatch: macOS=${mac.bundleId} vs iOS=${ios.bundleId}`)
  if (!mac.teamId || !ios.teamId || mac.teamId !== ios.teamId)
    throw new Error(`Apple Team ID mismatch: macOS=${mac.teamId} vs iOS=${ios.teamId}`)
  console.log(`[release] Verified Apple config: ${mac.appName} (${mac.bundleId}, team ${mac.teamId}).`)
}

function verifyEncryptedEnvProduction(): void {
  if (!existsSync(join(root, '.env.production')))
    throw new Error('.env.production not found')
  const cleanEnv = { ...process.env }
  delete cleanEnv.DOTENV_PRIVATE_KEY
  const output = run('./buddy', ['env:check', '--file', '.env.production'], { env: cleanEnv, capture: true })
  if (!output.includes('No unencrypted secrets in .env.production'))
    throw new Error(`.env.production failed encryption check:\n${output}`)
  console.log('[release] Verified .env.production has 0 unencrypted secrets.')
}

function checkGitReadiness(allowDirty: boolean, allowBranch: boolean): void {
  const branch = run('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { capture: true })
  if (!allowBranch && branch !== 'main')
    throw new Error(`Releases must run from branch "main" (currently on "${branch}"). Pass --allow-branch to override.`)

  if (!allowDirty) {
    const dirty = run('git', ['status', '--porcelain', '--untracked-files=no'], { capture: true })
    if (dirty.length > 0)
      throw new Error(`Working tree has uncommitted changes. Commit or stash before releasing:\n${dirty}`)
  }

  console.log(`[release] Git check passed (branch: ${branch}).`)
}

async function watchReleaseWorkflow(tag: string): Promise<void> {
  console.log(`\n[release] Waiting for GitHub Actions Release workflow for ${tag}...`)
  const deadline = Date.now() + 60_000
  let runId = ''
  let runUrl = ''
  while (Date.now() < deadline) {
    const raw = run('gh', ['run', 'list', '--workflow=release.yml', '--limit', '5', '--json', 'databaseId,headBranch,status,url,event'], { capture: true })
    const runs = JSON.parse(raw) as Array<{ databaseId: number, headBranch: string, status: string, url: string, event: string }>
    const match = runs.find(r => r.headBranch === tag)
    if (match) {
      runId = String(match.databaseId)
      runUrl = match.url
      break
    }
    await new Promise(r => setTimeout(r, 3000))
  }
  if (!runId)
    throw new Error(`Timed out waiting for GitHub Actions Release workflow for tag ${tag}. Check with: gh run list --workflow=release.yml`)

  console.log(`[release] Watching workflow run ${runId}: ${runUrl}`)
  run('gh', ['run', 'watch', runId, '--exit-status'])
  console.log(`\n[release] GitHub Release & Pantry delivery complete for ${tag}:`)
  run('gh', ['release', 'view', tag, '--json', 'tagName,isPrerelease,url,assets'])
}

async function main(): Promise<void> {
  const dryRun = hasFlag('--dry-run')
  const validateOnly = hasFlag('--validate-only')
  const skipChecks = hasFlag('--skip-checks')
  const withE2E = hasFlag('--with-e2e')
  const watch = hasFlag('--watch')
  const allowBranch = hasFlag('--allow-branch')

  const beforeVersion = readPackageVersion()
  const { bump, preid } = resolveBumpArgs(beforeVersion)
  console.log(`[release] Open Farming automated release pipeline (current: v${beforeVersion})`)

  checkGitReadiness(dryRun || validateOnly, allowBranch || dryRun || validateOnly)

  if (!skipChecks) {
    run('bun', ['run', 'typecheck:app'])
    run('bunx', ['--bun', 'pickier', 'app', 'config', 'resources', 'routes', 'scripts', 'tests'])
    run('bun', ['test', 'tests/unit/native-desktop.test.ts'])
    await verifyNativeScreensCompile()
    await verifyAppleConfig()
    verifyEncryptedEnvProduction()
    if (withE2E && process.platform === 'darwin')
      run('bun', ['run', 'test:e2e'], { env: { ...process.env, OPENFARM_E2E_REBUILD: '1' } })
  }

  if (validateOnly) {
    console.log('\n[release] Pre-flight release validation passed.')
    return
  }

  const buddyArgs = ['release', '--bump', bump]
  if (preid)
    buddyArgs.push('--preid', preid)
  buddyArgs.push('--skip-github-release')
  if (dryRun)
    buddyArgs.push('--dry-run')

  run('./buddy', buddyArgs)

  if (dryRun) {
    console.log('\n[release] Dry run complete. No commits, tags, or pushes were made.')
    return
  }

  const afterVersion = readPackageVersion()
  const tag = `v${afterVersion}`
  console.log(`\n[release] Pushed ${tag} to origin/main. GitHub Actions + Pantry + TestFlight pipeline triggered automatically.`)

  if (watch)
    await watchReleaseWorkflow(tag)
  else
    console.log(`[release] Monitor CI with: gh run list --workflow=release.yml --limit 3`)
}

await main()
