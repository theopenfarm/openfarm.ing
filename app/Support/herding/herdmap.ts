/**
 * Renders a herding move as SVG, server side, from the simulator's own frames.
 *
 * Built the way `app/Support/fieldmap.ts` is, and for the same reason. That
 * module draws every orange mark from a row in `detections` rather than
 * illustrating one, because the argument the page is making is "this is real
 * output". This one draws every animal from a tick of `pilot.ts`, because the
 * argument here is "this is the controller that would fly". An illustration
 * would undercut both.
 *
 * The animation is SMIL - `<animate>` elements carrying the positions the
 * simulator produced - rather than script. Three reasons, in order of how much
 * they mattered:
 *
 *  1. There is nothing to go wrong at runtime. The frames are computed once,
 *     server side, from a deterministic run; the browser is only playing them
 *     back. A page that recomputed the move in the client could disagree with
 *     the tests, and then which one is the product?
 *  2. It matches the house rule against vanilla JS in templates, without
 *     needing a reactive framework to move a hundred circles.
 *  3. It works with JavaScript off, which the rest of this site does too.
 *
 * Coordinates are the same normalised 0..1 field space every other position on
 * this platform uses, so the SVG needs no projection and scales to any
 * container.
 */

import type { SimState, World } from './sim'
import type { Envelope } from './envelope'
import type { Ring } from './geometry'
import type { HerdingLocale } from './i18n'
import { clamp, ringCentroid } from './geometry'
import { formatFixed } from '../translations'
import { localizedHazardLabel, localizedMapStrings, localizedTraceStrings } from './i18n'
import * as dmath from './detmath'
import { escapeMarkup } from '../markup'

export const DEFAULT_MAP_DURATION_S = 24
export const MAP_HOLD_FRAMES = 2

export interface HerdMapOptions {
  /** Accessible description. Required: the map carries real information. */
  title: string
  /** How long the whole move takes to play back, in seconds. */
  durationSeconds?: number
  /** Unique within a page, so two maps' gradients cannot collide. */
  id?: string
  /** True when mounted inside the interactive playground scrubber deck. */
  interactive?: boolean
  /** Display locale for cartographic annotations (`en`, `de`, or `nl`). */
  locale?: HerdingLocale
}

function ringPath(ring: Ring): string {
  if (ring.length === 0)
    return ''

  return `${ring.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${n(x)} ${n(y)}`).join('')}Z`
}

function linePath(points: [number, number][]): string {
  if (points.length === 0)
    return ''

  return points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${n(x)} ${n(y)}`).join('')
}

/**
 * A coordinate, at the precision the page can actually show.
 *
 * Three decimals, not four. One unit of field space is 700 m here, so the third
 * decimal is 70 cm and the fourth is 7 cm - well under a pixel on any screen
 * this renders at, and a good deal finer than an animal is wide. The fourth
 * decimal is a character per number that nobody can see, and with a hundred and
 * thirty animals across dozens of frames those characters are tens of kilobytes.
 */
function n(value: number): string {
  const s = Number(value.toFixed(3)).toString()
  if (s.startsWith('0.'))
    return s.slice(1)
  if (s.startsWith('-0.'))
    return `-${s.slice(2)}`
  return s
}

/**
 * One `<animate>`, or nothing when the value never changes.
 *
 * A constant track is a few hundred bytes of markup that tells the browser to
 * interpolate between a number and itself, and with several hundred animals on
 * a page that is most of the page weight for none of the movement.
 */
function track(attribute: string, values: number[], duration: number): string {
  const first = values[0] ?? 0
  if (values.every(value => Math.abs(value - first) < 1e-5))
    return ''

  return [
    `<animate attributeName="${attribute}"`,
    ` values="${values.map(n).join(';')}"`,
    ` dur="${duration}s" repeatCount="indefinite"/>`,
  ].join('')
}

/**
 * Thin the run down to something a browser can play.
 *
 * A move is several hundred ticks and a mob is up to a hundred and thirty
 * animals, which is tens of thousands of coordinates if every tick is kept.
 * Nothing is lost by sampling: stock move slowly, SMIL interpolates between
 * whatever frames it is given, and the playback is sped up anyway. Thirty-two
 * frames over a twenty-four second playback is a keyframe every 0.75 s, which
 * is smoother than the movement being described.
 *
 * The number is a page-weight decision as much as a visual one. Each frame
 * costs two coordinates per animal, so the difference between 48 and 32 on the
 * biggest scenario is about thirty kilobytes of markup for movement nobody can
 * distinguish.
 */
