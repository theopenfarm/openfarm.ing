/**
 * Home runtime (the single `home` binary from `home-lang/home`) bundler,
 * checksum-verified runtime resolver, thin-launcher fallback, and Retina `.icns` optimizer.
 *
 * Replaces the ~95 MB Bun standalone runtime with Home's native `home`
 * binary + zstd-compressed sibling bundle (`launcher.bundle.js.zst`),
 * keeping Mach-O executables untouched for macOS Developer ID notarization.
 */
import { Buffer } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import process from 'node:process'

export const HOME_VERSION = '0.1.0'
export const HOME_TAG = `v${HOME_VERSION}`
export const HOME_REPO = 'home-lang/home'

export type HomeTarget = 'darwin-arm64' | 'linux-x64' | 'windows-x64'

export interface HomeAsset {
  /** Release archive holding the single `home` binary. */
  readonly filename: string
  /** Name of the binary inside the archive. */
  readonly binary: string
  readonly url: string
  /** SHA-256 of the archive. */
  readonly sha256: string
}

const RELEASE_BASE = `https://github.com/${HOME_REPO}/releases/download/${HOME_TAG}`

export const HOME_ASSETS: Record<HomeTarget, HomeAsset> = {
  'darwin-arm64': {
    filename: 'home-darwin-arm64.tar.gz',
    binary: 'home',
    url: `${RELEASE_BASE}/home-darwin-arm64.tar.gz`,
    sha256: '9adc6ac1915ff521f4493ddfb506cb5bffd99333d70cdd7eb823332eba0700a3',
  },
  'linux-x64': {
    filename: 'home-linux-x64.tar.gz',
    binary: 'home',
    url: `${RELEASE_BASE}/home-linux-x64.tar.gz`,
    sha256: '05c74dcb2ce0ba528827fa3659ca1f5530afa91fa2832f936aa185b7e6891ffd',
  },
  'windows-x64': {
    filename: 'home-windows-x64.zip',
    binary: 'home.exe',
    url: `${RELEASE_BASE}/home-windows-x64.zip`,
    sha256: 'fe5dcf58e32b3f0061155be29e7f82c4a3c0dfa0cf4e46912cb7be7819ba2233',
  },
}

export const HOME_APP_BUILTIN_FILTER = /^(?:node:|bun$|bun:|fs$|fs\/promises$|path$|path\/posix$|path\/win32$|os$|process$|crypto$|child_process$|events$|url$|util$|util\/types$|stream$|stream\/consumers$|stream\/promises$|zlib$|tty$|readline$|buffer$|http$|https$|http2$|net$|tls$|dns$|dns\/promises$|dgram$|cluster$|assert$|assert\/strict$|querystring$|string_decoder$|timers$|timers\/promises$|async_hooks$|module$|perf_hooks$|worker_threads$|diagnostics_channel$|v8$|vm$|inspector$|punycode$|constants$)/

export const HOME_APP_DEFAULT_PACKAGE_SHIMS: Record<string, string> = {
  'hash-wasm': [
    'const { createHash } = (globalThis.__home_require || globalThis.__zigjs_require)("node:crypto");',
    'const digestHex = (alg) => async (data) => {',
    '  const input = typeof data === "string" ? data : Buffer.from(data instanceof Uint8Array ? data : new Uint8Array(data));',
    '  return createHash(alg).update(input).digest("hex");',
    '};',
    'module.exports = { md5: digestHex("md5"), sha1: digestHex("sha1"), sha256: digestHex("sha256"), sha512: digestHex("sha512") };',
  ].join('\n'),
  'bunfig': [
    'async function loadConfig(options) { return (options && options.defaultConfig) || {}; }',
    'module.exports = { loadConfig, config: loadConfig, default: { loadConfig, config: loadConfig } };',
  ].join('\n'),
}

export const PRUNED_MODULE_SHIM = [
  'const noop = () => {};',
  'const proxy = new Proxy(function () { return {}; }, {',
  '  get(_t, prop) {',
  '    if (prop === "__esModule") return true;',
  '    if (prop === "default") return proxy;',
  '    if (prop === "then") return undefined;',
  '    return proxy;',
  '  },',
  '  apply() { return {}; },',
  '  construct() { return {}; },',
  '});',
  'module.exports = proxy;',
  'module.exports.default = proxy;',
  'module.exports.noop = noop;',
].join('\n')

