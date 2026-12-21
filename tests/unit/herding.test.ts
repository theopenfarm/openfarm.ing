import { civilHour, herdWeather } from '../../app/Support/herding/weather'
import { describe, expect, it } from 'bun:test'
import {
  combineSplDb,
  distanceCompensatedSpeakerSplDb,
  downwashGroundSpeedMs,
  isQuietHours,
  livestockPerceivedSplDb,
  maxQuietClimbRateMs,
  maxShearSafeAltitudeM,
  minDownwashSafeAltitudeM,
  receivedSplDb,
  sourceRotorSplDb,
  thermalContrastSigmaM,
  windAcousticStandoffBonusM,
  windAtAltitudeMs,
} from '../../app/Support/herding/acoustics'
import { assessDistress, DISTRESS_THRESHOLD, smoothTurn } from '../../app/Support/herding/distress'
import {
  assess,
  assessPreflightWelfare,
  ENVELOPES,
  envelopeFor,
  temperatureHumidityIndex,
} from '../../app/Support/herding/envelope'
import { assessFailsafe, planQuietDetourRth } from '../../app/Support/herding/failsafe'
import { commandFleet, freshFleetMemory, MAX_PINCER_ANGLE_RAD } from '../../app/Support/herding/fleet'
import { distanceToNearestRing, outwardNormalFromRing, pointInRing, SpatialGrid, vec } from '../../app/Support/herding/geometry'
import { renderHerdMap, renderTrace, sampleFrames } from '../../app/Support/herding/herdmap'
import { verifyAcrossSeeds } from '../../app/Support/herding/monte-carlo'
import {
  analyseHerdWelfareTrends,
  envelopeContextForHerd,
  findSurveyedGate,
  metresPerUnitFor,
  parseExclusions,
  parseGates,
  parseWeatherFromRequest,
} from '../../app/Support/herding/moves'
import { chooseBestFlankArc, dogStyleFor, minObservationAltitudeM } from '../../app/Support/herding/pilot'
import { corridorClearanceM, corridorMetrics, planChainedCorridor, planCorridor, shortestGatePath } from '../../app/Support/herding/planner'
import { playgroundRun } from '../../app/Support/herding/playground'
import { FlightRecorder } from '../../app/Support/herding/recorder'
import { MAX_HOVER_DESCENT_MS, MAX_QUIET_YAW_RATE_RAD_S, OPEN_CATEGORY_MAX_AGL_M, toFlightSetpoint } from '../../app/Support/herding/setpoint'
import { createSim, runWithReport } from '../../app/Support/herding/sim'
import { scenario } from '../../app/Support/herding/scenarios'
import { expiryFrom, hasExpired, isTerminal, transition } from '../../app/Support/herding/state'
import { TrackFilter } from '../../app/Support/herding/tracker'

/**
 * The rules that keep a drone off somebody's animals.
 *
 * Everything in this file is a welfare property or an authorisation property.
 * If one of these breaks, the failure is not a wrong number on a page: it is a
 * drone pushing livestock somewhere it was told not to, or flying a move
 * nobody agreed to. They are asserted separately from the simulator so a
 * change to the modelled animals cannot quietly move the goalposts.
 */

const SQUARE: [number, number][] = [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]]
const METRES_PER_UNIT = 700

describe('the move state machine', () => {
  it('only reaches flying through an authorisation', () => {
    // The whole point of the three phases. If `planned` could go straight to
    // `flying`, the authorisation would be decorative.
    expect(transition('planned', 'start').ok).toBe(false)
    expect(transition('planned', 'finish').ok).toBe(false)

    const authorised = transition('planned', 'authorise')
    expect(authorised.ok).toBe(true)
    expect(authorised.status).toBe('authorised')

    expect(transition('authorised', 'start').status).toBe('flying')
    expect(transition('flying', 'finish').status).toBe('complete')
  })

  it('can be aborted from either side of the launch', () => {
    // A farmer who changes their mind between authorising and the aircraft
    // leaving must not have to wait for it to take off first.
    expect(transition('authorised', 'abort').status).toBe('aborted')
    expect(transition('flying', 'abort').status).toBe('aborted')
  })

  it('never reopens a move that has already happened', () => {
    for (const status of ['complete', 'aborted', 'expired', 'rejected']) {
      expect(isTerminal(status)).toBe(true)

      for (const action of ['authorise', 'start', 'finish', 'abort'] as const)
        expect(transition(status, action).ok).toBe(false)
    }
  })

  it('refuses with something a farmer can read', () => {
    const refused = transition('flying', 'authorise')
    expect(refused.ok).toBe(false)
    expect(refused.error).toContain('flying')
  })

  it('lapses an authorisation nobody acted on', () => {
    const now = new Date('2026-08-24T07:00:00.000Z')
    const move = { status: 'authorised', expires_at: expiryFrom(now) }

    expect(hasExpired(move, now)).toBe(false)
    // Consent given at seven is not consent for dusk.
    expect(hasExpired(move, new Date('2026-08-24T20:00:00.000Z'))).toBe(true)
    // Fail closed when expires_at is missing or unparseable.
    expect(hasExpired({ status: 'authorised', expires_at: '' }, now)).toBe(true)
    expect(hasExpired({ status: 'authorised', expires_at: 'not-a-date' }, now)).toBe(true)
    // A move already flying is not expired by its window passing.
    expect(hasExpired({ ...move, status: 'flying' }, new Date('2026-08-24T20:00:00.000Z'))).toBe(false)
  })
})

describe('the welfare envelope', () => {
  it('asks more of a mob that will take less', () => {
    // Ewes with lambs split under pressure dry cows would walk away from.
    expect(ENVELOPES.shy.minStandoffM).toBeGreaterThan(ENVELOPES.standard.minStandoffM)
    expect(ENVELOPES.shy.maxMobSpeedMs).toBeLessThan(ENVELOPES.standard.maxMobSpeedMs)
    expect(ENVELOPES.shy.maxDriveMinutes).toBeLessThan(ENVELOPES.standard.maxDriveMinutes)
    expect(ENVELOPES.shy.maxDistressRatio).toBeLessThan(ENVELOPES.standard.maxDistressRatio)
    // Stand further off AND work higher.
    expect(ENVELOPES.shy.minAltitudeM).toBeGreaterThan(ENVELOPES.standard.minAltitudeM)
  })

  it('keeps every profile under the Open category ceiling', () => {
    // 120 m AGL. A controller that would climb through it to calm a mob has
    // traded one regulator for another.
    for (const envelope of Object.values(ENVELOPES))
      expect(envelope.maxAltitudeM).toBeLessThanOrEqual(120)
  })

  it('falls back to standard rather than throwing on an unknown profile', () => {
    expect(envelopeFor('nonsense')).toEqual(ENVELOPES.standard)
    expect(envelopeFor(null)).toEqual(ENVELOPES.standard)
  })

  const reading = (over: Partial<Parameters<typeof assess>[0]> = {}) => ({
    closestApproachM: 40,
    distressRatio: 0,
    mobSpeedMs: 1,
    driveMinutes: 2,
    animals: [vec(0.5, 0.5), vec(0.51, 0.5), vec(0.5, 0.51)],
    exclusions: [],
    metresPerUnit: METRES_PER_UNIT,
    ...over,
  })

  it('does not abort on a momentary excursion', () => {
    const memory = {}
    const fast = reading({ mobSpeedMs: 5 })

    // One fast tick is an animal being an animal. A controller that stopped
    // for it would stop on every move.
    expect(assess(fast, ENVELOPES.standard, memory)).toBeNull()

    let breach = null
    for (let tick = 0; tick < 40 && !breach; tick++)
      breach = assess(fast, ENVELOPES.standard, memory)

    expect(breach?.kind).toBe('speed')
  })

  it('forgets an excursion the mob recovered from', () => {
    const memory = {}
    for (let tick = 0; tick < 8; tick++)
      assess(reading({ mobSpeedMs: 5 }), ENVELOPES.standard, memory)

    // Settled, so the count resets rather than accumulating across the move.
    assess(reading({ mobSpeedMs: 0.8 }), ENVELOPES.standard, memory)
    expect(memory).toMatchObject({ speed: 0 })
  })

  it('stops at once for an animal on a road, with no grace at all', () => {
    const road: [number, number][] = [[0.4, 0.4], [0.6, 0.4], [0.6, 0.6], [0.4, 0.6]]
    const breach = assess(
      reading({ exclusions: [road] }),
      ENVELOPES.standard,
      {},
    )

    // Everything else here is a matter of degree. This one is not.
    expect(breach?.kind).toBe('exclusion')
  })

  it('gives distress far longer than a speed excursion before it stops', () => {
    // The controller's answer to distress is to climb, and climbing takes
    // about forty ticks. A grace shorter than that would abort every move
    // before its own remedy had finished being applied.
    const memory: Record<string, number> = {}
    const agitated = reading({ distressRatio: 0.5 })

    for (let tick = 0; tick < 30; tick++)
      expect(assess(agitated, ENVELOPES.standard, memory)).toBeNull()

    let breach = null
    for (let tick = 0; tick < 60 && !breach; tick++)
      breach = assess(agitated, ENVELOPES.standard, memory)

    expect(breach?.kind).toBe('distress')
  })

  it('does not call a mob split just because it is strung out', () => {
    // A mob walking through a gate is in two pieces by definition, and one
    // animal lagging is a straggler. Neither is a reason to stop.
    const strungOut = Array.from({ length: 20 }, (_, i) => vec(0.3 + i * 0.01, 0.5))
    const memory = {}

    let breach = null
    for (let tick = 0; tick < 60 && !breach; tick++)
      breach = assess(reading({ animals: strungOut }), ENVELOPES.standard, memory)

    expect(breach).toBeNull()
  })

  it('does call it split when the main body has genuinely come apart', () => {
    const half = Array.from({ length: 10 }, (_, i) => vec(0.2 + i * 0.004, 0.5))
    const other = Array.from({ length: 10 }, (_, i) => vec(0.8 + i * 0.004, 0.5))
    const memory = {}

    let breach = null
    for (let tick = 0; tick < 60 && !breach; tick++)
      breach = assess(reading({ animals: [...half, ...other] }), ENVELOPES.standard, memory)

    expect(breach?.kind).toBe('split')
  })
})