function safeId(value: string, fallback: string): string {
  const cleaned = value.replace(/[^a-zA-Z0-9_-]/g, '')
  return cleaned.length > 0 ? cleaned : fallback
}

export function sampleFrames(frames: SimState[], target = 32): SimState[] {
  const boundedTarget = Math.max(2, Math.floor(target))
  if (frames.length <= boundedTarget)
    return frames

  const stride = (frames.length - 1) / (boundedTarget - 1)
  const sampled: SimState[] = []

  for (let i = 0; i < boundedTarget; i++)
    sampled.push(frames[Math.round(i * stride)]!)

  // The last frame is the outcome, and rounding can drop it.
  const last = frames[frames.length - 1]!
  if (sampled[sampled.length - 1] !== last)
    sampled[sampled.length - 1] = last

  return sampled
}

export function renderHerdMap(frames: SimState[], world: World, options: HerdMapOptions): string {
  const { title, durationSeconds = DEFAULT_MAP_DURATION_S, id = 'herd', interactive = false, locale = 'en' } = options
  const mapStrings = localizedMapStrings(locale)

  if (frames.length === 0)
    return ''

  // Hold the final settled frame for ~2.1 s (3 extra keyframes) before the
  // SMIL loop restarts so visitors clearly see the arrived herd on the new
  // block rather than an instant snap back to tick 0.
  const holdFrames = frames.length >= 2 ? MAP_HOLD_FRAMES : 0
  const animFrames = holdFrames > 0
    ? [...frames, ...Array.from({ length: holdFrames }, () => frames[frames.length - 1]!)]
    : frames

  const first = animFrames[0]!
  const head = first.animals.length
  const prefix = safeId(id, 'herd')
  const clip = `${prefix}-clip`
  const hatch = `${prefix}-hatch`
  const scaleM = Number.isFinite(world.metresPerUnit) && world.metresPerUnit > 0 ? world.metresPerUnit : 1

  const parts: string[] = []
  const timingAttrs = ` data-duration="${durationSeconds}" data-frames="${frames.length}" data-hold="${holdFrames}"${interactive ? ' data-herd-interactive="1"' : ''}`

  parts.push(
    `<svg class="herd-map" viewBox="-0.05 -0.05 1.10 1.10" role="img" aria-label="${escapeMarkup(title)}"${timingAttrs}`,
    ' xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid meet">',
    `<title>${escapeMarkup(title)}</title>`,
  )

  parts.push(
    '<defs>',
    `<clipPath id="${clip}"><path d="${ringPath(world.extent)}"/></clipPath>`,
    // Hazards are hatched rather than filled flat: a solid red block reads as
    // a feature of the field, and this is ground the mob must not reach.
    `<pattern id="${hatch}" width="0.03" height="0.03" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">`,
    '<line x1="0" y1="0" x2="0" y2="0.03" class="herd-hatch-line"/>',
    '</pattern>',
    '</defs>',
  )

  parts.push(`<g clip-path="url(#${clip})">`)

  // The two blocks. The one they are leaving is drawn as grazed off, the one
  // they are going to as fresh, because that is the whole reason for the move.
  parts.push(`<path class="herd-block herd-block-from" d="${ringPath(world.fromBlock)}"/>`)
  for (const chain of world.chainedGates ?? []) {
    if (chain.block.length >= 3)
      parts.push(`<path class="herd-block herd-block-chain" d="${ringPath(chain.block)}"/>`)
  }
  parts.push(`<path class="herd-block herd-block-to" d="${ringPath(world.toBlock)}"/>`)

  // Optional 2D topographic contour rings (ridges and gullies).
  for (const feat of world.terrainFeatures ?? []) {
    const rOuter = clamp(feat.radiusM / scaleM, 0.03, 0.40)
    const rInner = rOuter * 0.55
    const kindClass = feat.heightM >= 0 ? 'herd-terrain-ridge' : 'herd-terrain-gully'
    parts.push(
      `<circle class="herd-terrain-contour ${kindClass}" cx="${n(feat.center.x)}" cy="${n(feat.center.y)}" r="${n(rOuter)}"/>`,
      `<circle class="herd-terrain-contour herd-terrain-contour-inner ${kindClass}" cx="${n(feat.center.x)}" cy="${n(feat.center.y)}" r="${n(rInner)}"/>`,
    )
  }

  for (const hazard of world.hazards) {
    parts.push(
      `<path class="herd-hazard" d="${ringPath(hazard.ring)}" fill="url(#${hatch})"/>`,
      `<path class="herd-hazard-edge" d="${ringPath(hazard.ring)}"/>`,
    )
  }

  // 3D vertical airspace obstacles (power lines, tall tree canopies, barns).
  for (const obs of world.airspaceObstacles ?? []) {
    parts.push(
      `<path class="herd-airspace herd-airspace-${safeId(obs.kind, 'obs')}" d="${ringPath(obs.ring)}">`,
      `<title>${escapeMarkup(`${mapStrings.airspace[obs.kind]} (${obs.maxHeightM} m ${mapStrings.agl})`)}</title>`,
      '</path>',
    )
  }

  // Pasture attractors (water troughs, shade trees, feeders).
  for (const attractor of world.attractors ?? []) {
    parts.push(
      `<circle class="herd-attractor" cx="${n(attractor.position.x)}" cy="${n(attractor.position.y)}" r="0.011">`,
      `<title>${escapeMarkup(mapStrings.attractor[attractor.kind])}</title>`,
      '</circle>',
    )
  }

  // The corridor: the route a farmer looked at before they authorised it.
  parts.push(
    '<g class="herd-layer-corridor">',
    `<path class="herd-corridor-band" d="${linePath(first.corridor.points)}"`,
    ` stroke-width="${n(first.corridor.width)}"/>`,
    `<path class="herd-corridor" d="${linePath(first.corridor.points)}"/>`,
    '</g>',
  )

  const gateClass = world.gateStatus === 'closed' ? 'herd-gate herd-gate-closed' : 'herd-gate'
  for (const chain of world.chainedGates ?? []) {
    parts.push(
      `<circle class="herd-gate herd-gate-chain" cx="${n(chain.gate.x)}" cy="${n(chain.gate.y)}" r=".011"/>`,
    )
  }
  parts.push(
    `<circle class="${gateClass}" cx="${n(world.gate.x)}" cy="${n(world.gate.y)}" r=".012"/>`,
  )

  // Mid-move human, dog, or vehicle visit (shown only while active on screen).
  if (world.humanVisit) {
    const hv = world.humanVisit
    const opacities = animFrames.map(f => (f.tick >= hv.startTick && f.tick <= hv.endTick ? 1 : 0))
    parts.push(
      `<circle class="herd-human" cx="${n(hv.position.x)}" cy="${n(hv.position.y)}" r="0.013" opacity="${opacities[0]}">`,
      `<title>${escapeMarkup(`${mapStrings.visitor[hv.kind]} ${mapStrings.present}`)}</title>`,
      track('opacity', opacities, durationSeconds),
      '</circle>',
    )
  }

  parts.push('</g>')

  parts.push(`<path class="herd-fence" d="${ringPath(world.extent)}"/>`)

  /*
   * The animals.
   *
   * One circle each, carrying its own track. Flighty ones are marked, because
   * the whole point of the distress reading is that they are individuals and
   * the mob average cannot see them.
   */
  const animalRadius = 0.006
  // Adaptive SMIL thinning for large herds (>= 90 head): animal tracks use up to
  // 16 evenly spaced keyframes while aircraft, rings, and wingman keep full 24,
  // saving ~35% SVG weight on 110-130 head pages with identical visual flow.
  const animalFrames = head >= 90 && animFrames.length > 16
    ? sampleFrames(animFrames, 16)
    : animFrames
  parts.push('<g class="herd-mob">')

  for (let index = 0; index < head; index++) {
    const xs = animalFrames.map(frame => frame.animals[index]?.x ?? 0)
    const ys = animalFrames.map(frame => frame.animals[index]?.y ?? 0)
    const firstAnimal = first.animals[index]
    const flighty = firstAnimal?.flighty ?? false
    const juvenile = firstAnimal?.sizeClass === 'juvenile'
    const immobile = firstAnimal?.immobile ?? false
    const defensive = firstAnimal?.defensive ?? false

    const classes = ['herd-animal']
    if (flighty)
      classes.push('herd-animal-flighty')
    if (juvenile)
      classes.push('herd-animal-juvenile')
    if (immobile)
      classes.push('herd-animal-immobile')
    if (defensive)
      classes.push('herd-animal-defensive')

    const r = juvenile ? 0.0045 : animalRadius
    const animalId = firstAnimal?.id ?? (index + 1)
    const role = immobile
      ? 'immobile'
      : defensive
        ? 'defensive'
        : juvenile
          ? 'juvenile'
          : flighty
            ? 'flighty'
            : 'adult'

    parts.push(
      `<circle class="${classes.join(' ')}"`,
      ` data-animal-id="${animalId}" data-animal-role="${role}"`,
      ` cx="${n(xs[0]!)}" cy="${n(ys[0]!)}" r="${r}">`,
      track('cx', xs, durationSeconds),
      track('cy', ys, durationSeconds),
      '</circle>',
    )
  }

  parts.push('<circle class="herd-selected-halo" data-selected-halo="1" cx="0" cy="0" r="0.015" opacity="0"/>')
  parts.push('</g>')

  // Optional cooperative wingman aircraft, flight trail, and Brace escape-cone overlay.
  if (first.wingman) {
    const wx = animFrames.map(frame => frame.wingman?.x ?? first.wingman!.x)
    const wy = animFrames.map(frame => frame.wingman?.y ?? first.wingman!.y)
    const wTrail: [number, number][] = frames.map(frame => [frame.wingman?.x ?? first.wingman!.x, frame.wingman?.y ?? first.wingman!.y])
    const bracePaths = animFrames.map((frame) => {
      const m = frame.animals.length > 0
        ? frame.animals.reduce((acc, a) => ({ x: acc.x + a.x / frame.animals.length, y: acc.y + a.y / frame.animals.length }), { x: 0, y: 0 })
        : { x: 0.5, y: 0.5 }
      const d = frame.drone
      const w = frame.wingman ?? d
      const rCone = Math.min(0.16, Math.max(0.08, (frame.standoffM * 1.15) / scaleM))
      const a1 = dmath.atan2(d.y - m.y, d.x - m.x)
      const a2 = dmath.atan2(w.y - m.y, w.x - m.x)
      const x1 = m.x + dmath.cos(a1) * rCone
      const y1 = m.y + dmath.sin(a1) * rCone
      const x2 = m.x + dmath.cos(a2) * rCone
      const y2 = m.y + dmath.sin(a2) * rCone
      const crossZ = (d.x - m.x) * (w.y - m.y) - (d.y - m.y) * (w.x - m.x)
      const sweep = crossZ >= 0 ? 1 : 0
      return `M${n(m.x)} ${n(m.y)}L${n(x1)} ${n(y1)}A${n(rCone)} ${n(rCone)} 0 0 ${sweep} ${n(x2)} ${n(y2)}Z`
    })
    parts.push(
      '<g class="herd-wingman">',
      '<g class="herd-layer-brace">',
      `<path class="herd-brace-wedge" d="${bracePaths[0]!}">`,
      `<animate attributeName="d" values="${bracePaths.join(';')}" dur="${durationSeconds}s" repeatCount="indefinite" calcMode="discrete"/>`,
      '</path>',
      '</g>',
      `<path class="herd-flight-trail herd-layer-trail herd-wingman-trail" d="${linePath(wTrail)}"/>`,
      `<circle class="herd-drone herd-drone-wingman" cx="${n(wx[0]!)}" cy="${n(wy[0]!)}" r="0.008">`,
      track('cx', wx, durationSeconds),
      track('cy', wy, durationSeconds),
      '</circle>',
      '</g>',
    )
  }

  // Cartographic field annotations, wind vector, calibrated scale bar & north mark.
  const fromCenter = ringCentroid(world.fromBlock)
  const toCenter = ringCentroid(world.toBlock)
  const scaleBarM = scaleM >= 500 ? 100 : 50
  const scaleBarW = scaleBarM / scaleM
  const hasChainedGates = (world.chainedGates?.length ?? 0) > 0
  const gateText = world.gateStatus === 'closed'
    ? mapStrings.gateClosed
    : hasChainedGates
      ? `${mapStrings.gate} 1 · ${world.gateWidthM ?? 22}M`
      : `${mapStrings.gate} ${world.gateWidthM ?? 22} M`
  const gateLabelOffsetY = hasChainedGates ? 0.038 : 0.026

  parts.push('<g class="herd-layer-labels">')
  parts.push(
    `<text class="herd-map-label" x="${n(fromCenter.x)}" y="0.145" text-anchor="middle">${escapeMarkup(mapStrings.fromBlock)}</text>`,
    `<text class="herd-map-label herd-map-label-to" x="${n(toCenter.x)}" y="0.145" text-anchor="middle">${escapeMarkup(mapStrings.toBlock)}</text>`,
    `<text class="herd-map-label herd-map-label-gate" x="${n(world.gate.x)}" y="${n(clamp(world.gate.y - gateLabelOffsetY, 0.08, 0.94))}" text-anchor="middle">${escapeMarkup(gateText)}</text>`,
  )

  for (const hazard of world.hazards) {
    const hc = ringCentroid(hazard.ring)
    const hzLabel = localizedHazardLabel(hazard.label, locale)
    parts.push(
      `<text class="herd-map-label herd-map-label-hazard" x="${n(hc.x)}" y="${n(hc.y + 0.007)}" text-anchor="middle">${escapeMarkup(hzLabel.toUpperCase())}</text>`,
    )
  }

  for (const obs of world.airspaceObstacles ?? []) {
    const oc = ringCentroid(obs.ring)
    parts.push(
      `<text class="herd-map-label herd-map-label-hazard" x="${n(oc.x)}" y="${n(oc.y + 0.007)}" text-anchor="middle">${escapeMarkup(`${obs.kind.toUpperCase()} ${obs.maxHeightM}M`)}</text>`,
    )
  }

  for (const feat of world.terrainFeatures ?? []) {
    const sign = feat.heightM >= 0 ? '+' : ''
    const label = `${sign}${Math.round(feat.heightM)}M ${feat.heightM >= 0 ? mapStrings.ridge : mapStrings.gully}`
    // If a ridge/gully sits directly on the drive corridor, lift its label into
    // the upper half of its contour ring so it never collides with corridor dashes.
    const onCorridorBand = Math.abs(feat.center.y - world.gate.y) < 0.08
    const labelY = onCorridorBand
      ? clamp(feat.center.y - 0.072, 0.10, 0.92)
      : feat.center.y - 0.014
    parts.push(
      `<text class="herd-map-label herd-map-label-terrain" x="${n(feat.center.x)}" y="${n(labelY)}" text-anchor="middle">${escapeMarkup(label)}</text>`,
    )
  }

  for (let gi = 0; gi < (world.chainedGates ?? []).length; gi++) {
    const chain = world.chainedGates![gi]!
    parts.push(
      `<text class="herd-map-label herd-map-label-gate" x="${n(chain.gate.x)}" y="${n(clamp(chain.gate.y - 0.038, 0.08, 0.94))}" text-anchor="middle">${escapeMarkup(`${mapStrings.gate} ${gi + 2} · ${chain.gateWidthM ?? 24}M`)}</text>`,
    )
  }

  if (world.perceptionWeather && ((world.perceptionWeather.rainMmHr ?? 0) > 0 || (world.perceptionWeather.visibilityM ?? 2000) < 1000)) {
    const wParts: string[] = []
    if ((world.perceptionWeather.rainMmHr ?? 0) > 0)
      wParts.push(`${mapStrings.rain} ${formatFixed(world.perceptionWeather.rainMmHr!, 1, locale)} MM/H`)
    if ((world.perceptionWeather.visibilityM ?? 2000) < 1000)
      wParts.push(`${mapStrings.vis} ${Math.round(world.perceptionWeather.visibilityM!)}M`)
    parts.push(
      `<text class="herd-map-label herd-map-label-weather" x=".05" y=".052">${escapeMarkup(wParts.join(' · '))}</text>`,
    )
  }

  // Calibrated ground scale bar along bottom margin + subtle north mark.
  parts.push(
    `<g class="herd-scale-bar" aria-hidden="true">`,
    `<line x1="0.04" y1="1.015" x2="${n(0.04 + scaleBarW)}" y2="1.015"/>`,
    '<line x1="0.04" y1="1.005" x2="0.04" y2="1.025"/>',
    `<line x1="${n(0.04 + scaleBarW)}" y1="1.005" x2="${n(0.04 + scaleBarW)}" y2="1.025"/>`,
    `<text class="herd-map-label" x="${n(0.04 + scaleBarW + 0.016)}" y="1.022">${scaleBarM} M</text>`,
    '<text class="herd-map-label" x="0.96" y="1.022" text-anchor="end">N ^</text>',
    '</g>',
  )

  // Optional wind vector indicator in the upper-right corner.
  if (world.windMs && dmath.hypot(world.windMs.x, world.windMs.y) > 0.5) {
    const mag = dmath.hypot(world.windMs.x, world.windMs.y)
    const dx = (world.windMs.x / mag) * 0.045
    const dy = (world.windMs.y / mag) * 0.045
    parts.push(
      `<g class="herd-wind" aria-label="${escapeMarkup(mapStrings.wind)} ${formatFixed(mag, 1, locale)} m/s">`,
      `<line x1="0.86" y1="0.075" x2="${n(0.86 + dx)}" y2="${n(0.075 + dy)}" stroke="currentColor" stroke-width="0.004"/>`,
      `<circle cx="${n(0.86 + dx)}" cy="${n(0.075 + dy)}" r="0.005" fill="currentColor"/>`,
      `<text class="herd-map-label" x="0.86" y="0.052" text-anchor="middle">${escapeMarkup(mapStrings.wind)} ${formatFixed(mag, 1, locale)} M/S</text>`,
      '</g>',
    )
  }
  parts.push('</g>')

  /*
   * The aircraft, its working distance and its height.
   *
   * The standoff ring is the slant distance it is holding; the altitude ring is
   * how much of that is height. When the mob unsettles you can watch the second
   * one grow while the first stays put, which is the controller reaching for
   * the pressure release that does not cost it the point of balance.
   */
  const droneX = animFrames.map(frame => frame.drone.x)
  const droneY = animFrames.map(frame => frame.drone.y)
  const droneTrail: [number, number][] = frames.map(frame => [frame.drone.x, frame.drone.y])
  const standoff = animFrames.map(frame => frame.standoffM / scaleM)
  const altitude = animFrames.map(frame => Math.min(frame.altitudeM, frame.standoffM) / scaleM)
  const windShiftX = world.windMs ? clamp((world.windMs.x * 2.8) / scaleM, -0.04, 0.04) : 0
  const windShiftY = world.windMs ? clamp((world.windMs.y * 2.8) / scaleM, -0.04, 0.04) : 0
  const acousticCx = droneX.map(x => x + windShiftX)
  const acousticCy = droneY.map(y => y + windShiftY)
  const acousticRx = animFrames.map(frame => clamp(((frame.receivedSplDb >= 44 ? 46 : 36) + Math.abs(world.windMs?.x ?? 0) * 3.5) / scaleM, 0.045, 0.16))
  const acousticRy = animFrames.map(frame => clamp(((frame.receivedSplDb >= 44 ? 42 : 34) + Math.abs(world.windMs?.y ?? 0) * 3.5) / scaleM, 0.045, 0.15))

  parts.push(
    '<g class="herd-aircraft">',
    `<path class="herd-flight-trail herd-layer-trail" d="${linePath(droneTrail)}"/>`,
    '<g class="herd-layer-acoustic">',
    `<ellipse class="herd-acoustic-contour" cx="${n(acousticCx[0]!)}" cy="${n(acousticCy[0]!)}" rx="${n(acousticRx[0]!)}" ry="${n(acousticRy[0]!)}">`,
    track('cx', acousticCx, durationSeconds),
    track('cy', acousticCy, durationSeconds),
    track('rx', acousticRx, durationSeconds),
    track('ry', acousticRy, durationSeconds),
    '</ellipse>',
    '</g>',
    '<g class="herd-layer-rings">',
    `<circle class="herd-standoff" cx="${n(droneX[0]!)}" cy="${n(droneY[0]!)}" r="${n(standoff[0]!)}">`,
    track('cx', droneX, durationSeconds),
    track('cy', droneY, durationSeconds),
    track('r', standoff, durationSeconds),
    '</circle>',
    `<circle class="herd-altitude" cx="${n(droneX[0]!)}" cy="${n(droneY[0]!)}" r="${n(altitude[0]!)}">`,
    track('cx', droneX, durationSeconds),
    track('cy', droneY, durationSeconds),
    track('r', altitude, durationSeconds),
    '</circle>',
    '</g>',
    `<circle class="herd-drone" cx="${n(droneX[0]!)}" cy="${n(droneY[0]!)}" r="0.009">`,
    track('cx', droneX, durationSeconds),
    track('cy', droneY, durationSeconds),
    '</circle>',
    '</g>',
  )

  parts.push('</svg>')

  return parts.join('')
}

