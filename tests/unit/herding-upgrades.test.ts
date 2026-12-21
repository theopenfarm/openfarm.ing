import { describe, expect, test } from 'bun:test'
import { renderLoopDiagram, renderPayloadMatrixDiagram, renderProtectionDiagram, renderThermalSearchDiagram } from '../../app/Support/diagrams'
import { directivityAdjustmentDb, dopplerPitchFactor } from '../../app/Support/herding/acoustics'
import { gateCrowdDensityPerM2 } from '../../app/Support/herding/distress'
import { hasTerrainLineOfSight } from '../../app/Support/herding/environment'
import { buildGpxTrack, buildMoveGpxTrack, buildMoveQgcPlan, buildQGroundControlPlan } from '../../app/Support/herding/mavlink'
import { renderMovePreviewSvg } from '../../app/Support/herding/moves'
import { upcomingCorridorBendDeg } from '../../app/Support/herding/pilot'
import { corridorClearanceM, planCorridor } from '../../app/Support/herding/planner'
import { parsePlaygroundOverrides, playgroundRun, runScenario } from '../../app/Support/herding/playground'
import { scenario } from '../../app/Support/herding/scenarios'
import { worldEnvelope } from '../../app/Support/herding/sim'
import { scoreMoveOutcome } from '../../app/Support/herding/welfare-report'
import { securityPlaygroundRun } from '../../app/Support/security/playground'
import { publicDiscoveryPaths } from '../../app/Support/site-discovery'

describe('Wave A: complete EN / DE / NL herding playground localization', () => {
  test('localizes scenario copy, verdicts, compliance metrics, readings, and SVG maps for DE and NL without em-dashes', () => {
    const en = playgroundRun('rolling-ridge-chain', undefined, 'en')!
    const de = playgroundRun('rolling-ridge-chain', undefined, 'de')!
    const nl = playgroundRun('rolling-ridge-chain', undefined, 'nl')!

    expect(en).not.toBeNull()
    expect(de).not.toBeNull()
    expect(nl).not.toBeNull()

    // Physics results stay byte-for-byte deterministic across all 3 locales.
    expect(de.stockmanshipScore).toBe(en.stockmanshipScore)
    expect(nl.stockmanshipScore).toBe(en.stockmanshipScore)
    expect(de.arrived).toBe(en.arrived)
    expect(nl.arrived).toBe(en.arrived)

    // German copy & SVG annotations (proper UTF-8 umlauts, zero ASCII transliteration)
    expect(de.world.name).toBe('Hügelkamm und zwei Tore in Folge')
    expect(de.verdict).toContain('auf dem neuen Schlag')
    expect(de.map).toContain('STARTSCHLAG')
    expect(de.map).toContain('ZIELSCHLAG')
    expect(de.map).toContain('KAMM')
    expect(de.complianceChecks[0]!.metric).toBe('Minimaler Schrägabstand')
    expect(de.timelineEntries[0]!.message).toContain('Eingewöhnungs-Halteposition')
    expect(de.diagrams.safetyLadder).toContain('Sicherheits')

    // Dutch copy & SVG annotations
    expect(nl.world.name).toBe('Heuvelrug en twee gekoppelde hekken')
    expect(nl.verdict).toContain('op het nieuwe perceel')
    expect(nl.map).toContain('STARTPERCEEL')
    expect(nl.map).toContain('DOELPERCEEL')
    expect(nl.map).toContain('RUG')
    expect(nl.complianceChecks[0]!.metric).toBe('Minimale schuine afstand')
    expect(nl.timelineEntries[0]!.message).toContain('Gewennings-wachtpositie')

    // Localized abort reason on safe-refusal scenario
    const deAbort = playgroundRun('quiet-rth-failsafe', undefined, 'de')!
    expect(deAbort.status).toBe('aborted')
    expect(deAbort.abortReason).toContain('RTH-Akkureserve')

    // Hard rule: zero em-dashes or separator en-dashes in any localized copy
    for (const run of [en, de, nl, deAbort]) {
      expect(run.verdict).not.toMatch(/[—–]/)
      expect(run.abortReason).not.toMatch(/[—–]/)
      expect(run.world.name).not.toMatch(/[—–]/)
      expect(run.world.brief).not.toMatch(/[—–]/)
      expect(run.map).not.toMatch(/[—–]/)
      expect(run.diagrams.controlLoop).not.toMatch(/[—–]/)
      expect(run.diagrams.safetyLadder).not.toMatch(/[—–]/)
    }
  })
})

