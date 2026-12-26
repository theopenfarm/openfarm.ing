import { describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HOME_ASSETS, HOME_TAG, HOME_VERSION, resolveHomeRuntime, sha256File } from '../../scripts/home-app-bundle'

describe('home runtime', () => {
  it('pins the single home release with valid SHA-256 digests', () => {
    expect(HOME_TAG).toBe(`v${HOME_VERSION}`)
    for (const target of ['darwin-arm64', 'linux-x64', 'windows-x64'] as const) {
      const asset = HOME_ASSETS[target]
      expect(asset.url).toBe(`https://github.com/home-lang/home/releases/download/${HOME_TAG}/${asset.filename}`)
      expect(asset.filename).toStartWith(`home-${target}.`)
      expect(asset.sha256).toMatch(/^[0-9a-f]{64}$/)
    }
  })

  it('refuses a cached or downloaded archive that does not match its pinned digest', async () => {
    const cacheDir = mkdtempSync(join(tmpdir(), 'openfarm-home-cache-'))
    const archive = join(cacheDir, HOME_ASSETS['darwin-arm64'].filename)
    writeFileSync(archive, 'tampered')
    const realFetch = globalThis.fetch
    const requested: string[] = []
    globalThis.fetch = (async (url: string) => {
      requested.push(String(url))
      return new Response('also tampered')
    }) as unknown as typeof fetch
    try {
      await expect(resolveHomeRuntime('darwin-arm64', { cacheDir })).rejects.toThrow('SHA-256 mismatch')
      expect(requested).toEqual([HOME_ASSETS['darwin-arm64'].url])
      expect(existsSync(archive)).toBe(false)
      expect(readdirSync(cacheDir)).toEqual([])
    }
    finally {
      globalThis.fetch = realFetch
      rmSync(cacheDir, { recursive: true, force: true })
    }
  })

  it('unpacks the binary from both archive formats', async () => {
    const cacheDir = mkdtempSync(join(tmpdir(), 'openfarm-home-unpack-'))
    const saved = { ...HOME_ASSETS }
    const realFetch = globalThis.fetch
    globalThis.fetch = (async () => new Response('missing', { status: 404 })) as unknown as typeof fetch
    try {
      for (const target of ['darwin-arm64', 'windows-x64'] as const) {
        const asset = HOME_ASSETS[target]
        const source = mkdtempSync(join(cacheDir, 'source-'))
        writeFileSync(join(source, asset.binary), `binary for ${target}`)
        const archive = join(cacheDir, asset.filename)
        if (asset.filename.endsWith('.zip'))
          execFileSync('zip', ['-qj', archive, join(source, asset.binary)])
        else
          execFileSync('tar', ['-czf', archive, '-C', source, asset.binary])
        HOME_ASSETS[target] = { ...asset, sha256: sha256File(archive) }
        const binary = await resolveHomeRuntime(target, { cacheDir })
        expect(binary).toEndWith(target === 'windows-x64' ? 'home-windows-x64.exe' : 'home-darwin-arm64')
        expect(readFileSync(binary, 'utf8')).toBe(`binary for ${target}`)
      }
    }
    finally {
      Object.assign(HOME_ASSETS, saved)
      globalThis.fetch = realFetch
      rmSync(cacheDir, { recursive: true, force: true })
    }
  })
})
