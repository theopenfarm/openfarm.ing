import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import type { CraftApp } from './besting'
import { craft, stacks, stx } from './besting'

const ROOT = resolve(import.meta.dir, '../..')
const E2E_OUT_DIR = join(ROOT, 'storage/framework/desktop/macos-e2e')
const E2E_APP_PATH = join(E2E_OUT_DIR, 'Open Farming.app')

function totalDirBytes(dir: string): number {
  let sum = 0
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory())
      sum += totalDirBytes(full)
    else
      sum += statSync(full).size
  }
  return sum
}

/** Print everything on the screen when a step fails: the driver's own message stops after twenty texts. */
async function showingScreenOnFailure(app: CraftApp, drive: () => Promise<void>): Promise<void> {
  try {
    await drive()
  }
  catch (error) {
    console.error(`On screen:\n${app.visibleTexts().join('\n')}`)
    throw error
  }
}

// Builds and launches the real app, so it runs only when asked for
// (`bun run test:e2e`), never as part of `buddy test` on a Mac.
describe.skipIf(process.platform !== 'darwin' || process.env.OPENFARM_E2E !== '1')('Open Farming Native macOS E2E (Craft AppKit + Home runtime)', () => {
  beforeAll(async () => {
    const needsBuild = process.env.OPENFARM_E2E_REBUILD === '1'
      || !existsSync(join(E2E_APP_PATH, 'Contents/MacOS/Open Farming'))
      || !existsSync(join(E2E_APP_PATH, 'Contents/MacOS/craft-runtime'))
    if (!needsBuild)
      return
    const build = Bun.spawn(
      ['bun', 'scripts/build-desktop-home.ts', '--distribution', 'development', '--test-driver', '--output-dir', E2E_OUT_DIR],
      { cwd: ROOT, stdout: 'pipe', stderr: 'pipe', env: { ...process.env, CRAFT_TEST_DRIVER: '1' } },
    )
    const [code, stdout, stderr] = await Promise.all([
      build.exited,
      new Response(build.stdout).text(),
      new Response(build.stderr).text(),
    ])
    if (code !== 0)
      throw new Error(`build-desktop-home.ts (--test-driver) failed (exit ${code}):\n${stdout}\n${stderr}`)
  }, 150_000)

  afterAll(() => {
    // Keep E2E_OUT_DIR artifact cached for fast re-runs; per-test scratch dirs clean up in finally blocks
  })

  it('compiles Main.stx, Settings.stx, and mobile screens cleanly via besting stx.compileScreen', async () => {
    const main = await stx.compileScreen(join(ROOT, 'resources/native/desktop/Main.stx'), {
      componentsDir: join(ROOT, 'resources/components'),
      platform: 'macos',
    })
    main
      .assertNoErrors()
      .assertHasComponent('SplitView')
      .assertHasProp('autosaveName', 'openfarm-detections-split-v1')
      .assertHasProp('testID', 'detections-split')

    const settings = await stx.compileScreen(join(ROOT, 'resources/native/desktop/Settings.stx'), {
      componentsDir: join(ROOT, 'resources/components'),
      platform: 'macos',
    })
    settings.assertNoErrors()

    for (const screen of ['Home', 'Detections', 'Fields', 'Security', 'More', 'Herding', 'Fleet', 'Briefing', 'FirePass', 'Settings']) {
      const mobile = await stx.compileScreen(join(ROOT, `resources/native/mobile/${screen}.stx`), {
        componentsDir: join(ROOT, 'resources/components'),
        platform: 'ios',
      })
      mobile.assertNoErrors()
    }
  })

  it('produces a compact pure-Craft + Home Open Farming.app bundle (< 30 MB, zero Bun, zero WebKit)', () => {
    expect(existsSync(E2E_APP_PATH)).toBe(true)
    const totalMb = totalDirBytes(E2E_APP_PATH) / (1024 * 1024)
    const agentMb = statSync(join(E2E_APP_PATH, 'Contents/MacOS/Open Farming')).size / (1024 * 1024)
    const hostMb = statSync(join(E2E_APP_PATH, 'Contents/MacOS/craft-runtime')).size / (1024 * 1024)
    const bundleKb = statSync(join(E2E_APP_PATH, 'Contents/Resources/launcher.bundle.js.zst')).size / 1024

    // `home` is one binary for the runtime and the compiler, about 20 MB.
    expect(totalMb).toBeLessThan(30)
    expect(agentMb).toBeLessThan(22)
    expect(hostMb).toBeLessThan(6.5)
    expect(bundleKb).toBeLessThan(40)
  })

  it('verifies home /native/session launch-token security, discovery cache, and scanRoots boundary E2E', async () => {
    const agent = await craft.probeAgent({ appPath: E2E_APP_PATH, timeout: 15_000 })
    try {
      await agent.assertRejectsUnauthenticated('/__desktop/local-projects')

      const projects = await agent.get<{ profiles: unknown[], scanRoots: string[] }>('/__desktop/local-projects')
      expect(projects.status).toBe(200)
      expect(Array.isArray(projects.body.profiles)).toBe(true)
      expect(projects.body.profiles.length).toBeGreaterThanOrEqual(1)

      // Warm cache lookup must be fast
      const t0 = Date.now()
      const projectsWarm = await agent.get<{ profiles: unknown[] }>('/__desktop/local-projects')
      expect(projectsWarm.status).toBe(200)
      expect(Date.now() - t0).toBeLessThan(250)

      // Out-of-home scanRoots must be refused
      const badRoot = await agent.post<{ ok: boolean }>('/__desktop/settings', { scanRoots: ['/etc'] })
      expect(badRoot.status).toBe(400)
    }
    finally {
      await agent.close()
    }
  }, 30_000)

  it('launches live Open Farming.app, drags SplitView, triages detections, schedules flights, switches security mode, and captures dark screenshot E2E', async () => {
    const nowIso = new Date().toISOString()

    const detectionsState = [
      {
        id: 101,
        kind: 'weed',
        label: 'Black-grass patch near north drainage',
        severity: 'high',
        status: 'open',
        field: 'North Parcel',
        foundOn: '2026-12-19',
        confidence: 0.96,
        hectares: 1.4,
      },
      {
        id: 102,
        kind: 'disease',
        label: 'Septoria leaf blotch onset',
        severity: 'medium',
        status: 'open',
        field: 'East Slope',
        foundOn: '2026-12-18',
        confidence: 0.89,
        hectares: 0.8,
      },
    ]

    const flightsState = [
      {
        id: 201,
        field: 'North Parcel',
        purpose: 'weed-mapping',
        status: 'complete',
        flownOn: '2026-12-19',
        hectares: 42,
        detections: 2,
      },
    ]

    const fieldsState = [
      {
        id: 1,
        name: 'North Parcel',
        crop: 'Winter Wheat',
        hectares: 42,
        status: 'active',
        lastFlown: '2026-12-19',
        detections: 1,
        treatedHectares: 18,
      },
      {
        id: 2,
        name: 'East Slope',
        crop: 'Winter Barley',
        hectares: 28,
        status: 'active',
        lastFlown: '2026-12-18',
        detections: 1,
        treatedHectares: 12,
      },
    ]

    const capabilitiesState = [
      {
        key: 'detect',
        capabilities: [
          {
            slug: 'weed-mapping',
            name: 'Weed Mapping',
            category: 'detect',
            tagline: 'Pinpoint weed patches down to 2 cm GSD.',
            status: 'active',
            cadenceDays: 14,
            fieldNames: ['North Parcel'],
            lastFlown: '2026-12-19',
            flights: 6,
          },
        ],
      },
      {
        key: 'act',
        capabilities: [
          {
            slug: 'targeted-weed-control',
            name: 'Targeted Weed Control',
            category: 'act',
            tagline: 'Spot-treat only flagged patches.',
            status: 'paused',
            cadenceDays: 14,
            fieldNames: ['North Parcel'],
            lastFlown: '2026-12-15',
            flights: 3,
          },
        ],
      },
    ]

    const herdingState = [
      {
        id: 301,
        herdName: 'Alpine Herd North',
        fromField: 'Upper Meadow',
        toField: 'East Slope',
        status: 'planned',
        scheduledFor: '2026-12-20 07:30',
        welfareScore: 98,
      },
    ]

    let securityMode = 'working_day'
    let haltCount = 0
    let loneWorkerActive = false
    let loneWorkerCheckIns = 0
    let loneWorkerStart: Record<string, unknown> = {}
    let herdingAborts = 0

    await stacks.withServer({
      fetch: async (req) => {
        const url = new URL(req.url)
        if (url.pathname === '/health')
          return Response.json({ ok: true })

        if (url.pathname === '/api/native/dashboard') {
          return Response.json({
            authenticated: true,
            mode: 'live',
            fetchedAt: nowIso,
            user: { id: 1, name: 'Chris Breuer', email: 'chris@openfarm.ing' },
            farm: { id: 1, name: 'Gut Hof E2E', region: 'Bavaria', hectares: 70, segment: 'arable' },
            farms: [{ id: 1, name: 'Gut Hof E2E', region: 'Bavaria', hectares: 70, segment: 'arable' }],
            totals: { fields: fieldsState.length, hectares: 70, detections: detectionsState.length, treatedHectares: 30 },
            fields: fieldsState,
            flights: flightsState,
            detections: detectionsState,
            capabilities: capabilitiesState,
            herdingMoves: herdingState,
          })
        }

        const detMatch = url.pathname.match(/^\/api\/native\/detections\/(\d+)$/)
        if (detMatch && req.method === 'POST') {
          const id = Number(detMatch[1])
          const body = await req.json().catch(() => ({})) as { intent?: string }
          const det = detectionsState.find(d => d.id === id)
          if (!det)
            return Response.json({ ok: false, message: 'Not found' }, { status: 404 })
          det.status = body.intent === 'treated' ? 'treated' : (body.intent === 'dismiss' ? 'dismissed' : 'open')
          return Response.json({ ok: true, status: det.status })
        }

        if (url.pathname === '/api/native/flights' && req.method === 'POST') {
          const body = await req.json().catch(() => ({})) as { field_id?: number, purpose?: string }
          const fld = fieldsState.find(f => f.id === Number(body.field_id))
          flightsState.unshift({
            id: 200 + flightsState.length + 1,
            field: fld?.name || 'North Parcel',
            purpose: String(body.purpose || 'targeted-weed-control'),
            status: 'scheduled',
            flownOn: 'Queued',
            hectares: fld?.hectares || 42,
            detections: 0,
          })
          return Response.json({ ok: true, status: 'scheduled' })
        }

        if (url.pathname === '/api/native/capabilities' && req.method === 'POST') {
          const body = await req.json().catch(() => ({})) as { slug?: string, intent?: string }
          const nextStatus = body.intent === 'enable' ? 'active' : (body.intent === 'pause' ? 'paused' : 'off')
          for (const g of capabilitiesState) {
            for (const c of g.capabilities) {
              if (c.slug === body.slug)
                c.status = nextStatus
            }
          }
          return Response.json({ ok: true, status: nextStatus })
        }

        const herdAbortMatch = url.pathname.match(/^\/api\/herding\/(\d+)\/(authorise|start|abort)$/)
        if (herdAbortMatch && req.method === 'POST') {
          const moveId = Number(herdAbortMatch[1])
          const act = herdAbortMatch[2]
          const mv = herdingState.find(m => m.id === moveId)
          if (!mv)
            return Response.json({ ok: false, message: 'Move not found' }, { status: 404 })
          if (act === 'abort') {
            herdingAborts += 1
            mv.status = 'aborted'
          }
          else if (act === 'authorise') {
            mv.status = 'authorised'
          }
          else if (act === 'start') {
            mv.status = 'flying'
          }
          return Response.json({ ok: true, status: mv.status })
        }

        if (url.pathname === '/api/security') {
          return Response.json({
            data: {
              mode: securityMode,
              modeLabel: securityMode,
              metrics: { sensorsOnline: 6, sensorsTotal: 6, openIncidents: 1, legalHolds: 0, purgedCount: 0, complianceReady: true },
              incidents: [
                {
                  id: 901,
                  threatKind: 'perimeter_gate',
                  subject: 'East Barn Gate Opened',
                  severity: 'high',
                  escalationTier: 2,
                  status: 'open',
                  zoneLabel: 'East Machinery Yard',
                  summary: 'Unscheduled gate contact trigger verified by thermal perimeter camera.',
                },
              ],
              zones: [],
            },
          })
        }

        if (url.pathname === '/api/security/lone-worker' && req.method === 'POST') {
          const body = await req.json().catch(() => ({})) as { operation?: string, taskType?: string, locationLabel?: string, ropsAndPtoChecked?: boolean }
          if (body.operation === 'start') {
            loneWorkerStart = body
            loneWorkerActive = true
            return Response.json({ ok: true, data: { id: 'lw-e2e-42', active: true } })
          }
          if (body.operation === 'check_in') {
            loneWorkerCheckIns += 1
            return Response.json({ ok: true, data: { id: 'lw-e2e-42', checkIns: loneWorkerCheckIns } })
          }
          if (body.operation === 'list')
            return Response.json({ ok: true, data: { worker: 'e2e@example.test', sessions: loneWorkerActive ? [{ id: 'lw-e2e-42', workerId: 'e2e@example.test', status: 'active' }] : [] } })
          if (body.operation === 'close') {
            loneWorkerActive = false
            return Response.json({ ok: true, data: { ended: true } })
          }
          return Response.json({ ok: false, message: 'Unknown lone-worker op' }, { status: 400 })
        }

        if (url.pathname === '/api/agronomy/briefing' && req.method === 'POST') {
          return Response.json({
            data: {
              farmName: 'Gut Hof E2E',
              overallStatus: 'advisories_present',
              summary: '1 PHI/REI advisory on North Parcel; all other safety gates clear.',
              generatedAt: nowIso,
              items: [
                {
                  category: 'phi_rei',
                  severity: 'advisory',
                  headline: 'North Parcel 24h REI window active',
                  recommendation: 'Delay livestock entry until 18:00 local time.',
                  citation: 'BVL-REI-2026-041',
                },
              ],
            },
          })
        }

        if (url.pathname === '/api/security/emergency-pass' && req.method === 'POST') {
          return Response.json({
            data: {
              id: 'pass-e2e',
              url: `${url.origin}/emergency/pass/feuerwehr-e2e-4h`,
              expiresAt: nowIso,
            },
          })
        }

        if (url.pathname === '/api/security/mode' && req.method === 'POST') {
          const body = await req.json().catch(() => ({})) as { mode?: string }
          if (body.mode)
            securityMode = body.mode
          return Response.json({ ok: true, mode: securityMode })
        }

        if (url.pathname === '/api/emergency/halt' && req.method === 'POST') {
          haltCount += 1
          return Response.json({ ok: true, halted: true, message: `Emergency Fleet Halt executed (#${haltCount}).` })
        }

        if (url.pathname === '/api/fleet/summary') {
          return Response.json({
            data: {
              airworthyCount: 2,
              groundedCount: 1,
              assets: [
                { id: 1, name: 'Scout Hex-01', serial: 'OF-HEX-001', status: 'ready', airworthiness: { dispatchPermitted: true, blockingReasons: [] } },
                { id: 2, name: 'OFR-1 Rover', serial: 'OF-OFR-002', status: 'maintenance', airworthiness: { dispatchPermitted: false, blockingReasons: ['Battery cycle check due'] } },
              ],
            },
          })
        }

        return Response.json({ ok: false, message: 'Not found' }, { status: 404 })
      },
    }, async (mockApi) => {
      const sandboxDir = mkdtempSync(join(tmpdir(), 'openfarm-e2e-live-'))
      const appName = `OpenFarmingE2E-${process.pid}-${Date.now().toString(36)}`
      const dataDir = join(homedir(), 'Library/Application Support', appName)
      const logFile = join(homedir(), 'Library/Logs', `${appName}.log`)
      const stacksConfigDir = join(sandboxDir, 'stacks')
      mkdirSync(dataDir, { recursive: true })
      mkdirSync(stacksConfigDir, { recursive: true })

      writeFileSync(join(dataDir, 'desktop-settings.json'), JSON.stringify({
        autoScan: false,
        scanRoots: [ROOT],
        refreshIntervalSec: 0,
      }))
      writeFileSync(join(dataDir, 'desktop-profiles.json'), JSON.stringify({
        activeId: 'openfarming:e2e:gut-hof',
        profiles: [{
          id: 'openfarming:e2e:gut-hof',
          name: 'Gut Hof E2E',
          url: mockApi.url,
          token: 'of_live_e2e_test_token',
          farm: 'gut-hof',
          localPath: ROOT,
          updatedAt: nowIso,
        }],
      }))

      const portProbe = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('') })
      const agentPort = portProbe.port ?? 47951
      portProbe.stop(true)

      const manifestPath = join(sandboxDir, 'desktop-agent.json')
      writeFileSync(manifestPath, JSON.stringify({
        appName,
        bundleId: 'ing.openfarm.app.e2e',
        version: '1.0.0',
        host: join(E2E_APP_PATH, 'Contents/MacOS/craft-runtime'),
        nativeBundle: join(E2E_APP_PATH, 'Contents/Resources/native-screen.js'),
        hostArguments: [
          '--title',
          'Open Farming',
          '--route',
          'Main',
          '--titlebar-style',
          'transparent',
          '--width',
          '1220',
          '--height',
          '780',
          '--min-width',
          '920',
          '--min-height',
          '580',
          '--traffic-lights',
          '16,16',
        ],
        port: agentPort,
        appRoutes: false,
      }))

      Bun.spawnSync(['defaults', 'delete', 'ing.openfarm.app.e2e'], { stdout: 'ignore', stderr: 'ignore' })

      try {
        await craft.withApp({
          appPath: E2E_APP_PATH,
          timeout: 20_000,
          requireSession: true,
          env: {
            STACKS_DESKTOP_AGENT_MANIFEST: manifestPath,
            XDG_CONFIG_HOME: sandboxDir,
            // Not GitHub's own zone (UTC), and half an hour off every full one.
            TZ: 'Asia/Kolkata',
          },
        }, app => showingScreenOnFailure(app, async () => {
          // 1. Pure native AppKit (zero WebViews), session authorized, zero JS errors
          app
            .assertPureNative()
            .assertNoSessionError()
            .assertNoErrors()

          // macOS narrows a new window to the screen, and GitHub's Mac has one 1024 points wide. Give the
          // window the size the app asks for, or the detail pane's minimum stops the divider at 415.
          await app.resize(1220, 780)

          // 2. Overview hydrates live mock holding telemetry
          await app.waitForText('Gut Hof E2E')
          await app.waitForText('What needs you today')
          await app.waitForNode('today-urgent')

          // The clock runs in the Mac's time zone: the engine has no zone tables and must ask the system.
          await app.waitForText('As of ')
          const clock = app.visibleTexts().join('\n').match(/As of (\d{2}):(\d{2})/)
          expect(clock).not.toBeNull()
          const shown = Number(clock![1]) * 60 + Number(clock![2])
          const inKolkata = (Math.floor(Date.now() / 60_000) + 330) % 1440
          expect((inKolkata - shown + 1440) % 1440).toBeLessThan(5)

          // 3. Problems: draggable CraftMacSplit
          await app.press('nav-detections')
          const splitNode = await app.waitForNode('detections-split')
          expect(splitNode.nativeClass).toBe('CraftMacSplit')
          expect(splitNode.paneSizes?.length).toBe(2)

          const afterNarrow = await app.dragSplit('detections-split', 340)
          expect(afterNarrow.length).toBe(2)
          expect(Math.abs(afterNarrow[0]! - 340)).toBeLessThan(20)

          const afterWide = await app.dragSplit('detections-split', 480)
          expect(afterWide.length).toBe(2)
          expect(afterWide[0]!).toBeGreaterThan(afterNarrow[0]! + 100)

          // The problem opens beside the list, with zero broken SF Symbols
          await app.press('det-row-101')
          await app.waitForText('Not a problem')
          const mainNodes = app.snapshot()?.windows?.[0]?.nodes ?? []
          expect(JSON.stringify(mainNodes)).not.toContain('questionmark.square.dashed')

          // 4. A problem is done, found under Finished, and opened again
          await app.press('btn-mark-treated')
          await app.waitForText('Black-grass patch near north drainage is done. You find it under Finished.')
          await app.press('filter-finished')
          await app.waitForNode('det-row-101')
          await app.press('det-row-101')
          await app.press('btn-reopen')
          await app.waitForText('Black-grass patch near north drainage is open again.')
          await app.press('filter-open')
          await app.waitForNode('det-row-101')

          // 5. The folded search, and the copied list on the real NSPasteboard
          await app.press('detections-search-toggle')
          await app.waitForNode('detections-search')
          await app.fill('detections-search', 'Septoria')
          await app.waitForNode('det-row-102')
          await app.fill('detections-search', '')
          const prevClipboard = Bun.spawnSync(['pbpaste']).stdout.toString()
          try {
            await app.press('copy-digest')
            await app.waitForText('List copied')
            const copied = Bun.spawnSync(['pbpaste']).stdout.toString()
            expect(copied).toContain('Gut Hof E2E - Problems to look at')
            expect(copied).toContain('Black-grass patch near north drainage')
          }
          finally {
            Bun.spawnSync(['pbcopy'], { stdin: new TextEncoder().encode(prevClipboard) })
          }

          // 6. Flights, Fields, Capabilities, Herding, Security (mode + 2-step Emergency Halt), Fleet
          await app.press('nav-flights')
          await app.waitForText('Over which field?')
          await app.press('btn-book-flight')
          await app.waitForText('First choose what we should look for.')
          await app.press('purpose-targeted-weed-control')
          await app.press('sched-field-1')
          await app.press('btn-book-flight')
          await app.waitForText('Booked: a flight over North Parcel (Weeds).')

          await app.press('nav-fields')
          await app.waitForText('Winter Wheat')

          await app.press('nav-more')
          await app.press('nav-capabilities')
          await app.waitForText('Weed Mapping')

          await app.press('nav-more')
          await app.press('nav-herding')
          await app.waitForText('Alpine Herd North')
          // Nothing can be stopped before somebody has said yes to it.
          await app.press('btn-herding-authorise-301')
          await app.waitForText('Click again to say yes')
          await app.press('btn-herding-authorise-301')
          await app.waitForText('Your yes is saved.')
          await app.press('btn-herding-abort-301')
          await app.waitForText('Click again to stop')
          await app.press('btn-herding-abort-301')
          await app.waitForText('The move has been stopped.')
          expect(herdingAborts).toBe(1)

          await app.press('nav-security')
          await app.waitForText('Farm security')
          await app.waitForText('East Barn Gate Opened')
          await app.press('sec-mode-night')
          await app.waitForText('The farm is now set to: Night watch.')
          // The first press opens the checklist; nothing starts until the worker fills it in.
          await app.press('btn-lone-worker-primary')
          await app.waitForText('What will you be doing?')
          await app.press('btn-lone-worker-primary')
          await app.waitForText('First choose what you will be doing.')
          expect(loneWorkerActive).toBe(false)
          await app.press('lone-task-remote_pasture_fencing')
          await app.fill('lone-location', 'Hill paddock')
          await app.press('btn-lone-worker-primary')
          await app.waitForText('Check the tractor\'s roll bar and PTO guard, then tick the box.')
          expect(loneWorkerActive).toBe(false)
          await app.press('lone-rops-pto')
          await app.press('btn-lone-worker-primary')
          await app.waitForText('The timer is running.')
          expect(loneWorkerActive).toBe(true)
          expect(loneWorkerStart).toMatchObject({ taskType: 'remote_pasture_fencing', locationLabel: 'Hill paddock', ropsAndPtoChecked: true })
          await app.press('btn-lone-worker-primary')
          await app.waitForText('Good. Tell us again in 30 minutes.')
          expect(loneWorkerCheckIns).toBe(1)
          await app.press('btn-lone-worker-end')
          await app.waitForText('The timer has stopped.')
          expect(loneWorkerActive).toBe(false)
          await app.press('btn-emergency-halt')
          await app.waitForText('Click the red button once more')
          await app.press('btn-emergency-halt')
          await app.waitForText('Emergency Fleet Halt executed (#1).')

          await app.press('nav-more')
          await app.press('nav-fleet')
          await app.waitForText('Scout Hex-01')
          await app.waitForText('Ready to fly')
          await app.waitForText('Must not fly')
          await app.waitForText('Battery cycle check due')
          await app.waitForNode('fleet-asset-OF-OFR-002')
          await app.waitForNode('fleet-asset-OF-HEX-001')

          await app.press('nav-more')
          await app.press('nav-briefing')
          await app.waitForText('Morning check')
          await app.waitForText('North Parcel 24h REI window active')
          await app.waitForText('BVL-REI-2026-041')
          const prevPassClip = Bun.spawnSync(['pbpaste']).stdout.toString()
          try {
            await app.press('nav-more')
            await app.press('nav-firepass')
            await app.fill('pass-gate', 'North gate')
            // The first press asks; only the second one creates the pass.
            await app.press('btn-create-pass')
            await app.waitForText('Click again to create it')
            await app.press('btn-create-pass')
            await app.waitForText('The pass is ready (North gate)')
            const passClip = Bun.spawnSync(['pbpaste']).stdout.toString()
            expect(passClip).toContain('/emergency/pass/feuerwehr-e2e-4h')
          }
          finally {
            Bun.spawnSync(['pbcopy'], { stdin: new TextEncoder().encode(prevPassClip) })
          }

          // 7. Dark appearance + real window screenshot capture
          await app.setAppearance('dark')
          app.assertAppearance('dark')
          const shotPath = await app.screenshot(join(sandboxDir, 'openfarm-fleet-dark.png'))
          expect(statSync(shotPath).size).toBeGreaterThan(10_000)

          app.assertNoErrors().assertNoSessionError().assertPureNative()
        }))
      }
      catch (error) {
        // The agent writes to this file, not to the driver's output, and it is removed below.
        const log = existsSync(logFile) ? readFileSync(logFile, 'utf8').slice(-4000) : 'the app wrote no log'
        console.error(`App log:\n${log}`)
        throw error
      }
      finally {
        rmSync(sandboxDir, { recursive: true, force: true })
        rmSync(dataDir, { recursive: true, force: true })
        rmSync(logFile, { force: true })
      }
    })
  }, 60_000)
})
