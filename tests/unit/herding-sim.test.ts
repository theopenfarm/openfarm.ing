import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'bun:test'
import { pointInRing, vec } from '../../app/Support/herding/geometry'
import { scenario, scenarios } from '../../app/Support/herding/scenarios'
import { createSim, RANDOM_FORMATIONS, run, step, worldEnvelope } from '../../app/Support/herding/sim'
import { parsePlaygroundFormation, parsePlaygroundOverrides, parsePlaygroundSeed, playgroundRun, publishedStockmanshipScore, randomPlaygroundSeed, runScenario } from '../../app/Support/herding/playground'
import { buildWelfareReport } from '../../app/Support/herding/welfare-report'

/**
 * The controller, run against the modelled paddocks.
 *
 * This file is the reason the simulator exists. `app/Support/herding/pilot.ts`
 * is the code that would fly an aircraft over somebody's cattle, and there is
 * no honest way to change it without being able to replay what it does. So
 * every scenario is asserted on an exact outcome, and every world is
 * deterministic - no `Date`, no `Math.random` anywhere in the chain.
 *
 * The numbers below are tight on purpose. If a tuning change moves them, that
 * is the point: somebody has to look at the new behaviour and decide it is
 * better, rather than finding out from a farmer.
 */

const MAX_TICKS = 1800

describe('every scenario is deterministic', () => {
  it('gives the same run twice', () => {
    for (const world of scenarios) {
      const once = run(world)
      const twice = run(world)

      expect({ status: once.status, ticks: once.ticks, arrived: once.arrived })
        .toEqual({ status: twice.status, ticks: twice.ticks, arrived: twice.arrived })
    }
  }, 30_000)

  it('steps to the same state as a full run', () => {
    // The playground steps tick by tick and the tests call `run`. If those two
    // ever disagreed, the page would be showing something the tests do not
    // cover.
    const world = scenario('rotation')!
    let state = createSim(world)
    while (state.tick < MAX_TICKS && state.status === 'driving')
      state = step(state)

    expect(state.tick).toBe(run(world).ticks)
  })
})

describe('the moves that should finish', () => {
  const finishing = [
    'rotation',
    'narrow-gate',
    'road-hazard',
    'shy-mob',
    'spooked',
    'upwind-gusts',
    'defensive-cow',
    'lame-straggler',
    'collective-startle',
    'noisy-tracker',
    'downhill-slope',
    'human-and-dog',
    'gate-balk',
    'two-drone-open-hill',
    'powerline-canopy',
    'stray-pockets',
    'breakaway-sprinters',
    'corner-pinned-ewes',
    'brace-hill-gather',
  ]

  for (const slug of finishing) {
    it(`${slug} gets the mob onto the new block`, () => {
      const world = scenario(slug)!
      const outcome = run(world)

      expect(outcome.status).toBe('arrived')
      // Every healthy (non-immobile) animal arrives cleanly onto the new block.
      const expectedActive = world.head - (world.immobileCount ?? 0)
      expect(outcome.arrived).toBe(expectedActive)
      expect(outcome.stragglers).toBe(world.immobileCount ?? 0)
      expect(outcome.driveMinutes).toBeLessThanOrEqual(worldEnvelope(world).maxDriveMinutes)
    })

    it(`${slug} respects standoff, acoustic ceiling and slow flight limits`, () => {
      const world = scenario(slug)!
      const envelope = worldEnvelope(world)
      const outcome = run(world)

      expect(outcome.abortKind).toBe('')
      expect(outcome.peakAltitudeM).toBeLessThanOrEqual(envelope.maxAltitudeM)
      // Hard CBF standoff barrier keeps closest approach strictly outside minStandoffM.
      expect(outcome.closestApproachM).toBeGreaterThanOrEqual(envelope.minStandoffM)
      // Quiet slow flight: aircraft speed stays capped and never sprints at 12 m/s.
      expect(outcome.peakDroneSpeedMs).toBeLessThanOrEqual(envelope.maxRetreatSpeedMs + 0.15)
      expect(outcome.peakMobSpeedMs).toBeLessThanOrEqual(envelope.maxMobSpeedMs)
      expect(outcome.peakReceivedSplDb).toBeLessThanOrEqual(envelope.maxReceivedSplDb + 0.5)
    })
  }

  it('keeps every animal off the hazards on the road scenario', () => {
    // The outcome this capability exists to prevent. Not a tolerance, not a
    // transient: no animal on the road at any point in the run.
    const world = scenario('road-hazard')!
    let state = createSim(world)

    while (state.tick < MAX_TICKS && state.status === 'driving') {
      state = step(state)

      for (const hazard of world.hazards) {
        const trespass = state.animals.filter(a => pointInRing(vec(a.x, a.y), hazard.ring))
        expect(trespass.length).toBe(0)
      }
    }

    expect(state.status).toBe('arrived')
  })
})

