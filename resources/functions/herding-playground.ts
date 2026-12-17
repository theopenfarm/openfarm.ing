/**
 * Client-side progressive enhancement for the herding playground.
 *
 * Drives the server-rendered SMIL map SVG with a synchronized virtual clock,
 * frame-accurate scrubber, variable speed (0.5x to 4x), live telemetry HUD,
 * 4-lane strip-chart playhead cursor, clickable black-box timeline seek, map
 * layer toggles, presentation focus mode, and one-click TierSchG §3 JSON audit
 * export.
 *
 * If JavaScript is off, the SMIL map still animates natively, all links and
 * Mission Lab GET forms work, and all schematics remain visible.
 */

interface FrameSnapshot {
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

interface FramesPayload {
  head: number
  mobileHead?: number
  immobileCount?: number
  durationSeconds: number
  totalSeconds: number
  maxSplDb: number
  minStandoffM: number
  frames: FrameSnapshot[]
}

function formatClock(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds))
  const m = Math.floor(safe / 60)
  const s = safe % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function clampVal(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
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

  let payload: FramesPayload | null = null
  try {
    payload = JSON.parse(framesScript.textContent) as FramesPayload
  }
  catch {
    return () => {}
  }

  const frames = payload?.frames ?? []
  if (frames.length === 0)
    return () => {}

  const duration = Number(svg.dataset.duration) || payload.durationSeconds || 24
  const holdFrames = Number(svg.dataset.hold) || 0
  const totalKeyframes = Math.max(2, frames.length + holdFrames)
  const activeSpanT = frames.length >= 2
    ? duration * ((frames.length - 1) / (totalKeyframes - 1))
    : duration
  const totalTicks = Math.max(frames[frames.length - 1]?.tick ?? 1, 1)
  const totalClock = formatClock(payload.totalSeconds)

  // Pause native SMIL timeline so our virtual clock owns exact speed & scrub.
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
  const scrubber = deck.querySelector<HTMLInputElement>('[data-herd-scrubber]')
  const speedBtns = Array.from(deck.querySelectorAll<HTMLButtonElement>('[data-herd-speed]'))
  const layerBtns = Array.from(deck.querySelectorAll<HTMLButtonElement>('[data-herd-layer]'))
  const timelineBtns = Array.from(deck.querySelectorAll<HTMLButtonElement>('[data-herd-seek-tick]'))
  const presentBtn = deck.querySelector<HTMLButtonElement>('[data-herd-present]')
  const copyBtn = deck.querySelector<HTMLButtonElement>('[data-herd-copy-link]')
  const downloadBtn = deck.querySelector<HTMLButtonElement>('[data-herd-download-audit]')
  const mapStage = deck.querySelector<HTMLElement>('[data-herd-map-stage]')
  const traceSvg = deck.querySelector<SVGSVGElement>('svg.herd-instrument-trace')
  const playhead = traceSvg?.querySelector<SVGLineElement>('[data-trace-playhead="1"]') ?? null
  const plotX = Number(traceSvg?.dataset.plotX ?? 14)
  const plotW = Number(traceSvg?.dataset.plotW ?? 572)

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
    currentTime = ((t % duration) + duration) % duration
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

    if (hud.clock)
      hud.clock.textContent = `${frame.clock} / ${totalClock}`
    if (hud.maneuver)
      hud.maneuver.textContent = frame.maneuverLabel
    if (hud.arrived) {
      const denom = payload!.mobileHead ?? payload!.head
      const pct = Math.round((frame.arrived / Math.max(denom, 1)) * 100)
      hud.arrived.textContent = (payload!.immobileCount ?? 0) > 0
        ? `${frame.arrived} / ${denom} (${pct}%)`
        : `${frame.arrived} / ${denom}`
    }
    if (hud.altitude)
      hud.altitude.textContent = `${frame.altitudeM.toFixed(0)} m`
    if (hud.standoff)
      hud.standoff.textContent = `${frame.standoffM.toFixed(0)} m`
    if (hud.noise)
      hud.noise.textContent = `${frame.receivedSplDb.toFixed(1)} dB(A)`
    if (hud.speed)
      hud.speed.textContent = `${frame.mobSpeedMs.toFixed(2)} m/s`
    if (hud.distress)
      hud.distress.textContent = frame.peakDistress.toFixed(2)
    if (hud.speaker)
      hud.speaker.textContent = frame.speakerActive ? 'Soft call' : 'Muted'
    if (hud.fleet && frame.pincerAngleDeg != null && frame.aircraftSeparationM != null)
      hud.fleet.textContent = `Pincer ${frame.pincerAngleDeg} deg · Sep ${frame.aircraftSeparationM.toFixed(0)} m`

    // Highlight the clicked timeline event when pinned, otherwise the most recent event at or before the current tick.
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
    playBtn.setAttribute('aria-pressed', playing ? 'false' : 'true')
    const icon = playBtn.querySelector('i')
    const label = playBtn.querySelector('span')
    if (icon) {
      icon.classList.toggle('i-hugeicons-pause', playing)
      icon.classList.toggle('i-hugeicons-play', !playing)
    }
    if (label)
      label.textContent = playing ? 'Pause' : 'Play'
  }

  function stopLoop() {
    if (rafId) {
      window.cancelAnimationFrame(rafId)
      rafId = 0
    }
    lastTs = 0
  }

  function tickLoop(ts: number) {
    if (!playing) {
      stopLoop()
      return
    }
    if (lastTs === 0)
      lastTs = ts
    const dtSec = Math.min(0.1, (ts - lastTs) / 1000)
    lastTs = ts
    renderAtTime(currentTime + dtSec * speed)
    rafId = window.requestAnimationFrame(tickLoop)
  }

  function setPlaying(next: boolean) {
    if (next)
      pinnedTimelineBtn = null
    playing = next
    updatePlayButton()
    if (playing) {
      lastTs = 0
      if (!rafId)
        rafId = window.requestAnimationFrame(tickLoop)
    }
    else {
      stopLoop()
    }
  }

  function seekToFraction(fraction: number, pinned: HTMLButtonElement | null = null) {
    pinnedTimelineBtn = pinned
    const clamped = clampVal(fraction, 0, 1)
    setPlaying(false)
    renderAtTime(activeSpanT * clamped)
  }

  // Play / Pause
  on(playBtn, 'click', () => setPlaying(!playing))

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

  // Direct click on the 4-lane telemetry strip chart to jump playhead
  on(traceSvg, 'click', (event) => {
    if (!traceSvg || !(event instanceof MouseEvent))
      return
    const rect = traceSvg.getBoundingClientRect()
    if (rect.width <= 0)
      return
    const viewX = ((event.clientX - rect.left) / rect.width) * 600
    const frac = (viewX - plotX) / Math.max(plotW, 1)
    seekToFraction(frac)
  })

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

  // Presentation / focus mode toggle for conference rooms
  on(presentBtn, 'click', () => {
    const active = deck.classList.toggle('herd-present-mode')
    if (presentBtn) {
      presentBtn.setAttribute('aria-pressed', active ? 'true' : 'false')
      presentBtn.classList.toggle('is-active', active)
      const label = presentBtn.querySelector('span')
      if (label)
        label.textContent = active ? 'Exit focus' : 'Focus view'
    }
  })

  // Copy deterministic share link
  on(copyBtn, 'click', () => {
    if (!copyBtn || !navigator.clipboard)
      return
    void navigator.clipboard.writeText(window.location.href).then(() => {
      const label = copyBtn.querySelector('span')
      if (!label)
        return
      const original = label.textContent
      label.textContent = 'Link copied'
      window.setTimeout(() => {
        label.textContent = original
      }, 1800)
    }).catch(() => {})
  })

  // Download TierSchG §3 JSON compliance audit bundle
  on(downloadBtn, 'click', () => {
    const auditScript = deck.querySelector<HTMLScriptElement>('script[data-herd-audit="1"]')
    if (!auditScript?.textContent)
      return
    const slug = deck.dataset.herdSlug || 'scenario'
    const seed = deck.dataset.herdSeed || 'default'
    try {
      const parsed = JSON.parse(auditScript.textContent)
      const blob = new Blob([`${JSON.stringify(parsed, null, 2)}\n`], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `openfarming-herding-${slug}-seed-${seed}.json`
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    }
    catch {}
  })

  // Graphical architecture explainer tabs
  const tabBtns = Array.from(deck.querySelectorAll<HTMLButtonElement>('[data-herd-tab]'))
  const tabPanels = Array.from(deck.querySelectorAll<HTMLElement>('[data-herd-panel]'))
  for (const btn of tabBtns) {
    on(btn, 'click', () => {
      const target = btn.dataset.herdTab
      if (!target)
        return
      for (const other of tabBtns) {
        const active = other === btn
        other.setAttribute('aria-selected', active ? 'true' : 'false')
        other.classList.toggle('is-active', active)
      }
      for (const panel of tabPanels) {
        const show = target === 'all' || panel.dataset.herdPanel === target
        panel.hidden = !show
      }
    })
  }

  // Keyboard shortcuts: Space (play/pause), Left/Right (step frame)
  on(document, 'keydown', (event) => {
    if (!(event instanceof KeyboardEvent))
      return
    const tag = (event.target instanceof HTMLElement ? event.target.tagName : '').toLowerCase()
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'button' || tag === 'a')
      return
    if (event.key === ' ') {
      event.preventDefault()
      setPlaying(!playing)
    }
    else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      setPlaying(false)
      renderAtTime(timeForFrameIndex(Math.max(0, frameIndexForTime(currentTime) - 1)))
    }
    else if (event.key === 'ArrowRight') {
      event.preventDefault()
      setPlaying(false)
      renderAtTime(timeForFrameIndex(Math.min(frames.length - 1, frameIndexForTime(currentTime) + 1)))
    }
  })

  // Initial paint at tick 0 and start loop if motion is allowed.
  renderAtTime(0)
  updatePlayButton()
  if (playing)
    rafId = window.requestAnimationFrame(tickLoop)

  return () => {
    stopLoop()
    for (const off of cleanups)
      off()
  }
}
