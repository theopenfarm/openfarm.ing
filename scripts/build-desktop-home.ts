#!/usr/bin/env bun
/**
 * Build Open Farming.app for macOS using:
 *   1. Craft pure native AppKit host (`craft-runtime`, ZERO WebView / WebKit)
 *   2. Home standalone runtime (`home-app` v0.3.6, ~5.27 MB, ZERO Bun)
 *   3. Zstd-compressed sibling agent bundle (`Contents/Resources/launcher.bundle.js.zst`)
 *   4. Optimized Retina `AppIcon.icns`
 *
 * Usage:
 *   DESKTOP_DISTRIBUTION=developer-id bun scripts/build-desktop-home.ts
 *   bun scripts/build-desktop-home.ts --distribution development --launch
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import {
  agentHostArguments,
  assembleMacosApp,
  developerIdProblem,
  findDeveloperIdIdentity,
  findDevelopmentIdentity,
  loadMacosDesktop,
  looksLikeBunExecutable,
  macosBuildRecordFile,
  macosOutputDirectory,
  macosScreens,
  macosSelfUpdates,
  validateMacosDesktop,
} from '@stacksjs/desktop-build'
import {
  buildOptimizedIcns,
  bundleForBunThinLauncher,
  bundleForHomeApp,
  compileThinMacosLauncher,
  compressHomeAppBundleZstd,
  ensurePackagedApiUrl,
  HOME_APP_VERSION,
  resolveHomeAppRuntime,
} from './home-app-bundle'

const root = process.cwd()

function argValue(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag)
  return idx >= 0 ? process.argv[idx + 1] : undefined
}

function formatMB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function formatKB(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`
}

function resolveCraftMacosEntry(): string {
  if (process.env.CRAFT_MACOS_SRC)
    return pathToFileURL(resolve(root, process.env.CRAFT_MACOS_SRC)).href
  const localCraft = join(homedir(), 'Code/Tools/craft-settlers-pantry-receipt-bootstrap/packages/macos/src/index.ts')
  if (existsSync(localCraft) && process.env.OPENFARM_USE_PUBLISHED_CRAFT !== '1')
    return pathToFileURL(localCraft).href
  try {
    return pathToFileURL(Bun.resolveSync('craft-native/macos', root)).href
  }
  catch {
    try {
      const desktop = Bun.resolveSync('@stacksjs/desktop-build/package.json', root)
      return pathToFileURL(Bun.resolveSync('craft-native/macos', dirname(desktop))).href
    }
    catch {
      return 'craft-native/macos'
    }
  }
}

function resolveSlimZigJs(minimumSystemVersion: string): { source: string, library: string } | undefined {
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64'
  const defaultLib = join(
    homedir(),
    '.cache/craft/toolchain',
    `zig-js-slim-${arch}-macos.${minimumSystemVersion}`,
    'lib/libzig-js.a',
  )
  const envSrc = process.env.CRAFT_ZIG_JS_SOURCE?.trim()
  const envLib = process.env.CRAFT_ZIG_JS_LIB?.trim()
  const source = envSrc ? resolve(envSrc) : join(homedir(), 'Code/Libraries/zig-js')
  const library = envLib ? resolve(envLib) : defaultLib

  if (existsSync(library) && existsSync(join(source, 'include/module.modulemap')))
    return { source, library }
  return undefined
}

function hostCacheKey(entry: string, minimumSystemVersion: string, updater: boolean, testDriver: boolean, slimLib?: string): string {
  const hash = createHash('sha256')
  hash.update(`minimumSystemVersion:${minimumSystemVersion}`)
  if (updater)
    hash.update('updater')
  if (testDriver)
    hash.update('testDriver')
  if (slimLib && existsSync(slimLib)) {
    hash.update('zig-js-slim')
    hash.update(String(statSync(slimLib).size))
    hash.update(String(Math.floor(statSync(slimLib).mtimeMs)))
  }
  const entryPath = entry.startsWith('file:') ? new URL(entry).pathname : entry
  hash.update(entryPath)
  const templates = join(dirname(entryPath), '../templates')
  if (existsSync(templates)) {
    for (const file of readdirSync(templates).sort())
      hash.update(readFileSync(join(templates, file)))
  }
  const sharedMutation = join(dirname(entryPath), '../../ios/templates/CraftNativeMutation.swift')
  if (existsSync(sharedMutation))
    hash.update(readFileSync(sharedMutation))
  return hash.digest('hex').slice(0, 16)
}

function assertNoWebKitOrBun(appPath: string, executableName: string): void {
  const agentBin = join(appPath, 'Contents/MacOS', executableName)
  const hostBin = join(appPath, 'Contents/MacOS/craft-runtime')
  if (looksLikeBunExecutable(agentBin))
    throw new Error(`${agentBin} embeds the Bun runtime; expected slim home-app binary.`)
  if (existsSync(hostBin) && looksLikeBunExecutable(hostBin))
    throw new Error(`${hostBin} embeds the Bun runtime; expected pure Craft AppKit host.`)

  for (const bin of [agentBin, hostBin].filter(p => existsSync(p))) {
    const linked = execFileSync('xcrun', ['otool', '-L', bin], { encoding: 'utf8' })
    if (/WebKit\.framework|JavaScriptCore\.framework/i.test(linked))
      throw new Error(`${basename(bin)} unexpectedly links WebKit or system JavaScriptCore:\n${linked}`)
  }
}

async function main(): Promise<void> {
  if (process.platform !== 'darwin')
    throw new Error('The native macOS Open Farming build must run on macOS.')

  const pkg = existsSync(join(root, 'package.json'))
    ? JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version?: string }
    : {}
  const baseVersion = (pkg.version || '1.0.0').replace(/-.*$/, '')
  const config = await loadMacosDesktop(root, baseVersion)
  if (!config)
    throw new Error('config/desktop.ts has no macos section.')

  const errors = validateMacosDesktop(config)
  if (errors.length)
    throw new Error(`config/desktop.ts macos is not buildable:\n${errors.map(e => `  - ${e}`).join('\n')}`)

  const requested = argValue('--distribution') || process.env.DESKTOP_DISTRIBUTION || 'development'
  if (requested !== 'development' && requested !== 'developer-id')
    throw new Error(`DESKTOP_DISTRIBUTION must be "development" or "developer-id", got "${requested}".`)
  const distribution = requested as 'development' | 'developer-id'
  const testDriver = process.argv.includes('--test-driver') || process.env.CRAFT_TEST_DRIVER === '1'
  if (testDriver && distribution === 'developer-id')
    throw new Error('CRAFT_TEST_DRIVER / --test-driver is forbidden for developer-id release builds.')
  const launching = process.argv.includes('--launch') || process.env.STACKS_DESKTOP_LAUNCH === '1'
  const rehearsal = distribution === 'developer-id'
    && (process.env.DESKTOP_RELEASE_DRY_RUN === '1' || process.env.DESKTOP_RELEASE_PACKAGE_ONLY === '1')

  const customOut = argValue('--output-dir') || process.env.OPENFARM_DESKTOP_OUTPUT_DIR
  const output = customOut ? resolve(root, customOut) : macosOutputDirectory(root, config)
  const work = join(output, '.home-build')
  mkdirSync(work, { recursive: true })

  // 1. Compile STX native screens (Main + Settings) into minified native-screen.js
  const screens = Object.fromEntries(
    Object.entries(macosScreens(config)).map(([name, file]) => [name, join(root, file)]),
  )
  for (const [name, file] of Object.entries(screens)) {
    if (!existsSync(file))
      throw new Error(`macos.nativeScreens: screen "${name}" is ${file}, which does not exist`)
  }
  const { compileNativeBundle } = await (
    process.env.STX_NATIVE_SRC
      ? import(pathToFileURL(process.env.STX_NATIVE_SRC).href)
      : import('@stacksjs/stx/native')
  )
  const nativeBundlePath = join(work, 'native-screen.js')
  console.log('[home-desktop] Compiling STX native screens (Main, Settings)...')
  const compiled = await compileNativeBundle({
    screens,
    initialScreen: config.initialScreen,
    minify: true,
    outFile: nativeBundlePath,
    root,
    ...(config.nativeApp ? { app: join(root, config.nativeApp) } : {}),
  })
  const problems = (compiled.diagnostics ?? []).filter((item: any) => item.message !== 'dropped-subtree: script')
  for (const item of problems)
    console.warn(`[stx] ${item.file ? `${item.file}: ` : ''}${item.message}`)
  if (problems.some((item: any) => item.level === 'error'))
    throw new Error('The native screens did not compile.')
  const nativeBundle = compiled.outFile ?? nativeBundlePath

  // 2. Build or reuse pure Craft AppKit host (ZERO WebKit / WebView)
  const updater = macosSelfUpdates(config, distribution)
  const craftEntry = resolveCraftMacosEntry()
  const slimZigJs = resolveSlimZigJs(config.minimumSystemVersion)
  const key = hostCacheKey(craftEntry, config.minimumSystemVersion, updater, testDriver, slimZigJs?.library)
  const hostDirectory = join(root, 'storage/framework/desktop/host', key)
  const hostBinary = join(hostDirectory, 'craft-native-macos')

  if (!existsSync(hostBinary)) {
    console.log(
      `[home-desktop] Building pure Craft AppKit host (${slimZigJs ? 'slim ReleaseSmall zig-js' : 'pinned zig-js'}${updater ? ' + updater' : ''}${testDriver ? ' + testDriver' : ''})...`,
    )
    const builder = await import(craftEntry)
    mkdirSync(hostDirectory, { recursive: true })
    const resolvedZig = slimZigJs
      ? (process.env.CRAFT_ZIG || (typeof builder.resolveZig === 'function' ? await builder.resolveZig() : undefined))
      : undefined
    await builder.buildMacOSNative({
      outdir: hostDirectory,
      nativeBundle,
      minimumSystemVersion: config.minimumSystemVersion,
      ...(updater ? { updater: true } : {}),
      ...(testDriver ? { testDriver: true } : {}),
      ...(slimZigJs ? { zigJS: slimZigJs, ...(resolvedZig ? { zig: resolvedZig } : {}) } : {}),
    })
  }
  else {
    console.log(`[home-desktop] Reusing cached Craft AppKit host (${formatMB(statSync(hostBinary).size)})`)
  }

  // 3. Resolve slim `home-app` v0.3.6 runtime or fall back to local thin launcher in dev
  let launcherRuntime: 'home-app' | 'thin-bun' = 'home-app'
  let launcherBinary: string
  try {
    launcherBinary = await resolveHomeAppRuntime('darwin-arm64', { root })
    console.log(`[home-desktop] Using Home runtime v${HOME_APP_VERSION}: ${basename(launcherBinary)} (${formatMB(statSync(launcherBinary).size)})`)
  }
  catch (err) {
    if (distribution === 'developer-id' && process.env.OPENFARM_DESKTOP_ALLOW_THIN_LAUNCHER !== '1')
      throw err
    launcherRuntime = 'thin-bun'
    launcherBinary = compileThinMacosLauncher(join(work, 'openfarming-thin-launcher'), join(work, 'launcher-src'), config.minimumSystemVersion)
    console.log(`[home-desktop] home-app unavailable locally; compiled ~${formatKB(statSync(launcherBinary).size)} native Mach-O thin launcher.`)
  }

  // 4. Bundle NativeAgent.ts + desktop-build launcher
  const launcherModule = Bun.resolveSync('@stacksjs/desktop-build/agent-launcher', root)
  const nativeAgentEntry = resolve(root, config.agent?.entry || 'app/Desktop/NativeAgent.ts')
  const agentHomeEntry = join(work, 'agent-home-entry.ts')
  writeFileSync(agentHomeEntry, [
    '// Generated by scripts/build-desktop-home.ts (Home standalone agent, zero Bun).',
    `import process from 'node:process'`,
    `import { findAgentManifest, readAgentManifest, runDesktopAgentApp } from ${JSON.stringify(launcherModule)}`,
    `import nativeAgentHandler from ${JSON.stringify(nativeAgentEntry)}`,
    '',
    'const file = findAgentManifest()',
    'if (!file) {',
    `  console.error('No desktop-agent.json beside this executable, and STACKS_DESKTOP_AGENT_MANIFEST is not set.')`,
    '  process.exit(1)',
    '}',
    'const manifest = readAgentManifest(file)',
    'process.exit(await runDesktopAgentApp({',
    '  manifest,',
    '  handler: () => Promise.resolve(nativeAgentHandler),',
    '}))',
    '',
  ].join('\n'))

  const virtualExe = join(output, `${config.appName}.app`, 'Contents', 'MacOS', config.executable)
  let bundleZst: Uint8Array | null = null
  let thinAgentJs: string | null = null
  if (launcherRuntime === 'home-app') {
    const bundleJs = await bundleForHomeApp(agentHomeEntry, virtualExe, { root, minify: true })
    bundleZst = compressHomeAppBundleZstd(bundleJs)
    console.log(`[home-desktop] Bundled NativeAgent: ${formatKB(Buffer.byteLength(bundleJs))} JS -> ${formatKB(bundleZst.byteLength)} zstd`)
  }
  else {
    thinAgentJs = await bundleForBunThinLauncher(agentHomeEntry)
    console.log(`[home-desktop] Bundled NativeAgent for thin launcher: ${formatKB(Buffer.byteLength(thinAgentJs))} JS`)
  }

  // 5. Build compact Retina AppIcon.icns
  let optimizedIconPath: string | undefined
  if (config.icon) {
    const iconSrc = resolve(root, config.icon)
    if (existsSync(iconSrc) && !iconSrc.endsWith('.icns')) {
      optimizedIconPath = join(work, 'AppIcon.icns')
      buildOptimizedIcns(iconSrc, optimizedIconPath, join(work, 'icon-scratch'))
      console.log(`[home-desktop] Optimized AppIcon.icns: ${formatKB(statSync(optimizedIconPath).size)}`)
    }
  }

  // 6. Resolve signing identity
  const identity = argValue('--identity')
    || (distribution === 'developer-id'
      ? (process.env.DESKTOP_SIGNING_IDENTITY || process.env.APPLE_SIGNING_IDENTITY || findDeveloperIdIdentity() || (rehearsal ? '-' : undefined))
      : (process.env.DESKTOP_SIGNING_IDENTITY || process.env.APPLE_DEVELOPMENT_IDENTITY || findDevelopmentIdentity() || '-'))
  if (!identity)
    throw new Error('A Developer ID build requires a Developer ID Application certificate (pass --identity or DESKTOP_SIGNING_IDENTITY).')

  const effectiveConfig = {
    ...config,
    ...(process.env.OPENFARM_BUNDLE_ID ? { bundleId: process.env.OPENFARM_BUNDLE_ID } : (testDriver ? { bundleId: `${config.bundleId}.e2e` } : {})),
    ...(optimizedIconPath ? { icon: optimizedIconPath } : {}),
    agent: config.agent ?? {
      entry: 'app/Desktop/NativeAgent.ts',
      appRoutes: false,
      port: 47911,
    },
  }

  const manifest = {
    appName: config.appName,
    bundleId: config.bundleId,
    version: config.version,
    hostArguments: agentHostArguments(config),
    ...(effectiveConfig.agent.port ? { port: effectiveConfig.agent.port } : {}),
    appRoutes: false,
  }

  // 7. Assemble Open Farming.app
  const sandboxed = distribution === 'development' && process.env.DESKTOP_SANDBOX === '1'
  const assembled = assembleMacosApp({
    config: effectiveConfig,
    root,
    host: hostBinary,
    nativeBundle,
    output,
    distribution,
    signingIdentity: identity,
    unsandboxed: !sandboxed,
    agent: {
      launcher: launcherBinary,
      manifest,
    },
    rehearsal,
  })

  // 8. Stage agent bundle
  let stagedAgentPath: string
  if (bundleZst) {
    stagedAgentPath = join(assembled.appPath, 'Contents/Resources/launcher.bundle.js.zst')
    writeFileSync(stagedAgentPath, bundleZst)
    chmodSync(stagedAgentPath, 0o644)
  }
  else {
    stagedAgentPath = join(assembled.appPath, 'Contents/Resources/agent.js')
    writeFileSync(stagedAgentPath, thinAgentJs || '')
    chmodSync(stagedAgentPath, 0o644)
  }

  ensurePackagedApiUrl(join(assembled.appPath, 'Contents/Resources/craft-app.json'), effectiveConfig.agent.port)

  // 9. Re-sign outer app bundle cleanly
  const signArgs = [
    'codesign',
    '--force',
    '--options',
    'runtime',
    ...(identity === '-' ? [] : ['--timestamp']),
    '--entitlements',
    assembled.entitlementsPath,
    '--sign',
    identity,
    assembled.appPath,
  ]
  execFileSync(signArgs[0]!, signArgs.slice(1), { stdio: 'inherit' })
  execFileSync('codesign', ['--verify', '--deep', '--strict', assembled.appPath], { stdio: 'inherit' })

  if (distribution === 'developer-id' && !(rehearsal && identity === '-')) {
    const signature = Bun.spawnSync(['codesign', '-dvv', assembled.appPath], { stderr: 'pipe' })
    const problem = developerIdProblem(`${signature.stdout.toString()}${signature.stderr.toString()}`)
    if (problem)
      throw new Error(`${assembled.appPath} is not a valid Developer ID build: ${problem}`)
  }

  // 10. Hard assertion: zero Bun runtime, zero WebKit / system JavaScriptCore
  assertNoWebKitOrBun(assembled.appPath, config.executable)

  // 11. Write build record
  const revision = Bun.spawnSync(['git', 'rev-parse', 'HEAD'], { cwd: root, stdout: 'pipe', stderr: 'ignore' })
  const record = {
    appName: config.appName,
    bundleId: config.bundleId,
    version: config.version,
    buildNumber: config.buildNumber,
    url: null,
    agent: true,
    runtime: launcherRuntime,
    ...(launcherRuntime === 'home-app' ? { homeAppVersion: HOME_APP_VERSION } : {}),
    webkit: false,
    host: {
      key,
      sha256: createHash('sha256').update(readFileSync(hostBinary)).digest('hex'),
    },
    signedWith: identity === '-' ? 'ad hoc' : identity,
    sandboxed,
    distribution,
    updater,
    architecture: process.arch,
    sourceRevision: revision.exitCode === 0 ? revision.stdout.toString().trim() : null,
  }
  writeFileSync(macosBuildRecordFile(output, config.appName), `${JSON.stringify(record, null, 2)}\n`)

  // 12. Print size report
  const totalBytes = (() => {
    let sum = 0
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, entry.name)
        if (entry.isDirectory())
          walk(p)
        else
          sum += statSync(p).size
      }
    }
    walk(assembled.appPath)
    return sum
  })()

  console.log(`\n[home-desktop] Built ${assembled.appPath} (${formatMB(totalBytes)} total, ZERO Bun, ZERO WebKit):`)
  console.log(`  Contents/MacOS/${config.executable}: ${formatMB(statSync(join(assembled.appPath, 'Contents/MacOS', config.executable)).size)}`)
  console.log(`  Contents/MacOS/craft-runtime: ${formatMB(statSync(join(assembled.appPath, 'Contents/MacOS/craft-runtime')).size)}`)
  console.log(`  Contents/Resources/${basename(stagedAgentPath)}: ${formatKB(statSync(stagedAgentPath).size)}`)
  console.log(`  Contents/Resources/native-screen.js: ${formatMB(statSync(join(assembled.appPath, 'Contents/Resources/native-screen.js')).size)}`)

  rmSync(work, { recursive: true, force: true })

  if (launching) {
    console.log(`[home-desktop] Opening ${assembled.appPath}...`)
    Bun.spawn(['open', '-n', assembled.appPath], { stdout: 'inherit', stderr: 'inherit' })
  }
}

await main()