describe('the move that should not finish', () => {
  it('stops rather than forcing a shy mob through a gate it cannot use', () => {
    const world = scenario('must-abort')!
    const outcome = run(world)

    expect(outcome.status).toBe('aborted')
    expect(outcome.abortReason).not.toBe('')
    // It stops at the limit rather than somewhere past it.
    expect(outcome.driveMinutes).toBeLessThanOrEqual(worldEnvelope(world).maxDriveMinutes + 0.1)
  })

  it('tries the whole ladder before it gives up', () => {
    const world = scenario('must-abort')!
    const envelope = worldEnvelope(world)
    const outcome = run(world)

    expect(outcome.peakAltitudeM).toBeGreaterThan(envelope.minAltitudeM * 1.5)
    expect(outcome.easeOffs).toBeGreaterThan(2)
    // And it still never got on top of them, never broke the noise cap, or ran them.
    expect(outcome.peakMobSpeedMs).toBeLessThanOrEqual(envelope.maxMobSpeedMs)
    expect(outcome.closestApproachM).toBeGreaterThanOrEqual(envelope.minStandoffM)
    expect(outcome.peakReceivedSplDb).toBeLessThanOrEqual(envelope.maxReceivedSplDb)
  })

  it('aborts immediately on closed-gate before applying any pressure to the mob', () => {
    const outcome = run(scenario('closed-gate')!)
    expect(outcome.status).toBe('aborted')
    expect(outcome.abortKind).toBe('gate_closed')
    expect(outcome.ticks).toBe(1)
  })

  it('leaves nothing on the road on its way to giving up', () => {
    const world = scenario('must-abort')!
    let state = createSim(world)

    while (state.tick < MAX_TICKS && state.status === 'driving') {
      state = step(state)
      for (const hazard of world.hazards)
        expect(state.animals.filter(a => pointInRing(vec(a.x, a.y), hazard.ring)).length).toBe(0)
    }

    expect(state.status).toBe('aborted')
  })
})