export const OPENFARM_PRUNED_PACKAGES: readonly RegExp[] = [
  /^@stacksjs\/config(?:\/.*)?$/,
  /^@stacksjs\/server(?:\/.*)?$/,
  /^@stacksjs\/router$/,
  /^@stacksjs\/stx(?:\/.*)?$/,
  /^@stacksjs\/database(?:\/.*)?$/,
  /^@stacksjs\/orm(?:\/.*)?$/,
  /^@stacksjs\/ts-cloud(?:\/.*)?$/,
  /^@stacksjs\/ts-faker(?:\/.*)?$/,
  /^@stacksjs\/payments(?:\/.*)?$/,
  /^@stacksjs\/mail(?:\/.*)?$/,
  /^@stacksjs\/notifications(?:\/.*)?$/,
  /^@stacksjs\/realtime(?:\/.*)?$/,
  /^@stacksjs\/search-engine(?:\/.*)?$/,
  /^@stacksjs\/bun-queue(?:\/.*)?$/,
]

export interface BundleForHomeAppOptions {
  readonly minify?: boolean
  readonly root?: string
  readonly builtinShims?: Record<string, string>
  readonly packageShims?: Record<string, string>
  readonly prunePackages?: readonly RegExp[]
  readonly prelude?: string
}

export function sha256File(filePath: string): string {
  const hash = createHash('sha256')
  hash.update(fs.readFileSync(filePath))
  return hash.digest('hex')
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Unpack the `home` binary from a verified release archive into `cacheDir`. */
function unpackHome(archive: string, asset: HomeAsset, cacheDir: string): string {
  const scratch = fs.mkdtempSync(path.join(cacheDir, 'unpack-'))
  try {
    // macOS and Windows ship bsdtar, which reads zip files too; GNU tar does not.
    if (asset.filename.endsWith('.zip') && process.platform === 'linux')
      execFileSync('unzip', ['-q', archive, '-d', scratch])
    else
      execFileSync('tar', ['-xf', archive, '-C', scratch])
    const unpacked = path.join(scratch, asset.binary)
    if (!fs.existsSync(unpacked))
      throw new Error(`${asset.filename} does not contain ${asset.binary}`)
    fs.chmodSync(unpacked, 0o755)
    const binary = path.join(cacheDir, asset.filename.replace(/\.(?:tar\.gz|zip)$/, path.extname(asset.binary)))
    fs.renameSync(unpacked, binary)
    return binary
  }
  finally {
    fs.rmSync(scratch, { recursive: true, force: true })
  }
}

/**
 * Resolve the `home` binary for the given target:
 * 1. Explicit env override (`HOME_RUNTIME_<TARGET>`, `HOME_RUNTIME`)
 * 2. Cached release archive under `storage/framework/cache/home/v<version>/`
 * 3. Download from `home-lang/home` GitHub Releases
 *
 * The archive's SHA-256 is checked on every call, and the binary is unpacked
 * from it again, so a changed file in the cache never reaches a build.
 */
export async function resolveHomeRuntime(
  target: HomeTarget,
  options: { root?: string, cacheDir?: string } = {},
): Promise<string> {
  const asset = HOME_ASSETS[target]
  const targetEnvKey = `HOME_RUNTIME_${target.toUpperCase().replace(/-/g, '_')}`
  const envOverride = [process.env[targetEnvKey], process.env.HOME_RUNTIME]
    .find((candidate): candidate is string => Boolean(candidate && candidate.trim()))

  if (envOverride) {
    const resolved = path.resolve(envOverride.trim())
    if (!fs.existsSync(resolved))
      throw new Error(`Configured home runtime does not exist: ${resolved}`)
    return resolved
  }

  const root = options.root ?? process.cwd()
  const cacheDir = options.cacheDir ?? path.join(root, 'storage/framework/cache/home', HOME_TAG)
  const archive = path.join(cacheDir, asset.filename)

  if (fs.existsSync(archive)) {
    if (sha256File(archive) === asset.sha256)
      return unpackHome(archive, asset, cacheDir)
    fs.rmSync(archive, { force: true })
  }

  fs.mkdirSync(cacheDir, { recursive: true })
  const response = await fetch(asset.url, { redirect: 'follow' })
  if (!response.ok)
    throw new Error(`Could not download ${asset.url}: HTTP ${response.status}`)

  const bytes = Buffer.from(await response.arrayBuffer())
  const actual = createHash('sha256').update(bytes).digest('hex')
  if (actual !== asset.sha256)
    throw new Error(`SHA-256 mismatch for ${asset.url}: expected ${asset.sha256}, got ${actual}`)

  const tmp = `${archive}.${process.pid}.tmp`
  fs.writeFileSync(tmp, bytes)
  fs.renameSync(tmp, archive)
  return unpackHome(archive, asset, cacheDir)
}

export async function bundleForHomeApp(
  entrypoint: string,
  virtualOutfile: string,
  options: BundleForHomeAppOptions = {},
): Promise<string> {
  const builtinShims = options.builtinShims ?? {}
  const packageShims = options.packageShims ?? HOME_APP_DEFAULT_PACKAGE_SHIMS
  const packageShimNames = Object.keys(packageShims)
  const packageShimFilter = packageShimNames.length > 0
    ? new RegExp(`^(?:${packageShimNames.map(escapeRegExp).join('|')})$`)
    : undefined
  const pruneRegexes = options.prunePackages ?? OPENFARM_PRUNED_PACKAGES

  const built = await Bun.build({
    entrypoints: [entrypoint],
    target: 'browser',
    format: 'esm',
    minify: options.minify ?? true,
    define: {
      'import.meta.url': JSON.stringify(`file:///${virtualOutfile.replace(/\\/g, '/').replace(/^\/+/, '')}`),
      'import.meta.dir': JSON.stringify(path.dirname(virtualOutfile)),
      'import.meta.path': JSON.stringify(virtualOutfile),
      'import.meta.main': 'false',
    },
    plugins: [{
      name: 'home-app-bundler',
      setup(build) {
        build.onResolve({ filter: HOME_APP_BUILTIN_FILTER }, args => ({
          path: args.path,
          namespace: 'home-app-builtin',
        }))
        build.onLoad({ filter: /.*/, namespace: 'home-app-builtin' }, args => ({
          contents: builtinShims[args.path] ?? `module.exports = (globalThis.__home_require || globalThis.__zigjs_require)(${JSON.stringify(args.path)});`,
          loader: 'js',
        }))
        if (packageShimFilter) {
          build.onResolve({ filter: packageShimFilter }, args => ({
            path: args.path,
            namespace: 'home-app-pkg-shim',
          }))
          build.onLoad({ filter: /.*/, namespace: 'home-app-pkg-shim' }, args => ({
            contents: packageShims[args.path] ?? PRUNED_MODULE_SHIM,
            loader: 'js',
          }))
        }
        for (const regex of pruneRegexes) {
          build.onResolve({ filter: regex }, args => ({
            path: args.path,
            namespace: 'home-app-pruned',
          }))
        }
        build.onLoad({ filter: /.*/, namespace: 'home-app-pruned' }, () => ({
          contents: PRUNED_MODULE_SHIM,
          loader: 'js',
        }))
      },
    }],
  })

  if (!built.success)
    throw new Error(`Bundling ${entrypoint} for home failed: ${built.logs.map(l => l.message).join('; ')}`)
  const output = built.outputs[0]
  if (!output)
    throw new Error(`Bundling ${entrypoint} for home produced no output.`)

  const rawCode = (await output.text())
    .replace(/^#![^\n]*\n/, '')
    .replace(/\bimport\s+([$\w]+)\s+from\s*["'](?:node:)?process["'];?/g, 'const $1=globalThis.process;')
    .replace(/\bimport\.meta\.require\b/g, '(globalThis.__home_require||globalThis.__zigjs_require)')
    .replace(/\bimport\.meta\.resolve\b/g, '(s=>s)')
  const prelude = options.prelude ? `${options.prelude}\n` : ''
  return `(async () => {\n${prelude}${rawCode}\n})().catch(e => { console.error(e && e.stack ? e.stack : String(e)); process.exit(1); });\n`
}

export function compressHomeAppBundleZstd(bundleJs: string | Uint8Array): Uint8Array {
  const input = typeof bundleJs === 'string' ? Buffer.from(bundleJs, 'utf8') : Buffer.from(bundleJs)
  return Bun.zstdCompressSync(input, { level: 19 })
}

export const THIN_MACOS_LAUNCHER_C = String.raw`
#include <limits.h>
#include <mach-o/dyld.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static int is_exec(const char *p) {
  return p && p[0] != '\0' && access(p, X_OK) == 0;
}

static int find_bun(char *out, size_t out_len) {
  const char *env_bun = getenv("STACKS_BUN");
  if (!is_exec(env_bun)) env_bun = getenv("BUN_BIN");
  if (is_exec(env_bun)) {
    snprintf(out, out_len, "%s", env_bun);
    return 1;
  }
  const char *home = getenv("HOME");
  if (home && home[0] != '\0') {
    const char *home_candidates[] = {
      "/.local/share/pantry/global/packages/bun.com/v1/bin/bun",
      "/.local/share/pantry/global/bin/bun",
      "/.bun/bin/bun",
      NULL
    };
    for (int i = 0; home_candidates[i]; i++) {
      snprintf(out, out_len, "%s%s", home, home_candidates[i]);
      if (is_exec(out)) return 1;
    }
  }
  const char *sys_candidates[] = { "/opt/homebrew/bin/bun", "/usr/local/bin/bun", NULL };
  for (int i = 0; sys_candidates[i]; i++) {
    if (is_exec(sys_candidates[i])) {
      snprintf(out, out_len, "%s", sys_candidates[i]);
      return 1;
    }
  }
  const char *path_env = getenv("PATH");
  if (path_env) {
    char copy[4096];
    snprintf(copy, sizeof(copy), "%s", path_env);
    char *save = NULL;
    for (char *dir = strtok_r(copy, ":", &save); dir; dir = strtok_r(NULL, ":", &save)) {
      snprintf(out, out_len, "%s/bun", dir);
      if (is_exec(out)) return 1;
    }
  }
  return 0;
}

int main(int argc, char **argv) {
  char raw_exe[PATH_MAX];
  uint32_t raw_size = sizeof(raw_exe);
  if (_NSGetExecutablePath(raw_exe, &raw_size) != 0) return 1;
  char exe_path[PATH_MAX];
  if (!realpath(raw_exe, exe_path)) snprintf(exe_path, sizeof(exe_path), "%s", raw_exe);

  char macos_dir[PATH_MAX];
  snprintf(macos_dir, sizeof(macos_dir), "%s", exe_path);
  char *slash = strrchr(macos_dir, '/');
  if (!slash) return 1;
  *slash = '\0';

  char contents_dir[PATH_MAX];
  snprintf(contents_dir, sizeof(contents_dir), "%s", macos_dir);
  slash = strrchr(contents_dir, '/');
  if (!slash) return 1;
  *slash = '\0';

  char agent_js[PATH_MAX];
  char manifest_json[PATH_MAX];
  snprintf(agent_js, sizeof(agent_js), "%s/Resources/agent.js", contents_dir);
  snprintf(manifest_json, sizeof(manifest_json), "%s/Resources/desktop-agent.json", contents_dir);
  setenv("STACKS_DESKTOP_AGENT_MANIFEST", manifest_json, 0);

  char bun_path[PATH_MAX];
  if (!find_bun(bun_path, sizeof(bun_path))) {
    const char *osa[] = {
      "/usr/bin/osascript", "-e",
      "display alert \"Bun runtime required\" message \"Install Bun via Pantry or https://bun.sh to launch Open Farming.\" as critical",
      NULL
    };
    execv("/usr/bin/osascript", (char *const *)osa);
    return 127;
  }

  char **child_argv = (char **)calloc((size_t)argc + 3, sizeof(char *));
  if (!child_argv) return 1;
  child_argv[0] = bun_path;
  child_argv[1] = agent_js;
  for (int i = 1; i < argc; i++) child_argv[i + 1] = argv[i];
  child_argv[argc + 1] = NULL;
  execv(bun_path, child_argv);
  perror("execv(bun)");
  return 127;
}
`

export interface DesktopLauncher {
  runtime: 'home' | 'thin-bun'
  binary: string
}

/**
 * The launcher a macOS build carries. The thin launcher needs Bun installed on
 * the farmer's Mac, so only a development build may fall back to it: a
 * Developer ID build without the Home runtime fails instead.
 */
export async function resolveLauncher(
  distribution: 'development' | 'developer-id',
  home: () => Promise<string>,
  thin: () => string,
): Promise<DesktopLauncher> {
  try {
    return { runtime: 'home', binary: await home() }
  }
  catch (error) {
    if (distribution === 'developer-id')
      throw new Error(`A release needs the Home runtime, and it could not be resolved: ${error instanceof Error ? error.message : String(error)}`)
    return { runtime: 'thin-bun', binary: thin() }
  }
}

/** Why a build must not be published, from the record beside it, or null. */
export function releaseBuildProblem(record: { distribution?: string, runtime?: string }): string | null {
  if (record.distribution !== 'developer-id')
    return `it is a ${record.distribution || 'unrecorded'} build, not a Developer ID one`
  if (record.runtime !== 'home')
    return `its launcher is ${record.runtime || 'unrecorded'}, not the Home runtime`
  return null
}

export function compileThinMacosLauncher(outBinary: string, scratch: string, minimumSystemVersion = '13.0'): string {
  fs.mkdirSync(scratch, { recursive: true })
  const srcPath = path.join(scratch, 'launcher.c')
  fs.writeFileSync(srcPath, THIN_MACOS_LAUNCHER_C)
  execFileSync('xcrun', [
    'clang',
    '-O2',
    `-mmacosx-version-min=${minimumSystemVersion}`,
    srcPath,
    '-o',
    outBinary,
  ], { stdio: 'inherit' })
  fs.chmodSync(outBinary, 0o755)
  return outBinary
}

export function ensurePackagedApiUrl(craftAppJsonPath: string, port?: number): boolean {
  if (!port || !fs.existsSync(craftAppJsonPath))
    return false
  const craftApp = JSON.parse(fs.readFileSync(craftAppJsonPath, 'utf8')) as Record<string, unknown>
  if (craftApp.apiUrl)
    return false
  craftApp.apiUrl = `http://127.0.0.1:${port}`
  fs.writeFileSync(craftAppJsonPath, `${JSON.stringify(craftApp, null, 2)}\n`)
  return true
}

export async function bundleForBunThinLauncher(entrypoint: string): Promise<string> {
  const built = await Bun.build({
    entrypoints: [entrypoint],
    target: 'bun',
    format: 'esm',
    minify: true,
    define: {
      'import.meta.main': 'false',
    },
    plugins: [{
      name: 'thin-launcher-pruner',
      setup(build) {
        for (const regex of OPENFARM_PRUNED_PACKAGES) {
          build.onResolve({ filter: regex }, args => ({
            path: args.path,
            namespace: 'thin-pruned',
          }))
        }
        build.onLoad({ filter: /.*/, namespace: 'thin-pruned' }, () => ({
          contents: PRUNED_MODULE_SHIM,
          loader: 'js',
        }))
      },
    }],
  })
  if (!built.success)
    throw new Error(`Bundling ${entrypoint} for thin launcher failed: ${built.logs.map(l => l.message).join('; ')}`)
  const output = built.outputs[0]
  if (!output)
    throw new Error(`Bundling ${entrypoint} produced no output.`)
  return output.text()
}

export function buildOptimizedIcns(sourcePng: string, outIcns: string, scratch: string): void {
  const specs: Array<{ type: string, size: number }> = [
    { type: 'icp4', size: 16 },
    { type: 'icp5', size: 32 },
    { type: 'icp6', size: 64 },
    { type: 'ic07', size: 128 },
    { type: 'ic08', size: 256 },
    { type: 'ic09', size: 512 },
    { type: 'ic10', size: 1024 },
  ]

  fs.mkdirSync(scratch, { recursive: true })
  const chunks: Buffer[] = []
  for (const spec of specs) {
    const rawPng = path.join(scratch, `raw-${spec.size}.png`)
    execFileSync('sips', ['-z', String(spec.size), String(spec.size), sourcePng, '--out', rawPng], { stdio: 'ignore' })
    const pngBytes = fs.readFileSync(rawPng)
    const header = Buffer.alloc(8)
    header.write(spec.type, 0, 4, 'ascii')
    header.writeUInt32BE(8 + pngBytes.length, 4)
    chunks.push(header, pngBytes)
  }

  const totalLen = 8 + chunks.reduce((sum, b) => sum + b.length, 0)
  const fileHeader = Buffer.alloc(8)
  fileHeader.write('icns', 0, 4, 'ascii')
  fileHeader.writeUInt32BE(totalLen, 4)
  fs.mkdirSync(path.dirname(outIcns), { recursive: true })
  fs.writeFileSync(outIcns, Buffer.concat([fileHeader, ...chunks]))
}
