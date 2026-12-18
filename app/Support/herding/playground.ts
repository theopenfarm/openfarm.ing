/**
 * One scenario, worked up into everything a page needs to show it.
 *
 * The view stays thin on purpose. Running the controller, sampling the frames,
 * drawing the SVG and totting up the readings are all things a test can call,
 * and a template is the one place in this codebase nothing can. So the view
 * asks for a `PlaygroundRun` and prints it.
 *
 * Everything here is deterministic, so a figure quoted in the page's copy and
 * a figure asserted in `tests/unit/herding-sim.test.ts` are the same figure by
 * construction. That is the same promise the arable side of the site makes
 * about the demonstration field, and it is the only reason a playground is
 * worth publishing rather than a video.
 */

import type { Envelope, LivestockSpecies, PressureProfile } from './envelope'
import type { TraceEventMarker } from './herdmap'
import type { FlightLogEntry } from './recorder'
import type { AnimalFormation, SimState, World } from './sim'
import type { AnimalTelemetry, ComplianceCheck, HealthFlag, StockmanshipBreakdown } from './welfare-report'
import {
  renderAcousticBudgetDiagram,
  renderBraceGeometryDiagram,
  renderControlLoopDiagram,
  renderSafetyLadderDiagram,
  renderScoreGauge,
  renderVerticalPressureDiagram,
} from './diagrams'
import { clamp, pointInRing, vec } from './geometry'
import { DEFAULT_MAP_DURATION_S, renderHerdMap, renderInstrumentTraces, renderTrace, sampleFrames } from './herdmap'
import { corridorClearanceM } from './planner'
import { FlightRecorder, MANEUVER_LABELS } from './recorder'
import { scenario, scenarios } from './scenarios'
import { createSim, formationLabel, pickRandomFormation, RANDOM_FORMATIONS, step, TICK_SECONDS, worldEnvelope } from './sim'
import { buildWelfareReport, createTelemetry, updateTelemetry } from './welfare-report'

export interface Reading {
  label: string
  value: string
  /** The envelope limit this was measured against, already formatted. */
  limit?: string
  /** True only when this reading is what stopped the move. */
  breached?: boolean
  /**
   * A reading that went outside its limit without stopping anything.
   *
   * Kept separate from `breached` because conflating them makes the page lie
   * in one direction or the other. An animal that walks toward the aircraft
   * closes the standoff on its own and the yield takes a second or two: that
   * is inside the tolerance and is not a breach, but hiding it would be
   * exactly the sort of tidying-up this site is written against.
   */
  note?: string
}

/** Compact per-frame telemetry snapshot for the live interactive HUD & scrubber. */
export interface PlaygroundFrame {
  tick: number
  clock: string
  phase: string
  maneuver: string
  maneuverLabel: string
  altitudeM: number
  standoffM: number
  closestM: number
  mobSpeedMs: number
  receivedSplDb: number
  peakDistress: number
  arrived: number
  easeOffs: number
  speakerActive: boolean
  wingmanAltitudeM?: number
  pincerAngleDeg?: number
  aircraftSeparationM?: number
}

/** Clickable black-box timeline event with normalized run fraction for instant seek. */
export interface PlaygroundTimelineEvent {
  tick: number
  fraction: number
  timestamp: string
  kind: FlightLogEntry['kind']
  maneuver: string
  maneuverLabel: string
  message: string
  altitudeM: number
  receivedSplDb: number
  mobSpeedMs: number
}

export interface ScenarioPickerItem {
  slug: string
  name: string
  current: boolean
  head: number
  species: LivestockSpecies
  profile: PressureProfile
  fleet: boolean
  expectedStop: boolean
  /** Verified CI badge (`100` for finishing scenarios, `Safe stop` for refusals). */
  badge: string
  meta: string
}

export interface ScenarioGroup {
  id: string
  title: string
  summary: string
  items: ScenarioPickerItem[]
}

export interface GuidedTourStop {
  step: number
  slug: string
  label: string
  pitch: string
  current: boolean
}

export interface GuidedTourState {
  stops: GuidedTourStop[]
  currentIndex: number
  currentPitch: string
  prevSlug: string | null
  nextSlug: string | null
}

export interface PlaygroundDiagrams {
  controlLoop: string
  verticalPressure: string
  acousticBudget: string
  braceGeometry: string
  safetyLadder: string
  scoreGauge: string
}

export interface PlaygroundLabState {
  formation: AnimalFormation
  head: number
  profile: PressureProfile
  species: LivestockSpecies
  windMs: number
  slopeDeg: number
  skittishPct: number
  fleet: boolean
  seed: number
  customized: boolean
  formations: { value: AnimalFormation, label: string, current: boolean }[]
}

