/**
 * Plays a flight back on `/dashboard/replay`: the drone moves along its track,
 * the pictures its camera took come up where it took them, and a slider goes to
 * any moment. The server draws the map and says what kind of data it is; this
 * only moves things on it, so without JavaScript the page still shows the
 * route, the findings and every picture.
 */

export type ReplayBasis = 'recorded' | 'planned' | 'sample'

/** `[seconds, x, y, altitude m, heading deg, battery %]` on the drawn map. */
export type ReplayPoint = [number, number, number, number | null, number | null, number | null]

export interface ReplayFrame { t: number, x: number, y: number, url: string }
export interface ReplayFinding { id: number, t: number, x: number, y: number }

export interface ReplayData {
  basis: ReplayBasis
  durationSeconds: number
  width: number
  height: number
  points: ReplayPoint[]
  /** The middle of the mob on a herd drive: `[seconds, x, y]`. */
  mob: Array<[number, number, number]>
  frames: ReplayFrame[]
  findings: ReplayFinding[]
  /** A stock aerial photo, moved under the drone where a sample flight has no camera of its own. */
  sampleImage: 'field' | 'pasture' | null
}

export interface ReplayMoment {
  x: number
  y: number
  altitudeM: number | null
  headingDeg: number
  batteryPercent: number | null
}

/** The last index whose time is not after `t`; 0 when none is. */
export function indexAt(times: ReadonlyArray<{ readonly 0: number }>, t: number): number {
  let low = 0
  let high = times.length - 1
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (times[middle]![0] <= t)
      low = middle
    else
      high = middle - 1
  }
  return low
}

const between = (a: number, b: number, share: number) => a + (b - a) * share

/** Where the drone is at second `t`, between the two points around it. */
export function momentAt(points: readonly ReplayPoint[], t: number): ReplayMoment | null {
  if (points.length === 0)
    return null
  const i = indexAt(points, t)
  const from = points[i]!
  const to = points[Math.min(i + 1, points.length - 1)]!
  const share = to[0] > from[0] ? Math.max(0, Math.min(1, (t - from[0]) / (to[0] - from[0]))) : 0
  // Up is north on the map, and a heading counts clockwise from north.
  const course = to[1] === from[1] && to[2] === from[2] ? 0 : (Math.atan2(to[1] - from[1], from[2] - to[2]) * 180 / Math.PI + 360) % 360
  return {
    x: between(from[1], to[1], share),
    y: between(from[2], to[2], share),
    altitudeM: from[3] === null || to[3] === null ? from[3] : between(from[3], to[3], share),
    headingDeg: from[4] ?? course,
    batteryPercent: from[5],
  }
}

/** The picture on screen at second `t`: the last one taken, or none before the first. */
export function frameAt(frames: readonly ReplayFrame[], t: number): ReplayFrame | null {
  let shown: ReplayFrame | null = null
  for (const frame of frames) {
    if (frame.t > t)
      break
    shown = frame
  }
  return shown
}

/** Of these moments in order, the one the flight reached last by second `t`; null before the first. */
export function lastReached(moments: readonly number[], t: number): number | null {
  return moments.findLast(moment => moment <= t) ?? null
}

/** The next finding after second `t`, or the one before it. Those of the same second count as one stop. */
export function stepFrom(moments: readonly number[], t: number, direction: -1 | 1): number | null {
  return (direction === 1 ? moments.find(moment => moment > t + 0.5) : moments.findLast(moment => moment < t - 0.5)) ?? null
}

