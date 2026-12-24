/** Strays and breakaways: who has left the mob, and where the aircraft has to be to bring them back. */

import type { Track } from './distress'
import type { Ring, Vec } from './geometry'
import { add, centroid, clamp, clampToField, cross, distance, dot, groups, length, normalise, pointInRing, scale, sub, vec } from './geometry'

export interface GatherPlan {
  strayCenter: Vec
  strayPoints: Vec[]
  mainBody: Vec[]
  mainCenter: Vec
  rejoinTarget: Vec
  /** True when the stray pocket is tucked into a fence corner and needs peel-and-draw. */
  inCorner: boolean
  /** True when chaining a distant pocket through an intermediate pocket in one sweep. */
  lookBackChained: boolean
}

export interface BreakawayPlan {
  /** Predicted position of the breaking animal(s) 3.5 s ahead. */
  predictedPos: Vec
  /** Current position of the lead breakaway animal. */
  animalPos: Vec
  /** Direction the breakaway is escaping along. */
  escapeDir: Vec
  /** Direction back into the main flock. */
  returnDir: Vec
}

/**
 * Detect an early flank breakaway BEFORE it separates 34 m from the flock.
 *
 * Just like a trial Border Collie reading an outer ewe's shoulder, if 1 to 5
 * outer-wing animals accelerate radially outward away from the main body (and
 * NOT toward the destination gate), return a predictive shoulder-intercept plan.
 */
export function findBreakaway(
  tracks: Track[],
  activeMiddle: Vec,
  heading: Vec,
  confirmedImmobileSet: Set<number>,
  destination: Ring | undefined,
  exclusions: Ring[],
  metresPerUnit: number,
  dt: number,
): BreakawayPlan | null {
  if (tracks.length < 8)
    return null

  const toMs = metresPerUnit / dt
  let bestScore = 0
  let best: BreakawayPlan | null = null

  for (let i = 0; i < tracks.length; i++) {
    if (confirmedImmobileSet.has(i))
      continue
    const t = tracks[i]!
    if (destination && pointInRing(t.position, destination))
      continue
    if (exclusions.some(r => pointInRing(t.position, r)))
      continue

    const spdMs = length(t.velocity) * toMs
    if (spdMs < 0.92)
      continue

    const fromCenter = sub(t.position, activeMiddle)
    const distM = length(fromCenter) * metresPerUnit
    if (distM < 18)
      continue

    const radialDir = normalise(fromCenter)
    const velDir = normalise(t.velocity)
    const radialOutMs = dot(velDir, radialDir) * spdMs
    const alongCorridorCos = dot(velDir, heading)

    // Must be peeling laterally or backward OUT of the flock, not striding ahead
    // along the corridor toward the gate.
    if (radialOutMs < 0.68 || alongCorridorCos > 0.55)
      continue

    const score = radialOutMs * 1.4 + Math.min(distM, 60) * 0.04
    if (score > bestScore) {
      bestScore = score
      const lookaheadTicks = clamp(3.5 / dt, 1, 6)
      const predictedPos = clampToField(add(t.position, scale(t.velocity, lookaheadTicks)))
      best = {
        predictedPos,
        animalPos: t.position,
        escapeDir: velDir,
        returnDir: scale(radialDir, -1),
      }
    }
  }

  return best
}

/**
 * Border Collie stray & pocket detector with:
 *  - Single-stray sensitivity (>= 1 healthy detached animal)
 *  - Multi-pocket look-back chaining (scoops two pockets on one flank in a single sweep)
 *  - Fence-corner detection (`inCorner`) for wire-safe peel-and-draw extraction
 *  - Optional cooperative Brace exclusion (`delegatedStrayCenter`)
 */