describe('Wave B: physics, visibility-graph routing, footing, gusts, and MAVLink/GPX export', () => {
  test('multi-obstacle visibility-graph planner routes around two adjacent hazards cleanly', () => {
    const fromBlock: [number, number][] = [[0.06, 0.12], [0.46, 0.12], [0.46, 0.88], [0.06, 0.88]]
    const toBlock: [number, number][] = [[0.54, 0.12], [0.94, 0.12], [0.94, 0.88], [0.54, 0.88]]
    const exclusions: [number, number][][] = [
      [[0.62, 0.34], [0.76, 0.34], [0.76, 0.50], [0.62, 0.50]],
      [[0.68, 0.52], [0.82, 0.52], [0.82, 0.68], [0.68, 0.68]],
    ]
    const corridor = planCorridor({
      fromBlock,
      toBlock,
      gate: { x: 0.50, y: 0.50 },
      exclusions,
      metresPerUnit: 700,
      head: 40,
      clearanceM: 35,
    })
    expect(corridor.points.length).toBeGreaterThanOrEqual(4)
    const clearance = corridorClearanceM(corridor, exclusions, 700)
    expect(clearance).toBeGreaterThanOrEqual(28)
  })

  test('muddy footing and Ornstein-Uhlenbeck wind gusts run deterministically and stay calm', () => {
    const base = scenario('rotation')!
    const runA = runScenario({ ...base, footing: 'muddy', windMs: { x: 4, y: 0.4 }, windGustStdMs: 1.2 })
    const runB = runScenario({ ...base, footing: 'muddy', windMs: { x: 4, y: 0.4 }, windGustStdMs: 1.2 })

    expect(runA.last.status).toBe('arrived')
    expect(runA.aggregates.peakSpeed).toBeLessThanOrEqual(1.1)
    expect(runA.last.activeWindMs).toEqual(runB.last.activeWindMs)
    expect(runA.last.activeWindMs).not.toEqual({ x: 4, y: 0.4 })
  })

  test('exports valid QGroundControl .plan JSON and GPX 1.1 XML from any run', () => {
    const base = scenario('road-hazard')!
    const sim = runScenario(base)
    const env = worldEnvelope(base)

    const plan = buildQGroundControlPlan(base, sim.frames, env)
    expect(plan.fileType).toBe('Plan')
    expect(plan.mission.items.length).toBeGreaterThanOrEqual(6)
    expect(plan.mission.items[0]!.command).toBe(22) // MAV_CMD_NAV_TAKEOFF
    expect(plan.mission.items[1]!.command).toBe(178) // MAV_CMD_DO_CHANGE_SPEED
    expect(plan.mission.items[plan.mission.items.length - 1]!.command).toBe(20) // MAV_CMD_NAV_RETURN_TO_LAUNCH
    expect(plan.geoFence.polygons.some(p => p.inclusion === true)).toBe(true)
    expect(plan.geoFence.polygons.some(p => p.inclusion === false)).toBe(true)

    const gpx = buildGpxTrack(base, sim.frames)
    expect(gpx).toContain('<gpx version="1.1"')
    expect(gpx).toContain('<trkpt lat="')
    expect(gpx).toContain('</gpx>')
  })

  test('previously timed-out corner_grazing & scattered seeds and 80-head scattered Brace all arrive cleanly', () => {
    const corner = playgroundRun('rotation', { formation: 'corner_grazing', seed: 20260712 })!
    expect(corner.status).toBe('arrived')
    expect(corner.arrived).toBe(40)

    const scattered = playgroundRun('rotation', { formation: 'scattered', seed: 20260713 })!
    expect(scattered.status).toBe('arrived')
    expect(scattered.arrived).toBeGreaterThanOrEqual(34)

    const brace80 = playgroundRun('rotation', { head: 80, fleet: true, formation: 'scattered' })!
    expect(brace80.status).toBe('arrived')
    expect(brace80.arrived).toBe(80)
    expect(brace80.stockmanshipScore).toBeGreaterThanOrEqual(90)
  })
})

