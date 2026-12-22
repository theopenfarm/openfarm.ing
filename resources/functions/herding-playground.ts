/**
 * Client-side progressive enhancement for the herding playground.
 *
 * Drives the server-rendered SMIL map SVG with a synchronized virtual clock,
 * frame-accurate scrubber, pointer-drag strip-chart scrubbing, variable speed
 * (0.5x to 4x), loop toggle, visibility + viewport auto-pause, `#t=MM:SS`
 * deep-link sharing, live localized telemetry HUD, clickable black-box timeline
 * seek, interactive animal inspector, map layer toggles, presentation focus
 * mode, TierSchG §3 JSON / printable certificate export, and QGroundControl
 * MAVLink `.plan` + GPX 1.1 mission downloads.
 */

interface FrameSnapshot {
  tick: number
  clock: string
  maneuverLabel: string
  altitudeM: number
  standoffM: number
  mobSpeedMs: number
  receivedSplDb: number
  peakDistress: number
  arrived: number
  speakerActive: boolean
  pincerAngleDeg?: number
  aircraftSeparationM?: number
}

interface AnimalRosterEntry {
  id: number
  role: string
  meanSpeedMs: number
  peakStress: number
  onNewBlock: boolean
  flag?: string
}

interface FramesPayloadV1 {
  v?: 1
  head: number
  mobileHead?: number
  immobileCount?: number
  durationSeconds: number
  totalSeconds: number
  maxSplDb: number
  minStandoffM: number
  frames: FrameSnapshot[]
  animals?: AnimalRosterEntry[]
}

interface FramesPayloadV2 {
  v: 2
  head: number
  mobileHead?: number
  immobileCount?: number
  durationSeconds: number
  totalSeconds: number
  maxSplDb: number
  minStandoffM: number
  maneuvers: string[]
  rows: (number | null)[][]
  animals?: (number | string)[][]
}

type RawFramesPayload = FramesPayloadV1 | FramesPayloadV2

interface AuditBundle {
  name?: string
  scenario?: string
  seed?: number
  species?: string
  profile?: string
  head?: number
  mobileHead?: number
  arrived?: number
  status?: string
  tierSchGCompliant?: boolean
  stockmanshipScore?: number
  scoreBreakdown?: { completeness: number, standoffMargin: number, quietness: number, calmness: number, paceSmoothness: number }
  driveMinutes?: number
  envelope?: { maxDroneSpeedMs?: number, minAltitudeM?: number, maxAltitudeM?: number }
  complianceChecks?: { metric: string, measured: string, limit: string, compliant: boolean }[]
  healthFlags?: { animalId: number, kind: string, note: string }[]
  flightPlan?: {
    metresPerUnit: number
    extent: [number, number][]
    hazards: [number, number][][]
    waypoints: [number, number, number, number][]
  }
}

function formatClock(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds))
  const m = Math.floor(safe / 60)
  const s = safe % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function parseClockHash(hash: string): number | null {
  const match = /^#t=(\d{1,2}):(\d{2})$/.exec(hash.trim())
  if (!match)
    return null
  return Number(match[1]) * 60 + Number(match[2])
}

function clampVal(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function decodePayload(raw: RawFramesPayload): {
  head: number
  mobileHead: number
  immobileCount: number
  durationSeconds: number
  totalSeconds: number
  frames: FrameSnapshot[]
  animals: AnimalRosterEntry[]
} {
  if (raw.v === 2) {
    const dict = raw.maneuvers ?? []
    const frames: FrameSnapshot[] = (raw.rows ?? []).map((r) => {
      const tick = Number(r[0] ?? 0)
      return {
        tick,
        clock: formatClock(tick),
        maneuverLabel: dict[Number(r[1] ?? 0)] ?? '',
        altitudeM: Number(r[2] ?? 0),
        standoffM: Number(r[3] ?? 0),
        mobSpeedMs: Number(r[4] ?? 0),
        receivedSplDb: Number(r[5] ?? 0),
        peakDistress: Number(r[6] ?? 0),
        arrived: Number(r[7] ?? 0),
        speakerActive: Number(r[8] ?? 0) === 1,
        ...(r[9] != null ? { pincerAngleDeg: Number(r[9]) } : {}),
        ...(r[10] != null ? { aircraftSeparationM: Number(r[10]) } : {}),
      }
    })
    const animals: AnimalRosterEntry[] = (raw.animals ?? []).map(a => ({
      id: Number(a[0] ?? 0),
      role: String(a[1] ?? ''),
      meanSpeedMs: Number(a[2] ?? 0),
      peakStress: Number(a[3] ?? 0),
      onNewBlock: Number(a[4] ?? 0) === 1,
      ...(a[5] ? { flag: String(a[5]) } : {}),
    }))
    return {
      head: raw.head,
      mobileHead: raw.mobileHead ?? raw.head,
      immobileCount: raw.immobileCount ?? 0,
      durationSeconds: raw.durationSeconds,
      totalSeconds: raw.totalSeconds,
      frames,
      animals,
    }
  }
  return {
    head: raw.head,
    mobileHead: raw.mobileHead ?? raw.head,
    immobileCount: raw.immobileCount ?? 0,
    durationSeconds: raw.durationSeconds,
    totalSeconds: raw.totalSeconds,
    frames: raw.frames ?? [],
    animals: raw.animals ?? [],
  }
}

function fieldToLatLon(x: number, y: number, metresPerUnit: number): [number, number] {
  const originLat = 53.1435
  const originLon = 8.2146
  const eastM = (x - 0.5) * metresPerUnit
  const northM = (0.5 - y) * metresPerUnit
  const dLat = northM / 111_320
  const dLon = eastM / (111_320 * Math.cos((originLat * Math.PI) / 180))
  return [Number((originLat + dLat).toFixed(6)), Number((originLon + dLon).toFixed(6))]
}

function triggerDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/**
 * A reading to a fixed number of decimals in the page's language, which the
 * server hands over as a BCP 47 tag (`de-DE`): a decimal comma in German and
 * Dutch, as the server-rendered figures beside it have.
 */
function fixedIn(locale: string, value: number, digits: number): string {
  return new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false }).format(value)
}

