import { describe, expect, it } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import desktopConfig from '../../config/desktop'
import mobileConfig from '../../config/mobile'
import { formatConfidencePct } from '../../resources/functions/openfarm-tones'
import {
  buildFieldDigestMarkdown,
  computeReadinessScore,
  maskToken,
  normalizeFarmUrl,
  sortDetections,
} from '../../resources/native/openfarm-client'

const root = resolve(import.meta.dir, '../..')

describe('Open Farming native desktop and mobile configuration', () => {
  it('configures the pure native Craft AppKit macOS host matching the BugHQ shell', () => {
    const mac = desktopConfig.macos!
    expect(mac.appName).toBe('Open Farming')
    expect(mac.bundleId).toBe('ing.openfarm.app')
    expect(mac.nativeScreens).toEqual(['Main', 'Settings'])
    expect(mac.nativeScreensDir).toBe('resources/native/desktop')
    expect(mac.initialScreen).toBe('Main')
    expect(mac.window?.titlebarStyle).toBe('transparent')
    expect(mac.window?.trafficLights).toEqual([16, 16])
    expect(mac.version).toMatch(/^\d+\.\d+\.\d+$/)
    expect(existsSync(resolve(root, mac.icon!))).toBe(true)
  })

  it('configures native iOS TestFlight delivery on ing.openfarm.app', () => {
    const ios = mobileConfig.ios!
    expect(ios.appName).toBe('Open Farming')
    expect(ios.bundleId).toBe('ing.openfarm.app')
    expect(ios.renderer).toBe('native')
    expect(ios.testFlightGroups).toEqual(['Team'])
    expect(ios.nativeScreensDir).toBe('resources/native/mobile')
    expect(ios.version).toMatch(/^\d+\.\d+\.\d+$/)
  })

  it('reuses STX SplitView and @stacksjs/components SettingsWindow without em-dashes', () => {
    const mainStx = readFileSync(resolve(root, 'resources/native/desktop/Main.stx'), 'utf8')
    const settingsStx = readFileSync(resolve(root, 'resources/native/desktop/Settings.stx'), 'utf8')
    expect(mainStx).toContain('<SplitView')
    expect(mainStx).toContain('rootCanvasStyle()')
    expect(mainStx).toContain('workspace-switcher')
    expect(mainStx).not.toContain('—')
    expect(settingsStx).toContain('<SettingsWindow')
    expect(settingsStx).toContain('<SettingsUpdateRow')
    expect(settingsStx).not.toContain('—')
  })

  it('pins every Pantry action in every workflow to one full commit', () => {
    const pins = new Set<string>()
    for (const file of new Bun.Glob('.github/**/*.yml').scanSync({ cwd: root, dot: true })) {
      for (const match of readFileSync(resolve(root, file), 'utf8').matchAll(/uses:\s*pantry-pm\/pantry\/[\w/-]+@(\S+)/g))
        pins.add(match[1]!)
    }
    expect(pins.size).toBe(1)
    expect([...pins][0]).toMatch(/^[0-9a-f]{40}$/)
  })

  it('wires Pantry registry, TestFlight, and RC prerelease support in release.yml', () => {
    const yml = readFileSync(resolve(root, '.github/workflows/release.yml'), 'utf8')
    expect(yml).toMatch(/pantry-pm\/pantry\/packages\/action@[0-9a-f]{40}\b/)
    expect(yml).toContain('release-pantry-domain: openfarm.ing')
    expect(yml).toContain('release-app-store-bundle-id: ing.openfarm.app')
    expect(yml).toContain('release-app-store-testflight-group: Team')
    expect(yml).toContain('release-prerelease: auto')
    expect(yml).toContain('bundle_version="${version%%-*}"')
  })
})

describe('Open Farming native client helpers', () => {
  it('computes readiness score and sorts detections by severity', () => {
    const detections = [
      { id: 1, kind: 'weed', label: 'Thistle', severity: 'low', status: 'open', field: 'East', foundOn: '2026-12-10' },
      { id: 2, kind: 'disease', label: 'Rust', severity: 'high', status: 'open', field: 'North', foundOn: '2026-12-12' },
    ]
    const flights = [
      { id: 1, field: 'North', purpose: 'weed-mapping', status: 'complete', flownOn: '2026-12-12', hectares: 42, detections: 2 },
    ]
    expect(computeReadinessScore(detections, flights)).toBe(90)
    expect(computeReadinessScore([], flights)).toBe(100)
    expect(computeReadinessScore([], [{ ...flights[0]!, status: 'scheduled' }])).toBeNull()
    expect(sortDetections(detections, 'severity')[0]?.id).toBe(2)
    expect(buildFieldDigestMarkdown(detections, { farmName: 'North Farm', hostUrl: 'https://openfarm.ing', filterLabel: 'open' }))
      .toContain('[HIGH] Rust')
  })

  it('shows only a confidence that was recorded', () => {
    expect([0.934, 0, null, undefined].map(value => formatConfidencePct(value))).toEqual(['93%', 'Not recorded', 'Not recorded', 'Not recorded'])
  })

  it('normalizes host URLs and masks tokens safely', () => {
    expect(normalizeFarmUrl('openfarm.ing/')).toBe('https://openfarm.ing')
    expect(maskToken('')).toBe('Demo mode (no token)')
    expect(maskToken('of_live_1234567890abcdef')).toBe('of_liv••••cdef')
  })
})