describe('Wave C, D & E: compact framesJson, baseline comparison deltas, and farm-move scoring', () => {
  test('emits compact v2 columnar framesJson, flightPlan waypoints, and baseline comparison deltas', () => {
    const custom = playgroundRun('rotation', { fleet: true, seed: 20260701 })!
    const parsedFrames = JSON.parse(custom.framesJson) as { v: number, rows: unknown[], maneuvers: string[] }
    expect(parsedFrames.v).toBe(2)
    expect(parsedFrames.rows.length).toBe(custom.frames.length)
    expect(parsedFrames.maneuvers.length).toBeGreaterThan(0)

    const parsedAudit = JSON.parse(custom.auditJson) as { flightPlan?: { waypoints: unknown[] } }
    expect(parsedAudit.flightPlan?.waypoints.length).toBeGreaterThanOrEqual(16)

    expect(custom.baselineDelta).not.toBeNull()
    expect(custom.baselineDelta!.baseScore).toBe(100)
  })

  test('scoreMoveOutcome scores real farm moves with the same 100-point TierSchG rubric', () => {
    const spotless = scoreMoveOutcome({
      status: 'complete',
      headBefore: 40,
      headAfter: 40,
      stragglers: 0,
      closestApproachM: 44,
      peakMobSpeedMs: 0.72,
      peakReceivedSplDb: 42.5,
      peakAltitudeM: 38,
      peakDistress: 0.12,
      easeOffs: 0,
      driveMinutes: 9.4,
      envelope: {
        minStandoffM: 25,
        maxMobSpeedMs: 1.6,
        maxReceivedSplDb: 52,
        maxAltitudeM: 110,
        maxDriveMinutes: 20,
      },
    })
    expect(spotless.tierSchGCompliant).toBe(true)
    expect(spotless.stockmanshipScore).toBe(100)

    const breached = scoreMoveOutcome({
      status: 'aborted',
      headBefore: 40,
      headAfter: 0,
      stragglers: 40,
      closestApproachM: 12,
      peakMobSpeedMs: 2.4,
      peakReceivedSplDb: 62,
      peakAltitudeM: 30,
      peakDistress: 0.9,
      easeOffs: 5,
      driveMinutes: 6,
      envelope: {
        minStandoffM: 25,
        maxMobSpeedMs: 1.6,
        maxReceivedSplDb: 52,
        maxAltitudeM: 110,
        maxDriveMinutes: 20,
      },
    })
    expect(breached.tierSchGCompliant).toBe(false)
    expect(breached.stockmanshipScore).toBeLessThanOrEqual(55)
  })

  test('each welfare check states the limit it enforces and judges the reading against exactly that', () => {
    const move = (over: Record<string, number>, envelope: Record<string, number> = {}) => scoreMoveOutcome({
      status: 'complete',
      headBefore: 40,
      headAfter: 40,
      stragglers: 0,
      closestApproachM: 44,
      peakMobSpeedMs: 0.72,
      peakReceivedSplDb: 42.5,
      peakAltitudeM: 38,
      peakDistress: 0.12,
      easeOffs: 0,
      driveMinutes: 9.4,
      ...over,
      envelope: { minStandoffM: 25, maxMobSpeedMs: 1.5, maxReceivedSplDb: 52, maxAltitudeM: 110, maxDriveMinutes: 20, ...envelope },
    })
    const check = (r: ReturnType<typeof move>, metric: string) => r.checks.find(c => c.metric.startsWith(metric))!

    // A stored cap above the Open category ceiling is written as the 120 m actually enforced.
    const high = check(move({ peakAltitudeM: 130 }, { maxAltitudeM: 150 }), 'Maximum altitude')
    expect(high.limit).toBe('<= 120 m')
    expect(high.compliant).toBe(false)

    // 1.53 m/s is over a 1.5 m/s limit: no unstated allowance.
    const fast = check(move({ peakMobSpeedMs: 1.53 }), 'Peak mob speed')
    expect(fast.compliant).toBe(false)
    expect(fast.measured).toBe('1.53 m/s')

    // A reading just past its limit is written precisely enough to show it.
    const hair = check(move({ peakMobSpeedMs: 1.5004 }), 'Peak mob speed')
    expect(hair.compliant).toBe(false)
    expect(hair.measured).toBe('1.5004 m/s')
    expect(check(move({ peakMobSpeedMs: 1.5 }), 'Peak mob speed').compliant).toBe(true)
  })
})