export function mountHerdingPlayground(): () => void {
  if (typeof document === 'undefined' || typeof window === 'undefined')
    return () => {}

  const deck = document.querySelector<HTMLElement>('[data-herd-deck="1"]')
  if (!deck)
    return () => {}

  const svg = deck.querySelector<SVGSVGElement>('svg.herd-map')
  const framesScript = deck.querySelector<HTMLScriptElement>('script[data-herd-frames="1"]')
  if (!svg || !framesScript?.textContent)
    return () => {}

  let decoded: ReturnType<typeof decodePayload> | null = null
  try {
    decoded = decodePayload(JSON.parse(framesScript.textContent) as RawFramesPayload)
  }
  catch {
    return () => {}
  }

  const frames = decoded.frames
  if (frames.length === 0)
    return () => {}

  // Read localized client labels from the hidden SSR-translated element.
  const i18nDs = deck.querySelector<HTMLElement>('[data-herd-i18n="1"]')?.dataset ?? {}
  const numberLocale = i18nDs.numberLocale || 'en-GB'
  const fixed = (value: number, digits: number): string => fixedIn(numberLocale, value, digits)
  const L = {
    play: i18nDs.play || 'Play',
    pause: i18nDs.pause || 'Pause',
    focusView: i18nDs.focusView || 'Focus view',
    exitFocus: i18nDs.exitFocus || 'Exit focus',
    linkCopied: i18nDs.linkCopied || 'Link copied',
    hudMuted: i18nDs.hudMuted || 'Muted',
    hudSoftCall: i18nDs.hudSoftCall || 'Soft call',
    hudPincer: i18nDs.hudPincer || 'Pincer',
    hudSep: i18nDs.hudSep || 'Sep',
    loopOn: i18nDs.loopOn || 'Loop on',
    loopOff: i18nDs.loopOff || 'Loop off',
    soundOn: i18nDs.soundOn || 'Sound active',
    soundOff: i18nDs.soundOff || 'Preview sound',
    pickGate: i18nDs.pickGate || 'Click map to place gate',
    pickGateActive: i18nDs.pickGateActive || 'Click paddock map now...',
    robustnessLoading: i18nDs.robustnessLoading || 'Running deterministic 6-seed sweep...',
    inspectorAnimal: i18nDs.inspectorAnimal || 'Animal',
    inspectorMeanWalk: i18nDs.inspectorMeanWalk || 'Mean walk',
    inspectorPeakStress: i18nDs.inspectorPeakStress || 'Peak stress',
    inspectorArrived: i18nDs.inspectorArrived || 'Arrived on new block',
    inspectorOrigin: i18nDs.inspectorOrigin || 'Remained on origin block',
    inspectorFlag: i18nDs.inspectorFlag || 'Flag',
    certHeading: i18nDs.certHeading || 'Open Farming: TierSchG sec. 3 Compliance Certificate',
    certScenario: i18nDs.certScenario || 'Scenario',
    certSeed: i18nDs.certSeed || 'Seed',
    certStatus: i18nDs.certStatus || 'Status',
    certScore: i18nDs.certScore || 'Stockmanship Score',
    certCompliant: i18nDs.certCompliant || 'COMPLIANT',
    certLimitEngaged: i18nDs.certLimitEngaged || 'LIMIT ENGAGED',
    certBreakdown: i18nDs.certBreakdown || 'Breakdown',
    certDuration: i18nDs.certDuration || 'Duration',
    certArrived: i18nDs.certArrived || 'Arrived',
    certChecksHeading: i18nDs.certChecksHeading || 'Hard Welfare Envelope Checks',
    certVetHeading: i18nDs.certVetHeading || 'Veterinary Gait & Health Screening',
    certVetNone: i18nDs.certVetNone || 'No lameness, immobility, or severe stress outliers flagged.',
    certUrl: i18nDs.certUrl || 'Deterministic URL',
    colBoundary: i18nDs.colBoundary || 'Boundary',
    colMeasured: i18nDs.colMeasured || 'Measured',
    colLimit: i18nDs.colLimit || 'Limit',
    colStatus: i18nDs.colStatus || 'Status',
    statusPass: i18nDs.statusPass || 'PASS',
    statusFlagged: i18nDs.statusFlagged || 'FLAGGED',
    scoreArrival: i18nDs.scoreArrival || 'Arrival',
    scoreStandoff: i18nDs.scoreStandoff || 'Standoff',
    scoreQuietness: i18nDs.scoreQuietness || 'Quietness',
    scoreCalmness: i18nDs.scoreCalmness || 'Calmness',
    scoreWalkPace: i18nDs.scoreWalkPace || 'Walk pace',
    robustnessArrived: i18nDs.robustnessArrived || 'arrived',
    robustnessAvg: i18nDs.robustnessAvg || 'avg',
    robustnessMin: i18nDs.robustnessMin || 'min',
    robustnessWorstStandoff: i18nDs.robustnessWorstStandoff || 'worst standoff',
    robustnessWorstSpl: i18nDs.robustnessWorstSpl || 'worst SPL',
    robustnessRoadTrespasses: i18nDs.robustnessRoadTrespasses || 'road trespasses',
    robustnessUnavailable: i18nDs.robustnessUnavailable || 'Unavailable right now.',
    certPopupBlocked: i18nDs.certPopupBlocked || 'Allow pop-ups in your browser to open the printable TierSchG compliance certificate.',
  }
  const flagKindLabels: Record<string, string> = {
    immobile_or_lame: i18nDs.flagImmobileOrLame || 'Immobile or lame',
    chronic_lagger: i18nDs.flagChronicLagger || 'Persistent straggler',
    flighty_outlier: i18nDs.flagFlightyOutlier || 'Flighty outlier',
  }

  const duration = Number(svg.dataset.duration) || decoded.durationSeconds || 24
  const holdFrames = Number(svg.dataset.hold) || 0
  const totalKeyframes = Math.max(2, frames.length + holdFrames)
  const activeSpanT = frames.length >= 2
    ? duration * ((frames.length - 1) / (totalKeyframes - 1))
    : duration
  const totalTicks = Math.max(frames[frames.length - 1]?.tick ?? 1, 1)
  const totalClock = formatClock(decoded.totalSeconds)

  if (typeof svg.pauseAnimations === 'function') {
    try {
      svg.pauseAnimations()
    }
    catch {}
  }

  const reduceMotion = Boolean(
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  )

  let playing = !reduceMotion
  let looping = true
  let inViewport = true
  let speed = 1
  let currentTime = 0
  let rafId = 0
  let lastTs = 0
  let pinnedTimelineBtn: HTMLButtonElement | null = null
  const cleanups: (() => void)[] = []

  const on = <K extends keyof HTMLElementEventMap>(
    el: EventTarget | null,
    event: K | string,
    handler: EventListener,
  ) => {
    if (!el)
      return
    el.addEventListener(event, handler)
    cleanups.push(() => el.removeEventListener(event, handler))
  }

  const playBtn = deck.querySelector<HTMLButtonElement>('[data-herd-play]')
  const prevBtn = deck.querySelector<HTMLButtonElement>('[data-herd-prev]')
  const nextBtn = deck.querySelector<HTMLButtonElement>('[data-herd-next]')
  const loopBtn = deck.querySelector<HTMLButtonElement>('[data-herd-loop]')
  const audioBtn = deck.querySelector<HTMLButtonElement>('[data-herd-audio]')
  const scrubber = deck.querySelector<HTMLInputElement>('[data-herd-scrubber]')
  const speedBtns = Array.from(deck.querySelectorAll<HTMLButtonElement>('[data-herd-speed]'))
  const layerBtns = Array.from(deck.querySelectorAll<HTMLButtonElement>('[data-herd-layer]'))
  const timelineBtns = Array.from(deck.querySelectorAll<HTMLButtonElement>('[data-herd-seek-tick]'))
  const presentBtn = deck.querySelector<HTMLButtonElement>('[data-herd-present]')
  const copyBtn = deck.querySelector<HTMLButtonElement>('[data-herd-copy-link]')
  const downloadBtn = deck.querySelector<HTMLButtonElement>('[data-herd-download-audit]')
  const printCertBtn = deck.querySelector<HTMLButtonElement>('[data-herd-print-cert]')
  const planBtn = deck.querySelector<HTMLButtonElement>('[data-herd-download-plan]')
  const gpxBtn = deck.querySelector<HTMLButtonElement>('[data-herd-download-gpx]')
  const csvBtn = deck.querySelector<HTMLButtonElement>('[data-herd-download-csv]')
  const pngBtn = deck.querySelector<HTMLButtonElement>('[data-herd-download-png]')
  const pickGateBtn = deck.querySelector<HTMLButtonElement>('[data-herd-pick-gate]')
  const robustnessBtn = deck.querySelector<HTMLButtonElement>('[data-herd-robustness-btn]')
  const robustnessOut = deck.querySelector<HTMLElement>('[data-herd-robustness-out]')
  const selectedHalo = svg.querySelector<SVGCircleElement>('[data-selected-halo="1"]')
  const inspectorEl = deck.querySelector<HTMLElement>('[data-herd-inspector]')
  const mapStage = deck.querySelector<HTMLElement>('[data-herd-map-stage]')
  const traceSvg = deck.querySelector<SVGSVGElement>('svg.herd-instrument-trace')
  const playhead = traceSvg?.querySelector<SVGLineElement>('[data-trace-playhead="1"]') ?? null
  const plotX = Number(traceSvg?.dataset.plotX ?? 14)
  const plotW = Number(traceSvg?.dataset.plotW ?? 572)
  const terrainSvg = deck.querySelector<SVGSVGElement>('[data-herd-terrain-profile="1"] svg')
  let terrainPlayhead: SVGLineElement | null = null
  if (terrainSvg) {
    const ns = 'http://www.w3.org/2000/svg'
    terrainPlayhead = document.createElementNS(ns, 'line')
    terrainPlayhead.setAttribute('x1', '36')
    terrainPlayhead.setAttribute('x2', '36')
    terrainPlayhead.setAttribute('y1', '14')
    terrainPlayhead.setAttribute('y2', '128')
    terrainPlayhead.setAttribute('stroke', 'var(--accent)')
    terrainPlayhead.setAttribute('stroke-width', '1.5')
    terrainPlayhead.setAttribute('stroke-dasharray', '3 2')
    terrainPlayhead.setAttribute('pointer-events', 'none')
    terrainSvg.appendChild(terrainPlayhead)
    terrainSvg.style.cursor = 'ew-resize'
  }

  const hud = {
    clock: deck.querySelector<HTMLElement>('[data-hud="clock"]'),
    maneuver: deck.querySelector<HTMLElement>('[data-hud="maneuver"]'),
    arrived: deck.querySelector<HTMLElement>('[data-hud="arrived"]'),
    altitude: deck.querySelector<HTMLElement>('[data-hud="altitude"]'),
    standoff: deck.querySelector<HTMLElement>('[data-hud="standoff"]'),
    noise: deck.querySelector<HTMLElement>('[data-hud="noise"]'),
    speed: deck.querySelector<HTMLElement>('[data-hud="speed"]'),
    distress: deck.querySelector<HTMLElement>('[data-hud="distress"]'),
    speaker: deck.querySelector<HTMLElement>('[data-hud="speaker"]'),
    fleet: deck.querySelector<HTMLElement>('[data-hud="fleet"]'),
  }

  function readAudit(): AuditBundle | null {
    const auditScript = deck?.querySelector<HTMLScriptElement>('script[data-herd-audit="1"]')
    if (!auditScript?.textContent)
      return null
    try {
      return JSON.parse(auditScript.textContent) as AuditBundle
    }
    catch {
      return null
    }
  }

  function frameIndexForTime(t: number): number {
    if (frames.length <= 1 || activeSpanT <= 0)
      return 0
    const frac = clampVal(t / activeSpanT, 0, 1)
    return Math.round(frac * (frames.length - 1))
  }

  function timeForFrameIndex(index: number): number {
    if (frames.length <= 1)
      return 0
    const bounded = clampVal(index, 0, frames.length - 1)
    return activeSpanT * (bounded / (frames.length - 1))
  }

  function renderAtTime(t: number) {
    if (looping) {
      currentTime = ((t % duration) + duration) % duration
    }
    else {
      if (t >= activeSpanT) {
        currentTime = activeSpanT
        if (playing)
          setPlaying(false)
      }
      else {
        currentTime = Math.max(0, t)
      }
    }

    if (typeof svg?.setCurrentTime === 'function') {
      try {
        svg.setCurrentTime(currentTime)
      }
      catch {}
    }

    const idx = frameIndexForTime(currentTime)
    const frame = frames[idx] ?? frames[0]!
    const runFrac = activeSpanT > 0 ? clampVal(currentTime / activeSpanT, 0, 1) : 1

    if (scrubber)
      scrubber.value = (runFrac * Math.max(frames.length - 1, 1)).toFixed(2)

    if (playhead) {
      const px = (plotX + runFrac * plotW).toFixed(1)
      playhead.setAttribute('x1', px)
      playhead.setAttribute('x2', px)
    }
    if (terrainPlayhead) {
      const tx = (36 + runFrac * (584 - 36)).toFixed(1)
      terrainPlayhead.setAttribute('x1', tx)
      terrainPlayhead.setAttribute('x2', tx)
    }

    if (hud.clock)
      hud.clock.textContent = `${frame.clock} / ${totalClock}`
    if (hud.maneuver)
      hud.maneuver.textContent = frame.maneuverLabel
    if (hud.arrived) {
      const denom = decoded!.mobileHead
      const pct = Math.round((frame.arrived / Math.max(denom, 1)) * 100)
      hud.arrived.textContent = decoded!.immobileCount > 0
        ? `${frame.arrived} / ${denom} (${pct}%)`
        : `${frame.arrived} / ${denom}`
    }
    if (hud.altitude)
      hud.altitude.textContent = `${fixed(frame.altitudeM, 0)} m`
    if (hud.standoff)
      hud.standoff.textContent = `${fixed(frame.standoffM, 0)} m`
    if (hud.noise)
      hud.noise.textContent = `${fixed(frame.receivedSplDb, 1)} dB(A)`
    if (hud.speed)
      hud.speed.textContent = `${fixed(frame.mobSpeedMs, 2)} m/s`
    if (hud.distress)
      hud.distress.textContent = fixed(frame.peakDistress, 2)
    if (hud.speaker)
      hud.speaker.textContent = frame.speakerActive ? L.hudSoftCall : L.hudMuted
    if (hud.fleet && frame.pincerAngleDeg != null && frame.aircraftSeparationM != null)
      hud.fleet.textContent = `${L.hudPincer} ${frame.pincerAngleDeg} deg · ${L.hudSep} ${fixed(frame.aircraftSeparationM, 0)} m`

    updateAudioPreview(frame)
    syncSelectedHalo()

    // Highlight pinned timeline event or most recent event at or before current tick.
    let activeBtn: HTMLButtonElement | null = pinnedTimelineBtn
    if (!activeBtn) {
      const tickStep = frames.length > 1 ? totalTicks / (frames.length - 1) : 1
      const tolerance = tickStep * 0.35
      for (const btn of timelineBtns) {
        const tick = Number(btn.dataset.herdSeekTick ?? 0)
        if (tick <= frame.tick + tolerance)
          activeBtn = btn
      }
    }
    for (const btn of timelineBtns)
      btn.classList.toggle('is-current', btn === activeBtn)
  }

  function updatePlayButton() {
    if (!playBtn)
      return
    playBtn.removeAttribute('aria-pressed')
    playBtn.setAttribute('aria-label', playing ? L.pause : L.play)
    const icon = playBtn.querySelector('i')
    const label = playBtn.querySelector('span')
    if (icon) {
      icon.classList.toggle('i-hugeicons-pause', playing)
      icon.classList.toggle('i-hugeicons-play', !playing)
    }
    if (label)
      label.textContent = playing ? L.pause : L.play
  }

  function updateLoopButton() {
    if (!loopBtn)
      return
    loopBtn.setAttribute('aria-pressed', looping ? 'true' : 'false')
    loopBtn.classList.toggle('is-active', looping)
    const label = loopBtn.querySelector('span')
    if (label)
      label.textContent = looping ? L.loopOn : L.loopOff
  }

  function stopLoop() {
    if (rafId) {
      window.cancelAnimationFrame(rafId)
      rafId = 0
    }
    lastTs = 0
  }

  function shouldAnimateNow(): boolean {
    return playing && inViewport && !document.hidden
  }

  function tickLoop(ts: number) {
    if (!shouldAnimateNow()) {
      stopLoop()
      return
    }
    if (lastTs === 0)
      lastTs = ts
    const dtSec = Math.min(0.1, (ts - lastTs) / 1000)
    lastTs = ts
    renderAtTime(currentTime + dtSec * speed)
    if (shouldAnimateNow())
      rafId = window.requestAnimationFrame(tickLoop)
    else
      stopLoop()
  }

  function syncAnimationLoop() {
    if (shouldAnimateNow()) {
      lastTs = 0
      if (!rafId)
        rafId = window.requestAnimationFrame(tickLoop)
    }
    else {
      stopLoop()
    }
  }

  function setPlaying(next: boolean) {
    if (next) {
      pinnedTimelineBtn = null
      if (!looping && currentTime >= activeSpanT - 0.05)
        currentTime = 0
    }
    playing = next
    updatePlayButton()
    syncAnimationLoop()
  }

  function seekToFraction(fraction: number, pinned: HTMLButtonElement | null = null) {
    pinnedTimelineBtn = pinned
    const clamped = clampVal(fraction, 0, 1)
    setPlaying(false)
    renderAtTime(activeSpanT * clamped)
  }

  // Power-saving auto-pause when browser tab is hidden or map is scrolled off-screen.
  on(document, 'visibilitychange', () => syncAnimationLoop())
  if (typeof IntersectionObserver !== 'undefined' && mapStage) {
    const observer = new IntersectionObserver((entries) => {
      inViewport = entries.some(entry => entry.isIntersecting)
      syncAnimationLoop()
    }, { threshold: 0.05 })
    observer.observe(mapStage)
    cleanups.push(() => observer.disconnect())
  }

  // Play / Pause & Loop
  on(playBtn, 'click', () => setPlaying(!playing))
  on(loopBtn, 'click', () => {
    looping = !looping
    updateLoopButton()
  })

  // Step Back / Step Forward
  on(prevBtn, 'click', () => {
    pinnedTimelineBtn = null
    setPlaying(false)
    const idx = frameIndexForTime(currentTime)
    renderAtTime(timeForFrameIndex(Math.max(0, idx - 1)))
  })

  on(nextBtn, 'click', () => {
    pinnedTimelineBtn = null
    setPlaying(false)
    const idx = frameIndexForTime(currentTime)
    renderAtTime(timeForFrameIndex(Math.min(frames.length - 1, idx + 1)))
  })

  // Scrubber slider
  on(scrubber, 'input', () => {
    if (!scrubber)
      return
    const val = Number(scrubber.value)
    const denom = Math.max(frames.length - 1, 1)
    seekToFraction(val / denom)
  })

  // Click AND pointer-drag scrubbing directly on the 4-lane telemetry strip chart
  let scrubbingTrace = false
  function seekTraceFromClientX(clientX: number) {
    if (!traceSvg)
      return
    const rect = traceSvg.getBoundingClientRect()
    if (rect.width <= 0)
      return
    const viewX = ((clientX - rect.left) / rect.width) * 600
    const frac = (viewX - plotX) / Math.max(plotW, 1)
    seekToFraction(frac)
  }

  on(traceSvg, 'pointerdown', (event) => {
    if (!traceSvg || !(event instanceof PointerEvent))
      return
    scrubbingTrace = true
    try {
      traceSvg.setPointerCapture(event.pointerId)
    }
    catch {}
    seekTraceFromClientX(event.clientX)
  })

  on(traceSvg, 'pointermove', (event) => {
    if (!scrubbingTrace || !(event instanceof PointerEvent))
      return
    seekTraceFromClientX(event.clientX)
  })

  on(traceSvg, 'pointerup', (event) => {
    if (!scrubbingTrace)
      return
    scrubbingTrace = false
    if (traceSvg && event instanceof PointerEvent) {
      try {
        traceSvg.releasePointerCapture(event.pointerId)
      }
      catch {}
    }
  })

  on(traceSvg, 'pointercancel', () => {
    scrubbingTrace = false
  })

  // Click-to-seek on the terrain elevation cross-section SVG
  on(terrainSvg, 'pointerdown', (event) => {
    if (!terrainSvg || !(event instanceof PointerEvent))
      return
    const rect = terrainSvg.getBoundingClientRect()
    if (rect.width <= 0)
      return
    const viewX = ((event.clientX - rect.left) / rect.width) * 600
    seekToFraction((viewX - 36) / (584 - 36))
  })

  // Scenario catalog search and category filter pills
  const catSearch = deck.querySelector<HTMLInputElement>('[data-herd-catalog-search]')
  const catBtns = Array.from(deck.querySelectorAll<HTMLButtonElement>('[data-herd-cat]'))
  const catGroups = Array.from(deck.querySelectorAll<HTMLElement>('[data-herd-catalog-group]'))
  const catItems = Array.from(deck.querySelectorAll<HTMLElement>('[data-herd-catalog-item]'))
  let activeCat = 'all'
  function filterCatalog() {
    const q = (catSearch?.value ?? '').trim().toLowerCase()
    for (const item of catItems) {
      const hay = (item.dataset.search ?? '').toLowerCase()
      const isStop = item.dataset.stop === '1'
      let catMatch = true
      if (activeCat === 'sheep')
        catMatch = /\b(sheep|ewe|lamb|schaf|lamm|schaap|ooi)\b/.test(hay)
      else if (activeCat === 'cattle')
        catMatch = /\b(cattle|cow|rind|kuh|vee|koe|rotation|upwind|downhill|narrow-gate|road-hazard|spooked|stray|breakaway|weather-squall|muddy|rolling)\b/.test(hay) && !/\b(sheep|ewe|lamb|horse|equine|pferd|paard)\b/.test(hay)
      else if (activeCat === 'horses')
        catMatch = /\b(horse|equine|pferd|paard)\b/.test(hay)
      else if (activeCat === 'brace')
        catMatch = /\b(brace|two-drone|gespann|koppel)\b/.test(hay)
      else if (activeCat === 'weather')
        catMatch = /\b(wind|gust|slope|muddy|squall|ridge|hill|wet|wetter|hang|weer|helling)\b/.test(hay)
      else if (activeCat === 'refusal')
        catMatch = isStop
      const show = catMatch && (!q || hay.includes(q))
      item.hidden = !show
    }
    for (const grp of catGroups) {
      const hasVisible = Array.from(grp.querySelectorAll<HTMLElement>('[data-herd-catalog-item]')).some(el => !el.hidden)
      grp.hidden = !hasVisible
    }
  }
  on(catSearch, 'input', filterCatalog)
  for (const btn of catBtns) {
    on(btn, 'click', () => {
      activeCat = btn.dataset.herdCat ?? 'all'
      for (const b of catBtns) {
        const onNow = b === btn
        b.classList.toggle('is-active', onNow)
        b.setAttribute('aria-pressed', onNow ? 'true' : 'false')
      }
      filterCatalog()
    })
  }

  // Keyboard shortcuts legend popover
  const shortcutsBtn = deck.querySelector<HTMLButtonElement>('[data-herd-shortcuts-btn]')
  const shortcutsPop = deck.querySelector<HTMLElement>('[data-herd-shortcuts-pop]')
  const shortcutsClose = deck.querySelector<HTMLButtonElement>('[data-herd-shortcuts-close]')
  function toggleShortcuts(open?: boolean) {
    if (!shortcutsPop || !shortcutsBtn)
      return
    const next = open === undefined ? shortcutsPop.hidden : open
    const wasOpen = !shortcutsPop.hidden
    shortcutsPop.hidden = !next
    shortcutsBtn.setAttribute('aria-expanded', next ? 'true' : 'false')
    if (next && shortcutsClose)
      shortcutsClose.focus()
    else if (!next && wasOpen)
      shortcutsBtn.focus()
  }
  on(shortcutsBtn, 'click', () => toggleShortcuts())
  on(shortcutsClose, 'click', () => toggleShortcuts(false))

  // Playback speed buttons (0.5x / 1x / 2x / 4x)
  for (const btn of speedBtns) {
    on(btn, 'click', () => {
      const nextSpeed = Number(btn.dataset.herdSpeed ?? 1)
      if (!Number.isFinite(nextSpeed) || nextSpeed <= 0)
        return
      speed = nextSpeed
      for (const other of speedBtns) {
        const active = other === btn
        other.setAttribute('aria-pressed', active ? 'true' : 'false')
        other.classList.toggle('is-active', active)
      }
    })
  }

  // Map visual inspection layer toggles
  for (const btn of layerBtns) {
    on(btn, 'click', () => {
      const layer = btn.dataset.herdLayer
      if (!layer || !mapStage)
        return
      const hidden = mapStage.classList.toggle(`herd-hide-${layer}`)
      btn.setAttribute('aria-pressed', hidden ? 'false' : 'true')
      btn.classList.toggle('is-active', !hidden)
    })
  }

  // Clickable timeline events jump directly to that tick
  for (const btn of timelineBtns) {
    on(btn, 'click', () => {
      const tick = Number(btn.dataset.herdSeekTick ?? 0)
      seekToFraction(tick / totalTicks, btn)
    })
  }

  // Presentation / focus mode toggle (also exits on Escape)
  function setPresentMode(active: boolean) {
    deck?.classList.toggle('herd-present-mode', active)
    if (presentBtn) {
      presentBtn.setAttribute('aria-pressed', active ? 'true' : 'false')
      presentBtn.classList.toggle('is-active', active)
      const label = presentBtn.querySelector('span')
      if (label)
        label.textContent = active ? L.exitFocus : L.focusView
    }
  }

  on(presentBtn, 'click', () => {
    setPresentMode(!deck.classList.contains('herd-present-mode'))
  })

  // Copy deterministic share link (including current `#t=MM:SS` playhead timestamp!)
  on(copyBtn, 'click', () => {
    if (!copyBtn || !navigator.clipboard)
      return
    const idx = frameIndexForTime(currentTime)
    const frame = frames[idx] ?? frames[0]!
    const shareUrl = new URL(window.location.href)
    shareUrl.hash = frame.tick > 0 ? `#t=${frame.clock}` : ''
    void navigator.clipboard.writeText(shareUrl.toString()).then(() => {
      const label = copyBtn.querySelector('span')
      if (!label)
        return
      const original = label.textContent
      label.textContent = L.linkCopied
      window.setTimeout(() => {
        label.textContent = original
      }, 1800)
    }).catch(() => {})
  })

  // Download TierSchG §3 JSON compliance audit bundle
  on(downloadBtn, 'click', () => {
    const parsed = readAudit()
    if (!parsed)
      return
    const slug = deck.dataset.herdSlug || 'scenario'
    const seed = deck.dataset.herdSeed || 'default'
    triggerDownload(`openfarming-herding-${slug}-seed-${seed}.json`, `${JSON.stringify(parsed, null, 2)}\n`, 'application/json')
  })

  // Download QGroundControl MAVLink .plan mission file
  on(planBtn, 'click', () => {
    const audit = readAudit()
    const fp = audit?.flightPlan
    if (!audit || !fp || fp.waypoints.length === 0)
      return
    const slug = deck.dataset.herdSlug || 'scenario'
    const seed = deck.dataset.herdSeed || 'default'
    const first = fp.waypoints[0]!
    const home = fieldToLatLon(first[0], first[1], fp.metresPerUnit)
    const maxSpeed = Number((audit.envelope?.maxDroneSpeedMs ?? 1.6).toFixed(2))
    const items: Record<string, unknown>[] = [
      {
        AMSLAltAboveTerrain: null,
        Altitude: first[2],
        AltitudeMode: 1,
        autoContinue: true,
        command: 22,
        doJumpId: 1,
        frame: 3,
        params: [0, 0, 0, null, home[0], home[1], first[2]],
        type: 'SimpleItem',
      },
      {
        autoContinue: true,
        command: 178,
        doJumpId: 2,
        frame: 2,
        params: [1, maxSpeed, -1, 0, 0, 0, 0],
        type: 'SimpleItem',
      },
    ]
    let seq = 3
    for (const wp of fp.waypoints) {
      const [lat, lon] = fieldToLatLon(wp[0], wp[1], fp.metresPerUnit)
      items.push({
        AMSLAltAboveTerrain: null,
        Altitude: wp[2],
        AltitudeMode: 1,
        autoContinue: true,
        command: 16,
        doJumpId: seq++,
        frame: 3,
        params: [0, 2, 0, null, lat, lon, wp[2]],
        type: 'SimpleItem',
      })
    }
    items.push({
      autoContinue: true,
      command: 20,
      doJumpId: seq,
      frame: 2,
      params: [0, 0, 0, 0, 0, 0, 0],
      type: 'SimpleItem',
    })
    const polygons = [
      ...(fp.extent.length >= 3
        ? [{ inclusion: true, polygon: fp.extent.map(([x, y]) => fieldToLatLon(x, y, fp.metresPerUnit)), version: 1 }]
        : []),
      ...fp.hazards
        .filter(h => h.length >= 3)
        .map(h => ({ inclusion: false, polygon: h.map(([x, y]) => fieldToLatLon(x, y, fp.metresPerUnit)), version: 1 })),
    ]
    const plan = {
      fileType: 'Plan',
      groundStation: 'OpenFarming Herding Controller',
      version: 1,
      geoFence: { circles: [], polygons, version: 2 },
      mission: {
        cruiseSpeed: maxSpeed,
        firmwareType: 12,
        globalPlanAltitudeMode: 1,
        hoverSpeed: Number(Math.min(maxSpeed, 1.5).toFixed(2)),
        items,
        plannedHomePosition: [home[0], home[1], 12],
        vehicleType: 2,
        version: 2,
      },
      rallyPoints: { points: [], version: 2 },
    }
    triggerDownload(`openfarming-herding-${slug}-seed-${seed}.plan`, `${JSON.stringify(plan, null, 2)}\n`, 'application/json')
  })

  // Download GPX 1.1 flight track
  on(gpxBtn, 'click', () => {
    const audit = readAudit()
    const fp = audit?.flightPlan
    if (!audit || !fp || fp.waypoints.length === 0)
      return
    const slug = deck.dataset.herdSlug || 'scenario'
    const seed = deck.dataset.herdSeed || 'default'
    const escXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    const startMs = Date.UTC(2026, 5, 1, 6, 0, 0)
    const pts = fp.waypoints.map((wp) => {
      const [lat, lon] = fieldToLatLon(wp[0], wp[1], fp.metresPerUnit)
      const timeIso = new Date(startMs + wp[3] * 1000).toISOString()
      return `      <trkpt lat="${lat}" lon="${lon}"><ele>${(12 + wp[2]).toFixed(1)}</ele><time>${timeIso}</time></trkpt>`
    }).join('\n')
    const gpx = `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Open Farming Herding Controller" xmlns="http://www.topografix.com/GPX/1/1">\n  <metadata><name>${escXml(audit.name ?? slug)}</name></metadata>\n  <trk>\n    <name>${escXml(slug)}</name>\n    <trkseg>\n${pts}\n    </trkseg>\n  </trk>\n</gpx>\n`
    triggerDownload(`openfarming-herding-${slug}-seed-${seed}.gpx`, gpx, 'application/gpx+xml')
  })

  // Formula-safe tick-by-tick telemetry CSV download
  on(csvBtn, 'click', () => {
    const slug = deck.dataset.herdSlug || 'scenario'
    const seed = deck.dataset.herdSeed || 'default'
    const safeCell = (val: string | number | boolean): string => {
      const s = String(val)
      const neutralized = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
      return /[",\n\r]/.test(neutralized) ? `"${neutralized.replace(/"/g, '""')}"` : neutralized
    }
    const header = 'tick,clock,maneuver,altitude_m,standoff_m,mob_speed_ms,received_spl_db,peak_distress,arrived,speaker_active'
    const lines = frames.map(f => [
      f.tick,
      f.clock,
      f.maneuverLabel,
      f.altitudeM.toFixed(1),
      f.standoffM.toFixed(1),
      f.mobSpeedMs.toFixed(2),
      f.receivedSplDb.toFixed(1),
      f.peakDistress.toFixed(2),
      f.arrived,
      f.speakerActive ? 1 : 0,
    ].map(safeCell).join(','))
    triggerDownload(`openfarming-herding-${slug}-seed-${seed}.csv`, `${[header, ...lines].join('\n')}\n`, 'text/csv;charset=utf-8')
  })

  // Interactive click-map-to-place-gate helper for Mission Lab
  let pickingGate = false
  on(pickGateBtn, 'click', () => {
    pickingGate = !pickingGate
    if (pickGateBtn) {
      pickGateBtn.classList.toggle('is-active', pickingGate)
      pickGateBtn.textContent = pickingGate ? L.pickGateActive : L.pickGate
    }
  })

  // On-demand 6-seed deterministic Monte Carlo robustness proof fetch
  let robustnessController: AbortController | null = null
  on(robustnessBtn, 'click', () => {
    if (!robustnessOut || !robustnessBtn)
      return
    if (robustnessController)
      robustnessController.abort()
    const controller = new AbortController()
    robustnessController = controller
    const slug = deck.dataset.herdSlug || 'rotation'
    robustnessBtn.disabled = true
    robustnessBtn.setAttribute('aria-busy', 'true')
    robustnessOut.textContent = L.robustnessLoading
    void fetch(`/api/herding/playground/robustness?scenario=${encodeURIComponent(slug)}`, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    })
      .then(async (r) => {
        if (!r.ok)
          throw new Error(`HTTP ${r.status}`)
        return await r.json() as { trials?: number, arrivedCount?: number, avgStockmanshipScore?: number, minStockmanshipScore?: number, worstClosestM?: number, worstPeakSplDb?: number, roadTrespasses?: number }
      })
      .then((data) => {
        if (controller.signal.aborted || !robustnessOut)
          return
        robustnessOut.textContent = `${data.arrivedCount ?? 0} / ${data.trials ?? 6} ${L.robustnessArrived} · ${L.robustnessAvg} ${data.avgStockmanshipScore ?? 0}/100 (${L.robustnessMin} ${data.minStockmanshipScore ?? 0}) · ${L.robustnessWorstStandoff} ${data.worstClosestM ?? 0} m · ${L.robustnessWorstSpl} ${data.worstPeakSplDb ?? 0} dB(A) · ${L.robustnessRoadTrespasses} ${data.roadTrespasses ?? 0}`
      })
      .catch((err) => {
        if (err && typeof err === 'object' && 'name' in err && (err as { name?: string }).name === 'AbortError')
          return
        if (robustnessOut)
          robustnessOut.textContent = L.robustnessUnavailable
      })
      .finally(() => {
        if (robustnessController === controller) {
          robustnessController = null
          robustnessBtn.disabled = false
          robustnessBtn.removeAttribute('aria-busy')
        }
      })
  })
  cleanups.push(() => {
    if (robustnessController) {
      robustnessController.abort()
      robustnessController = null
    }
  })

  // Localized printable TierSchG sec. 3 compliance certificate
  on(printCertBtn, 'click', () => {
    const audit = readAudit()
    if (!audit)
      return
    try {
      const escHtml = (s: string) => s
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
      const rows = (audit.complianceChecks ?? []).map(c =>
        `<tr><td>${escHtml(c.metric)}</td><td>${escHtml(c.measured)}</td><td>${escHtml(c.limit)}</td><td>${c.compliant ? escHtml(L.statusPass) : escHtml(L.statusFlagged)}</td></tr>`,
      ).join('')
      const flags = (audit.healthFlags ?? []).length > 0
        ? `<ul>${(audit.healthFlags ?? []).map(f => `<li><strong>${escHtml(L.inspectorAnimal)} #${f.animalId} (${escHtml(flagKindLabels[f.kind] ?? f.kind)}):</strong> ${escHtml(f.note)}</li>`).join('')}</ul>`
        : `<p>${escHtml(L.certVetNone)}</p>`
      const b = audit.scoreBreakdown
      const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escHtml(L.certHeading)} - ${escHtml(audit.name ?? '')}</title><style>body{font-family:-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;color:#1b1f1a;max-width:760px;margin:32px auto;padding:0 20px;line-height:1.5}h1{font-size:22px;margin:0 0 6px}h2{font-size:15px;margin:22px 0 8px;border-bottom:1px solid #d5ddd2;padding-bottom:4px}.meta{color:#4d574a;font-size:13px;margin:0 0 18px}table{width:100%;border-collapse:collapse;font-size:13px}th,td{text-align:left;padding:7px 8px;border-bottom:1px solid #e2e8df}th{font-weight:600;background:#f5f7f3}.score{font-size:16px;font-weight:700;padding:10px 14px;background:#eef4ec;border:1px solid #c4d6be;border-radius:6px;margin:14px 0}</style></head><body><h1>${escHtml(L.certHeading)}</h1><p class="meta">${escHtml(L.certScenario)}: ${escHtml(audit.name ?? '')} (${escHtml(audit.scenario ?? '')}) · ${escHtml(L.certSeed)}: ${audit.seed ?? ''} · ${audit.head ?? ''} ${escHtml(audit.species ?? '')} (${escHtml(audit.profile ?? '')}) · ${escHtml(L.certStatus)}: ${escHtml(audit.status ?? '')}</p><div class="score">${escHtml(L.certScore)}: ${audit.stockmanshipScore ?? 0} / 100 · TierSchG §3: ${audit.tierSchGCompliant ? escHtml(L.certCompliant) : escHtml(L.certLimitEngaged)}</div>${b ? `<p class="meta">${escHtml(L.certBreakdown)}: ${escHtml(L.scoreArrival)} ${b.completeness}/25 · ${escHtml(L.scoreStandoff)} ${b.standoffMargin}/20 · ${escHtml(L.scoreQuietness)} ${b.quietness}/20 · ${escHtml(L.scoreCalmness)} ${b.calmness}/20 · ${escHtml(L.scoreWalkPace)} ${b.paceSmoothness}/15 · ${escHtml(L.certDuration)} ${audit.driveMinutes ?? 0} min · ${escHtml(L.certArrived)} ${audit.arrived ?? 0}/${audit.mobileHead ?? audit.head ?? 0}</p>` : ''}<h2>${escHtml(L.certChecksHeading)}</h2><table><thead><tr><th>${escHtml(L.colBoundary)}</th><th>${escHtml(L.colMeasured)}</th><th>${escHtml(L.colLimit)}</th><th>${escHtml(L.colStatus)}</th></tr></thead><tbody>${rows}</tbody></table><h2>${escHtml(L.certVetHeading)}</h2>${flags}<p class="meta" style="margin-top:24px">${escHtml(L.certUrl)}: ${escHtml(window.location.href)}</p></body></html>`
      const win = window.open('', '_blank', 'width=840,height=920')
      if (win) {
        win.document.write(html)
        win.document.close()
        win.focus()
        win.print()
      }
      else if (inspectorEl) {
        inspectorEl.textContent = L.certPopupBlocked
      }
    }
    catch {}
  })

  // Opt-in Web Audio API gentle rotor + soft-call preview (muted by default).
  let audioEnabled = false
  let audioCtx: AudioContext | null = null
  let rotorGain: GainNode | null = null
  let callGain: GainNode | null = null

  function updateAudioPreview(frame: FrameSnapshot) {
    if (!audioCtx || !rotorGain || !callGain)
      return
    const now = audioCtx.currentTime
    const active = audioEnabled && playing && inViewport && !document.hidden
    if (!active) {
      rotorGain.gain.setTargetAtTime(0, now, 0.08)
      callGain.gain.setTargetAtTime(0, now, 0.06)
      return
    }
    const normSpl = clampVal((frame.receivedSplDb - 30) / 24, 0, 1)
    rotorGain.gain.setTargetAtTime(0.008 + normSpl * 0.052, now, 0.12)
    callGain.gain.setTargetAtTime(frame.speakerActive ? 0.024 : 0, now, 0.08)
  }

  function setAudioEnabled(next: boolean) {
    audioEnabled = next
    if (next && !audioCtx) {
      try {
        const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        if (Ctx) {
          const ctx = new Ctx()
          const filter = ctx.createBiquadFilter()
          filter.type = 'lowpass'
          filter.frequency.value = 340
          const rGain = ctx.createGain()
          rGain.gain.value = 0
          const osc1 = ctx.createOscillator()
          osc1.type = 'triangle'
          osc1.frequency.value = 112
          const osc2 = ctx.createOscillator()
          osc2.type = 'sine'
          osc2.frequency.value = 224
          osc1.connect(filter)
          osc2.connect(filter)
          filter.connect(rGain)
          rGain.connect(ctx.destination)
          osc1.start()
          osc2.start()

          const cGain = ctx.createGain()
          cGain.gain.value = 0
          const callOsc = ctx.createOscillator()
          callOsc.type = 'sine'
          callOsc.frequency.value = 432
          callOsc.connect(cGain)
          cGain.connect(ctx.destination)
          callOsc.start()

          audioCtx = ctx
          rotorGain = rGain
          callGain = cGain
        }
      }
      catch {
        audioEnabled = false
      }
    }
    if (audioCtx && audioEnabled && audioCtx.state === 'suspended')
      void audioCtx.resume().catch(() => {})
    if (audioBtn) {
      audioBtn.setAttribute('aria-pressed', audioEnabled ? 'true' : 'false')
      audioBtn.classList.toggle('is-active', audioEnabled)
      const icon = audioBtn.querySelector('i')
      const label = audioBtn.querySelector('span')
      if (icon) {
        icon.classList.toggle('i-hugeicons-volume-high', audioEnabled)
        icon.classList.toggle('i-hugeicons-volume-mute-02', !audioEnabled)
      }
      if (label)
        label.textContent = audioEnabled ? L.soundOn : L.soundOff
    }
    const idx = frameIndexForTime(currentTime)
    updateAudioPreview(frames[idx] ?? frames[0]!)
  }

  on(audioBtn, 'click', () => setAudioEnabled(!audioEnabled))

  // One-click high-res PNG snapshot of the current map frame.
  on(pngBtn, 'click', () => {
    if (!pngBtn || pngBtn.disabled)
      return
    pngBtn.disabled = true
    pngBtn.setAttribute('aria-busy', 'true')
    const finishPng = () => {
      pngBtn.disabled = false
      pngBtn.removeAttribute('aria-busy')
    }
    try {
      const slug = deck.dataset.herdSlug || 'scenario'
      const seed = deck.dataset.herdSeed || 'default'
      const clone = svg.cloneNode(true) as SVGSVGElement
      clone.setAttribute('width', '1200')
      clone.setAttribute('height', '1200')
      const srcEls = svg.querySelectorAll('*')
      const dstEls = clone.querySelectorAll('*')
      const skipTags = new Set(['defs', 'clipPath', 'linearGradient', 'radialGradient', 'stop', 'title', 'desc'])
      for (let i = 0; i < srcEls.length && i < dstEls.length; i++) {
        if (skipTags.has(srcEls[i]!.tagName))
          continue
        const cs = window.getComputedStyle(srcEls[i]!)
        const dst = dstEls[i] as SVGElement
        if (cs.fill)
          dst.style.fill = cs.fill
        if (cs.stroke)
          dst.style.stroke = cs.stroke
        if (cs.strokeWidth)
          dst.style.strokeWidth = cs.strokeWidth
        if (cs.strokeDasharray && cs.strokeDasharray !== 'none')
          dst.style.strokeDasharray = cs.strokeDasharray
        if (cs.opacity)
          dst.style.opacity = cs.opacity
        if (cs.fontSize)
          dst.style.fontSize = cs.fontSize
        if (cs.fontFamily)
          dst.style.fontFamily = cs.fontFamily
        if (cs.fontWeight)
          dst.style.fontWeight = cs.fontWeight
      }
      const rootStyle = window.getComputedStyle(document.documentElement)
      const mapBg = rootStyle.getPropertyValue('--map-bg').trim()
      const isDark = document.documentElement.classList.contains('dark')
      const fallbackBg = mapBg || (isDark ? '#101610' : '#f5f6f1')
      const deckBg = window.getComputedStyle(deck).backgroundColor
      const bg = deckBg && deckBg !== 'rgba(0, 0, 0, 0)' && deckBg !== 'transparent' ? deckBg : fallbackBg
      const serialized = new XMLSerializer().serializeToString(clone)
      const svgBlob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' })
      const svgUrl = URL.createObjectURL(svgBlob)
      const img = new Image()
      img.onload = () => {
        const canvas = document.createElement('canvas')
        canvas.width = 1200
        canvas.height = 1200
        const ctx2d = canvas.getContext('2d')
        if (ctx2d) {
          ctx2d.fillStyle = bg
          ctx2d.fillRect(0, 0, 1200, 1200)
          ctx2d.drawImage(img, 0, 0, 1200, 1200)
          canvas.toBlob((blob) => {
            if (blob) {
              const pngUrl = URL.createObjectURL(blob)
              const a = document.createElement('a')
              a.href = pngUrl
              a.download = `openfarming-herding-${slug}-seed-${seed}.png`
              document.body.appendChild(a)
              a.click()
              a.remove()
              window.setTimeout(() => URL.revokeObjectURL(pngUrl), 1000)
            }
            finishPng()
          }, 'image/png')
        }
        else {
          finishPng()
        }
        URL.revokeObjectURL(svgUrl)
      }
      img.onerror = () => {
        URL.revokeObjectURL(svgUrl)
        finishPng()
      }
      img.src = svgUrl
    }
    catch {
      finishPng()
    }
  })

  // Interactive Animal Inspector: click any animal circle on the SVG map
  const rosterById = new Map(decoded.animals.map(a => [a.id, a]))
  let selectedAnimalEl: SVGCircleElement | null = null
  function syncSelectedHalo() {
    if (!selectedHalo || !selectedAnimalEl)
      return
    const cx = selectedAnimalEl.cx?.animVal?.value ?? Number(selectedAnimalEl.getAttribute('cx') ?? 0)
    const cy = selectedAnimalEl.cy?.animVal?.value ?? Number(selectedAnimalEl.getAttribute('cy') ?? 0)
    selectedHalo.setAttribute('cx', cx.toFixed(4))
    selectedHalo.setAttribute('cy', cy.toFixed(4))
    selectedHalo.setAttribute('opacity', '1')
  }
  // Roving tabindex across animal circles (1 Tab stop into SVG, Arrow/Home/End keys step between animals).
  const animalCircles = Array.from(svg.querySelectorAll<SVGCircleElement>('.herd-animal'))
  let activeAnimalIdx = 0
  function setActiveAnimalTabStop(nextIdx: number, focusIt = false) {
    if (animalCircles.length === 0)
      return
    const clamped = ((nextIdx % animalCircles.length) + animalCircles.length) % animalCircles.length
    activeAnimalIdx = clamped
    for (let i = 0; i < animalCircles.length; i++)
      animalCircles[i]!.setAttribute('tabindex', i === clamped ? '0' : '-1')
    if (focusIt)
      animalCircles[clamped]!.focus()
  }
  animalCircles.forEach((circle, idx) => {
    const id = Number(circle.getAttribute('data-animal-id') ?? 0)
    const entry = rosterById.get(id)
    circle.setAttribute('tabindex', idx === 0 ? '0' : '-1')
    circle.setAttribute('role', 'button')
    if (entry)
      circle.setAttribute('aria-label', `${L.inspectorAnimal} #${entry.id} (${entry.role})`)
  })

  function inspectAnimalCircle(target: SVGCircleElement | null) {
    if (!target || !inspectorEl)
      return
    const idx = animalCircles.indexOf(target)
    if (idx >= 0)
      setActiveAnimalTabStop(idx, false)
    const id = Number(target.getAttribute('data-animal-id') ?? 0)
    const entry = rosterById.get(id)
    if (!entry)
      return
    if (selectedAnimalEl)
      selectedAnimalEl.removeAttribute('data-selected')
    selectedAnimalEl = target
    target.setAttribute('data-selected', '1')
    syncSelectedHalo()
    const statusText = entry.onNewBlock ? L.inspectorArrived : L.inspectorOrigin
    const flagPart = entry.flag ? ` · ${L.inspectorFlag}: ${entry.flag}` : ''
    inspectorEl.textContent = `${L.inspectorAnimal} #${entry.id} (${entry.role}) · ${L.inspectorMeanWalk} ${fixed(entry.meanSpeedMs, 2)} m/s · ${L.inspectorPeakStress} ${fixed(entry.peakStress, 2)} · ${statusText}${flagPart}`
  }

  on(svg, 'click', (event) => {
    if (pickingGate && event instanceof MouseEvent) {
      const rect = svg.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        const vx = -0.05 + ((event.clientX - rect.left) / rect.width) * 1.10
        const vy = -0.05 + ((event.clientY - rect.top) / rect.height) * 1.10
        const gx = clampVal(vx, 0.20, 0.80).toFixed(2)
        const gy = clampVal(vy, 0.12, 0.82).toFixed(2)
        const inX = deck.querySelector<HTMLInputElement>('input[name="gateX"]')
        const inY = deck.querySelector<HTMLInputElement>('input[name="gateY"]')
        if (inX)
          inX.value = gx
        if (inY)
          inY.value = gy
        pickingGate = false
        if (pickGateBtn) {
          pickGateBtn.classList.remove('is-active')
          pickGateBtn.textContent = L.pickGate
        }
        return
      }
    }
    const target = event.target instanceof SVGCircleElement
      ? (event.target.classList.contains('herd-animal') ? event.target : null)
      : (event.target instanceof Element ? event.target.closest<SVGCircleElement>('.herd-animal') : null)
    inspectAnimalCircle(target)
  })

  on(svg, 'keydown', (event) => {
    if (!(event instanceof KeyboardEvent))
      return
    const target = event.target instanceof SVGCircleElement
      ? (event.target.classList.contains('herd-animal') ? event.target : null)
      : (event.target instanceof Element ? event.target.closest<SVGCircleElement>('.herd-animal') : null)
    if (!target)
      return
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault()
      event.stopPropagation()
      setActiveAnimalTabStop(activeAnimalIdx + 1, true)
      inspectAnimalCircle(animalCircles[activeAnimalIdx] ?? null)
      return
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault()
      event.stopPropagation()
      setActiveAnimalTabStop(activeAnimalIdx - 1, true)
      inspectAnimalCircle(animalCircles[activeAnimalIdx] ?? null)
      return
    }
    if (event.key === 'Home') {
      event.preventDefault()
      event.stopPropagation()
      setActiveAnimalTabStop(0, true)
      inspectAnimalCircle(animalCircles[0] ?? null)
      return
    }
    if (event.key === 'End') {
      event.preventDefault()
      event.stopPropagation()
      setActiveAnimalTabStop(animalCircles.length - 1, true)
      inspectAnimalCircle(animalCircles[animalCircles.length - 1] ?? null)
      return
    }
    if (event.key !== 'Enter' && event.key !== ' ')
      return
    event.preventDefault()
    event.stopPropagation()
    inspectAnimalCircle(target)
  })

  // Graphical architecture explainer filter buttons (role="group" + aria-pressed)
  const tabBtns = Array.from(deck.querySelectorAll<HTMLButtonElement>('[data-herd-tab]'))
  const tabPanels = Array.from(deck.querySelectorAll<HTMLElement>('[data-herd-panel]'))
  function activateTab(btn: HTMLButtonElement, moveFocus = false) {
    const target = btn.dataset.herdTab
    if (!target)
      return
    for (const other of tabBtns) {
      const active = other === btn
      other.setAttribute('aria-pressed', active ? 'true' : 'false')
      other.classList.toggle('is-active', active)
    }
    for (const panel of tabPanels) {
      const show = target === 'all' || panel.dataset.herdPanel === target
      panel.hidden = !show
    }
    if (moveFocus)
      btn.focus()
  }
  for (let i = 0; i < tabBtns.length; i++) {
    const btn = tabBtns[i]!
    on(btn, 'click', () => activateTab(btn, false))
    on(btn, 'keydown', (event) => {
      if (!(event instanceof KeyboardEvent))
        return
      let nextIdx = -1
      if (event.key === 'ArrowRight')
        nextIdx = (i + 1) % tabBtns.length
      else if (event.key === 'ArrowLeft')
        nextIdx = (i - 1 + tabBtns.length) % tabBtns.length
      else if (event.key === 'Home')
        nextIdx = 0
      else if (event.key === 'End')
        nextIdx = tabBtns.length - 1
      if (nextIdx >= 0 && tabBtns[nextIdx]) {
        event.preventDefault()
        activateTab(tabBtns[nextIdx]!, true)
      }
    })
  }

  // Fresh random seed ONLY on explicit randomize links (never on fixed-seed quick-compare presets).
  const randomizeLinks = Array.from(deck.querySelectorAll<HTMLAnchorElement>('a[data-herd-randomize="1"]'))
  for (const link of randomizeLinks) {
    on(link, 'click', () => {
      try {
        const url = new URL(link.href, window.location.origin)
        const currentSeed = new URLSearchParams(window.location.search).get('seed')
        let fresh = Math.floor(100000 + Math.random() * 899999)
        if (String(fresh) === currentSeed)
          fresh += 1
        url.searchParams.set('seed', String(fresh))
        link.href = `${url.pathname}${url.search}${url.hash}`
      }
      catch {}
    })
  }

  // Keyboard shortcuts: Space, ArrowLeft/Right (+Shift for 10x), Home/End, 1-4, L (loop), Escape (exit focus)
  on(document, 'keydown', (event) => {
    if (!(event instanceof KeyboardEvent))
      return
    if (event.key === 'Escape' && shortcutsPop && !shortcutsPop.hidden) {
      event.preventDefault()
      toggleShortcuts(false)
      return
    }
    if (event.key === 'Escape' && deck.classList.contains('herd-present-mode')) {
      event.preventDefault()
      setPresentMode(false)
      return
    }
    if (event.metaKey || event.ctrlKey || event.altKey)
      return
    const el = event.target instanceof Element ? event.target : null
    const tag = (el ? el.tagName : '').toLowerCase()
    if (
      tag === 'input'
      || tag === 'textarea'
      || tag === 'select'
      || tag === 'button'
      || tag === 'a'
      || tag === 'summary'
      || Boolean(el && (el.closest('[contenteditable="true"], [contenteditable=""], [role="button"], summary')))
    ) {
      return
    }
    // Scope single-character shortcuts to when focus is inside the deck or document body (WCAG 2.1.4).
    const insideDeck = !el || el === document.body || el === document.documentElement || deck.contains(el)
    if (!insideDeck)
      return
    if (event.key === '?') {
      event.preventDefault()
      toggleShortcuts()
      return
    }
    const stepSize = event.shiftKey ? 10 : 1
    if (event.key === ' ') {
      event.preventDefault()
      setPlaying(!playing)
    }
    else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      setPlaying(false)
      renderAtTime(timeForFrameIndex(Math.max(0, frameIndexForTime(currentTime) - stepSize)))
    }
    else if (event.key === 'ArrowRight') {
      event.preventDefault()
      setPlaying(false)
      renderAtTime(timeForFrameIndex(Math.min(frames.length - 1, frameIndexForTime(currentTime) + stepSize)))
    }
    else if (event.key === 'Home') {
      event.preventDefault()
      setPlaying(false)
      renderAtTime(0)
    }
    else if (event.key === 'End') {
      event.preventDefault()
      setPlaying(false)
      renderAtTime(activeSpanT)
    }
    else if (event.key === 'l' || event.key === 'L') {
      event.preventDefault()
      looping = !looping
      updateLoopButton()
    }
    else if (event.key === '1' || event.key === '2' || event.key === '3' || event.key === '4') {
      const idx = Number(event.key) - 1
      const targetBtn = speedBtns[idx]
      if (targetBtn)
        targetBtn.click()
    }
  })

  // Restore `#t=MM:SS` deep link if present in URL hash.
  const hashSeconds = parseClockHash(window.location.hash)
  if (hashSeconds != null && decoded.totalSeconds > 0) {
    const frac = clampVal(hashSeconds / decoded.totalSeconds, 0, 1)
    playing = false
    updateLoopButton()
    updatePlayButton()
    renderAtTime(activeSpanT * frac)
  }
  else {
    updateLoopButton()
    renderAtTime(0)
    setPlaying(playing)
  }

  return () => {
    stopLoop()
    if (audioCtx) {
      void audioCtx.close().catch(() => {})
      audioCtx = null
    }
    for (const fn of cleanups)
      fn()
  }
}