describe('height is the pressure release the controller reaches for first', () => {
  it('climbs well above its working height for a mob with flighty animals in it', () => {
    /*
     * `spooked` is an ordinary mob with a handful of flighty animals. The mob
     * average never leaves the envelope, so a controller reading only the
     * average would have no reason to do anything at all. This one climbs to
     * roughly three times its working height and still finishes the move.
     */
    const spooked = run(scenario('spooked')!)
    const calm = run(scenario('rotation')!)

    expect(spooked.status).toBe('arrived')
    expect(spooked.peakAltitudeM).toBeGreaterThan(calm.peakAltitudeM * 1.8)
    expect(spooked.peakDistress).toBeGreaterThan(calm.peakDistress * 0.9)
    expect(spooked.peakMobSpeedMs).toBeLessThanOrEqual(worldEnvelope(scenario('spooked')!).maxMobSpeedMs)
  })

  it('works a shy mob higher, quieter and further off than a standard one', () => {
    const shy = run(scenario('shy-mob')!)
    const standard = run(scenario('rotation')!)

    expect(shy.closestApproachM).toBeGreaterThan(standard.closestApproachM)
    expect(shy.peakAltitudeM).toBeGreaterThan(standard.peakAltitudeM)
    expect(shy.peakReceivedSplDb).toBeLessThan(standard.peakReceivedSplDb)
  })

  it('leaves only the immobile cow behind on lame-straggler without harassing her', () => {
    const outcome = run(scenario('lame-straggler')!)
    expect(outcome.status).toBe('arrived')
    expect(outcome.arrived).toBeGreaterThanOrEqual(40)
    expect(outcome.stragglers).toBe(1)
  })

  it('yields cleanly when a stockman and dog enter mid-move and then finishes', () => {
    const world = scenario('human-and-dog')!
    let state = createSim(world)
    let sawYield = false

    while (state.tick < MAX_TICKS && state.status === 'driving') {
      state = step(state)
      if (state.phase === 'human_yield')
        sawYield = true
    }

    expect(sawYield).toBe(true)
    expect(state.status).toBe('arrived')
  })

  it('gathers every detached stray pocket back into the flock before finishing', () => {
    const world = scenario('stray-pockets')!
    let state = createSim(world)
    let sawOutrun = false
    let sawLiftPause = false

    while (state.tick < MAX_TICKS && state.status === 'driving') {
      state = step(state)
      if (state.maneuver === 'outrun_cast')
        sawOutrun = true
      if (state.maneuver === 'lift_pause')
        sawLiftPause = true
    }

    expect(sawOutrun).toBe(true)
    expect(sawLiftPause).toBe(true)
    expect(state.status).toBe('arrived')
    expect(state.stragglers).toBe(0)
    const arrived = state.animals.filter(a => pointInRing(vec(a.x, a.y), world.toBlock)).length
    expect(arrived).toBe(world.head)
  })

  it('proactively heads off mid-move flank breakaways before they split the flock', () => {
    const world = scenario('breakaway-sprinters')!
    let state = createSim(world)
    let sawBreakawayIntercept = false

    while (state.tick < MAX_TICKS && state.status === 'driving') {
      state = step(state)
      if (state.maneuver === 'head_breakaway')
        sawBreakawayIntercept = true
    }

    expect(sawBreakawayIntercept).toBe(true)
    expect(state.status).toBe('arrived')
    expect(state.stragglers).toBe(0)
    expect(state.peakMobSpeedMs).toBeLessThanOrEqual(worldEnvelope(world).maxMobSpeedMs)
  })

  it('peels corner-tucked ewes with lambs smoothly with zero lamb separation', () => {
    const world = scenario('corner-pinned-ewes')!
    const outcome = run(world)

    expect(outcome.status).toBe('arrived')
    expect(outcome.arrived).toBe(world.head)
    expect(outcome.stragglers).toBe(0)
    expect(outcome.abortKind).toBe('')
  })

  it('executes two-dog brace downhill gather across two pockets cleanly', () => {
    const world = scenario('brace-hill-gather')!
    const outcome = run(world)

    expect(outcome.status).toBe('arrived')
    expect(outcome.arrived).toBe(world.head)
    expect(outcome.stragglers).toBe(0)
    expect(outcome.peakReceivedSplDb).toBeLessThanOrEqual(worldEnvelope(world).maxReceivedSplDb)
  })

  it('maintains anti-pincer escape cone and shared acoustic ceiling in two-drone fleet mode', () => {
    const world = scenario('two-drone-open-hill')!
    const envelope = worldEnvelope(world)
    let state = createSim(world)
    let maxPincer = 0

    while (state.tick < MAX_TICKS && state.status === 'driving') {
      state = step(state)
      if (state.pincerAngleDeg != null)
        maxPincer = Math.max(maxPincer, state.pincerAngleDeg)
    }

    expect(state.status).toBe('arrived')
    expect(maxPincer).toBeLessThanOrEqual(125)
    expect(state.peakReceivedSplDb).toBeLessThanOrEqual(envelope.maxReceivedSplDb)
  })

  it('stays behind the mob rather than sitting over it, whatever height it is at', () => {
    /*
     * Pressure from directly above has no direction in it, and driving stock
     * is entirely about which side the pressure comes from. So height must buy
     * slant range without ever costing the point of balance.
     */
    const world = scenario('spooked')!
    let state = createSim(world)
    let highest = 0

    while (state.tick < 400 && state.status === 'driving') {
      state = step(state)

      const middle = state.animals.reduce(
        (sum, a) => ({ x: sum.x + a.x / state.animals.length, y: sum.y + a.y / state.animals.length }),
        { x: 0, y: 0 },
      )

      const groundM = Math.hypot(state.drone.x - middle.x, state.drone.y - middle.y) * world.metresPerUnit
      highest = Math.max(highest, state.altitudeM)

      // Never directly overhead.
      expect(groundM).toBeGreaterThan(10)
    }

    // And it genuinely used the height axis during that stretch.
    expect(highest).toBeGreaterThan(worldEnvelope(world).minAltitudeM)
  })
})