describe('reading distress off individual animals', () => {
  const still = (n: number) => Array.from({ length: n }, (_, i) => ({
    position: vec(0.5 + i * 0.002, 0.5),
    velocity: vec(0.0012, 0),
    turnRate: 0,
  }))

  it('sees nothing in a mob walking together', () => {
    const reading = assessDistress(still(20), METRES_PER_UNIT, 1)
    expect(reading.ratio).toBe(0)
    expect(reading.peak).toBeLessThan(DISTRESS_THRESHOLD)
  })

  it('finds one animal bolting inside a compliant mob', () => {
    /*
     * The case the whole module exists for. Nineteen animals walking and one
     * running in circles averages out to a legal move, and the one animal is
     * the one that goes through a fence.
     */
    const tracks = still(19)
    tracks.push({ position: vec(0.55, 0.52), velocity: vec(0.004, 0.002), turnRate: 0.6 })

    const reading = assessDistress(tracks, METRES_PER_UNIT, 1)
    expect(reading.peak).toBeGreaterThan(DISTRESS_THRESHOLD)
    expect(reading.ratio).toBeGreaterThan(0)

    // And the mob average would not have told you: it is still a walk.
    const mean = tracks.reduce((sum, t) => sum + Math.hypot(t.velocity.x, t.velocity.y), 0) / tracks.length
    expect(mean * METRES_PER_UNIT).toBeLessThan(ENVELOPES.standard.maxMobSpeedMs)
  })

  it('does not read a standing animal as distressed however it turns', () => {
    const tracks = still(10)
    tracks.push({ position: vec(0.5, 0.5), velocity: vec(0.00001, 0), turnRate: 2 })

    // An animal looking around is not an animal in trouble.
    expect(assessDistress(tracks, METRES_PER_UNIT, 1).scores.at(-1)).toBe(0)
  })

  it('measures against the median so bolters cannot raise their own bar', () => {
    // With a mean reference, a mob with several animals running would quietly
    // decide that running was normal and stop detecting any of them.
    const tracks = still(10)
    for (let i = 0; i < 3; i++)
      tracks.push({ position: vec(0.6, 0.5 + i * 0.01), velocity: vec(0.005, 0.001), turnRate: 0.5 })

    const reading = assessDistress(tracks, METRES_PER_UNIT, 1)
    expect(reading.ratio).toBeGreaterThan(0.2)
  })

  it('smooths a turn rate rather than trusting one frame', () => {
    // One frame of tracker noise must not read as a frightened animal.
    const spike = smoothTurn(0, vec(1, 0), vec(-1, 0))
    expect(spike).toBeLessThan(Math.PI / 2)

    // Three seconds of genuine zig-zag should still get there.
    let turn = 0
    for (let tick = 0; tick < 20; tick++)
      turn = smoothTurn(turn, vec(tick % 2 ? 1 : -1, 0), vec(tick % 2 ? -1 : 1, 0))

    expect(turn).toBeGreaterThan(1)
  })
})