describe('Round 2 Waves B, C & E: acoustics, LOS, gate density, new canonical scenarios, map layers & farm exports', () => {
  test('rotor directivity, Doppler shift, 3D terrain LOS, and gate crowd density behave physically', () => {
    expect(directivityAdjustmentDb(2, 30)).toBeGreaterThan(directivityAdjustmentDb(60, 20))
    expect(dopplerPitchFactor(5)).toBeGreaterThan(1)
    expect(dopplerPitchFactor(-5)).toBeLessThan(1)

    const ridge = [{ center: { x: 0.5, y: 0.5 }, radiusM: 60, heightM: 35 }]
    expect(hasTerrainLineOfSight({ x: 0.2, y: 0.5 }, 12, { x: 0.8, y: 0.5 }, 400, ridge)).toBe(false)
    expect(hasTerrainLineOfSight({ x: 0.2, y: 0.5 }, 85, { x: 0.8, y: 0.5 }, 400, ridge)).toBe(true)

    const crowded = Array.from({ length: 40 }, (_, i) => ({ x: 0.5 + (i % 5) * 0.002, y: 0.5 + Math.floor(i / 5) * 0.002 }))
    expect(gateCrowdDensityPerM2(crowded, { x: 0.5, y: 0.5 }, 450, 15)).toBeGreaterThan(0.05)
  })

  test('all 3 new canonical scenarios hit expected outcomes (equine-habituated & muddy-gusty-slope at 100/100, quiet-rth-failsafe safe abort)', () => {
    const horses = playgroundRun('equine-habituated')!
    expect(horses.status).toBe('arrived')
    expect(horses.arrived).toBe(30)
    expect(horses.stockmanshipScore).toBe(100)
    expect(horses.tierSchGCompliant).toBe(true)
    expect(horses.envelope.maxReceivedSplDb).toBe(44)

    const muddy = playgroundRun('muddy-gusty-slope')!
    expect(muddy.status).toBe('arrived')
    expect(muddy.arrived).toBe(40)
    expect(muddy.stockmanshipScore).toBe(100)
    expect(muddy.tierSchGCompliant).toBe(true)

    const rth = playgroundRun('quiet-rth-failsafe')!
    expect(rth.status).toBe('aborted')
    expect(rth.abortReason).toContain('reserve')
  })

  test('renders toggleable acoustic contour, Brace escape wedge, selected animal halo, and parses gate coordinates', () => {
    const brace = playgroundRun('brace-hill-gather')!
    expect(brace.map).toContain('herd-layer-acoustic')
    expect(brace.map).toContain('herd-layer-brace')
    expect(brace.map).toContain('data-selected-halo="1"')

    const overrides = parsePlaygroundOverrides({ gateX: '0.52', gateY: '0.44' })
    expect(overrides?.gateX).toBe(0.52)
    expect(overrides?.gateY).toBe(0.44)
  })

  test('builds QGroundControl .plan and GPX 1.1 exports from a move\'s surveyed positions only', () => {
    const corridor: [number, number][] = [[48.6201, 12.1801], [48.6205, 12.1809], [48.6209, 12.1817]]
    const plan = buildMoveQgcPlan({
      name: 'South Herd: West to East',
      corridor,
      exclusions: [[[48.6203, 12.1803], [48.6204, 12.1803], [48.6204, 12.1805], [48.6203, 12.1805]]],
      altitudeM: 28,
      maxSpeedMs: 1.5,
    })
    expect(plan.fileType).toBe('Plan')
    expect(plan.mission.items.length).toBe(6)
    expect(plan.geoFence.polygons.length).toBe(1)
    // The waypoints are the surveyed positions, unchanged.
    const waypoints = plan.mission.items.filter((item: any) => item.command === 16).map((item: any) => [item.params[4], item.params[5]])
    expect(waypoints).toEqual(corridor)
    expect(plan.mission.plannedHomePosition).toEqual([48.6201, 12.1801, 0])

    const gpx = buildMoveGpxTrack({ name: 'South Herd: West to East', corridor, altitudeM: 28, maxSpeedMs: 1.5 })
    expect(gpx).toContain('<gpx version="1.1"')
    expect(gpx).toContain('<trkpt lat="48.6205" lon="12.1809">')
    expect(gpx).not.toContain('<time>')

    // No positions, no plan: nothing is placed at a made-up origin.
    expect(() => buildMoveQgcPlan({ name: 'x', corridor: [], altitudeM: 28, maxSpeedMs: 1.5 })).toThrow(RangeError)
    expect(() => buildMoveGpxTrack({ name: 'x', corridor: [[Number.NaN, 12]], altitudeM: 28, maxSpeedMs: 1.5 })).toThrow(RangeError)
  })

})