/** `75` as `1:15`, and over an hour as `1:02:05`. */
export function clockText(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds))
  const [h, m, s] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60]
  const two = (value: number) => String(value).padStart(2, '0')
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`
}

/** Where to look on the sample photo when the drone is at this place on the map, in percent. */
export function samplePosition(data: Pick<ReplayData, 'width' | 'height'>, at: { x: number, y: number }): string {
  const percent = (value: number, size: number) => Math.max(0, Math.min(100, value / size * 100)).toFixed(2)
  return `${percent(at.x, data.width)}% ${percent(at.y, data.height)}%`
}

/** At normal speed a flight of half an hour would take half an hour to watch. */
const SPEEDS = [1, 8, 30]
const DEFAULT_SPEED = 8

/** Start the player on this page; the returned function stops it. */
export function mountFlightReplay(): () => void {
  const host = typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('[data-replay]')
  if (!host?.dataset.replay)
    return () => {}
  const data = JSON.parse(host.dataset.replay) as ReplayData
  const find = <T extends Element>(name: string) => host.querySelector<T>(`[data-replay-${name}]`)
  const slider = find<HTMLInputElement>('time')
  const play = find<HTMLButtonElement>('play')
  const speed = find<HTMLButtonElement>('speed')
  const drone = find<SVGGElement>('drone')
  const mob = find<SVGCircleElement>('mob')
  const flown = find<SVGPolylineElement>('flown')
  const picture = find<HTMLImageElement>('picture')
  const sample = find<HTMLElement>('sample')
  const waiting = find<HTMLElement>('waiting')
  const moments = data.findings.map(finding => finding.t).sort((a, b) => a - b)
  const steps = [...host.querySelectorAll<HTMLButtonElement>('[data-replay-step]')]
  const found = [...host.querySelectorAll<HTMLElement | SVGElement>('[data-replay-found]')]
  const shown = [...host.querySelectorAll<HTMLElement>('[data-replay-shown]')]
  if (!slider || !play || data.points.length + data.mob.length === 0)
    return () => {}

  let at = 0
  let rate = DEFAULT_SPEED
  let last = 0
  let request = 0
  const put = (name: string, text: string) => {
    const place = find<HTMLElement>(name)
    if (place && place.textContent !== text)
      place.textContent = text
  }

  const show = () => {
    // A herd drive without a recording has the animals and no drone.
    const now = momentAt(data.points, at)
    if (now) {
      drone?.setAttribute('transform', `translate(${now.x.toFixed(1)} ${now.y.toFixed(1)}) rotate(${now.headingDeg.toFixed(0)})`)
      flown?.setAttribute('points', [...data.points.slice(0, indexAt(data.points, at) + 1).map(point => `${point[1]},${point[2]}`), `${now.x.toFixed(1)},${now.y.toFixed(1)}`].join(' '))
    }
    if (mob && data.mob.length > 0) {
      const i = indexAt(data.mob, at)
      const [from, to] = [data.mob[i]!, data.mob[Math.min(i + 1, data.mob.length - 1)]!]
      const share = to[0] > from[0] ? Math.max(0, Math.min(1, (at - from[0]) / (to[0] - from[0]))) : 0
      mob.setAttribute('cx', between(from[1], to[1], share).toFixed(1))
      mob.setAttribute('cy', between(from[2], to[2], share).toFixed(1))
    }
    const frame = frameAt(data.frames, at)
    if (picture) {
      picture.hidden = !frame
      if (frame && picture.getAttribute('src') !== frame.url)
        picture.src = frame.url
    }
    if (waiting)
      waiting.hidden = Boolean(frame)
    if (sample && now)
      sample.style.backgroundPosition = samplePosition(data, now)
    slider.value = String(Math.round(at))
    slider.setAttribute('aria-valuetext', clockText(at))
    put('clock', clockText(at))
    put('altitude', now?.altitudeM == null ? '-' : `${Math.round(now.altitudeM)} m`)
    put('battery', now?.batteryPercent == null ? '-' : `${Math.round(now.batteryPercent)} %`)
    const current = lastReached(moments, at)
    for (const item of found) {
      const moment = Number(item.dataset.replayFound)
      item.classList.toggle('is-reached', moment <= at)
      item.classList.toggle('is-now', moment === current)
    }
    for (const item of shown)
      item.classList.toggle('is-now', frame !== null && Number(item.dataset.replayShown) === frame.t)
    for (const step of steps)
      step.disabled = stepFrom(moments, at, Number(step.dataset.replayStep) < 0 ? -1 : 1) === null
  }

  const stop = () => {
    cancelAnimationFrame(request)
    request = 0
    play.setAttribute('aria-pressed', 'false')
    play.dataset.playing = 'false'
    play.setAttribute('aria-label', play.dataset.playLabel ?? '')
  }
  const tick = (moment: number) => {
    // A tab in the background gets no turns: carry on from here rather than jump ahead.
    at = Math.min(data.durationSeconds, at + (last ? Math.min(0.25, (moment - last) / 1000) : 0) * rate)
    last = moment
    show()
    if (at >= data.durationSeconds)
      stop()
    else
      request = requestAnimationFrame(tick)
  }
  const start = () => {
    if (at >= data.durationSeconds)
      at = 0
    last = 0
    play.setAttribute('aria-pressed', 'true')
    play.dataset.playing = 'true'
    play.setAttribute('aria-label', play.dataset.pauseLabel ?? '')
    request = requestAnimationFrame(tick)
  }
  const go = (seconds: number) => {
    at = Math.max(0, Math.min(data.durationSeconds, seconds))
    show()
  }

  const onPlay = () => request ? stop() : start()
  const onSlide = () => go(Number(slider.value))
  const onSpeed = () => {
    rate = SPEEDS[(SPEEDS.indexOf(rate) + 1) % SPEEDS.length]!
    put('speed', `${rate}×`)
  }
  const onJump = (event: Event) => {
    const step = (event.target as Element | null)?.closest<HTMLElement>('[data-replay-step]')
    if (step) {
      const moment = stepFrom(moments, at, Number(step.dataset.replayStep) < 0 ? -1 : 1)
      stop()
      if (moment !== null)
        go(moment)
      return
    }
    const target = (event.target as Element | null)?.closest<HTMLElement | SVGElement>('[data-replay-jump]')
    if (!target)
      return
    event.preventDefault()
    stop()
    go(Number(target.dataset.replayJump))
    // On a phone the list is below the map, so bring the map back into view.
    host.querySelector('[data-replay-stage]')?.scrollIntoView({ block: 'nearest' })
  }
  play.addEventListener('click', onPlay)
  slider.addEventListener('input', onSlide)
  speed?.addEventListener('click', onSpeed)
  host.addEventListener('click', onJump)
  host.querySelector<HTMLElement>('[data-replay-controls]')!.hidden = false
  const stepRow = find<HTMLElement>('steps')
  if (stepRow)
    stepRow.hidden = false
  put('speed', `${rate}×`)
  go(Number(host.dataset.replayStart) || 0)
  // Somebody who asked for the replay wants it to run, unless they came for one moment of it or want less motion.
  if (!host.dataset.replayStart && !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
    start()

  return () => {
    stop()
    play.removeEventListener('click', onPlay)
    slider.removeEventListener('input', onSlide)
    speed?.removeEventListener('click', onSpeed)
    host.removeEventListener('click', onJump)
  }
}