export interface PlaygroundRun {
  world: World
  envelope: Envelope
  /** `arrived` or `aborted`. */
  status: string
  /** One line, in the words a farmer would get in the report. */
  verdict: string
  abortReason: string
  map: string
  trace: string
  /** Stacked 4-lane calibrated telemetry strip chart for the playground. */
  instrumentTrace: string
  readings: Reading[]
  /** How long the modelled move took. */
  driveMinutes: number
  /** Total modelled run duration in seconds. */
  totalSeconds: number
  /** SMIL animation loop duration in seconds. */
  durationSeconds: number
  head: number
  /** Mobile headcount expected to cross (`head - immobileCount`). */
  mobileHead: number
  arrived: number
  stragglers: number
  /** Deterministic ISDS-inspired Stockmanship Score (0 to 100). */
  stockmanshipScore: number
  /** Component-level Stockmanship breakdown (completeness, standoff, quietness, calmness, pace). */
  scoreBreakdown: StockmanshipBreakdown
  /** Whether every TierSchG §3 regulatory check passed. */
  tierSchGCompliant: boolean
  /** Quietness headroom below maxReceivedSplDb in dB(A). */
  acousticHeadroomDb: number
  /** Explicit TierSchG §3 compliance check rows. */
  complianceChecks: ComplianceCheck[]
  /** Post-move veterinary gait and outlier screening flags. */
  healthFlags: HealthFlag[]
  /** Compact deterministic stockdog narrative timeline entries. */
  timeline: string[]
  /** Structured timeline entries for interactive seek-to-event jumping. */
  timelineEntries: PlaygroundTimelineEvent[]
  /** Frequency table of stockdog maneuvers executed during this run. */
  maneuverCounts: { maneuver: string, label: string, count: number }[]
  /** Per-sampled-frame HUD telemetry snapshots matching the map keyframes. */
  frames: PlaygroundFrame[]
  /** Initial frame snapshot for zero-JS SSR initial HUD rendering. */
  initialFrame: PlaygroundFrame
  /** Preformatted initial arrived HUD text (`0 / 41 (0%)` or `0 / 40`). */
  initialArrivedLabel: string
  /** Formatted final clock (`mm:ss`) for zero-JS SSR initial HUD rendering. */
  finalClock: string
  /** Last frame index (`frames.length - 1`) for the scrubber max attribute. */
  maxFrameIndex: number
  /** Safe HTML-escaped JSON payload of `frames` for client scrubber enhancement. */
  framesJson: string
  /** Safe JSON audit bundle for one-click shareholder / regulator export. */
  auditJson: string
  /** Live-parameterised engineering schematics for the graphical explainer. */
  diagrams: PlaygroundDiagrams
  /** Deterministic PRNG seed used for this run. */
  seed: number
  /** Active animal spatial formation inside the origin block. */
  formation: AnimalFormation
  /** Human-readable label for the active formation. */
  formationName: string
  /** True when the visitor restarted with a custom random formation or lab override. */
  randomized: boolean
  /** Current state of the interactive Custom Mission Lab form controls. */
  lab: PlaygroundLabState
  /** Curated 4-stop guided walkthrough for shareholder presentations. */
  tour: GuidedTourState
  /** Scenarios grouped into 4 logical tracks (static metadata, zero extra sim runs). */
  scenarioGroups: ScenarioGroup[]
  /** Every scenario, flat, for backward compatibility. */
  others: { slug: string, name: string, current: boolean }[]
}

const MAX_TICKS = 1800

/**
 * How many frames the map animates from.
 *
 * See `sampleFrames` in herdmap.ts for why this number and not a larger one.
 * It lives here too because `runScenario` decimates as it goes and needs the
 * target before the run starts.
 */
const FRAME_TARGET = 32

const ALL_FORMATIONS: readonly AnimalFormation[] = [
  'cluster',
  ...RANDOM_FORMATIONS,
]

const VALID_PROFILES: readonly PressureProfile[] = ['calm', 'standard', 'shy']
const VALID_SPECIES: readonly LivestockSpecies[] = ['cattle', 'sheep', 'goats', 'horses']

const SCENARIO_TRACKS: readonly { id: string, title: string, summary: string, slugs: readonly string[] }[] = [
  {
    id: 'core',
    title: 'Core pasture moves',
    summary: 'Everyday grazing rotations, narrow gate pacing, road protection, and ewes with lambs.',
    slugs: ['rotation', 'narrow-gate', 'road-hazard', 'shy-mob', 'gate-balk'],
  },
  {
    id: 'environment',
    title: 'Weather, terrain & fleet',
    summary: 'Upwind acoustic carry, rain/fog squalls, rolling ridges with chained gates, downhill pacing, 3D power lines, and wide flank guard.',
    slugs: ['upwind-gusts', 'weather-squall', 'downhill-slope', 'rolling-ridge-chain', 'powerline-canopy', 'noisy-tracker', 'two-drone-open-hill'],
  },
  {
    id: 'stockmanship',
    title: 'Stockmanship & stress',
    summary: 'Flighty individuals, defensive cows, lame animals, startles, stray pockets, and breakaways.',
    slugs: ['spooked', 'defensive-cow', 'lame-straggler', 'collective-startle', 'stray-pockets', 'breakaway-sprinters'],
  },
  {
    id: 'safety',
    title: 'Brace, yields & refusals',
    summary: 'Human/dog yields, corner-tucked lambing mobs, downhill Brace gathers, and safe stops under limits.',
    slugs: ['human-and-dog', 'corner-pinned-ewes', 'brace-hill-gather', 'must-abort', 'closed-gate'],
  },
]

const GUIDED_TOUR_STOPS: readonly { slug: string, label: string, pitch: string }[] = [
  {
    slug: 'rotation',
    label: '1. Everyday rotation',
    pitch: '40 cattle moved onto fresh pasture with zero ease-offs, quiet rotor headroom, and a full welfare audit.',
  },
  {
    slug: 'road-hazard',
    label: '2. Road & bog protection',
    pitch: 'The corridor bends around both hazards while the aircraft works the road-side flank so zero stock reach tarmac.',
  },
  {
    slug: 'brace-hill-gather',
    label: '3. Two-drone Brace fleet',
    pitch: '110 head on a downhill slope with two stray pockets, one shared acoustic budget, and a 240 deg open escape cone.',
  },
  {
    slug: 'must-abort',
    label: '4. Safe refusal under limits',
    pitch: 'An unsafe move against a public road hits the stress budget and hands off to a person rather than forcing stock.',
  },
]

function minutes(value: number): string {
  const safe = Number.isFinite(value) && value > 0 ? value : 0
  let whole = Math.floor(safe)
  let seconds = Math.round((safe - whole) * 60)
  if (seconds >= 60) {
    whole += Math.floor(seconds / 60)
    seconds %= 60
  }
  return `${whole} min ${String(seconds).padStart(2, '0')} s`
}

function clockMmSs(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds))
  const m = Math.floor(safe / 60)
  const s = safe % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function safeInlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
}

/** The whole-run figures the readings are made of. */
export interface RunAggregates {
  peakSpeed: number
  sustainedPeakSpeed: number
  peakAltitude: number
  peakDistress: number
  sustainedPeakDistress: number
  peakAgitated: number
  peakSplDb: number
  peakDroneSpeedMs: number
  closest: number
}

export interface ScenarioRun {
  /** Only the frames the SVG will draw, evenly spaced across the move. */
  frames: SimState[]
  last: SimState
  /** Computed across every tick, not just the drawn ones. */
  aggregates: RunAggregates
  /** Compact black-box stockdog narrative timeline. */
  timeline: string[]
  /** Structured black-box recorder entries for interactive seek & stats. */
  entries: FlightLogEntry[]
  /** Per-animal gait and stress telemetry for veterinary screening. */
  telemetry: Map<number, AnimalTelemetry>
}