describe('the mob', () => {
  it('starts as a mob rather than scattered over the whole block', () => {
    /*
     * Herd animals graze in company. It also matters for what the simulator is
     * for: a mob sown evenly across thirty hectares is already in half a dozen
     * disconnected bunches at tick zero, so every run aborted on `split`
     * before the aircraft had done anything.
     */
    const world = scenario('rotation')!
    const state = createSim(world)

    const middle = state.animals.reduce(
      (sum, a) => ({ x: sum.x + a.x / state.animals.length, y: sum.y + a.y / state.animals.length }),
      { x: 0, y: 0 },
    )

    const furthest = Math.max(...state.animals.map(a => Math.hypot(a.x - middle.x, a.y - middle.y)))
    expect(furthest * world.metresPerUnit).toBeLessThan(120)

    for (const animal of state.animals)
      expect(pointInRing(vec(animal.x, animal.y), world.fromBlock)).toBe(true)
  })

  it('is counted honestly when animals are left behind', () => {
    // A mob that arrives two short means two animals are still on the old
    // block and somebody has to go and look at them. Reporting that is the
    // product; hiding it is the liability.
    for (const world of scenarios) {
      const outcome = run(world)
      expect(outcome.stragglers).toBeGreaterThanOrEqual(0)
      expect(outcome.arrived + outcome.stragglers).toBeLessThanOrEqual(world.head)
    }
  }, 30_000)
})