export interface TraceSeries {
  label: string
  /** One value per sampled frame. */
  values: number[]
  /** The envelope limit this series is measured against. */
  limit?: number
  /** Class suffix, so the stylesheet can colour each series. */
  key: string
}

/**
 * A strip chart of what the aircraft did, against what it was allowed to do.
 *
 * The map shows the move; this shows the argument. A reader can see the mob
 * speed sitting under its ceiling for the whole run while the altitude trace
 * climbs and climbs, which is the case for reading individual animals rather
 * than the average, made in one picture.
 */
export function renderTrace(series: TraceSeries[], options: { title: string, ticks: number }): string {
  const width = 100
  const height = 26
  const parts: string[] = []

  parts.push(
    `<svg class="herd-trace" viewBox="0 0 ${width} ${height}" role="img"`,
    ` aria-label="${escapeMarkup(options.title)}" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="none">`,
    `<title>${escapeMarkup(options.title)}</title>`,
  )

  for (const entry of series) {
    // Scaled against the limit rather than the data, so a trace that stays low
    // looks low. Normalising each series to its own peak would draw a mob that
    // never got above a walk as though it had been running.
    let ceiling = Math.max(entry.limit ?? 0, 1e-6)
    for (const value of entry.values) {
      if (Number.isFinite(value) && value > ceiling)
        ceiling = value
    }
    const key = safeId(entry.key, 'series')
    const step = entry.values.length > 1 ? width / (entry.values.length - 1) : width

    const points = entry.values
      .map((value, index) => `${(index * step).toFixed(2)},${(height - ((Number.isFinite(value) ? value : 0) / ceiling) * height).toFixed(2)}`)
      .join(' ')

    if (entry.limit != null) {
      const y = (height - (entry.limit / ceiling) * height).toFixed(2)
      parts.push(`<line class="herd-trace-limit herd-trace-${key}" x1="0" y1="${y}" x2="${width}" y2="${y}"/>`)
    }

    parts.push(`<polyline class="herd-trace-line herd-trace-${key}" points="${points}"/>`)
  }

  parts.push('</svg>')

  return parts.join('')
}