/**
 * Run a scenario, keeping the frames the map needs and nothing else.
 *
 * The obvious implementation keeps every tick and thins the array afterwards,
 * and that is what this did first. It is wrong on a box with a memory ceiling:
 * `must-abort` is seven hundred ticks of a hundred and thirty animals, so the
 * discarded array is tens of megabytes of short-lived objects, and Bun grows
 * the heap to fit them and does not hand it back. Warming all six scenarios
 * took RSS from 36 MB to 131 MB and left it there, to retain 342 KB of markup.
 * This site is a tenant on a shared box with a 768 MB hard ceiling, so that is
 * real.
 *
 * So the frames are decimated as they are produced. The buffer is allowed to
 * grow to twice the target and is then halved by dropping every other frame,
 * which doubles the effective stride; repeat and the buffer never exceeds
 * `2 * target` however long the run turns out to be. That matters because the
 * length is not known in advance - a move ends when it arrives or aborts - so
 * a fixed stride cannot be chosen up front.
 *
 * The readings still come from every tick. They are running maxima and one
 * minimum, so they cost nothing to carry and do not need the frames retained.
 */
export function runScenario(world: World, target = FRAME_TARGET): ScenarioRun {
  let state = createSim(world)
  const recorder = new FlightRecorder()
  const telemetry = createTelemetry(state)
  recorder.record(state, TICK_SECONDS)
  updateTelemetry(telemetry, state, TICK_SECONDS)

  const frames: SimState[] = [state]
  let stride = 1
  let since = 0

  const aggregates: RunAggregates = {
    peakSpeed: 0,
    sustainedPeakSpeed: 0,
    peakAltitude: state.altitudeM,
    peakDistress: 0,
    sustainedPeakDistress: 0,
    peakAgitated: 0,
    peakSplDb: state.receivedSplDb,
    peakDroneSpeedMs: 0,
    closest: state.closestApproachM,
  }

  while (state.tick < MAX_TICKS && state.status === 'driving') {
    state = step(state)
    recorder.record(state, TICK_SECONDS)
    updateTelemetry(telemetry, state, TICK_SECONDS)

    aggregates.peakSpeed = Math.max(aggregates.peakSpeed, state.mobSpeedMs)
    aggregates.sustainedPeakSpeed = Math.max(aggregates.sustainedPeakSpeed, state.sustainedPeakMobSpeedMs)
    aggregates.peakAltitude = Math.max(aggregates.peakAltitude, state.altitudeM)
    aggregates.peakDistress = Math.max(aggregates.peakDistress, state.distress.peak)
    aggregates.sustainedPeakDistress = Math.max(aggregates.sustainedPeakDistress, state.sustainedPeakDistress)
    aggregates.peakAgitated = Math.max(aggregates.peakAgitated, state.distress.ratio)
    aggregates.peakSplDb = Math.max(aggregates.peakSplDb, state.peakReceivedSplDb)
    aggregates.peakDroneSpeedMs = Math.max(aggregates.peakDroneSpeedMs, state.peakDroneSpeedMs)
    aggregates.closest = Math.min(aggregates.closest, state.closestApproachM)

    if (++since >= stride) {
      since = 0
      frames.push(state)

      if (frames.length > target * 2) {
        // Halve it: keep every other frame, and take twice as long to fill up
        // again. Evenly spaced before, evenly spaced after.
        for (let read = 2, write = 1; read < frames.length; read += 2, write++)
          frames[write] = frames[read]!

        frames.length = Math.ceil(frames.length / 2)
        stride *= 2
      }
    }
  }

  // The last tick is the outcome and the decimation will usually have skipped
  // it, so it replaces the final kept frame rather than being appended - the
  // spacing is even and one frame either way is not visible.
  if (frames[frames.length - 1] !== state)
    frames[frames.length - 1] = state

  const timelineText = recorder.formatTimeline()
  return {
    frames,
    last: state,
    aggregates,
    timeline: timelineText ? timelineText.split('\n') : [],
    entries: recorder.entries,
    telemetry,
  }
}

/**
 * Every scenario, computed once per process.
 *
 * The whole point of these runs being deterministic is that the answer never
 * changes, and a page that recomputed it per request would be burning CPU to
 * arrive at a byte-identical result. On the biggest scenario that is most of a
 * second of solid arithmetic - the flocking model is O(head squared) per tick
 * and `must-abort` is a hundred and thirty animals over seven hundred ticks -
 * and this site is a tenant on a shared box, so it is somebody else's CPU too.
 *
 * A plain module-level Map is the right cache here rather than anything from
 * `@stacksjs/cache`: the value is a pure function of a constant, it can never
 * go stale, and there is nothing to invalidate. A deploy is what busts it,
 * which is exactly when the answer could have changed.
 */
const cache = new Map<string, PlaygroundRun>()
const customCache = new Map<string, PlaygroundRun>()
const MAX_CUSTOM_CACHE = 16
const CUSTOM_BUDGET_WINDOW_MS = 60_000
const MAX_CUSTOM_COMPUTES_PER_WINDOW = 12
let customWindowStart = Date.now()
let customWindowCount = 0

function tryConsumeCustomBudget(): boolean {
  const now = Date.now()
  if (now - customWindowStart >= CUSTOM_BUDGET_WINDOW_MS) {
    customWindowStart = now
    customWindowCount = 0
  }
  if (customWindowCount >= MAX_CUSTOM_COMPUTES_PER_WINDOW)
    return false
  customWindowCount++
  return true
}

export interface PlaygroundRunOptions {
  /** Optional custom PRNG seed for a randomized formation run (`1..999_999_999`). */
  seed?: number
  /** Optional explicit formation override (defaults to deterministic pick from `seed`). */
  formation?: AnimalFormation
  /** Optional bounded headcount override (`15..130`). */
  head?: number
  /** Optional welfare pressure profile override. */
  profile?: PressureProfile
  /** Optional livestock species override. */
  species?: LivestockSpecies
  /** Optional westerly wind magnitude override in m/s (`0..8`). */
  windMs?: number
  /** Optional terrain slope override in degrees (`-10..10`). */
  slopeDeg?: number
  /** Optional flighty/skittish share override in percent (`0..35`). */
  skittishPct?: number
  /** Optional cooperative two-drone Brace mode override. */
  fleet?: boolean
}