describe('the corridor planner', () => {
  const west: [number, number][] = [[0.05, 0.1], [0.44, 0.1], [0.44, 0.9], [0.05, 0.9]]
  const east: [number, number][] = [[0.56, 0.1], [0.95, 0.1], [0.95, 0.9], [0.56, 0.9]]
  const road: [number, number][] = [[0.0, 0.0], [1.0, 0.0], [1.0, 0.08], [0.0, 0.08]]

  it('routes through the gate rather than straight between the blocks', () => {
    const corridor = planCorridor({
      fromBlock: west,
      toBlock: east,
      gate: { x: 0.5, y: 0.3 },
      metresPerUnit: METRES_PER_UNIT,
      head: 60,
    })

    // A gate is a hole in a fence. A route that ignores it is a route the mob
    // cannot take, however short it is.
    const passesGate = corridor.points.some(([x, y]) =>
      Math.abs(x - 0.5) < 0.01 && Math.abs(y - 0.3) < 0.01)

    expect(passesGate).toBe(true)
    expect(corridor.points.length).toBeGreaterThanOrEqual(3)
  })

  it('pushes the route off a road it would otherwise run along', () => {
    const along = planCorridor({
      fromBlock: west,
      toBlock: east,
      gate: { x: 0.5, y: 0.5 },
      exclusions: [road],
      metresPerUnit: METRES_PER_UNIT,
      head: 60,
    })

    // No waypoint may sit inside the hazard, whatever else the planner did.
    for (const [x, y] of along.points)
      expect(pointInRing(vec(x, y), road)).toBe(false)

    expect(corridorClearanceM(along, [road], METRES_PER_UNIT)).toBeGreaterThan(40)
  })

  it('reports a tight clearance rather than hiding it', () => {
    // Some moves genuinely do run along a road, and the farmer knows the
    // ground better than the planner. The honest answer is a number on the
    // authorisation screen, not a refusal or a silence.
    const tight = planCorridor({
      fromBlock: west,
      toBlock: east,
      gate: { x: 0.5, y: 0.1 },
      exclusions: [road],
      metresPerUnit: METRES_PER_UNIT,
      head: 120,
    })

    const clearance = corridorClearanceM(tight, [road], METRES_PER_UNIT)
    expect(Number.isFinite(clearance)).toBe(true)
    // The gate itself is never moved: it is where the fence opens.
    expect(tight.points.some(([x, y]) => Math.abs(x - 0.5) < 0.01 && Math.abs(y - 0.1) < 0.01)).toBe(true)
  })

  it('detects a corridor segment cutting across a hazard even when endpoints sit outside it', () => {
    const pond: [number, number][] = [[0.45, 0.45], [0.55, 0.45], [0.55, 0.55], [0.45, 0.55]]
    const crossing = { points: [[0.2, 0.5], [0.8, 0.5]] as [number, number][], width: 0.04 }
    expect(corridorClearanceM(crossing, [pond], METRES_PER_UNIT)).toBe(0)
  })

  it('guards non-finite hectares and sanitizes SVG ids and sample targets', () => {
    expect(Number.isFinite(metresPerUnitFor(Number.NaN, -5))).toBe(true)
    expect(metresPerUnitFor(Number.NaN, -5)).toBeGreaterThan(0)

    const world = scenario('rotation')!
    const sim = createSim(world)
    expect(sampleFrames([sim, sim, sim], 1).length).toBe(2)

    const svg = renderHerdMap([sim], world, { title: 'Test', id: 'bad"id><script>' })
    expect(svg).not.toContain('<script>')
    expect(svg).toContain('id="badidscript-clip"')

    const trace = renderTrace([{ key: 'bad"key', label: 'Speed', values: [1, 2], limit: 3 }], { title: 'Trace', ticks: 2 })
    expect(trace).toContain('herd-trace-badkey')
  })

  it('names map obstacles, attractors and visitors in the reader\'s language', () => {
    const titles = (slug: string, locale: 'en' | 'de' | 'nl') => {
      const world = scenario(slug)!
      const svg = renderHerdMap([createSim(world)], world, { title: 'Map', locale })
      return [...svg.matchAll(/<title>([^<]*)<\/title>/g)].map(match => match[1])
    }

    const powerline = titles('powerline-canopy', 'de')
    expect(powerline.some(title => title?.startsWith('Stromleitung (') && title.endsWith(' m über Grund)'))).toBe(true)
    expect(powerline.join(' ')).not.toMatch(/powerline|no_fly|AGL/)

    // Visitors are drawn only while they are on screen, so the scenario's
    // first frame still names the one it schedules.
    expect(titles('human-and-dog', 'nl')).toContain('Persoon aanwezig')
    expect(titles('human-and-dog', 'en')).toContain('Person present')
    expect(titles('breakaway-sprinters', 'de')).toContain('Futterstelle')
  })

  it('widens the corridor for a bigger mob, but sub-linearly', () => {
    const small = planCorridor({ fromBlock: west, toBlock: east, gate: { x: 0.5, y: 0.5 }, metresPerUnit: METRES_PER_UNIT, head: 40 })
    const large = planCorridor({ fromBlock: west, toBlock: east, gate: { x: 0.5, y: 0.5 }, metresPerUnit: METRES_PER_UNIT, head: 160 })

    expect(large.width).toBeGreaterThan(small.width)
    // A mob spreads over an area, so four times the head is about twice the
    // front, not four times.
    expect(large.width).toBeLessThan(small.width * 3)
  })

  it('is deterministic', () => {
    // The playground, the stored move and the map all draw this line. If it
    // varied, they would disagree and the figures on the page would drift.
    const once = planCorridor({ fromBlock: west, toBlock: east, gate: { x: 0.5, y: 0.4 }, exclusions: [road], metresPerUnit: METRES_PER_UNIT, head: 80 })
    const twice = planCorridor({ fromBlock: west, toBlock: east, gate: { x: 0.5, y: 0.4 }, exclusions: [road], metresPerUnit: METRES_PER_UNIT, head: 80 })

    expect(once).toEqual(twice)
  })
})

describe('geometry', () => {
  it('places points in and out of a ring', () => {
    expect(pointInRing(vec(0.5, 0.5), SQUARE)).toBe(true)
    expect(pointInRing(vec(0.05, 0.5), SQUARE)).toBe(false)
  })

  it('reports zero clearance inside a hazard rather than a negative depth', () => {
    // Every caller is asking how much room is left, and inside a hazard the
    // honest answer is none.
    expect(distanceToNearestRing(vec(0.5, 0.5), [SQUARE])).toBe(0)
    expect(distanceToNearestRing(vec(0.05, 0.5), [SQUARE])).toBeCloseTo(0.05, 3)
  })
})

describe('the words a refusal uses', () => {
  /*
   * These strings go straight to a farmer, so they are asserted rather than
   * left to a template. The first version built them as `${action}d`, which
   * gets `authorised` right and produced "A move cannot be abortd while it is
   * planned" for every other action.
   */
  it('conjugates every action properly', () => {
    const refusals = [
      transition('flying', 'authorise'),
      transition('flying', 'reject'),
      transition('planned', 'start'),
      transition('planned', 'finish'),
      transition('planned', 'abort'),
      transition('planned', 'expire'),
    ]

    for (const refusal of refusals) {
      expect(refusal.ok).toBe(false)
      expect(refusal.error).not.toMatch(/\b\w+[^e]d\b(?<!ed)/)
      expect(refusal.error).not.toContain('abortd')
      expect(refusal.error).not.toContain('startd')
      expect(refusal.error).not.toContain('finishd')
    }
  })

  it('says what to do instead', () => {
    // A farmer looking at a proposal they do not want should reject it, not
    // stop it, and the refusal is where they find that out.
    expect(transition('planned', 'abort').error).toContain('rejected')
    expect(transition('planned', 'start').error).toContain('authorised')
  })
})

describe('aeroacoustics and quiet flight physics', () => {
  it('penalises violent climb thrust and straight-down BVI slap', () => {
    const hover = sourceRotorSplDb({ horizontalVelMs: vec(0, 0), verticalVelMs: 0, accelMs2: 0 })
    const gentleClimb = sourceRotorSplDb({ horizontalVelMs: vec(0, 0), verticalVelMs: 0.6, accelMs2: 0.2 })
    const hardClimb = sourceRotorSplDb({ horizontalVelMs: vec(0, 0), verticalVelMs: 4.0, accelMs2: 1.5 })
    const straightDown = sourceRotorSplDb({ horizontalVelMs: vec(0, 0), verticalVelMs: -0.9, accelMs2: 0 })
    const glidingDescent = sourceRotorSplDb({ horizontalVelMs: vec(1.0, 0), verticalVelMs: -0.9, accelMs2: 0 })

    expect(hardClimb).toBeGreaterThan(gentleClimb + 6)
    expect(gentleClimb).toBeGreaterThan(hover)
    expect(straightDown).toBeGreaterThan(glidingDescent + 2)
  })

  it('models downwind sound carry as louder than upwind and widens standoff', () => {
    const drone = vec(0.3, 0.5)
    const animal = vec(0.4, 0.5)
    const downwind = receivedSplDb(drone, 25, animal, METRES_PER_UNIT, {
      horizontalVelMs: vec(0, 0),
      verticalVelMs: 0,
      accelMs2: 0,
      windMs: vec(6, 0),
    })
    const upwind = receivedSplDb(drone, 25, animal, METRES_PER_UNIT, {
      horizontalVelMs: vec(0, 0),
      verticalVelMs: 0,
      accelMs2: 0,
      windMs: vec(-6, 0),
    })

    expect(downwind).toBeGreaterThan(upwind + 4)
    expect(windAcousticStandoffBonusM(drone, animal, vec(6, 0))).toBeGreaterThan(3)
    expect(windAcousticStandoffBonusM(drone, animal, vec(-6, 0))).toBe(0)
  })

  it('bounds climb rate to respect the quiet SPL ceiling and recognises Nachtruhe', () => {
    const tightClimb = maxQuietClimbRateMs(22, vec(0, 0), 0.2, 47, 2.0, 2.0)
    const highClimb = maxQuietClimbRateMs(80, vec(0, 0), 0.2, 55, 2.0, 0)
    expect(tightClimb).toBeLessThan(highClimb)
    expect(isQuietHours(23)).toBe(true)
    expect(isQuietHours(4)).toBe(true)
    expect(isQuietHours(10)).toBe(false)
  })
})