/** The envelope limits, for the strip chart's reference lines. */
export function traceLimits(envelope: Envelope): { speed: number, altitude: number } {
  return { speed: envelope.maxMobSpeedMs, altitude: envelope.maxAltitudeM }
}

export interface InstrumentTraceLane {
  key: string
  label: string
  unit: string
  values: number[]
  limit?: number
  limitLabel?: string
  /** Optional lower floor reference (e.g. minAltitudeM). */
  floor?: number
  /** Peak value across every tick (not just sampled frames). */
  peakValue: number
  /** Decimal digits for numeric display. */
  decimals?: number
}

export interface TraceEventMarker {
  /** Normalized 0..1 position along the run timeline. */
  fraction: number
  kind: 'ease_off' | 'human_yield' | 'abort'
  label: string
}

function formatAxisClock(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds))
  const m = Math.floor(safe / 60)
  const s = safe % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

/**
 * Stacked 4-lane calibrated telemetry strip chart for the herding playground.
 *
 * Each physical quantity gets its own calibrated lane with its real unit,
 * hard welfare limit line, measured peak, event markers, and a synchronized
 * vertical playhead cursor driven by the playback scrubber.
 */
export function renderInstrumentTraces(
  lanes: InstrumentTraceLane[],
  options: {
    title: string
    totalSeconds: number
    events?: TraceEventMarker[]
    locale?: HerdingLocale
  },
): string {
  const traceLocale = options.locale ?? 'en'
  const traceStrings = localizedTraceStrings(traceLocale)
  const width = 600
  const leftPad = 14
  const rightPad = 14
  const plotX = leftPad
  const plotW = width - leftPad - rightPad
  const laneH = 54
  const laneGap = 10
  const topPad = 10
  const footerH = 24
  const totalH = topPad + lanes.length * laneH + Math.max(0, lanes.length - 1) * laneGap + footerH

  const parts: string[] = [
    `<svg class="herd-instrument-trace" viewBox="0 0 ${width} ${totalH}" role="img" aria-label="${escapeMarkup(options.title)}"`,
    ` data-plot-x="${plotX}" data-plot-w="${plotW}" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid meet">`,
    `<title>${escapeMarkup(options.title)}</title>`,
  ]

  const plotTopY = topPad
  const plotBotY = totalH - footerH

  lanes.forEach((lane, laneIdx) => {
    const y0 = topPad + laneIdx * (laneH + laneGap)
    const chartTop = y0 + 18
    const chartBot = y0 + laneH - 5
    const chartH = chartBot - chartTop
    const key = safeId(lane.key, 'series')
    const dec = lane.decimals ?? 1

    let ceiling = Math.max(lane.limit ?? 0, lane.peakValue, 1e-6)
    for (const v of lane.values) {
      if (Number.isFinite(v) && v > ceiling)
        ceiling = v
    }
    // Give 12% visual headroom above ceiling so lines near the limit stay distinct.
    const yMax = ceiling * 1.12
    const yFor = (val: number) => chartBot - clamp((Number.isFinite(val) ? val : 0) / yMax, 0, 1) * chartH

    // Lane plate
    parts.push(
      `<rect class="herd-lane-bg" x="${plotX}" y="${y0}" width="${plotW}" height="${laneH}" rx="5"/>`,
      `<text class="herd-lane-title" x="${plotX + 8}" y="${y0 + 12}">${escapeMarkup(lane.label.toUpperCase())}</text>`,
    )

    const peakText = `${traceStrings.peak} ${formatFixed(lane.peakValue, dec, traceLocale)} ${lane.unit}`
    const limitText = lane.limit != null
      ? `  |  ${lane.limitLabel ?? traceStrings.limit} ${formatFixed(lane.limit, dec, traceLocale)} ${lane.unit}`
      : ''
    parts.push(
      `<text class="herd-lane-stat" x="${plotX + plotW - 8}" y="${y0 + 12}" text-anchor="end">${escapeMarkup(peakText + limitText)}</text>`,
    )

    // Optional floor reference line (e.g. minAltitudeM)
    if (lane.floor != null && lane.floor > 0) {
      const fy = yFor(lane.floor)
      parts.push(`<line class="herd-lane-floor" x1="${plotX + 2}" y1="${fy.toFixed(1)}" x2="${plotX + plotW - 2}" y2="${fy.toFixed(1)}"/>`)
    }

    // Hard envelope limit line
    if (lane.limit != null) {
      const ly = yFor(lane.limit)
      parts.push(`<line class="herd-trace-limit herd-trace-${key}" x1="${plotX + 2}" y1="${ly.toFixed(1)}" x2="${plotX + plotW - 2}" y2="${ly.toFixed(1)}"/>`)
    }

    // Shaded area + crisp polyline
    if (lane.values.length > 0) {
      const count = lane.values.length
      const stepX = count > 1 ? plotW / (count - 1) : 0
      const coords = lane.values.map((v, i) => ({
        x: plotX + i * stepX,
        y: yFor(v),
      }))
      const polyPoints = coords.map(c => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ')
      const areaD = [
        `M ${coords[0]!.x.toFixed(1)} ${chartBot.toFixed(1)}`,
        ...coords.map(c => `L ${c.x.toFixed(1)} ${c.y.toFixed(1)}`),
        `L ${coords[coords.length - 1]!.x.toFixed(1)} ${chartBot.toFixed(1)} Z`,
      ].join(' ')
      parts.push(
        `<path class="herd-lane-area herd-lane-area-${key}" d="${areaD}"/>`,
        `<polyline class="herd-lane-line herd-trace-${key}" points="${polyPoints}"/>`,
      )
    }
  })

  // Event vertical tick markers (ease-offs, human yields, abort)
  for (const ev of options.events ?? []) {
    const ex = plotX + clamp(ev.fraction, 0, 1) * plotW
    const cls = ev.kind === 'abort' ? 'herd-event-marker herd-event-abort' : 'herd-event-marker'
    parts.push(
      `<line class="${cls}" x1="${ex.toFixed(1)}" y1="${plotTopY}" x2="${ex.toFixed(1)}" y2="${plotBotY}">`,
      `<title>${escapeMarkup(ev.label)}</title>`,
      '</line>',
    )
  }

  // Synchronized vertical playhead cursor (moved live by playback scrubber)
  parts.push(
    `<line class="herd-trace-playhead" data-trace-playhead="1" x1="${plotX}" y1="${plotTopY}" x2="${plotX}" y2="${plotBotY}"/>`,
  )

  // Bottom time axis (00:00, midpoint, end)
  const axisY = totalH - 8
  const midSeconds = options.totalSeconds / 2
  parts.push(
    `<text class="herd-lane-axis" x="${plotX}" y="${axisY}">00:00</text>`,
    `<text class="herd-lane-axis" x="${(plotX + plotW / 2).toFixed(1)}" y="${axisY}" text-anchor="middle">${formatAxisClock(midSeconds)}</text>`,
    `<text class="herd-lane-axis" x="${plotX + plotW}" y="${axisY}" text-anchor="end">${formatAxisClock(options.totalSeconds)}</text>`,
    '</svg>',
  )

  return parts.join('')
}