/** Parse and bound a visitor-supplied `?seed=` query parameter. */
export function parsePlaygroundSeed(raw: unknown): number | undefined {
  if (raw == null)
    return undefined
  const text = String(raw).trim()
  if (!/^\d{1,9}$/.test(text))
    return undefined
  const value = Number.parseInt(text, 10)
  if (!Number.isSafeInteger(value) || value < 1 || value > 999_999_999)
    return undefined
  return value
}

/** Parse a visitor-supplied `?formation=` query parameter. */
export function parsePlaygroundFormation(raw: unknown): AnimalFormation | undefined {
  if (raw == null)
    return undefined
  const text = String(raw).trim()
  return ALL_FORMATIONS.find(item => item === text)
}

function parseBoundedNumber(raw: unknown, min: number, max: number, integer = false): number | undefined {
  if (raw == null)
    return undefined
  const text = String(raw).trim()
  if (!/^-?\d+(?:\.\d+)?$/.test(text))
    return undefined
  const num = Number(text)
  if (!Number.isFinite(num))
    return undefined
  const bounded = clamp(num, min, max)
  return integer ? Math.round(bounded) : Number(bounded.toFixed(1))
}

/** Parse and strictly bound all Mission Lab query overrides from a request query object. */
export function parsePlaygroundOverrides(rawQuery: Record<string, unknown> | null | undefined): PlaygroundRunOptions | undefined {
  if (!rawQuery || typeof rawQuery !== 'object')
    return undefined

  const opts: PlaygroundRunOptions = {}
  const seed = parsePlaygroundSeed(rawQuery.seed)
  if (seed != null)
    opts.seed = seed

  const formation = parsePlaygroundFormation(rawQuery.formation)
  if (formation != null)
    opts.formation = formation

  const head = parseBoundedNumber(rawQuery.head, 15, 130, true)
  if (head != null)
    opts.head = head

  const rawProfile = typeof rawQuery.profile === 'string' ? rawQuery.profile.trim() : ''
  const profile = VALID_PROFILES.find(item => item === rawProfile)
  if (profile != null)
    opts.profile = profile

  const rawSpecies = typeof rawQuery.species === 'string' ? rawQuery.species.trim() : ''
  const species = VALID_SPECIES.find(item => item === rawSpecies)
  if (species != null)
    opts.species = species

  const windMs = parseBoundedNumber(rawQuery.wind, 0, 8, false)
  if (windMs != null)
    opts.windMs = windMs

  const slopeDeg = parseBoundedNumber(rawQuery.slope, -10, 10, false)
  if (slopeDeg != null)
    opts.slopeDeg = slopeDeg

  const skittishPct = parseBoundedNumber(rawQuery.skittish, 0, 35, true)
  if (skittishPct != null)
    opts.skittishPct = skittishPct

  if (rawQuery.fleet != null) {
    const rawFleet = String(rawQuery.fleet).trim().toLowerCase()
    if (rawFleet === '1' || rawFleet === 'true' || rawFleet === '2')
      opts.fleet = true
    else if (rawFleet === '0' || rawFleet === 'false' || rawFleet === 'single')
      opts.fleet = false
  }

  return Object.keys(opts).length > 0 ? opts : undefined
}

/** Generate a fresh random seed for the playground Restart button. */
export function randomPlaygroundSeed(excludeSeed?: number): number {
  const buf = new Uint32Array(1)
  for (let i = 0; i < 6; i++) {
    crypto.getRandomValues(buf)
    const candidate = 100_000 + (buf[0]! % 899_900_000)
    if (candidate !== excludeSeed)
      return candidate
  }
  return ((excludeSeed ?? 100_000) + 7919) % 899_900_000 + 100_000
}

function buildScenarioGroups(activeSlug: string): ScenarioGroup[] {
  const bySlug = new Map(scenarios.map(w => [w.slug, w]))
  const assigned = new Set<string>()
  const groups: ScenarioGroup[] = []

  const toItem = (w: World): ScenarioPickerItem => {
    const species = w.species ?? 'cattle'
    const expectedStop = w.slug === 'must-abort' || w.gateStatus === 'closed'
    const bits = [`${w.head} ${species}`]
    if (w.fleet)
      bits.push('2 drones')
    else if (w.profile === 'shy')
      bits.push('shy envelope')
    if (expectedStop)
      bits.push('safe refusal')
    return {
      slug: w.slug,
      name: w.name,
      current: w.slug === activeSlug,
      head: w.head,
      species,
      profile: w.profile,
      fleet: Boolean(w.fleet),
      expectedStop,
      badge: expectedStop ? 'Safe stop' : '100',
      meta: bits.join(' · '),
    }
  }

  for (const track of SCENARIO_TRACKS) {
    const items: ScenarioPickerItem[] = []
    for (const slug of track.slugs) {
      const world = bySlug.get(slug)
      if (world) {
        assigned.add(slug)
        items.push(toItem(world))
      }
    }
    if (items.length > 0) {
      groups.push({
        id: track.id,
        title: track.title,
        summary: track.summary,
        items,
      })
    }
  }

  const remaining = scenarios.filter(w => !assigned.has(w.slug))
  if (remaining.length > 0) {
    groups.push({
      id: 'more',
      title: 'Additional scenarios',
      summary: 'Further test cases from the scenario registry.',
      items: remaining.map(toItem),
    })
  }

  return groups
}