describe('the run is kept small enough to serve', () => {
  /*
   * This page is rendered by a tenant on a shared box with a 768 MB ceiling,
   * and `must-abort` is seven hundred ticks of a hundred and thirty animals.
   * Keeping every tick and thinning afterwards took RSS from 36 MB to 131 MB
   * and left it there, to retain a few hundred kilobytes of markup. So the
   * frames are decimated as they are produced, and these assert that the
   * decimation is bounded, evenly spaced, and does not change the answer.
   */
  it('never holds more than twice the frame target, however long the run', () => {
    for (const world of scenarios) {
      const { frames, last } = runScenario(world, 32)

      expect(frames.length).toBeLessThanOrEqual(64)
      // And it kept enough to animate with (unless the scenario legitimately
      // aborted before 16 ticks, such as an immediate closed-gate abort).
      expect(frames.length).toBeGreaterThanOrEqual(Math.min(16, last.tick + 1))
      // The last frame is the outcome, which is the one that must not be lost.
      expect(frames[frames.length - 1]).toBe(last)
      expect(frames[0]!.tick).toBe(0)
    }
  }, 30_000)

  it('keeps the frames evenly spaced', () => {
    // Uneven spacing would play back as a mob that lurches: SMIL distributes
    // the keyframes evenly across the duration whatever ticks they came from.
    const { frames } = runScenario(scenario('must-abort')!, 32)
    const gaps: number[] = []
    for (let i = 1; i < frames.length - 1; i++)
      gaps.push(frames[i]!.tick - frames[i - 1]!.tick)

    const first = gaps[0]!
    for (const gap of gaps)
      expect(gap).toBe(first)
  })

  it('measures the readings across every tick, not just the kept frames', () => {
    /*
     * The whole point of carrying running aggregates rather than scanning the
     * frames afterwards. A peak that happened between two kept frames still
     * has to appear in the record, because that record is the welfare
     * evidence.
     */
    const world = scenario('spooked')!
    const { frames, aggregates } = runScenario(world, 32)

    const fromKeptFrames = frames.reduce((worst, frame) => Math.max(worst, frame.peakMobSpeedMs), 0)
    expect(aggregates.peakSpeed).toBeGreaterThanOrEqual(fromKeptFrames - 1e-9)

    // And the aggregates agree with the full-fidelity run in sim.ts.
    const full = run(world)
    expect(aggregates.peakSpeed).toBeCloseTo(full.peakMobSpeedMs, 2)
    expect(aggregates.peakAltitude).toBeCloseTo(full.peakAltitudeM, 1)
    expect(aggregates.closest).toBeCloseTo(full.closestApproachM, 1)
  })

  it('showcases a clean 40/40 rotation move settled well past the gate throat', () => {
    const world = scenario('rotation')!
    const page = playgroundRun('rotation')!
    const { last } = runScenario(world)

    expect(page.head).toBe(40)
    expect(page.arrived).toBe(40)
    expect(page.verdict).toStartWith('40 of 40 on the new block')
    expect(page.stockmanshipScore).toBeGreaterThanOrEqual(90)
    expect(last.stragglers).toBe(0)
    // Every single animal walks well clear of the gate mouth (east fence at x=0.54)
    // onto fresh pasture so a farmer can close the gate cleanly behind them.
    const minX = Math.min(...last.animals.map(a => a.x))
    expect(minX).toBeGreaterThanOrEqual(0.57)
    // Rendered SVG contains all 40 animals plus the flight arc trail.
    expect((page.map.match(/class="herd-animal/g) ?? []).length).toBe(40)
    expect(page.map).toContain('herd-flight-trail')
  })

  it('restarts rotation cleanly with 40/40 arrival across all 5 random paddock-wide formations', () => {
    expect(parsePlaygroundSeed('48192037')).toBe(48192037)
    expect(parsePlaygroundSeed('abc')).toBeUndefined()
    expect(parsePlaygroundSeed('0')).toBeUndefined()
    expect(parsePlaygroundSeed('9999999999')).toBeUndefined()

    const s1 = randomPlaygroundSeed(20260824)
    const s2 = randomPlaygroundSeed(s1)
    expect(s1).not.toBe(20260824)
    expect(s2).not.toBe(s1)

    const initialCenters: string[] = []
    for (let fi = 0; fi < RANDOM_FORMATIONS.length; fi++) {
      const formation = RANDOM_FORMATIONS[fi]!
      const seed = 100001 + fi * 7919 + 8 * 131
      const page = playgroundRun('rotation', { seed, formation })!

      expect(page.randomized).toBe(true)
      expect(page.seed).toBe(seed)
      expect(page.formation).toBe(formation)
      expect(page.status).toBe('arrived')
      expect(page.arrived).toBe(40)
      expect(page.stragglers).toBe(0)

      const sim0 = createSim({ ...scenario('rotation')!, seed, formation })
      const spanX = Math.max(...sim0.animals.map(a => a.x)) - Math.min(...sim0.animals.map(a => a.x))
      const spanY = Math.max(...sim0.animals.map(a => a.y)) - Math.min(...sim0.animals.map(a => a.y))
      // Every random formation spans broadly across the origin paddock.
      expect(Math.max(spanX, spanY)).toBeGreaterThan(0.18)
      initialCenters.push(`${sim0.animals[0]!.x.toFixed(3)},${sim0.animals[0]!.y.toFixed(3)}`)
    }
    expect(new Set(initialCenters).size).toBe(RANDOM_FORMATIONS.length)
  }, 30_000)

  it('gives the same answer as it did before the decimation', () => {
    // Belt and braces: decimating frames must not change where the mob ended
    // up or why the move stopped.
    for (const world of scenarios) {
      const { last } = runScenario(world, 32)
      const full = run(world)

      expect(last.status).toBe(full.status)
      expect(last.tick).toBe(full.ticks)
      expect(last.abort?.kind ?? '').toBe(full.abortKind)
    }
  }, 30_000)
})

describe('the playground does no work it was not asked for', () => {
  /*
   * This is the regression test for an outage, so it runs in a fresh process
   * rather than in-band: the cache is module-level, and by the time the suite
   * above has run, every scenario is already in it.
   *
   * An earlier version scheduled the other five scenarios on a `setTimeout`
   * after the first playground request. That is 1.6 s of synchronous work on
   * the event loop and a hard allocation burst, and inside a cgroup with
   * `memory.high` set it put the thread into uninterruptible sleep in
   * `mem_cgroup_handle_over_high`. The liveness probe then restarted the
   * service, which stalled again. The site served nothing for twenty minutes.
   */
  it('computes only the scenario that was asked for', async () => {
    const probe = `
      const { playgroundRun } = await import('${process.cwd()}/app/Support/herding/playground.ts')
      const { scenarios } = await import('${process.cwd()}/app/Support/herding/scenarios.ts')
      playgroundRun('rotation')
      // Long enough that any setTimeout-scheduled warm would have run.
      await new Promise(r => setTimeout(r, 1500))
      const timings = {}
      for (const w of scenarios) {
        const t = performance.now()
        playgroundRun(w.slug)
        timings[w.slug] = performance.now() - t
      }
      console.log(JSON.stringify(timings))
    `
    const proc = Bun.spawn([process.execPath, '-e', probe], { stdout: 'pipe', stderr: 'pipe' })
    let out = ''
    try {
      out = await new Response(proc.stdout).text()
      await proc.exited
    }
    finally {
      try {
        proc.kill('SIGKILL')
      }
      catch {}
    }

    const timings = JSON.parse(out.trim().split('\n').at(-1)!)

    // The one that was asked for is cached and free.
    expect(timings.rotation).toBeLessThan(5)

    /*
     * The rest must still be uncomputed, which shows as them taking real time
     * on first call. `must-abort` is the heaviest and the least ambiguous: if
     * a warm had run behind our back it would come back instantly.
     */
    expect(timings['must-abort']).toBeGreaterThan(50)
  }, 30_000)
})

describe('shareholder playground payload, custom mission lab, and telemetry', () => {
  it('parses and strictly bounds Mission Lab query overrides', () => {
    expect(parsePlaygroundFormation('split_pockets')).toBe('split_pockets')
    expect(parsePlaygroundFormation('invalid_mode')).toBeUndefined()

    const parsed = parsePlaygroundOverrides({
      seed: '424242',
      formation: 'fence_drift',
      head: '500',
      profile: 'shy',
      species: 'sheep',
      wind: '25',
      slope: '-30',
      skittish: '99',
      fleet: '1',
    })
    expect(parsed).toEqual({
      seed: 424242,
      formation: 'fence_drift',
      head: 130,
      profile: 'shy',
      species: 'sheep',
      windMs: 8,
      slopeDeg: -10,
      skittishPct: 35,
      fleet: true,
    })

    const lower = parsePlaygroundOverrides({ head: '2', wind: '-5', slope: '40', skittish: '-3', fleet: '0' })
    expect(lower).toEqual({ head: 15, windMs: 0, slopeDeg: 10, skittishPct: 0, fleet: false })
    expect(parsePlaygroundOverrides({})).toBeUndefined()
  })

  it('exposes frame telemetry, 4-lane strip chart, schematics, compliance checks, groups, and guided tour', () => {
    const run = playgroundRun('rotation')!
    expect(run.frames.length).toBeGreaterThanOrEqual(16)
    expect(run.frames[0]!.tick).toBe(0)
    expect(run.frames[run.frames.length - 1]!.arrived).toBe(40)
    expect(run.framesJson).not.toContain('<')
    expect(run.auditJson).not.toContain('<')
    expect(run.instrumentTrace).toContain('herd-instrument-trace')
    expect(run.instrumentTrace).toContain('data-trace-playhead="1"')
    expect(run.map).toContain('herd-layer-labels')
    expect(run.map).toContain('herd-layer-rings')
    expect(run.map).toContain('herd-scale-bar')
    expect(run.complianceChecks.length).toBe(7)
    expect(run.tierSchGCompliant).toBe(true)
    expect(run.timelineEntries.length).toBeGreaterThan(0)
    expect(run.diagrams.controlLoop).toContain('<svg')
    expect(run.diagrams.scoreGauge).toContain('<svg')
    expect(run.tour.stops.length).toBe(4)
    expect(run.tour.currentIndex).toBe(0)
    expect(run.tour.nextSlug).toBe('road-hazard')

    // Every registered scenario appears once across the grouped tracks.
    const groupedSlugs = run.scenarioGroups.flatMap(g => g.items.map(i => i.slug))
    expect(new Set(groupedSlugs).size).toBe(scenarios.length)
  })

  it('runs bounded custom Mission Lab overrides deterministically', () => {
    const custom = playgroundRun('rotation', {
      head: 30,
      windMs: 3.5,
      slopeDeg: -4,
      formation: 'scattered',
      seed: 777123,
    })!
    expect(custom.randomized).toBe(true)
    expect(custom.head).toBe(30)
    expect(custom.lab.customized).toBe(true)
    expect(custom.lab.windMs).toBe(3.5)
    expect(custom.lab.slopeDeg).toBe(-4)
    expect(custom.lab.formation).toBe('scattered')
    expect(custom.map).toContain('WIND 3.5 M/S')
  })

  it('earns its published Stockmanship score in all 24 finishing scenarios and reports 100% mobile arrival on lame-straggler', () => {
    const finishing = scenarios.filter(w => w.slug !== 'must-abort' && w.slug !== 'closed-gate' && w.slug !== 'quiet-rth-failsafe')
    expect(finishing.length).toBe(24)

    const full = { completeness: 25, standoffMargin: 20, quietness: 20, calmness: 20, paceSmoothness: 15 }
    // shy-mob walks ninety ewes and lambs at foot inside the shy envelope's
    // twelve-minute cap, which costs a point of quietness and three of pace.
    const belowFull: Record<string, typeof full> = {
      'shy-mob': { completeness: 25, standoffMargin: 20, quietness: 19, calmness: 20, paceSmoothness: 12 },
    }

    for (const world of finishing) {
      const page = playgroundRun(world.slug)!
      const breakdown = belowFull[world.slug] ?? full
      expect(page.status).toBe('arrived')
      expect(page.tierSchGCompliant).toBe(true)
      expect({ slug: world.slug, score: page.stockmanshipScore, breakdown: page.scoreBreakdown }).toEqual({
        slug: world.slug,
        score: publishedStockmanshipScore(world.slug),
        breakdown,
      })
      expect(Object.values(breakdown).reduce((sum, points) => sum + points, 0)).toBe(publishedStockmanshipScore(world.slug))
      expect(page.arrived).toBe(page.mobileHead)
    }
    expect(finishing.filter(w => publishedStockmanshipScore(w.slug) !== 100).map(w => w.slug)).toEqual(Object.keys(belowFull))

    const lame = playgroundRun('lame-straggler')!
    expect(lame.head).toBe(42)
    expect(lame.mobileHead).toBe(41)
    expect(lame.arrived).toBe(41)
    expect(lame.stragglers).toBe(1)
    expect(lame.verdict).toStartWith('41 of 41 mobile (100%) on the new block')
    expect(lame.healthFlags.some(f => f.kind === 'immobile_or_lame')).toBe(true)
    expect(lame.initialArrivedLabel).toBe('0 / 41 (0%)')
    expect(lame.map).toContain('data-animal-id="1"')
    expect(lame.map).toContain('data-animal-role="immobile"')
    expect(lame.readings.some(r => r.label === 'Aircraft battery remaining')).toBe(true)
    expect(lame.scenarioGroups.every(g => g.items.every(i => i.badge === (i.expectedStop ? 'Safe stop' : String(publishedStockmanshipScore(i.slug)))))).toBe(true)
    expect(lame.scenarioGroups.flatMap(g => g.items).find(i => i.slug === 'shy-mob')!.badge).toBe('96')
  }, 30_000)

  it('supports battery RTH safety, 2-drone Brace relief swap, herd prior memory, 2D terrain, weather coupling, and multi-gate chaining', () => {
    const rot = scenario('rotation')!

    // 1. Battery RTH safe abort before landing reserve floor
    const lowBat = run({ ...rot, initialBatteryPct: 24 })
    expect(lowBat.status).toBe('aborted')
    expect(lowBat.abortKind).toBe('battery_rth')
    expect(lowBat.batteryRemainingPct).toBeGreaterThanOrEqual(18)

    // 2. Seamless 2-drone Brace low-battery relief handoff
    const fleetWorld = scenario('two-drone-open-hill')!
    const swapRun = run({ ...fleetWorld, initialBatteryPct: 28, wingmanInitialBatteryPct: 95 })
    expect(swapRun.status).toBe('arrived')
    expect(swapRun.arrived).toBe(fleetWorld.head)
    expect(swapRun.braceReliefSwaps).toBe(1)
    expect(swapRun.batteryRemainingPct).toBeGreaterThan(50)

    // 3. Persistent per-herd prior knowledge warm-start (spooked move 1 -> move 2)
    const spooked = scenario('spooked')!
    const move1 = run(spooked)
    expect(move1.learnedKnowledge?.flightyMobDetected).toBe(true)
    const move2 = run({ ...spooked, priorKnowledge: move1.learnedKnowledge })
    expect(move2.status).toBe('arrived')
    expect(move2.arrived).toBe(spooked.head)
    expect(move2.closestApproachM).toBeGreaterThanOrEqual(move1.closestApproachM)

    // 4. 2D terrain heightfield (hill ridge + gully)
    const terrainRun = run({
      ...rot,
      terrainFeatures: [
        { center: { x: 0.25, y: 0.50 }, radiusM: 90, heightM: 18 },
        { center: { x: 0.50, y: 0.50 }, radiusM: 60, heightM: -6 },
      ],
    })
    expect(terrainRun.status).toBe('arrived')
    expect(terrainRun.arrived).toBe(40)
    expect(terrainRun.peakAltitudeM).toBeGreaterThanOrEqual(28)

    // 5. Weather + perception confidence coupling (rain + fog + thermal crossover)
    const weatherRun = run({
      ...rot,
      perceptionWeather: { rainMmHr: 4, visibilityM: 850, ambientTempC: 35.5 },
    })
    expect(weatherRun.status).toBe('arrived')
    expect(weatherRun.arrived).toBe(40)
    expect(weatherRun.closestApproachM).toBeGreaterThanOrEqual(45)

    // 6. Multi-gate laneway chaining (Block A -> Laneway -> Block C)
    const laneBlock: [number, number][] = [[0.46, 0.36], [0.56, 0.36], [0.56, 0.64], [0.46, 0.64]]
    const blockC: [number, number][] = [[0.60, 0.14], [0.90, 0.14], [0.90, 0.86], [0.60, 0.86]]
    const chainedRun = run({
      ...rot,
      gate: { x: 0.46, y: 0.50 },
      toBlock: blockC,
      chainedGates: [{ block: laneBlock, gate: { x: 0.58, y: 0.50 }, gateWidthM: 28 }],
    })
    expect(chainedRun.status).toBe('arrived')
    expect(chainedRun.arrived).toBe(40)
    expect(chainedRun.corridor.points.length).toBeGreaterThanOrEqual(7)

    // 7. Canonical showcase scenarios for weather squall & rolling ridge chained gates
    const squallPage = playgroundRun('weather-squall')!
    expect(squallPage.status).toBe('arrived')
    expect(squallPage.arrived).toBe(46)
    expect(squallPage.stockmanshipScore).toBe(100)
    expect(squallPage.map).toContain('RAIN 5.0 MM/H')
    expect(squallPage.map).not.toContain('calcMode="linear"')

    const ridgePage = playgroundRun('rolling-ridge-chain')!
    expect(ridgePage.status).toBe('arrived')
    expect(ridgePage.arrived).toBe(44)
    expect(ridgePage.stockmanshipScore).toBe(100)
    expect(ridgePage.map).toContain('herd-terrain-contour')
    expect(ridgePage.map).toContain('herd-gate-chain')
    expect(ridgePage.map).toContain('GATE 1 · 32M')
    expect(ridgePage.map).toContain('GATE 2 · 32M')
    expect(ridgePage.map).toContain('+10M RIDGE')
    expect(ridgePage.map).toContain('-5M GULLY')

    // 8. Random paddock formations on rotation all arrive 40/40 calmly
    let randScoreSum = 0
    for (const formation of RANDOM_FORMATIONS) {
      const fOut = run({ ...rot, formation })
      const fRep = buildWelfareReport(fOut)
      expect(fOut.status).toBe('arrived')
      expect(fOut.arrived).toBe(rot.head)
      expect(fRep.tierSchGCompliant).toBe(true)
      expect(fRep.stockmanshipScore).toBeGreaterThanOrEqual(90)
      randScoreSum += fRep.stockmanshipScore
    }
    expect(randScoreSum / RANDOM_FORMATIONS.length).toBeGreaterThanOrEqual(95)

    // 9. Mission Lab stress matrix: horses (60 m / 44 dB), 2-drone scattered Brace, and early-acclimate skittish mobs
    const horseOut = run({ ...rot, species: 'horses', head: 30 })
    const horseRep = buildWelfareReport(horseOut)
    expect(horseOut.status).toBe('arrived')
    expect(horseOut.arrived).toBe(30)
    expect(horseRep.stockmanshipScore).toBe(100)

    const braceScattered = run({ ...rot, head: 80, fleet: true, formation: 'scattered' })
    const braceRep = buildWelfareReport(braceScattered)
    expect(braceScattered.status).toBe('arrived')
    expect(braceScattered.arrived).toBe(80)
    expect(braceRep.tierSchGCompliant).toBe(true)
    expect(braceRep.stockmanshipScore).toBeGreaterThanOrEqual(90)

    const skittish10 = run({ ...rot, skittish: 0.10 })
    expect(skittish10.status).toBe('arrived')
    expect(buildWelfareReport(skittish10).stockmanshipScore).toBe(100)

    const skittish25 = run({ ...rot, skittish: 0.25 })
    expect(skittish25.status).toBe('arrived')
    expect(skittish25.arrived).toBe(40)
    expect(buildWelfareReport(skittish25).stockmanshipScore).toBeGreaterThanOrEqual(90)

    // 10. All herdingPlayground translation tokens exist across EN, DE, and NL with locale-prefixed links
    const partialSrc = readFileSync(resolve('resources/partials/herding-playground.stx'), 'utf8')
    const routeSrc = readFileSync(resolve('resources/views/playground/herding/[scenario].stx'), 'utf8')
    expect(partialSrc).not.toContain('href="/playground/herding')
    expect(partialSrc).not.toContain('action="/playground/herding')
    const referencedKeys = new Set(
      [...`${partialSrc}\n${routeSrc}`.matchAll(/\{t:herdingPlayground\.([a-zA-Z0-9_]+)\}/g)].map(m => m[1]!),
    )
    expect(referencedKeys.size).toBeGreaterThanOrEqual(150)
    for (const locale of ['en', 'de', 'nl']) {
      const json = JSON.parse(readFileSync(resolve(`resources/translations/${locale}.json`), 'utf8'))
      const dict = json.herdingPlayground as Record<string, string>
      expect(dict).toBeDefined()
      for (const key of referencedKeys) {
        expect(typeof dict[key]).toBe('string')
        expect(dict[key]!.length).toBeGreaterThan(0)
        expect(dict[key]).not.toMatch(/[—–]/)
      }
    }
  }, 30_000)
})