describe('Round 3 Waves 1-5: wildlife scenario, terrain profile, localized security/diagrams, dashboard preview & sitemap', () => {
  test('wildlife-predator-alert arrives 44/44 at 100/100 and upcomingCorridorBendDeg detects 90 deg laneway bends', () => {
    const wildlife = playgroundRun('wildlife-predator-alert')!
    expect(wildlife.status).toBe('arrived')
    expect(wildlife.arrived).toBe(44)
    expect(wildlife.stockmanshipScore).toBe(100)
    expect(wildlife.tierSchGCompliant).toBe(true)

    const bend = upcomingCorridorBendDeg(
      { points: [[0.2, 0.5], [0.5, 0.5], [0.5, 0.8]], width: 0.08 },
      { x: 0.35, y: 0.5 },
    )
    expect(Math.round(bend)).toBe(90)
  })

  test('renders terrain elevation cross-section, localizes density units, parses footing, and advertises /playground/herding/compare in sitemap', () => {
    const ridgeDe = playgroundRun('rolling-ridge-chain', undefined, 'de')!
    expect(ridgeDe.terrainProfileSvg).toContain('<svg')
    expect(ridgeDe.terrainProfileSvg).toContain('Flughöhe')
    const densityCheck = ridgeDe.complianceChecks.find(c => c.measured.includes('Tiere/m²'))
    expect(densityCheck).toBeDefined()

    const ov = parsePlaygroundOverrides({ footing: 'muddy', gateX: '0.48', gateY: '0.52' })
    expect(ov?.footing).toBe('muddy')

    const paths = publicDiscoveryPaths()
    expect(paths).toContain('/playground/herding/compare')
    expect(paths).toContain('/de/playground/herding/compare')
    expect(paths).toContain('/nl/playground/herding/compare')
    expect(paths).toContain('/playground/herding/wildlife-predator-alert')
  })

  test('localizes Security Playground scenarios & homepage engineering diagrams in DE and NL without em-dashes', () => {
    const secDe = securityPlaygroundRun('yard-intruder-diesel', {}, 'de')!
    const secNl = securityPlaygroundRun('yard-intruder-diesel', {}, 'nl')!
    expect(secDe.scenario.name).toContain('Dieseldiebstahl')
    expect(secNl.scenario.name).toContain('dieseldiefstal')
    expect(secDe.displayThreat).toBe('Dieseldiebstahl')
    expect(secDe.displayPlatform).toBe('Drohne und OFR-1-Rover')
    expect(secDe.mapSvg).toContain('Öffentliche Straße (maskiert)')
    expect(secNl.displayThreat).toBe('Dieseldiefstal')
    expect(secNl.mapSvg).toContain('Openbare weg (gemaskeerd)')
    expect(secDe.scenario.brief).not.toMatch(/[—–]/)
    expect(secNl.scenario.brief).not.toMatch(/[—–]/)

    expect(renderLoopDiagram('treat', 'T', 'de')).toContain('ISOXML TEILBREITEN')
    expect(renderThermalSearchDiagram('T', 'nl')).toContain('OCHTEND-THERMIEK')
    expect(renderProtectionDiagram('T', 'de')).toContain('GESCHÜTZTER SCHLAG')
    expect(renderPayloadMatrixDiagram('T', 'nl')).toContain('GEDEELD RTK-PLATFORM')

    const preview = renderMovePreviewSvg(
      JSON.stringify({ points: [[0.2, 0.5], [0.5, 0.5], [0.8, 0.5]], gate: { x: 0.5, y: 0.5 } }),
      JSON.stringify([]),
      'West',
      'East',
    )
    expect(preview).toContain('<svg')
    expect(preview).toContain('West')
    expect(preview).toContain('East')
  })
})