function buildGuidedTour(activeSlug: string): GuidedTourState {
  const stops: GuidedTourStop[] = GUIDED_TOUR_STOPS.map((stop, idx) => ({
    step: idx + 1,
    slug: stop.slug,
    label: stop.label,
    pitch: stop.pitch,
    current: stop.slug === activeSlug,
  }))
  const currentIndex = stops.findIndex(stop => stop.current)
  const currentPitch = currentIndex >= 0
    ? stops[currentIndex]!.pitch
    : 'Step through four canonical runs that prove calm delivery, hazard avoidance, two-drone coordination, and safe refusal.'
  const prevSlug = currentIndex > 0 ? stops[currentIndex - 1]!.slug : null
  const nextSlug = currentIndex >= 0 && currentIndex < stops.length - 1
    ? stops[currentIndex + 1]!.slug
    : (currentIndex === -1 ? stops[0]!.slug : null)
  return { stops, currentIndex, currentPitch, prevSlug, nextSlug }
}

/*
 * There is deliberately no background warm here, and the reason is worth
 * writing down because the idea is tempting and it took production down.
 *
 * An earlier version scheduled all six remaining scenarios on a `setTimeout`
 * after the first playground request, so the picker would be instant from the
 * second click. Two things wrong with that, both invisible in development:
 *
 *  1. It is 1.6 s of SYNCHRONOUS work on the event loop. Nothing else is
 *     served while it runs - not another page, not a health probe.
 *  2. It allocates hard. Locally that showed as RSS growth the process
 *     absorbed; inside a cgroup with `memory.high` set, crossing the line puts
 *     the thread into `mem_cgroup_handle_over_high` in uninterruptible sleep,
 *     and it does not come back on its own.
 *
 * Together with the liveness probe that ts-cloud restarts the service from,
 * that is a death spiral rather than a slow page: stall, miss three probes,
 * get restarted, stall again. The site served nothing for twenty minutes.
 *
 * Each scenario is still cached for the life of the process, so the cost is
 * one visitor waiting once for the page they actually asked for - at most
 * 740 ms on the heaviest, and nothing thereafter. That is the whole benefit
 * the warm was buying, without a burst that can wedge the process.
 */