describe('species, vulnerability flags and preflight welfare gates', () => {
  it('tightens envelopes for sheep with young, lactating dairy cows and horses', () => {
    const base = envelopeFor('standard')
    const ewesWithLambs = envelopeFor('standard', { species: 'sheep', hasYoungAtFoot: true })
    const dairy = envelopeFor('calm', { species: 'cattle', lactatingDairy: true })
    const horses = envelopeFor('standard', { species: 'horses' })

    expect(ewesWithLambs.minStandoffM).toBeGreaterThan(base.minStandoffM)
    expect(ewesWithLambs.maxMobSpeedMs).toBeLessThanOrEqual(1.05)
    expect(ewesWithLambs.allowSpeaker).toBe(false)
    expect(dairy.maxMobSpeedMs).toBeLessThanOrEqual(1.05)
    expect(horses.minStandoffM).toBeGreaterThanOrEqual(60)
    expect(horses.requireHabituation).toBe(true)
  })

  it('blocks unhabituated horses, severe heat stress, icy ground, low light and high wind', () => {
    const mild = { temperatureC: 16, humidityPercent: 55, windSpeedMs: 3, ground: 'dry' as const }
    const horseEnv = envelopeFor('standard', { species: 'horses' })
    expect(assessPreflightWelfare(horseEnv, { species: 'horses', droneHabituated: false, weather: mild }).ok).toBe(false)
    expect(assessPreflightWelfare(horseEnv, { species: 'horses', droneHabituated: true, weather: mild }).ok).toBe(true)

    const standard = envelopeFor('standard')
    expect(temperatureHumidityIndex(30, 70)).toBeGreaterThan(78)
    const reasons = (weather: Record<string, unknown>) => assessPreflightWelfare(standard, { weather: { ...mild, ...weather } }).blockReasons.join(' ')
    expect(reasons({ temperatureC: 30, humidityPercent: 70 })).toContain('Heat stress')
    expect(reasons({ windGustMs: 12 })).toContain('quiet-flight ceiling')
    expect(reasons({ ground: 'icy' })).toContain('Icy ground')
    expect(reasons({ lowLight: true })).toContain('Low light')
    expect(assessPreflightWelfare(standard, { weather: mild }).ok).toBe(true)
  })

  it('never assumes the weather: a drive with no heat or wind reading does not fly', () => {
    const standard = envelopeFor('standard')
    const missing = 'Current temperature, humidity and wind are needed'
    expect(assessPreflightWelfare(standard, {}).blockReasons.join(' ')).toContain(missing)
    expect(assessPreflightWelfare(standard, { weather: { windSpeedMs: 3 } }).blockReasons.join(' ')).toContain(missing)
    expect(assessPreflightWelfare(standard, { weather: { temperatureC: 16, humidityPercent: 55 } }).blockReasons.join(' ')).toContain(missing)
    // A proposal may be drawn up before the readings exist, but not against known heat.
    expect(assessPreflightWelfare(standard, {}, { requireReadings: false }).ok).toBe(true)
    expect(assessPreflightWelfare(standard, { weather: { temperatureC: 34, humidityPercent: 70 } }, { requireReadings: false }).ok).toBe(false)
    // A malformed hour cannot slip past quiet hours either.
    const mild = { temperatureC: 16, humidityPercent: 55, windSpeedMs: 3 }
    expect(assessPreflightWelfare(standard, { weather: { ...mild, localHour: Number.NaN } }).ok).toBe(false)
    expect(assessPreflightWelfare(standard, { weather: { ...mild, localHour: 24 } }).ok).toBe(false)
    expect(assessPreflightWelfare(standard, { weather: { ...mild, localHour: 23 } }).warnings.join(' ')).toContain('Nachtruhe')
  })

  it('judges a drive by the holding\'s own clock, not the hour a client sends', async () => {
    // 21:30 UTC in June is 23:30 in Berlin: quiet hours.
    const lateJune = new Date('2026-06-15T21:30:00Z')
    expect(civilHour(lateJune)).toBe(23)
    const weather = await herdWeather(null, { temperatureC: 16, humidityPercent: 55, windSpeedMs: 3, localHour: 12 }, lateJune)
    expect(weather.localHour).toBe(23)
    expect(weather.temperatureC).toBe(16)
  })

  it('catches chronic on-off harassment via leaky-bucket debt and new welfare breaches', () => {
    const memory: Record<string, number> = {}
    const agitated = {
      closestApproachM: 40,
      distressRatio: 0.25,
      mobSpeedMs: 1,
      driveMinutes: 2,
      animals: [vec(0.5, 0.5), vec(0.51, 0.5), vec(0.5, 0.51)],
      exclusions: [],
      metresPerUnit: METRES_PER_UNIT,
    }
    const calm = { ...agitated, distressRatio: 0 }

    // 40 ticks distressed, 1 tick calm, repeat: consecutive timer resets each
    // cycle, but leaky-bucket distressDebt still catches chronic harassment.
    let breach = null
    for (let cycle = 0; cycle < 4 && !breach; cycle++) {
      for (let t = 0; t < 40 && !breach; t++)
        breach = assess(agitated, ENVELOPES.standard, memory)
      if (!breach)
        breach = assess(calm, ENVELOPES.standard, memory)
    }
    expect(breach?.kind).toBe('distress')

    // Stress budget breach on excessive ease-offs.
    expect(assess({ ...calm, easeOffs: ENVELOPES.shy.maxEaseOffs + 1 }, ENVELOPES.shy, {})?.kind).toBe('stress_budget')
  })
})

describe('advanced distress and planner checks', () => {
  it('catches a collective stampede even when >50% run together at the same speed', () => {
    const stampede = Array.from({ length: 20 }, (_, i) => ({
      position: vec(0.5 + i * 0.002, 0.5),
      velocity: vec(2.6 / METRES_PER_UNIT, 0),
      prevVelocity: vec(0.4 / METRES_PER_UNIT, 0),
      turnRate: 0.1,
    }))
    const reading = assessDistress(stampede, METRES_PER_UNIT, 1, {
      maxWalkMs: 1.6,
      boltSpeedMs: 2.4,
    })
    expect(reading.ratio).toBeGreaterThan(0.5)
    expect(reading.startleRatio).toBeGreaterThan(0.5)
  })

  it('pushes waypoints perpendicularly off long headland roads and bends around interior ponds', () => {
    const longRoad: [number, number][] = [[0.02, 0.02], [0.98, 0.02], [0.98, 0.07], [0.02, 0.07]]
    const normal = outwardNormalFromRing(vec(0.15, 0.09), longRoad)
    // Outward normal from the south edge of a northern road points straight south (+y).
    expect(normal.y).toBeGreaterThan(0.95)

    const west: [number, number][] = [[0.05, 0.1], [0.44, 0.1], [0.44, 0.9], [0.05, 0.9]]
    const east: [number, number][] = [[0.56, 0.1], [0.95, 0.1], [0.95, 0.9], [0.56, 0.9]]
    const midPond: [number, number][] = [[0.64, 0.44], [0.72, 0.44], [0.72, 0.56], [0.64, 0.56]]
    const corridor = planCorridor({
      fromBlock: west,
      toBlock: east,
      gate: { x: 0.5, y: 0.5 },
      exclusions: [midPond],
      metresPerUnit: METRES_PER_UNIT,
      head: 50,
    })
    expect(corridorClearanceM(corridor, [midPond], METRES_PER_UNIT)).toBeGreaterThan(20)
  })

  it('parses parcel exclusions, surveyed gates and herd envelope context cleanly', () => {
    const ex = parseExclusions(JSON.stringify([{ label: 'Road', ring: SQUARE }]))
    expect(ex.length).toBe(1)

    const gates = parseGates(JSON.stringify([{ to_field_id: 7, x: 0.5, y: 0.48, width_m: 16 }]))
    expect(gates.length).toBe(1)
    expect(findSurveyedGate(gates, [], 3, 7)?.widthM).toBe(16)

    const ctx = envelopeContextForHerd({ species: 'sheep', has_young_at_foot: 1, observed_flight_zone_m: 95 })
    expect(ctx.species).toBe('sheep')
    expect(ctx.hasYoungAtFoot).toBe(true)
    expect(ctx.observedFlightZoneM).toBe(95)
  })
})