/**
 * Synchronized dual-map playback controller for `/playground/herding/compare`.
 */
export function mountHerdingCompare(): () => void {
  if (typeof document === 'undefined' || typeof window === 'undefined')
    return () => {}

  const root = document.querySelector<HTMLElement>('[data-herd-compare="1"]')
  if (!root)
    return () => {}

  const svgs = Array.from(root.querySelectorAll<SVGSVGElement>('svg.herd-map'))
  if (svgs.length === 0)
    return () => {}

  const playBtn = root.querySelector<HTMLButtonElement>('[data-compare-play]')
  const scrubber = root.querySelector<HTMLInputElement>('[data-compare-scrubber]')
  const speedBtns = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-compare-speed]'))
  const liveEl = root.querySelector<HTMLElement>('[data-compare-live]')
  const readCompareFrames = (attr: string) => {
    try {
      const el = root.querySelector<HTMLElement>(`[${attr}="1"]`)
      const txt = el?.textContent ?? ''
      return txt ? decodePayload(JSON.parse(txt)).frames : []
    }
    catch {
      return []
    }
  }
  const framesA = readCompareFrames('data-compare-frames-a')
  const framesB = readCompareFrames('data-compare-frames-b')
  const duration = Math.max(...svgs.map(s => Number(s.dataset.duration) || 24), 24)
  const reduceMotion = Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)

  for (const s of svgs) {
    if (typeof s.pauseAnimations === 'function') {
      try {
        s.pauseAnimations()
      }
      catch {}
    }
  }

  let playing = !reduceMotion
  let speed = 1
  let currentTime = 0
  let rafId = 0
  let lastTs = 0
  const cleanups: (() => void)[] = []

  const on = (el: EventTarget | null, event: string, handler: EventListener) => {
    if (!el)
      return
    el.addEventListener(event, handler)
    cleanups.push(() => el.removeEventListener(event, handler))
  }

  function renderBoth(t: number) {
    currentTime = ((t % duration) + duration) % duration
    for (const s of svgs) {
      if (typeof s.setCurrentTime === 'function') {
        try {
          const ownDur = Number(s.dataset.duration) || duration
          s.setCurrentTime(Math.min(currentTime, ownDur))
        }
        catch {}
      }
    }
    if (scrubber)
      scrubber.value = (currentTime / duration * 100).toFixed(1)
    if (liveEl && framesA.length > 0 && framesB.length > 0) {
      const frac = clampVal(currentTime / Math.max(duration, 0.01), 0, 1)
      const fa = framesA[Math.min(framesA.length - 1, Math.round(frac * (framesA.length - 1)))]!
      const fb = framesB[Math.min(framesB.length - 1, Math.round(frac * (framesB.length - 1)))]!
      const dSpl = Number((fb.receivedSplDb - fa.receivedSplDb).toFixed(1))
      const dStd = Number((fb.standoffM - fa.standoffM).toFixed(1))
      // One translated sentence with its numbers in it, so each language
      // keeps its own word order.
      const template = liveEl.dataset.template || 'Live tick delta ({pct}%): A {standoffA} m / {splA} dB(A) vs B {standoffB} m / {splB} dB(A) · difference {standoffDelta} m, {splDelta} dB'
      const locale = liveEl.dataset.numberLocale || 'en-GB'
      const values: Record<string, string> = {
        pct: String(Math.round(frac * 100)),
        standoffA: fixedIn(locale, fa.standoffM, 1),
        splA: fixedIn(locale, fa.receivedSplDb, 1),
        standoffB: fixedIn(locale, fb.standoffM, 1),
        splB: fixedIn(locale, fb.receivedSplDb, 1),
        standoffDelta: `${dStd >= 0 ? '+' : ''}${fixedIn(locale, dStd, 1)}`,
        splDelta: `${dSpl >= 0 ? '+' : ''}${fixedIn(locale, dSpl, 1)}`,
      }
      liveEl.textContent = template.replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole)
    }
  }

  function stopLoop() {
    if (rafId) {
      window.cancelAnimationFrame(rafId)
      rafId = 0
    }
    lastTs = 0
  }

  function loop(ts: number) {
    if (!playing || document.hidden) {
      stopLoop()
      return
    }
    if (lastTs === 0)
      lastTs = ts
    const dt = Math.min(0.1, (ts - lastTs) / 1000)
    lastTs = ts
    renderBoth(currentTime + dt * speed)
    rafId = window.requestAnimationFrame(loop)
  }

  function setPlaying(next: boolean) {
    playing = next
    if (playBtn) {
      playBtn.removeAttribute('aria-pressed')
      const span = playBtn.querySelector('span')
      const icon = playBtn.querySelector('i')
      const nextLabel = playing ? (playBtn.dataset.pause || 'Pause') : (playBtn.dataset.play || 'Play')
      playBtn.setAttribute('aria-label', nextLabel)
      if (span)
        span.textContent = nextLabel
      if (icon) {
        icon.classList.toggle('i-hugeicons-pause', playing)
        icon.classList.toggle('i-hugeicons-play', !playing)
      }
    }
    if (playing && !document.hidden && !rafId) {
      lastTs = 0
      rafId = window.requestAnimationFrame(loop)
    }
    else if (!playing) {
      stopLoop()
    }
  }

  on(playBtn, 'click', () => setPlaying(!playing))
  on(scrubber, 'input', () => {
    if (!scrubber)
      return
    setPlaying(false)
    renderBoth((Number(scrubber.value) / 100) * duration)
  })
  for (const btn of speedBtns) {
    on(btn, 'click', () => {
      const next = Number(btn.dataset.compareSpeed ?? 1)
      if (!Number.isFinite(next) || next <= 0)
        return
      speed = next
      for (const other of speedBtns) {
        const active = other === btn
        other.classList.toggle('is-active', active)
        other.setAttribute('aria-pressed', active ? 'true' : 'false')
      }
    })
  }
  on(document, 'visibilitychange', () => setPlaying(playing))

  renderBoth(0)
  setPlaying(playing)

  return () => {
    stopLoop()
    for (const fn of cleanups)
      fn()
  }
}