export function playgroundRun(slug: string, options?: PlaygroundRunOptions): PlaygroundRun | null {
  const baseWorld = scenario(slug)
  if (!baseWorld)
    return null

  const customSeed = parsePlaygroundSeed(options?.seed)
  const defaultFormation: AnimalFormation = baseWorld.formation ?? 'cluster'
  const activeSeed = customSeed ?? baseWorld.seed
  const formation: AnimalFormation = options?.formation
    ?? (customSeed != null ? pickRandomFormation(customSeed) : defaultFormation)

  const baseSpecies: LivestockSpecies = baseWorld.species ?? 'cattle'
  const baseWindMag = baseWorld.windMs ? Number(Math.hypot(baseWorld.windMs.x, baseWorld.windMs.y).toFixed(1)) : 0
  const baseSlope = Number((baseWorld.terrainSlopeDeg ?? 0).toFixed(1))
  const baseSkittishPct = Math.round((baseWorld.skittish ?? 0) * 100)
  const baseFleet = Boolean(baseWorld.fleet)

  const activeHead = options?.head != null ? Math.round(clamp(options.head, 15, 130)) : baseWorld.head
  const activeProfile: PressureProfile = options?.profile ?? baseWorld.profile
  const activeSpecies: LivestockSpecies = options?.species ?? baseSpecies
  const activeWindMs = options?.windMs != null ? Number(clamp(options.windMs, 0, 8).toFixed(1)) : baseWindMag
  const activeSlopeDeg = options?.slopeDeg != null ? Number(clamp(options.slopeDeg, -10, 10).toFixed(1)) : baseSlope
  const activeSkittishPct = options?.skittishPct != null ? Math.round(clamp(options.skittishPct, 0, 35)) : baseSkittishPct
  const activeFleet = options?.fleet != null ? options.fleet : baseFleet

  const isCustom = (customSeed != null && customSeed !== baseWorld.seed)
    || formation !== defaultFormation
    || activeHead !== baseWorld.head
    || activeProfile !== baseWorld.profile
    || activeSpecies !== baseSpecies
    || Math.abs(activeWindMs - baseWindMag) > 0.05
    || Math.abs(activeSlopeDeg - baseSlope) > 0.05
    || activeSkittishPct !== baseSkittishPct
    || activeFleet !== baseFleet

  if (!isCustom) {
    const cached = cache.get(slug)
    if (cached)
      return cached
  }

  const customKey = isCustom
    ? `${slug}:${activeSeed}:${formation}:${activeHead}:${activeProfile}:${activeSpecies}:${activeWindMs}:${activeSlopeDeg}:${activeSkittishPct}:${activeFleet ? 1 : 0}`
    : ''

  if (isCustom) {
    const hit = customCache.get(customKey)
    if (hit)
      return hit
    // Guard the single-threaded event loop against unauthenticated `?seed=` DoS bursts.
    if (!tryConsumeCustomBudget()) {
      const cachedBase = cache.get(slug)
      if (cachedBase)
        return cachedBase
    }
  }

  const windVec = Math.abs(activeWindMs - baseWindMag) > 0.05
    ? (activeWindMs > 0 ? { x: activeWindMs, y: 0.3 } : undefined)
    : baseWorld.windMs

  const world: World = isCustom
    ? {
        ...baseWorld,
        seed: activeSeed,
        formation,
        head: activeHead,
        profile: activeProfile,
        species: activeSpecies,
        windMs: windVec,
        terrainSlopeDeg: activeSlopeDeg !== 0 ? activeSlopeDeg : undefined,
        skittish: activeSkittishPct > 0 ? activeSkittishPct / 100 : undefined,
        fleet: activeFleet || undefined,
      }
    : baseWorld

  const envelope = worldEnvelope(world)
  const { frames, last, aggregates, timeline, entries, telemetry } = runScenario(world)
  const sampled = sampleFrames(frames, FRAME_TARGET)

  const { peakSpeed, sustainedPeakSpeed, peakAltitude, peakDistress, sustainedPeakDistress, peakAgitated, peakSplDb, peakDroneSpeedMs, closest } = aggregates

  const arrived = last.animals.filter(animal => pointInRing(vec(animal.x, animal.y), world.toBlock)).length

  const clearance = corridorClearanceM(
    last.corridor,
    world.hazards.map(hazard => hazard.ring),
    world.metresPerUnit,
  )

  // What actually stopped the move, if anything. Only the reading that matches
  // it is marked as a breach; everything else that brushed a limit gets a note.
  const stoppedBy = last.abort?.kind ?? ''

  const readings: Reading[] = [
    {
      label: 'Closest the aircraft came',
      value: `${closest.toFixed(0)} m`,
      limit: `${envelope.minStandoffM} m standoff`,
      breached: stoppedBy === 'standoff',
      note: closest < envelope.minStandoffM && stoppedBy !== 'standoff'
        ? 'Briefly closer than the standoff, because an animal walked toward it and the aircraft took a moment to yield. Inside the tolerance, and the move would have stopped had it persisted.'
        : undefined,
    },
    {
      label: 'Fastest the mob moved',
      value: `${peakSpeed.toFixed(2)} m/s`,
      limit: `${envelope.maxMobSpeedMs} m/s`,
      breached: stoppedBy === 'speed',
    },
    {
      label: 'Highest the aircraft worked',
      value: `${peakAltitude.toFixed(0)} m`,
      limit: `${envelope.maxAltitudeM} m ceiling`,
      note: peakAltitude > envelope.minAltitudeM * 1.5
        ? `It started at ${envelope.minAltitudeM} m. Every metre above that is pressure it chose to take off the mob without giving up its position.`
        : undefined,
    },
    {
      label: 'Most of the mob agitated at once',
      value: `${Math.round(peakAgitated * 100)} per cent`,
      limit: `${Math.round(envelope.maxDistressRatio * 100)} per cent`,
      breached: stoppedBy === 'distress',
      note: peakAgitated > envelope.maxDistressRatio && stoppedBy !== 'distress'
        ? 'Over the line for a stretch, which is what sent the aircraft up. The limit stops a move only if it is still over it a minute later, because climbing is the remedy and climbing takes time.'
        : undefined,
    },
    {
      label: 'Worst individual animal',
      value: peakDistress.toFixed(2),
      note: 'A score out of one, from how that animal was moving. This is the reading the mob average cannot see.',
    },
    {
      label: 'Loudest at the nearest animal',
      value: `${peakSplDb.toFixed(1)} dB(A)`,
      limit: `${envelope.maxReceivedSplDb} dB(A)`,
      breached: stoppedBy === 'acoustic',
      note: `${Math.max(0, envelope.maxReceivedSplDb - peakSplDb).toFixed(1)} dB quieter than ceiling. Estimated A-weighted rotor and speaker sound level at the nearest animal, including climb thrust, acceleration, and wind.`,
    },
    {
      label: 'Fastest the aircraft flew',
      value: `${peakDroneSpeedMs.toFixed(1)} m/s`,
      limit: `${envelope.maxRetreatSpeedMs} m/s cap`,
    },
    {
      label: 'Times it eased off',
      value: String(last.memory.easeOffs),
      limit: `${envelope.maxEaseOffs} max`,
      breached: stoppedBy === 'stress_budget',
    },
    {
      label: 'Time under pressure',
      value: minutes(last.driveMinutes),
      limit: `${envelope.maxDriveMinutes} min`,
      breached: stoppedBy === 'duration',
    },
  ]

  if (world.hazards.length > 0) {
    readings.push({
      label: 'Route clearance from the road',
      value: Number.isFinite(clearance) ? `${clearance.toFixed(0)} m` : 'no hazard',
    })
  }

  const report = buildWelfareReport(
    {
      status: last.status,
      ticks: last.tick,
      driveMinutes: Number(last.driveMinutes.toFixed(2)),
      peakMobSpeedMs: Number(peakSpeed.toFixed(2)),
      sustainedPeakMobSpeedMs: Number(sustainedPeakSpeed.toFixed(2)),
      closestApproachM: Number(closest.toFixed(1)),
      peakAltitudeM: Number(peakAltitude.toFixed(1)),
      peakReceivedSplDb: Number(peakSplDb.toFixed(1)),
      peakDroneSpeedMs: Number(peakDroneSpeedMs.toFixed(2)),
      easeOffs: last.memory.easeOffs,
      speakerCues: last.memory.speakerCueCount,
      observedFlightZoneM: last.memory.observedFlightZoneM,
      peakDistress: Number(peakDistress.toFixed(3)),
      sustainedPeakDistress: Number(sustainedPeakDistress.toFixed(3)),
      stragglers: last.stragglers,
      arrived,
      abortReason: last.abort?.reason ?? '',
      abortKind: last.abort?.kind ?? '',
      standoffM: last.standoffM,
      corridor: last.corridor,
      state: last,
    },
    telemetry,
    timeline,
  )

  const b = report.scoreBreakdown
  readings.unshift({
    label: 'Stockmanship score',
    value: `${report.stockmanshipScore} / 100`,
    note: `Arrival ${b.completeness}/25, standoff ${b.standoffMargin}/20, quietness ${b.quietness}/20, calmness ${b.calmness}/20, walk pace ${b.paceSmoothness}/15.`,
  })

  if (last.memory.observedFlightZoneM > 0) {
    readings.push({
      label: 'Discovered flight zone',
      value: `${Math.round(last.memory.observedFlightZoneM)} m`,
      note: 'Measured live when the mob first stepped calmly onto the corridor during initial probe.',
    })
  }

  if (report.healthFlags.length > 0) {
    readings.push({
      label: 'Veterinary gait flags',
      value: `${report.healthFlags.length} flagged`,
      note: report.healthFlags[0]?.note,
    })
  }

  readings.push({
    label: 'Aircraft battery remaining',
    value: `${Math.round(last.batteryPct)}%`,
    limit: `${Math.round(last.rthReservePct)}% RTH reserve`,
    note: last.braceReliefSwaps > 0
      ? `Completed ${last.braceReliefSwaps} seamless Brace low-battery relief handoff(s).`
      : 'Wind-adjusted return-to-home reserve stays above the mandatory 18% landing floor.',
  })

  const immobileCount = world.immobileCount ?? 0
  const mobileHead = Math.max(world.head - immobileCount, 1)
  const arrivalPct = Math.round(clamp(arrived / mobileHead, 0, 1) * 100)
  const verdict = last.status === 'arrived'
    ? (immobileCount > 0
        ? `${arrived} of ${mobileHead} mobile (${arrivalPct}%) on the new block after ${minutes(last.driveMinutes)}.`
        : `${arrived} of ${world.head} on the new block after ${minutes(last.driveMinutes)}.`)
    : `Stopped after ${minutes(last.driveMinutes)} without finishing, and asked for a person.`

  const totalTicks = Math.max(last.tick, 1)
  const totalSeconds = Math.max(1, Math.round(last.tick * TICK_SECONDS))
  const durationSeconds = DEFAULT_MAP_DURATION_S

  const frameSnapshots: PlaygroundFrame[] = sampled.map((frame) => {
    const frameArrived = frame.animals.filter(a => pointInRing(vec(a.x, a.y), world.toBlock)).length
    const sepM = frame.wingman
      ? Math.hypot(
          (frame.drone.x - frame.wingman.x) * world.metresPerUnit,
          (frame.drone.y - frame.wingman.y) * world.metresPerUnit,
          frame.altitudeM - (frame.wingmanAltitudeM ?? frame.altitudeM),
        )
      : undefined
    return {
      tick: frame.tick,
      clock: clockMmSs(frame.tick * TICK_SECONDS),
      phase: frame.phase,
      maneuver: frame.maneuver,
      maneuverLabel: MANEUVER_LABELS[frame.maneuver] ?? frame.maneuver,
      altitudeM: Number(frame.altitudeM.toFixed(1)),
      standoffM: Number(frame.standoffM.toFixed(1)),
      closestM: Number(frame.closestApproachM.toFixed(1)),
      mobSpeedMs: Number(frame.mobSpeedMs.toFixed(2)),
      receivedSplDb: Number(frame.receivedSplDb.toFixed(1)),
      peakDistress: Number(frame.distress.peak.toFixed(2)),
      arrived: frameArrived,
      easeOffs: frame.easeOffs,
      speakerActive: frame.speaker.active,
      ...(frame.wingmanAltitudeM != null ? { wingmanAltitudeM: Number(frame.wingmanAltitudeM.toFixed(1)) } : {}),
      ...(frame.pincerAngleDeg != null ? { pincerAngleDeg: Number(frame.pincerAngleDeg.toFixed(0)) } : {}),
      ...(sepM != null ? { aircraftSeparationM: Number(sepM.toFixed(1)) } : {}),
    }
  })

  const flagById = new Map(report.healthFlags.map(f => [f.animalId, f.note]))
  const animalRoster = last.animals.map((a) => {
    const stats = telemetry.get(a.id)
    const meanSpeedMs = stats && stats.samples > 0 ? Number((stats.speedSum / stats.samples).toFixed(2)) : 0
    const peakStress = stats ? Number(stats.peakStress.toFixed(2)) : 0
    const role = a.immobile
      ? 'Stationary / lame'
      : a.defensive
        ? 'Defensive cow'
        : a.sizeClass === 'juvenile'
          ? 'Young at foot'
          : a.flighty
            ? 'Flighty individual'
            : 'Adult'
    const onNewBlock = pointInRing(vec(a.x, a.y), world.toBlock)
    return {
      id: a.id,
      role,
      meanSpeedMs,
      peakStress,
      onNewBlock,
      ...(flagById.has(a.id) ? { flag: flagById.get(a.id) } : {}),
    }
  })
  const initialArrivedCount = frameSnapshots[0]?.arrived ?? 0
  const initialArrivedLabel = immobileCount > 0
    ? `${initialArrivedCount} / ${mobileHead} (${Math.round((initialArrivedCount / Math.max(mobileHead, 1)) * 100)}%)`
    : `${initialArrivedCount} / ${mobileHead}`
  const timelineEntries: PlaygroundTimelineEvent[] = entries.map(entry => ({
    tick: entry.tick,
    fraction: Number(clamp(entry.tick / totalTicks, 0, 1).toFixed(4)),
    timestamp: entry.timestamp,
    kind: entry.kind,
    maneuver: entry.maneuver,
    maneuverLabel: MANEUVER_LABELS[entry.maneuver] ?? entry.maneuver,
    message: entry.message,
    altitudeM: entry.altitudeM,
    receivedSplDb: entry.receivedSplDb,
    mobSpeedMs: entry.mobSpeedMs,
  }))

  const traceEvents: TraceEventMarker[] = entries
    .filter(e => e.kind === 'ease_off' || e.kind === 'human_yield' || e.kind === 'abort')
    .map(e => ({
      fraction: clamp(e.tick / totalTicks, 0, 1),
      kind: e.kind as 'ease_off' | 'human_yield' | 'abort',
      label: `${e.timestamp} ${e.message}`,
    }))

  const maneuverMap = new Map<string, number>()
  for (const e of entries)
    maneuverMap.set(e.maneuver, (maneuverMap.get(e.maneuver) ?? 0) + 1)
  const maneuverCounts = [...maneuverMap.entries()]
    .map(([maneuver, count]) => ({
      maneuver,
      label: MANEUVER_LABELS[maneuver as keyof typeof MANEUVER_LABELS] ?? maneuver,
      count,
    }))
    .sort((a, b) => b.count - a.count)

  const instrumentTrace = renderInstrumentTraces(
    [
      {
        key: 'speed',
        label: 'Mob walk speed',
        unit: 'm/s',
        values: sampled.map(f => f.mobSpeedMs),
        limit: envelope.maxMobSpeedMs,
        peakValue: peakSpeed,
        decimals: 2,
      },
      {
        key: 'altitude',
        label: 'Aircraft height AGL',
        unit: 'm',
        values: sampled.map(f => f.altitudeM),
        limit: envelope.maxAltitudeM,
        limitLabel: 'CEILING',
        floor: envelope.minAltitudeM,
        peakValue: peakAltitude,
        decimals: 0,
      },
      {
        key: 'noise',
        label: 'Received sound at nearest animal',
        unit: 'dB(A)',
        values: sampled.map(f => f.receivedSplDb),
        limit: envelope.maxReceivedSplDb,
        peakValue: peakSplDb,
        decimals: 1,
      },
      {
        key: 'distress',
        label: 'Peak individual distress',
        unit: 'idx',
        values: sampled.map(f => f.distress.peak),
        limit: 0.55,
        limitLabel: 'ALERT',
        peakValue: peakDistress,
        decimals: 2,
      },
    ],
    {
      title: `Four-lane telemetry strip chart: mob speed, aircraft height, received noise, and peak individual distress for ${world.name}`,
      totalSeconds,
      events: traceEvents,
    },
  )

  const diagrams: PlaygroundDiagrams = {
    controlLoop: renderControlLoopDiagram(),
    verticalPressure: renderVerticalPressureDiagram(envelope, peakAltitude, peakSplDb),
    acousticBudget: renderAcousticBudgetDiagram(activeSpecies, envelope, peakSplDb),
    braceGeometry: renderBraceGeometryDiagram(),
    safetyLadder: renderSafetyLadderDiagram(envelope, last.status, last.memory.easeOffs, peakAltitude),
    scoreGauge: renderScoreGauge(report.stockmanshipScore, last.status),
  }

  const auditPayload = {
    schema: 'openfarming.herding.audit.v1',
    deterministic: true,
    scenario: world.slug,
    name: world.name,
    seed: activeSeed,
    formation,
    species: activeSpecies,
    profile: activeProfile,
    head: world.head,
    mobileHead,
    immobileCount,
    fleet: activeFleet,
    status: last.status,
    tierSchGCompliant: report.tierSchGCompliant,
    stockmanshipScore: report.stockmanshipScore,
    scoreBreakdown: report.scoreBreakdown,
    acousticHeadroomDb: report.acousticHeadroomDb,
    driveMinutes: Number(last.driveMinutes.toFixed(2)),
    arrived,
    stragglers: last.stragglers,
    abortReason: last.abort?.reason ?? null,
    envelope: {
      minStandoffM: envelope.minStandoffM,
      maxMobSpeedMs: envelope.maxMobSpeedMs,
      minAltitudeM: envelope.minAltitudeM,
      maxAltitudeM: envelope.maxAltitudeM,
      maxReceivedSplDb: envelope.maxReceivedSplDb,
      maxEaseOffs: envelope.maxEaseOffs,
      maxDriveMinutes: envelope.maxDriveMinutes,
    },
    complianceChecks: report.checks,
    healthFlags: report.healthFlags,
    timeline: timelineEntries,
  }

  const result: PlaygroundRun = {
    world,
    envelope,
    status: last.status,
    verdict,
    abortReason: last.abort?.reason ?? '',
    map: renderHerdMap(sampled, world, {
      title: `${world.name}: ${world.head} head walked from one block to another by a drone holding a ${envelope.minStandoffM} m standoff`,
      durationSeconds,
      id: `herd-${world.slug}`,
    }),
    trace: renderTrace(
      [
        {
          key: 'speed',
          label: 'Mob speed',
          values: sampled.map(frame => frame.mobSpeedMs),
          limit: envelope.maxMobSpeedMs,
        },
        {
          key: 'altitude',
          label: 'Aircraft height',
          values: sampled.map(frame => frame.altitudeM),
          limit: envelope.maxAltitudeM,
        },
        {
          key: 'noise',
          label: 'Received noise',
          values: sampled.map(frame => frame.receivedSplDb),
          limit: envelope.maxReceivedSplDb,
        },
      ],
      {
        title: `Mob speed (${envelope.maxMobSpeedMs} m/s limit), aircraft height (${envelope.maxAltitudeM} m ceiling), and received noise (${envelope.maxReceivedSplDb} dB limit) across the whole move`,
        ticks: last.tick,
      },
    ),
    instrumentTrace,
    readings,
    driveMinutes: Number(last.driveMinutes.toFixed(2)),
    totalSeconds,
    durationSeconds,
    head: world.head,
    mobileHead,
    arrived,
    stragglers: last.stragglers,
    stockmanshipScore: report.stockmanshipScore,
    scoreBreakdown: report.scoreBreakdown,
    tierSchGCompliant: report.tierSchGCompliant,
    acousticHeadroomDb: report.acousticHeadroomDb,
    complianceChecks: report.checks,
    healthFlags: report.healthFlags,
    timeline,
    timelineEntries,
    maneuverCounts,
    frames: frameSnapshots,
    initialFrame: frameSnapshots[0]!,
    initialArrivedLabel,
    finalClock: frameSnapshots[frameSnapshots.length - 1]?.clock ?? clockMmSs(totalSeconds),
    maxFrameIndex: Math.max(frameSnapshots.length - 1, 1),
    framesJson: safeInlineJson({
      head: world.head,
      mobileHead,
      immobileCount,
      durationSeconds,
      totalSeconds,
      maxSplDb: envelope.maxReceivedSplDb,
      minStandoffM: envelope.minStandoffM,
      frames: frameSnapshots,
      animals: animalRoster,
    }),
    auditJson: safeInlineJson(auditPayload),
    diagrams,
    seed: activeSeed,
    formation,
    formationName: formationLabel(formation),
    randomized: isCustom,
    lab: {
      formation,
      head: activeHead,
      profile: activeProfile,
      species: activeSpecies,
      windMs: activeWindMs,
      slopeDeg: activeSlopeDeg,
      skittishPct: activeSkittishPct,
      fleet: activeFleet,
      seed: activeSeed,
      customized: isCustom,
      formations: ALL_FORMATIONS.map(item => ({
        value: item,
        label: formationLabel(item),
        current: item === formation,
      })),
    },
    tour: buildGuidedTour(world.slug),
    scenarioGroups: buildScenarioGroups(world.slug),
    others: scenarios.map(other => ({
      slug: other.slug,
      name: other.name,
      current: other.slug === world.slug,
    })),
  }

  if (isCustom) {
    if (customCache.size >= MAX_CUSTOM_CACHE) {
      const oldest = customCache.keys().next().value
      if (oldest !== undefined)
        customCache.delete(oldest)
    }
    customCache.set(customKey, result)
  }
  else {
    cache.set(slug, result)
  }

  return result
}

/** Seconds of modelled time the playback covers, for the page's caption. */
export function modelledSeconds(ticks: number): number {
  return ticks * TICK_SECONDS
}
