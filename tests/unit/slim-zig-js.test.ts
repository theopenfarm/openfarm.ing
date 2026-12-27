import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveSlimZigJs } from '../../scripts/slim-zig-js'

const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64'

describe('the slim zig-js engine a Mac build links', () => {
  let home: string
  let engine: string

  const addLibrary = (folder: string) => {
    mkdirSync(join(folder, 'lib'), { recursive: true })
    writeFileSync(join(folder, 'lib/libzig-js.a'), '')
  }
  const addSource = (folder: string) => {
    mkdirSync(join(folder, 'include'), { recursive: true })
    writeFileSync(join(folder, 'include/module.modulemap'), '')
  }

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'openfarm-engine-'))
    engine = join(home, '.cache/craft/toolchain', `zig-js-slim-${arch}-macos.13.0`)
    // A developer's own checkout, at whatever revision they work on.
    addSource(join(home, 'Code/Libraries/zig-js'))
  })
  afterEach(() => rmSync(home, { recursive: true, force: true }))

  it('comes with the source saved next to it, not the live checkout', () => {
    addLibrary(engine)
    addSource(join(engine, 'source'))
    expect(resolveSlimZigJs('13.0', {}, home)).toEqual({ source: join(engine, 'source'), library: join(engine, 'lib/libzig-js.a') })
  })

  it('stops when its source is missing instead of pairing it with another revision', () => {
    addLibrary(engine)
    expect(() => resolveSlimZigJs('13.0', {}, home)).toThrow(join(engine, 'source'))
  })

  it('leaves the choice to Craft when there is no slim engine', () => {
    expect(resolveSlimZigJs('13.0', {}, home)).toBeUndefined()
  })

  it('takes the source and library the environment names', () => {
    const other = join(home, 'other')
    addLibrary(other)
    addSource(join(other, 'source'))
    addSource(join(home, 'tag'))
    const library = join(other, 'lib/libzig-js.a')
    expect(resolveSlimZigJs('13.0', { CRAFT_ZIG_JS_LIB: library }, home)).toEqual({ source: join(other, 'source'), library })
    expect(resolveSlimZigJs('13.0', { CRAFT_ZIG_JS_LIB: library, CRAFT_ZIG_JS_SOURCE: join(home, 'tag') }, home)).toEqual({ source: join(home, 'tag'), library })
  })

  it('says so when the environment names a library that is not there', () => {
    expect(() => resolveSlimZigJs('13.0', { CRAFT_ZIG_JS_LIB: join(home, 'gone.a') }, home)).toThrow('CRAFT_ZIG_JS_LIB')
  })
})

describe('the zig-js revision GitHub builds', () => {
  const pin = (workflow: string) => {
    const text = readFileSync(join(import.meta.dir, '../../.github/workflows', workflow), 'utf8')
    return {
      commit: text.match(/ZIG_JS_COMMIT=([0-9a-f]{40})\n/)?.[1],
      cacheKey: text.match(/key: openfarm-zig-js-slim-([0-9a-f]{8})-/)?.[1],
    }
  }

  it('is the same for the release and for the test that clicks through the app', () => {
    const release = pin('release.yml')
    expect(release.commit).toBeDefined()
    expect(pin('native-e2e.yml')).toEqual(release)
    // The key names the revision, or the old engine would come back from the cache.
    expect(release.cacheKey).toBe(release.commit!.slice(0, 8))
  })
})
