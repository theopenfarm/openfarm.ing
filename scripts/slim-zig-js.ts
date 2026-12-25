import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'

/**
 * The slim zig-js engine for the Mac host, and the source it was built from.
 *
 * Craft compiles its Objective-C bridge from that source and links it against
 * the library, so the two must be one revision: a newer bridge calls functions
 * an older library does not have. They are kept together, one folder per target:
 *
 *   ~/.cache/craft/toolchain/zig-js-slim-<arch>-macos.<version>/
 *     lib/libzig-js.a
 *     source/            `include` and `src` of the revision the library is
 *
 * To update them, export a zig-js revision, build it with Craft's Zig, and
 * replace both folders:
 *
 *   zig build home-tool-bootstrap -j1 -Dtarget=<arch>-macos.<version> \
 *     -Doptimize=ReleaseSmall -Dslim=true --prefix <folder>
 *
 * `CRAFT_ZIG_JS_LIB` and `CRAFT_ZIG_JS_SOURCE` name another pair. Without a
 * slim engine the answer is undefined, and Craft builds its own pinned one.
 */
export function resolveSlimZigJs(
  minimumSystemVersion: string,
  env: Record<string, string | undefined> = process.env,
  home: string = homedir(),
): { source: string, library: string } | undefined {
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64'
  const envLib = env.CRAFT_ZIG_JS_LIB?.trim()
  const envSrc = env.CRAFT_ZIG_JS_SOURCE?.trim()
  const library = envLib
    ? resolve(envLib)
    : join(home, '.cache/craft/toolchain', `zig-js-slim-${arch}-macos.${minimumSystemVersion}`, 'lib/libzig-js.a')

  if (!existsSync(library)) {
    if (envLib)
      throw new Error(`CRAFT_ZIG_JS_LIB names a library that does not exist: ${library}`)
    return undefined
  }

  const source = envSrc ? resolve(envSrc) : join(dirname(dirname(library)), 'source')
  if (!existsSync(join(source, 'include/module.modulemap'))) {
    throw new Error(
      `The zig-js source for ${library} is missing. Save \`include\` and \`src\` of the revision it was built from in ${source}, or set CRAFT_ZIG_JS_SOURCE to a checkout of that revision.`,
    )
  }
  return { source, library }
}