describe('Round 2: livestock audiograms, Kalman tracker, failsafe, ENU setpoint, fleet and trends', () => {
  it('models species audiograms, jerk whine, energetic summing and distance-compensated speaker gain', () => {
    const steady = sourceRotorSplDb({ horizontalVelMs: vec(1, 0), verticalVelMs: 0, accelMs2: 0.2, jerkMs3: 0 })
    const jerky = sourceRotorSplDb({ horizontalVelMs: vec(1, 0), verticalVelMs: 0, accelMs2: 0.2, jerkMs3: 2.5 })
    expect(jerky).toBeGreaterThan(steady + 1.5)

    expect(livestockPerceivedSplDb(45, 'horses', 0)).toBeGreaterThan(livestockPerceivedSplDb(45, 'cattle', 0))
    expect(combineSplDb([45, 45])).toBeCloseTo(48.0, 0)

    const nearGain = distanceCompensatedSpeakerSplDb(25, 42, 53, 43)
    const farGain = distanceCompensatedSpeakerSplDb(65, 38, 53, 43)
    expect(farGain).toBeGreaterThan(nearGain)
    expect(distanceCompensatedSpeakerSplDb(25, 52, 53, 43)).toBe(0)
  })

  it('smooths jitter, rejects ID-swap teleports and coasts brief occlusions in TrackFilter', () => {
    const filter = new TrackFilter({ alpha: 0.25, beta: 0.1, maxPlausibleSpeedMs: 6.5, maxCoastSeconds: 3 })
    filter.update([{ id: 1, position: vec(0.5, 0.5), velocity: vec(0.001, 0), turnRate: 0 }], METRES_PER_UNIT, 1)

    // Inject an impossible 20 m single-tick ID-swap teleport: must be rejected.
    const jump = filter.update([{ id: 1, position: vec(0.55, 0.5), velocity: vec(0.05, 0), turnRate: 0 }], METRES_PER_UNIT, 1)
    expect(jump.rejectedJumps).toBe(1)
    expect(jump.tracks[0]!.position.x).toBeLessThan(0.51)

    // Drop the track for 2 ticks: must coast smoothly rather than disappearing.
    const coast = filter.update([], METRES_PER_UNIT, 1)
    expect(coast.coastingCount).toBe(1)
    expect(coast.tracks.length).toBe(1)
  })

  it('plans quiet detour RTH outside the herd and triggers calm handoff before critical battery or C2 loss', () => {
    const mob = [vec(0.5, 0.5), vec(0.51, 0.5), vec(0.5, 0.51)]
    const rth = planQuietDetourRth(vec(0.2, 0.5), vec(0.8, 0.5), mob, [], 25, 110, 2.8, METRES_PER_UNIT)
    expect(rth.detoured).toBe(true)
    expect(rth.waypoints.length).toBe(3)

    const linkLost = assessFailsafe({
      drone: vec(0.2, 0.5),
      dock: vec(0.8, 0.5),
      altitudeM: 25,
      animals: mob,
      exclusions: [],
      minStandoffM: 25,
      maxAltitudeM: 110,
      maxRetreatSpeedMs: 2.8,
      metresPerUnit: METRES_PER_UNIT,
      batteryPercent: 80,
      heartbeatAgeSeconds: 20,
    })
    expect(linkLost.action).toBe('quiet_detour_rth')

    const lowBatt = assessFailsafe({
      drone: vec(0.2, 0.5),
      dock: vec(0.8, 0.5),
      altitudeM: 25,
      animals: mob,
      exclusions: [],
      minStandoffM: 25,
      maxAltitudeM: 110,
      maxRetreatSpeedMs: 2.8,
      metresPerUnit: METRES_PER_UNIT,
      batteryPercent: 25,
      windMs: vec(-6, 0),
      heartbeatAgeSeconds: 0.5,
    })
    expect(lowBatt.action).toBe('quiet_detour_rth')
  })

  it('clamps ENU flight setpoints to the 120 m Open-category ceiling and geofence', () => {
    const env = envelopeFor('standard')
    const sp = toFlightSetpoint(
      {
        moveTo: vec(0.99, 0.99),
        altitudeM: 160,
        speedMs: 1.5,
        verticalRateMs: 0.5,
        standoffM: 30,
        receivedSplDb: 45,
        phase: 'drive',
        maneuver: 'balance_drive',
        speaker: { active: false, spl1mDb: 0, cue: 'none' },
        visualStealth: { downwardLedsOff: true, strobeSuppressed: true },
        distress: assessDistress([], METRES_PER_UNIT, 1),
        abort: null,
        arrived: false,
      },
      env,
      {
        metresPerUnit: METRES_PER_UNIT,
        groundElevationM: 240,
        geofence: SQUARE,
        currentDrone: vec(0.5, 0.5),
        currentAltitudeM: 109,
        tickSeconds: 1,
      },
      vec(0.6, 0.5),
    )

    expect(sp.altitudeAglM).toBeLessThanOrEqual(OPEN_CATEGORY_MAX_AGL_M)
    expect(sp.altitudeMslM).toBeCloseTo(240 + sp.altitudeAglM, 1)
    expect(sp.clampedBy).toContain('geofence')
    expect(sp.clampedBy).toContain('open_category_ceiling')
    expect(sp.downwardLedsOff).toBe(true)
  })

  it('enforces anti-pincer angle, shared SPL and aircraft separation in cooperative fleet mode', () => {
    const env = envelopeFor('standard')
    const mem = freshFleetMemory(env)
    const tracks = Array.from({ length: 12 }, (_, i) => ({
      id: i + 1,
      position: vec(0.5 + (i % 4) * 0.006, 0.5 + Math.floor(i / 4) * 0.006),
      velocity: vec(0.001, 0),
      turnRate: 0,
    }))
    const out = commandFleet(
      {
        tracks,
        drone: vec(0.42, 0.5),
        altitudeM: 26,
        wingman: vec(0.52, 0.36),
        wingmanAltitudeM: 42,
        corridor: { points: [[0.45, 0.5], [0.8, 0.5]], width: 0.04 },
        exclusions: [],
        metresPerUnit: METRES_PER_UNIT,
        tickSeconds: 1,
        mobSpeedMs: 0.7,
        driveMinutes: 1,
      },
      env,
      mem,
    )

    expect(out.pincerAngleDeg).toBeLessThanOrEqual((MAX_PINCER_ANGLE_RAD * 180) / Math.PI + 5)
    expect(out.combinedSplDb).toBeLessThanOrEqual(env.maxReceivedSplDb)
    expect(out.aircraftSeparationM).toBeGreaterThanOrEqual(10)
  })

  it('recommends tightening pressure profile when recent moves show high ease-offs or aborts', () => {
    const rough = analyseHerdWelfareTrends(
      [
        { status: 'aborted', easeOffs: 4, peakReceivedSplDb: 48, headBefore: 60, stragglers: 6 },
        { status: 'complete', easeOffs: 4, peakReceivedSplDb: 49, headBefore: 60, stragglers: 4 },
        { status: 'aborted', easeOffs: 5, peakReceivedSplDb: 47, headBefore: 60, stragglers: 8 },
      ],
      'standard',
    )
    expect(rough.recommendedProfile).toBe('shy')

    const calm = analyseHerdWelfareTrends(
      [
        { status: 'complete', easeOffs: 0, peakReceivedSplDb: 42, headBefore: 60, stragglers: 0 },
        { status: 'complete', easeOffs: 1, peakReceivedSplDb: 43, headBefore: 60, stragglers: 1 },
        { status: 'complete', easeOffs: 0, peakReceivedSplDb: 42, headBefore: 60, stragglers: 0 },
      ],
      'standard',
    )
    expect(calm.recommendedProfile).toBeNull()
    expect(calm.advisory).toContain('habituation')
  })
})

