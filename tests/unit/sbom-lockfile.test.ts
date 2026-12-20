import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'bun:test'
import { buildProjectCycloneDxSbom } from '../../app/Support/security/cra-sbom-slsa'

/**
 * The bill of materials lists what the application runs on, at the versions
 * installed, from the lockfile rather than the ranges package.json asks for.
 */
const dirs: string[] = []
function project(lockfile?: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'open-farming-sbom-'))
  dirs.push(dir)
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'farm-app', version: '2.0.0', dependencies: { alpha: '^1.0.0', beta: '~2.1.0' }, devDependencies: { lint: '^9.0.0' } }))
  if (lockfile)
    writeFileSync(join(dir, 'bun.lock'), lockfile)
  return dir
}
afterAll(() => dirs.forEach(dir => rmSync(dir, { recursive: true, force: true })))

// Trailing commas, as Bun writes the file.
const LOCKFILE = `{
  "lockfileVersion": 1,
  "workspaces": {
    "": {
      "name": "farm-app",
      "dependencies": { "alpha": "^1.0.0", "beta": "~2.1.0", },
      "devDependencies": { "lint": "^9.0.0", },
    },
  },
  "packages": {
    "alpha": ["alpha@1.4.2", "", { "dependencies": { "shared": "^1.0.0", "@scope/tool": "^3.0.0" }, "optionalDependencies": { "native-addon": "^1.0.0" } }, "sha512-${Buffer.from('alpha').toString('base64')}"],
    "beta": ["beta@2.1.7", "", { "dependencies": { "shared": "^2.0.0" }, "peerDependencies": { "peer": "*" } }, "sha512-${Buffer.from('beta').toString('base64')}"],
    "beta/shared": ["shared@2.0.1", "", {}, "sha512-${Buffer.from('shared2').toString('base64')}"],
    "shared": ["shared@1.9.0", "", {}, "sha512-${Buffer.from('shared1').toString('base64')}"],
    "@scope/tool": ["@scope/tool@3.2.0", "", { "dependencies": { "shared": "^3.0.0" } }, "sha256-${Buffer.from('tool').toString('base64')}"],
    "@scope/tool/shared": ["shared@3.0.0", "", {}, ""],
    "peer": ["peer@1.0.0", "", {}, ""],
    "lint": ["lint@9.3.0", "", { "dependencies": { "lint-only": "*" } }, ""],
    "lint-only": ["lint-only@1.0.0", "", {}, ""],
  },
}`

describe('buildProjectCycloneDxSbom', () => {
  it('lists every runtime package at the version installed, and no development tooling', () => {
    const sbom = buildProjectCycloneDxSbom(project(LOCKFILE))
    expect(sbom.metadata.component).toEqual({ type: 'application', name: 'farm-app', version: '2.0.0' })
    expect(sbom.components.map(c => `${c.name}@${c.version}`)).toEqual([
      '@scope/tool@3.2.0',
      'alpha@1.4.2',
      'beta@2.1.7',
      'peer@1.0.0',
      // Each dependent gets the copy nested under it, the rest the hoisted one.
      'shared@1.9.0',
      'shared@2.0.1',
      'shared@3.0.0',
    ])
  })

  it('names each package by purl and carries the lockfile integrity hash', () => {
    const sbom = buildProjectCycloneDxSbom(project(LOCKFILE))
    const tool = sbom.components.find(c => c.name === '@scope/tool')!
    expect(tool.purl).toBe('pkg:npm/%40scope/tool@3.2.0')
    expect(tool['bom-ref']).toBe(tool.purl)
    expect(tool.hashes).toEqual([{ alg: 'SHA-256', content: Buffer.from('tool').toString('hex') }])
    expect(sbom.components.find(c => c.name === 'alpha')!.hashes).toEqual([{ alg: 'SHA-512', content: Buffer.from('alpha').toString('hex') }])
    expect(sbom.components.find(c => c.name === 'peer')!.hashes).toBeUndefined()
    expect(sbom.digestSha256).toMatch(/^[a-f0-9]{64}$/)
  })

  it('falls back to the declared runtime dependencies when there is no lockfile', () => {
    const sbom = buildProjectCycloneDxSbom(project())
    expect(sbom.components.map(c => `${c.name}@${c.version}`)).toEqual(['alpha@1.0.0', 'beta@2.1.0'])
  })

  it("reads this repository's own lockfile completely", () => {
    const sbom = buildProjectCycloneDxSbom()
    expect(sbom.components.length).toBeGreaterThan(100)
    expect(sbom.components.every(c => c.hashes?.length === 1)).toBe(true)
    expect(sbom.components.some(c => c.name === 'stacks')).toBe(true)
  })
})