export function findGatherPlan(
  animals: Vec[],
  confirmedImmobileSet: Set<number>,
  drone: Vec,
  heading: Vec,
  reachUnits: number,
  metresPerUnit: number,
  origin: Ring | undefined,
  destination: Ring | undefined,
  gate: Vec | undefined,
  exclusions: Ring[],
  prevTarget: Vec | null,
  delegatedStrayCenter?: Vec,
  initialGathering = false,
  prevAnchor: Vec | null = null,
): GatherPlan | null {
  const active: Vec[] = []
  for (let i = 0; i < animals.length; i++) {
    if (!confirmedImmobileSet.has(i))
      active.push(animals[i]!)
  }
  if (active.length < 4)
    return null

  const bunches = groups(active, reachUnits)
  if (bunches.length < 2)
    return null

  if (initialGathering && gate) {
    // True Border Collie paddock gather: anchor the merge on the substantial
    // pocket closest to the gate, and keep strong hysteresis on `prevAnchor`
    // so pushing one pocket forward never flips `mainBody` and causes the
    // aircraft to ping-pong back and forth across the paddock.
    const maxLen = bunches.reduce((m, b) => Math.max(m, b.length), 1)
    bunches.sort((a, b) => {
      const aCenter = centroid(a)
      const bCenter = centroid(b)
      const aSticky = prevAnchor && distance(aCenter, prevAnchor) * metresPerUnit < 85 && a.length >= 4 ? 1 : 0
      const bSticky = prevAnchor && distance(bCenter, prevAnchor) * metresPerUnit < 85 && b.length >= 4 ? 1 : 0
      if (aSticky !== bSticky)
        return bSticky - aSticky
      const aSubstantial = a.length >= Math.max(4, maxLen * 0.22) ? 1 : 0
      const bSubstantial = b.length >= Math.max(4, maxLen * 0.22) ? 1 : 0
      if (aSubstantial !== bSubstantial)
        return bSubstantial - aSubstantial
      const distA = distance(aCenter, gate) * metresPerUnit
      const distB = distance(bCenter, gate) * metresPerUnit
      return (distA - a.length * 1.5) - (distB - b.length * 1.5)
    })
  }
  else {
    bunches.sort((a, b) => b.length - a.length)
  }
  const mainBody = bunches[0]!
  const mainCenter = centroid(mainBody)
  const mainOnDestShare = destination
    ? mainBody.filter(p => pointInRing(p, destination)).length / mainBody.length
    : 0

  interface Candidate {
    points: Vec[]
    center: Vec
    edgeGapM: number
    score: number
  }
  const candidates: Candidate[] = []

  for (let i = 1; i < bunches.length; i++) {
    const subGroup = bunches[i]!
    const subCenter = centroid(subGroup)

    // Skip pockets delegated to the cooperative Wingman in Brace mode.
    if (delegatedStrayCenter && distance(subCenter, delegatedStrayCenter) * metresPerUnit < 45)
      continue

    // Never try to fetch an animal sitting inside an exclusion hazard; road_guard handles hazards.
    if (exclusions.some(r => pointInRing(subCenter, r)))
      continue

    // Never push lead animals BACKWARD when they are already ahead on the
    // destination block (or striding ahead toward the gate). During initial
    // paddock gather or when a detached pocket sits far off to the flank on
    // origin (`>= 52 m` laterally), gather it cleanly back into the main body.
    const onDest = destination ? pointInRing(subCenter, destination) : false
    const onOrigin = origin ? pointInRing(subCenter, origin) : false
    const aheadM = dot(sub(subCenter, mainCenter), heading) * metresPerUnit
    const lateralOffM = Math.abs(cross(sub(subCenter, mainCenter), heading)) * metresPerUnit
    if (onDest || (!initialGathering && aheadM > 22 && lateralOffM < 52))
      continue

    // Shortest edge-to-edge gap between this detached pocket and the main body.
    let edgeGapM = Number.POSITIVE_INFINITY
    for (const s of subGroup) {
      for (const m of mainBody)
        edgeGapM = Math.min(edgeGapM, distance(s, m) * metresPerUnit)
    }

    const behindM = -dot(sub(subCenter, mainCenter), heading) * metresPerUnit
    const detached = edgeGapM >= 34
      || (initialGathering && onOrigin && edgeGapM >= 22)
      || (onOrigin && mainOnDestShare >= 0.65 && edgeGapM >= 22)
    if (!detached)
      continue

    // Hysteresis bonus for finishing the pocket we already committed to;
    // otherwise favour pockets behind the mob and closer to the aircraft.
    const stickBonus = prevTarget && distance(subCenter, prevTarget) * metresPerUnit < 45 ? 120 : 0
    const droneDistM = distance(drone, subCenter) * metresPerUnit
    const sizeBonus = Math.min(subGroup.length * 6, 30)
    const score = stickBonus + sizeBonus + Math.max(0, behindM) * 0.4 - droneDistM * 0.35
    candidates.push({ points: subGroup, center: subCenter, edgeGapM, score })
  }

  if (candidates.length === 0)
    return null

  candidates.sort((a, b) => b.score - a.score)
  let chosen = candidates[0]!

  // Multi-pocket look-back sweep: if another candidate sits on the same flank
  // roughly between a further pocket and the main body, start at the furthest
  // pocket and sweep right through the intermediate pocket in one graceful arc!
  const strayOnOrigin = origin ? pointInRing(chosen.center, origin) : false
  let rejoinTarget = (destination && gate && mainOnDestShare >= 0.70 && strayOnOrigin)
    ? gate
    : mainCenter
  let lookBackChained = false

  if (candidates.length >= 2) {
    for (let k = 1; k < candidates.length; k++) {
      const other = candidates[k]!
      const toMainA = sub(rejoinTarget, chosen.center)
      const toMainB = sub(rejoinTarget, other.center)
      const distA = length(toMainA) * metresPerUnit
      const distB = length(toMainB) * metresPerUnit
      const betweenM = distance(chosen.center, other.center) * metresPerUnit
      const maxChainGapM = initialGathering ? 360 : 120
      if (betweenM < maxChainGapM) {
        if (distA > distB + 18 && dot(normalise(sub(other.center, chosen.center)), normalise(toMainA)) > 0.55) {
          rejoinTarget = other.center
          lookBackChained = true
          break
        }
        if (distB > distA + 18 && dot(normalise(sub(chosen.center, other.center)), normalise(toMainB)) > 0.55 && (!prevTarget || distance(other.center, prevTarget) * metresPerUnit < 55)) {
          rejoinTarget = chosen.center
          chosen = other
          lookBackChained = true
          break
        }
      }
    }
  }

  // Fence-corner check: detect if the stray pocket sits within 36 m of two
  // orthogonal boundaries (a paddock corner) so the dog uses peel-and-draw.
  let inCorner = false
  if (origin && origin.length >= 3) {
    const probe = 36 / metresPerUnit
    let outsideDirs = 0
    for (const [dx, dy] of [[probe, 0], [-probe, 0], [0, probe], [0, -probe]] as [number, number][]) {
      if (!pointInRing(vec(chosen.center.x + dx, chosen.center.y + dy), origin))
        outsideDirs++
    }
    inCorner = outsideDirs >= 2
  }

  return {
    strayCenter: chosen.center,
    strayPoints: chosen.points,
    mainBody,
    mainCenter,
    rejoinTarget,
    inCorner,
    lookBackChained,
  }
}