describe('Round 3: wind shear, downwash, FOV, 3D obstacles, SpatialGrid, chained corridors, biology and reports', () => {
  it('models boundary-layer wind shear, downwash dust floor, thermal crossover and camera FOV floor', () => {
    const w10 = vec(5, 0)
    const w80 = windAtAltitudeMs(w10, 80)
    expect(w80.x).toBeGreaterThan(w10.x * 1.35)
    expect(maxShearSafeAltitudeM(vec(7, 0), 9.0, 110, 20)).toBeLessThan(110)

    expect(downwashGroundSpeedMs(10)).toBeGreaterThan(downwashGroundSpeedMs(30) * 2)
    expect(minDownwashSafeAltitudeM(true)).toBeGreaterThan(minDownwashSafeAltitudeM(false))
    expect(thermalContrastSigmaM(34, 0.9)).toBeGreaterThan(0.8)
    expect(thermalContrastSigmaM(12, 0.4)).toBe(0)

    expect(minObservationAltitudeM(140, 25, 70, 110)).toBeGreaterThan(45)
  })

  it('blocks active birthing mobs and tightens envelopes for breeding males', () => {
    const env = envelopeFor('standard', { hasBreedingMale: true })
    expect(env.minStandoffM).toBeGreaterThan(ENVELOPES.standard.minStandoffM)
    expect(env.allowSpeaker).toBe(false)

    const blocked = assessPreflightWelfare(ENVELOPES.standard, { birthingActive: true })
    expect(blocked.ok).toBe(false)
    expect(blocked.blockReasons[0]).toContain('calving or lambing')
  })

  it('finds multi-hop shortest gate paths and chains corridors across 3 paddocks', () => {
    const b1: [number, number][] = [[0.05, 0.1], [0.30, 0.1], [0.30, 0.9], [0.05, 0.9]]
    const b2: [number, number][] = [[0.35, 0.1], [0.65, 0.1], [0.65, 0.9], [0.35, 0.9]]
    const b3: [number, number][] = [[0.70, 0.1], [0.95, 0.1], [0.95, 0.9], [0.70, 0.9]]

    const path = shortestGatePath(1, 3, [
      { fromFieldId: 1, toFieldId: 2, gate: vec(0.32, 0.5) },
      { fromFieldId: 2, toFieldId: 3, gate: vec(0.68, 0.5) },
    ])
    expect(path?.fieldIds).toEqual([1, 2, 3])
    expect(path?.gates.length).toBe(2)

    const chained = planChainedCorridor([b1, b2, b3], path!.gates, METRES_PER_UNIT, { head: 60 })
    expect(chained.points.length).toBeGreaterThanOrEqual(5)
  })

  it('enforces 3D airspace obstacle clearance in toFlightSetpoint and indexes points cleanly in SpatialGrid', () => {
    const env = envelopeFor('standard')
    const powerline: [number, number][] = [[0.48, 0.48], [0.52, 0.48], [0.52, 0.52], [0.48, 0.52]]
    const sp = toFlightSetpoint(
      {
        moveTo: vec(0.5, 0.5),
        altitudeM: 20,
        speedMs: 1.0,
        verticalRateMs: 0,
        standoffM: 30,
        receivedSplDb: 44,
        phase: 'drive',
        maneuver: 'balance_drive',
        speaker: { active: false, spl1mDb: 0, cue: 'none' },
        visualStealth: { downwardLedsOff: true, strobeSuppressed: true },
        distress: assessDistress([], METRES_PER_UNIT, 1),
        abort: null,
        arrived: false,
      },
      env,
      {
        metresPerUnit: METRES_PER_UNIT,
        currentDrone: vec(0.45, 0.5),
        currentAltitudeM: 20,
        tickSeconds: 1,
        airspaceObstacles: [{ kind: 'powerline', ring: powerline, maxHeightM: 22, clearanceM: 16 }],
      },
    )
    expect(sp.clampedBy).toContain('airspace_obstacle')

    const pts = [vec(0.1, 0.1), vec(0.11, 0.11), vec(0.9, 0.9)]
    const grid = new SpatialGrid(pts, 0.05)
    expect(grid.queryIndices(vec(0.1, 0.1)).sort()).toEqual([0, 1])
  })

  it('produces a compliant welfare report with lameness flags, narrative timeline and clean Monte Carlo sweep', () => {
    const { outcome, report, timeline } = runWithReport(scenario('lame-straggler')!)
    expect(outcome.status).toBe('arrived')
    expect(report.tierSchGCompliant).toBe(true)
    expect(report.healthFlags.some(f => f.kind === 'immobile_or_lame')).toBe(true)
    expect(timeline).toContain('[arrived')

    const mc = verifyAcrossSeeds(scenario('road-hazard')!, { trials: 4, windJitterMs: 1.0, slopeJitterDeg: 1.5 })
    expect(mc.roadTrespasses).toBe(0)
    expect(mc.standoffBreaches).toBe(0)
    expect(mc.obstacleBreaches).toBe(0)
    expect(mc.arrivedCount).toBe(4)

    const powerMc = verifyAcrossSeeds(scenario('powerline-canopy')!, { trials: 4, windJitterMs: 1.0 })
    expect(powerMc.obstacleBreaches).toBe(0)
    expect(powerMc.standoffBreaches).toBe(0)
    expect(powerMc.arrivedCount).toBe(4)
  })

  it('orders altitude clamp before 3D obstacle check, guards tracker NaN, routes RTH clear of 3D obstacles, parses weather, and renders SVG layers', () => {
    const env = envelopeFor('standard')
    const powerline: [number, number][] = [[0.48, 0.48], [0.52, 0.48], [0.52, 0.52], [0.48, 0.52]]

    // Controller requests 45 m AGL (above 22 m power line), but currentAltitudeM is 20 m so
    // vertical_rate clamps true altAgl to ~21.1 m (BELOW 22+10 = 32 m). Setpoint MUST still
    // trigger airspace_obstacle horizontal avoidance!
    const sp = toFlightSetpoint(
      {
        moveTo: vec(0.5, 0.5),
        altitudeM: 45,
        speedMs: 1.0,
        verticalRateMs: 1.1,
        standoffM: 30,
        receivedSplDb: 44,
        phase: 'drive',
        maneuver: 'balance_drive',
        speaker: { active: false, spl1mDb: 0, cue: 'none' },
        visualStealth: { downwardLedsOff: true, strobeSuppressed: true },
        distress: assessDistress([], METRES_PER_UNIT, 1),
        abort: null,
        arrived: false,
      },
      env,
      {
        metresPerUnit: METRES_PER_UNIT,
        currentDrone: vec(0.45, 0.5),
        currentAltitudeM: 20,
        tickSeconds: 1,
        geofence: [[0.05, 0.05], [0.95, 0.05], [0.95, 0.95], [0.05, 0.95]],
        airspaceObstacles: [{ kind: 'powerline', ring: powerline, maxHeightM: 22, clearanceM: 16 }],
      },
    )
    expect(sp.clampedBy).toContain('vertical_rate')
    expect(sp.clampedBy).toContain('airspace_obstacle')

    // RTH climbs above tall 3D obstacle when possible and accounts for per-leg wind.
    const rth = planQuietDetourRth(
      vec(0.1, 0.5),
      vec(0.9, 0.5),
      [vec(0.5, 0.5)],
      [],
      25,
      110,
      2.8,
      METRES_PER_UNIT,
      [{ kind: 'powerline', ring: powerline, maxHeightM: 52, clearanceM: 16 }],
    )
    expect(rth.altitudeM).toBeGreaterThanOrEqual(64)
    expect(rth.detoured).toBe(true)

    // Tracker rejects non-finite coordinates without poisoning output.
    const filter = new TrackFilter()
    const clean = filter.update(
      [
        { id: 1, position: vec(0.5, 0.5), velocity: vec(0.001, 0), turnRate: 0 },
        { id: 2, position: vec(Number.NaN, 0.5), velocity: vec(0, 0), turnRate: 0 },
      ],
      METRES_PER_UNIT,
      0.5,
    )
    expect(clean.tracks.length).toBe(1)
    expect(Number.isFinite(clean.tracks[0]!.position.x)).toBe(true)

    // Weather request parser sanitizes valid and invalid inputs.
    const map = new Map<string, unknown>([
      ['temperature_c', '29.5'],
      ['humidity_percent', '75'],
      ['wind_speed_ms', '6.2'],
      ['ground', 'muddy'],
      ['low_light', '1'],
    ])
    const w = parseWeatherFromRequest(k => map.get(k))
    expect(w?.temperatureC).toBe(29.5)
    expect(w?.ground).toBe('muddy')
    expect(w?.lowLight).toBe(true)
    expect(parseWeatherFromRequest(() => undefined)).toBeUndefined()

    // SVG renderer draws 3D airspace obstacles, closed gate, flight trail, and unclipped viewBox.
    const powerRun = playgroundRun('powerline-canopy')
    expect(powerRun?.map).toContain('herd-airspace')
    expect(powerRun?.map).toContain('herd-flight-trail')
    expect(powerRun?.map).toContain('viewBox="-0.05 -0.05 1.10 1.10"')
    const closedRun = playgroundRun('closed-gate')
    expect(closedRun?.map).toContain('herd-gate-closed')
    const humanRun = playgroundRun('human-and-dog')
    expect(humanRun?.map).toContain('herd-human')
  })

  it('Round 4: selects strong-eye vs loose-eye dog style, scores 3-arc lookahead, computes Stockmanship Score, and records stockdog timeline', () => {
    expect(dogStyleFor('sheep', envelopeFor('standard')).kind).toBe('strong_eye')
    expect(dogStyleFor('cattle', envelopeFor('shy')).kind).toBe('strong_eye')
    expect(dogStyleFor('cattle', envelopeFor('standard')).kind).toBe('loose_eye')

    const obsRing: [number, number][] = [[0.40, 0.40], [0.46, 0.40], [0.46, 0.46], [0.40, 0.46]]
    const chosen = chooseBestFlankArc(
      [vec(0.43, 0.43), vec(0.32, 0.56), vec(0.32, 0.44)],
      vec(0.30, 0.50),
      vec(0.50, 0.50),
      vec(1, 0),
      [],
      [{ kind: 'powerline', ring: obsRing, maxHeightM: 25, clearanceM: 16 }],
      20,
      METRES_PER_UNIT,
    )
    // Must reject (0.43, 0.43) inside the powerline obstacle.
    expect(chosen.x).toBeLessThan(0.38)

    const { report, timeline } = runWithReport(scenario('stray-pockets')!)
    expect(report.tierSchGCompliant).toBe(true)
    expect(report.stockmanshipScore).toBeGreaterThanOrEqual(80)
    expect(report.scoreBreakdown.completeness).toBe(25)
    expect(timeline).toContain('[outrun_cast')
    expect(timeline).toContain('[lift_pause')

    const strayPg = playgroundRun('stray-pockets')
    expect(strayPg?.stockmanshipScore).toBeGreaterThanOrEqual(80)
    expect(strayPg?.timeline.length).toBeGreaterThan(3)
    expect(strayPg?.map).toContain('herd-flight-trail')
  })

  it('Round 5: accounts for wind drag in quiet climbs, suppresses ribbon-milling and distant-grazing false alarms, and exposes playground breakdown and vet flags', () => {
    // Wind airspeed drag raises rotor SPL, so quiet climb cap must tighten in wind.
    const calmClimb = maxQuietClimbRateMs(55, vec(0, 0), 0.2, 47, 1.0, 0, undefined, 0.12, vec(0, 0))
    const windyClimb = maxQuietClimbRateMs(55, vec(0, 0), 0.2, 47, 1.0, 0, undefined, 0.12, vec(9, 0))
    expect(windyClimb).toBeLessThan(calmClimb)

    // Calm fence-line ribbon turning gently must not trigger vortex panic milling.
    const ribbon = Array.from({ length: 16 }, (_, i) => ({
      position: vec(0.15 + i * 0.015, 0.20),
      velocity: vec(0.0002, 0.0003),
      turnRate: 0,
    }))
    expect(assessDistress(ribbon, METRES_PER_UNIT, 1).millingIndex).toBe(0)

    // Grazing stock standing 115 m from the aircraft must not be flagged as prey-frozen.
    const distantMix = [
      ...Array.from({ length: 10 }, (_, i) => ({
        position: vec(0.50 + i * 0.004, 0.50),
        velocity: vec(0.0005, 0),
        turnRate: 0,
      })),
      ...Array.from({ length: 6 }, (_, i) => ({
        position: vec(0.38 + i * 0.004, 0.50),
        velocity: vec(0, 0),
        turnRate: 0,
      })),
    ]
    const distantReading = assessDistress(distantMix, METRES_PER_UNIT, 1, {
      drone: vec(0.24, 0.50),
      altitudeM: 40,
      flightZoneM: 140,
    })
    expect(distantReading.frozenIndices.length).toBe(0)

    // Playground run exposes 5-part Stockmanship breakdown and veterinary health flags.
    const rotPg = playgroundRun('rotation')!
    expect(rotPg.stockmanshipScore).toBe(100)
    expect(rotPg.scoreBreakdown).toEqual({
      completeness: 25,
      standoffMargin: 20,
      quietness: 20,
      calmness: 20,
      paceSmoothness: 15,
    })
    expect(rotPg.readings[0]?.note).toContain('Arrival 25/25')

    const lamePg = playgroundRun('lame-straggler')!
    expect(lamePg.healthFlags.length).toBeGreaterThanOrEqual(1)
    expect(lamePg.readings.some(r => r.label === 'Veterinary gait flags')).toBe(true)
  })

  it('Round 6: computes acoustic headroom, surfaces discovered flight zone, and completes multi-corner random gather without ease-off cascade', () => {
    const { report } = runWithReport(scenario('rotation')!)
    expect(report.acousticHeadroomDb).toBeGreaterThanOrEqual(7.5)
    expect(report.stockmanshipScore).toBe(100)

    const rotPg = playgroundRun('rotation')!
    expect(rotPg.readings.some(r => r.label === 'Discovered flight zone')).toBe(true)
    const soundReading = rotPg.readings.find(r => r.label === 'Loudest at the nearest animal')
    expect(soundReading?.note).toContain('dB quieter than ceiling')

    // Multi-pocket paddock-wide random gathers complete cleanly with high
    // Stockmanship scores and ample time headroom (anti-ping-pong + chain-sweep).
    const scatteredPg = playgroundRun('rotation', { seed: 101049, formation: 'scattered' })!
    expect(scatteredPg.status).toBe('arrived')
    expect(scatteredPg.arrived).toBe(40)
    expect(scatteredPg.stockmanshipScore).toBeGreaterThanOrEqual(85)

    const splitPg = playgroundRun('rotation', { seed: 108968, formation: 'split_pockets' })!
    expect(splitPg.status).toBe('arrived')
    expect(splitPg.arrived).toBe(40)
    expect(splitPg.stockmanshipScore).toBeGreaterThanOrEqual(90)
  })

  it('Round 7: hardens tracker occlusion/rate-invariance, setpoint aviation guards, 2-leg/cold/GNSS failsafe, weighted planner, recorder stats, trends, and Monte Carlo scores', () => {
    // 1. TrackFilter post-occlusion velocity normalization & multi-Hz smoothness.
    const tf = new TrackFilter()
    tf.update([{ id: 1, position: vec(0.20, 0.50), velocity: vec(0.001, 0), turnRate: 0 }], METRES_PER_UNIT, 1)
    // Coast 2 seconds behind a tree (animal moves calmly at 0.8 m/s = 0.001 units/s).
    const c1 = tf.update([], METRES_PER_UNIT, 1)
    expect(c1.coastingCount).toBe(1)
    tf.update([], METRES_PER_UNIT, 1)
    const reacquired = tf.update([{ id: 1, position: vec(0.203, 0.50), velocity: vec(0.001, 0), turnRate: 0 }], METRES_PER_UNIT, 1)
    expect(reacquired.reacquiredCount).toBe(1)
    const speedAfterReacq = Math.hypot(reacquired.tracks[0]!.velocity.x, reacquired.tracks[0]!.velocity.y) * METRES_PER_UNIT
    expect(speedAfterReacq).toBeLessThan(1.4)

    // 2. Setpoint BVI hover-descent cap, accel limit, yaw-rate limit, and obstacle-geofence climb escape.
    const env = envelopeFor('standard')
    const baseCmd = {
      moveTo: vec(0.50, 0.50),
      altitudeM: 20,
      speedMs: 0.1,
      verticalRateMs: -0.7,
      standoffM: 35,
      receivedSplDb: 44,
      phase: 'drive' as const,
      maneuver: 'balance_drive' as const,
      speaker: { active: false, spl1mDb: 0, cue: 'none' as const },
      visualStealth: { downwardLedsOff: true, strobeSuppressed: true },
      distress: assessDistress([], METRES_PER_UNIT, 1),
      abort: null,
      arrived: false,
    }
    const bviSp = toFlightSetpoint(baseCmd, env, {
      metresPerUnit: METRES_PER_UNIT,
      currentDrone: vec(0.50, 0.50),
      currentAltitudeM: 21,
      currentYawRad: 0,
      tickSeconds: 1,
    }, vec(0.50, 0.60))
    expect(bviSp.clampedBy).toContain('bvi_descent_cap')
    expect(bviSp.velUpMs).toBeGreaterThanOrEqual(-MAX_HOVER_DESCENT_MS - 0.01)
    expect(bviSp.clampedBy).toContain('yaw_rate')
    expect(Math.abs(bviSp.yawRad)).toBeLessThanOrEqual(MAX_QUIET_YAW_RATE_RAD_S + 0.01)

    const accelSp = toFlightSetpoint(
      { ...baseCmd, moveTo: vec(0.503, 0.50) },
      env,
      {
        metresPerUnit: METRES_PER_UNIT,
        currentDrone: vec(0.50, 0.50),
        currentVelMs: vec(0, 0),
        currentAltitudeM: 25,
        tickSeconds: 1,
      },
    )
    expect(accelSp.clampedBy).toContain('horizontal_accel')
    expect(Math.hypot(accelSp.velEastMs, accelSp.velNorthMs)).toBeLessThanOrEqual(env.maxAccelMs2 + 0.05)

    // 3. Failsafe 2-leg wide-mob perimeter arc, crosswind & cold LiPo derating, GNSS & motor fault.
    const wideMob = Array.from({ length: 40 }, (_, i) => vec(0.45 + (i % 8) * 0.015, 0.45 + Math.floor(i / 8) * 0.015))
    const wideRth = planQuietDetourRth(vec(0.28, 0.50), vec(0.74, 0.50), wideMob, [], 35, 110, 2.8, METRES_PER_UNIT)
    expect(wideRth.detoured).toBe(true)
    expect(wideRth.waypoints.length).toBeGreaterThanOrEqual(3)

    const warmFs = assessFailsafe({
      drone: vec(0.3, 0.5),
      dock: vec(0.7, 0.5),
      altitudeM: 25,
      animals: wideMob,
      exclusions: [],
      minStandoffM: 25,
      maxAltitudeM: 110,
      maxRetreatSpeedMs: 2.8,
      metresPerUnit: METRES_PER_UNIT,
      batteryPercent: 80,
      windMs: vec(0, 6),
      ambientTempC: 18,
      heartbeatAgeSeconds: 0.5,
    })
    const coldFs = assessFailsafe({
      drone: vec(0.3, 0.5),
      dock: vec(0.7, 0.5),
      altitudeM: 25,
      animals: wideMob,
      exclusions: [],
      minStandoffM: 25,
      maxAltitudeM: 110,
      maxRetreatSpeedMs: 2.8,
      metresPerUnit: METRES_PER_UNIT,
      batteryPercent: 80,
      windMs: vec(0, 6),
      ambientTempC: -2,
      heartbeatAgeSeconds: 0.5,
    })
    expect(coldFs.requiredReturnPercent).toBeGreaterThan(warmFs.requiredReturnPercent + 8)

    const gnssHold = assessFailsafe({
      drone: vec(0.3, 0.5),
      dock: vec(0.7, 0.5),
      altitudeM: 25,
      animals: [],
      exclusions: [],
      minStandoffM: 25,
      maxAltitudeM: 110,
      maxRetreatSpeedMs: 2.8,
      metresPerUnit: METRES_PER_UNIT,
      batteryPercent: 80,
      gnssAccuracyM: 5.0,
      heartbeatAgeSeconds: 0.5,
    })
    expect(gnssHold.action).toBe('hold_calm')

    const motorRth = assessFailsafe({
      drone: vec(0.3, 0.5),
      dock: vec(0.7, 0.5),
      altitudeM: 25,
      animals: [],
      exclusions: [],
      minStandoffM: 25,
      maxAltitudeM: 110,
      maxRetreatSpeedMs: 2.8,
      metresPerUnit: METRES_PER_UNIT,
      batteryPercent: 85,
      motorFault: true,
      heartbeatAgeSeconds: 0.5,
    })
    expect(motorRth.action).toBe('quiet_detour_rth')

    // 4. Planner corridorMetrics and distance-weighted Dijkstra gate routing.
    const corr = planCorridor({
      fromBlock: [[0.08, 0.2], [0.45, 0.2], [0.45, 0.8], [0.08, 0.8]],
      toBlock: [[0.55, 0.2], [0.92, 0.2], [0.92, 0.8], [0.55, 0.8]],
      gate: vec(0.5, 0.5),
      metresPerUnit: METRES_PER_UNIT,
    })
    const metrics = corridorMetrics(corr, [], METRES_PER_UNIT)
    expect(metrics.distanceM).toBeGreaterThan(300)
    expect(metrics.estimatedWalkMinutes).toBeGreaterThan(5)
    expect(metrics.maxTurnDeg).toBeLessThan(15)

    // Two 2-hop paths: 1 -> 2 -> 4 (short, 0.4 units) vs 1 -> 3 -> 4 (long, 1.4 units).
    const centroids = new Map<number, ReturnType<typeof vec>>([
      [1, vec(0.1, 0.5)],
      [2, vec(0.3, 0.5)],
      [3, vec(0.5, 0.95)],
      [4, vec(0.5, 0.5)],
    ])
    const weighted = shortestGatePath(
      1,
      4,
      [
        { fromFieldId: 1, toFieldId: 3, gate: vec(0.3, 0.85) },
        { fromFieldId: 3, toFieldId: 4, gate: vec(0.5, 0.75) },
        { fromFieldId: 1, toFieldId: 2, gate: vec(0.2, 0.5) },
        { fromFieldId: 2, toFieldId: 4, gate: vec(0.4, 0.5) },
      ],
      new Set(),
      centroids,
    )
    expect(weighted?.fieldIds).toEqual([1, 2, 4])

    // 5. FlightRecorder summaryStats, Monte Carlo Stockmanship stats, and habituated trend promotion.
    const rec = new FlightRecorder()
    const s0 = createSim(scenario('rotation')!)
    rec.record(s0, 1)
    const rStats = rec.summaryStats()
    expect(rStats.totalEvents).toBeGreaterThanOrEqual(1)
    expect(rStats.maneuvers.acclimate_hold).toBeGreaterThanOrEqual(1)

    const mc = verifyAcrossSeeds(scenario('rotation')!, { trials: 2, windJitterMs: 0.5, slopeJitterDeg: 1 })
    expect(mc.avgStockmanshipScore).toBeGreaterThanOrEqual(95)
    expect(mc.minStockmanshipScore).toBeGreaterThanOrEqual(90)

    const promo = analyseHerdWelfareTrends(
      Array.from({ length: 5 }, () => ({ status: 'complete', easeOffs: 0, peakReceivedSplDb: 39, headBefore: 60, stragglers: 0 })),
      'shy',
    )
    expect(promo.recommendedProfile).toBe('standard')

    const loudTrend = analyseHerdWelfareTrends(
      [
        { status: 'complete', easeOffs: 1, peakReceivedSplDb: 52.2, headBefore: 40, stragglers: 0 },
        { status: 'complete', easeOffs: 1, peakReceivedSplDb: 51.8, headBefore: 40, stragglers: 0 },
      ],
      'standard',
    )
    expect(loudTrend.recommendedProfile).toBe('shy')
  })
})
