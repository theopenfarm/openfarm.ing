/**
 * The controller. Given where the mob is, how individuals are behaving, and
 * what the terrain, weather, and obstacles are doing, decide where the
 * aircraft should move, how slowly and quietly it must fly, and when to
 * freeze, back off, yield, gather, or stop.
 *
 * Built around real low-stress stockmanship (Grandin / Bud Williams),
 * multirotor aeroacoustics, and formal standoff barriers:
 *
 *  1. **Staged first contact (`acclimate` -> `probe` -> `drive`)**: arrive
 *     outside the flight zone at height, hold still to gauge baseline reaction,
 *     and discover the mob's actual flight zone gently before driving.
 *  2. **Quiet slow kinematics & visual stealth**: velocity, airspeed,
 *     acceleration, noise-bounded climb/descent caps, and downward-LED/strobe
 *     suppression live inside the controller itself.
 *  3. **Zero-lag startle backoff & calm hysteresis (`freeze_yield` ->
 *     `soft_backoff` -> `hold_settle`)**: freeze pursuit on agitation, back
 *     away immediately on collective startles, ratchet working floors upward
 *     with each ease-off, and hold for the full `settleSeconds` window.
 *  4. **Expert stockmanship maneuvers**:
 *     - Accordion compression guard (eases when rear catches a stalled front)
 *     - Bud Williams pulse-and-release micro-reward during calm walking
 *     - Lead-shoulder flank bending when leaders drift off-corridor
 *     - Gate-balking recovery sweep & leader-follow release pause
 *     - Wide-outrun `road_guard` intercept when stock trend toward a road
 *     - Coherent `gather_subgroup` triage (never harassing immobile/lame stock)
 *     - Quiet pass-by speed & altitude guard around stationary lame animals
 *  5. **Terrain, attractors & obstacle deconfliction**: slope-aware downhill
 *     caution, water-trough drinking grace, anti-solar shadow bias, and
 *     immediate `human_yield` whenever a person, dog, or vehicle enters.
 *  6. **Per-animal Control Barrier Function (CBF) & perimeter orbit**:
 *     inflated by tracker uncertainty sigma, with wider bubbles around
 *     frightened or approaching animals, and no-overflight perimeter arcing.
 */

import type { AcousticState } from './acoustics'
import type { Breach, Envelope } from './envelope'
import type { Ring, Vec } from './geometry'
import type { DogManeuver, PilotCommand, PilotMemory, PilotView } from './pilot-types'
import { livestockPerceivedSplDb, maxQuietClimbRateMs, maxShearSafeAltitudeM, minDownwashSafeAltitudeM, receivedSplDb, thermalContrastSigmaM, windAcousticStandoffBonusM, windAtAltitudeMs } from './acoustics'
import { assessDistress, gateCrowdDensityPerM2 } from './distress'
import { assess } from './envelope'
import { elevationAtM, perceptionDegradationFromWeather } from './environment'
import { add, centroid, clamp, clampToField, cross, distance, distanceToNearestRing, dot, groundShadowPosition, groups, length, normalise, outwardNormalFromRing, pointInRing, ringCentroid, rotate, scale, sub, vec } from './geometry'
import { avoidFencePinning, chooseBestFlankArc, flankWearingBiasRad, steerAround } from './pilot-flank'
import { findBreakaway, findGatherPlan } from './pilot-gather'
import { detectGatePostLeak, hazardInterceptCheck, herdFrontRearKinematics, leadHeadingBalanceBiasRad, maxJuvenileSeparationM, mobRearAngularSpanRad, rearmostActive, tailPercentilePoint, upcomingCorridorBendDeg } from './pilot-kinematics'
import { dogStyleFor } from './pilot-memory'
import { speakerCue } from './pilot-speaker'
import { enforceStandoffBarrier, minObservationAltitudeM, orbitOutsideMob, slantRangeM } from './pilot-standoff'
import { ARRIVE_RADIUS_M, ARRIVED_FULL_SHARE, ARRIVED_MIN_SHARE, BACK_OFF_PER_SEC, CLOSE_IN_PER_SEC, EASE_AT, GATE_BALK_SWEEP_RAD, GIVE_GROUND_AT, MAX_ANCHOR_LAG, MAX_ELEVATION_RAD, MAX_STANDOFF_MULTIPLE, MAX_TAIL_FINISH_SECONDS, MIN_GROUND_FRACTION, PENDULUM_RAD_PER_SEC, REAR_QUARTER_ANGLE_RAD, REAR_WEIGHT, STALLED, TOO_FAST } from './pilot-tuning'
import * as dmath from './detmath'

export function command(view: PilotView, envelope: Envelope, memory: PilotMemory): PilotCommand {
  const dt = Math.max(view.tickSeconds, 1e-3)
  const { tracks, corridor, exclusions, metresPerUnit } = view
  const animals = tracks.map(track => track.position)
  const middle = centroid(animals)

  memory.elapsedSeconds += dt

  // Terrain-slope welfare adjustments:
  // Downhill grades (> 5 deg downhill) tighten safe walk pace and widen
  // standoff to prevent slips/hoof trauma; steep uphill slows target pace.
  const slopeDeg = view.terrainSlopeDeg ?? 0
  const downhillFactor = slopeDeg < -5 ? clamp((-slopeDeg - 5) / 10, 0, 1) : 0
  const uphillFactor = slopeDeg > 5 ? clamp((slopeDeg - 5) / 12, 0, 1) : 0
  const bendDeg = upcomingCorridorBendDeg(corridor, middle)
  const cornerBendFactor = bendDeg > 45 ? clamp((bendDeg - 45) / 110, 0, 0.18) : 0
  const effectiveMaxWalkMs = envelope.maxMobSpeedMs * (1 - 0.25 * downhillFactor - 0.15 * uphillFactor - cornerBendFactor)
  const slopeStandoffBonusM = envelope.minStandoffM * 0.20 * downhillFactor

  // Altitude-sheared wind, dust-safe downwash floor, camera FOV floor, and
  // thermal-crossover uncertainty inflation.
  const effectiveWindMs = view.windMs ? windAtAltitudeMs(view.windMs, view.altitudeM) : undefined
  const shearMaxAltM = maxShearSafeAltitudeM(view.windMs, envelope.maxWindMs, envelope.maxAltitudeM, envelope.minAltitudeM)
  const dustMinAltM = minDownwashSafeAltitudeM(Boolean(view.dryDustyGround))
  const mobSpanM = animals.length > 1
    ? animals.reduce((r, a) => Math.max(r, distance(a, middle) * metresPerUnit), 0) * 2
    : 0
  const fovMinAltM = view.cameraFovDeg != null
    ? minObservationAltitudeM(mobSpanM, Math.max(distance(view.drone, middle) * metresPerUnit, 20), view.cameraFovDeg, shearMaxAltM)
    : 0
  const thermalSigmaM = thermalContrastSigmaM(view.ambientTempC, view.sunElevationRad)
  const weatherPerception = perceptionDegradationFromWeather(view.perceptionWeather)
  const airspaceObstacles = view.airspaceObstacles ?? []

  // 2D terrain ridge clearance: when the drone sits over higher ground than
  // the mob, raise its datum-referenced working floor by the ridge elevation
  // delta so true AGL over hill crests never dips below the envelope floor.
  const terrainRidgeClearanceM = (view.terrainFeatures && view.terrainFeatures.length > 0)
    ? Math.max(
        0,
        elevationAtM(view.drone, metresPerUnit, view.terrainFeatures)
        - elevationAtM(middle, metresPerUnit, view.terrainFeatures),
      )
    : 0

  // 3D vertical airspace obstacle clearance floor: if the aircraft is within
  // lateral approach range of a power line or tall canopy, raise the working
  // altitude floor smoothly above `maxHeightM + 11 m` so it clears safely overhead.
  let obstacleAltFloorM = 0
  for (const obs of airspaceObstacles) {
    const bufferM = (obs.clearanceM ?? 14) + 22
    if (distanceToNearestRing(view.drone, [obs.ring]) * metresPerUnit < bufferM)
      obstacleAltFloorM = Math.max(obstacleAltFloorM, obs.maxHeightM + 11)
  }

  memory.sessionMinStandoffM = Math.max(memory.sessionMinStandoffM, envelope.minStandoffM + slopeStandoffBonusM)
  memory.sessionMinAltitudeM = Math.min(
    shearMaxAltM,
    Math.max(memory.sessionMinAltitudeM, envelope.minAltitudeM + terrainRidgeClearanceM, dustMinAltM, fovMinAltM, obstacleAltFloorM),
  )

  // Track per-animal confirmed immobility: only write off an animal as
  // downed/lame if it stays completely motionless (< 0.14 m/s) for >= 16 s
  // WHILE the aircraft is genuinely inside active working range (< 64 m slant)
  // and NOT merely flying a wide high outrun cast around it.
  const toMs = metresPerUnit / dt
  const mobMovingNow = view.mobSpeedMs >= 0.22 || (memory.phase === 'gather_subgroup' && memory.gatherWasAligned)
  const inOutrunCast = memory.phase === 'gather_subgroup' && !memory.gatherWasAligned
  for (let i = 0; i < tracks.length; i++) {
    const t = tracks[i]!
    if (t.id == null)
      continue
    const spdMs = length(t.velocity) * toMs
    const gM = distance(t.position, view.drone) * metresPerUnit
    const sM = Math.sqrt(gM * gM + view.altitudeM * view.altitudeM)
    if (spdMs >= 0.24) {
      memory.immobileAttemptSeconds.delete(t.id)
      memory.confirmedImmobileIds.delete(t.id)
    }
    else if (!inOutrunCast && spdMs < 0.14 && sM < 64 && mobMovingNow) {
      const nextSec = (memory.immobileAttemptSeconds.get(t.id) ?? 0) + dt
      memory.immobileAttemptSeconds.set(t.id, nextSec)
      if (nextSec >= 16)
        memory.confirmedImmobileIds.add(t.id)
    }
  }

  const confirmedImmobileSet = new Set<number>()
  for (let i = 0; i < tracks.length; i++) {
    const id = tracks[i]!.id
    if (id != null && memory.confirmedImmobileIds.has(id))
      confirmedImmobileSet.add(i)
  }
  const activeAnimals = confirmedImmobileSet.size > 0
    ? animals.filter((_, i) => !confirmedImmobileSet.has(i))
    : animals
  const activeMiddle = activeAnimals.length > 0 ? centroid(activeAnimals) : middle

  // Compute true forward velocity along the corridor (using active herd).
  const mobVelMs = memory.prevCentroid
    ? scale(sub(activeMiddle, memory.prevCentroid), metresPerUnit / dt)
    : vec(0, 0)
  memory.prevCentroid = activeMiddle

  const windBonusM = windAcousticStandoffBonusM(view.drone, activeMiddle, effectiveWindMs)
  const uncertaintySigmaM = (view.uncertaintySigmaM ?? 0) + thermalSigmaM + weatherPerception.uncertaintySigmaM

  // Distress & ethological state assessment.
  const [curWx, curWy] = corridor.points[Math.min(memory.legIndex, corridor.points.length - 1)] ?? [activeMiddle.x, activeMiddle.y]
  const curCorridorDir = normalise(sub(vec(curWx, curWy), activeMiddle))
  const feedAttractors = (view.attractors ?? []).filter(a => a.kind === 'feed').map(a => a.position)
  const distress = assessDistress(tracks, metresPerUnit, dt, {
    maxWalkMs: effectiveMaxWalkMs,
    boltSpeedMs: envelope.boltSpeedMs,
    drone: view.drone,
    altitudeM: view.altitudeM,
    flightZoneM: Math.max(memory.observedFlightZoneM, envelope.minStandoffM * 2.6),
    corridorHeading: (curCorridorDir.x !== 0 || curCorridorDir.y !== 0) ? curCorridorDir : undefined,
    gate: view.gate,
    feedAttractors: feedAttractors.length > 0 ? feedAttractors : undefined,
    persistentStress: memory.persistentStress,
  })

  const { slantM: closestApproachM, nearestIndex } = slantRangeM(tracks, view.drone, view.altitudeM, metresPerUnit)
  const nearestAnimalPos = nearestIndex >= 0 ? tracks[nearestIndex]!.position : activeMiddle

  // Acoustic propagation uses surface wind; rotor airspeed drag uses wind
  // sheared to the aircraft's altitude AGL.
  const currentAcoustic: AcousticState = {
    horizontalVelMs: memory.velocityMs,
    verticalVelMs: memory.verticalVelMs,
    accelMs2: memory.prevAccelMs2,
    windMs: view.windMs,
    speakerSpl1mDb: memory.speakerActiveSeconds > 0 ? 74 : 0,
    surface: view.surface,
  }
  const currentSplDb = receivedSplDb(
    view.drone,
    view.altitudeM,
    nearestAnimalPos,
    metresPerUnit,
    currentAcoustic,
  )
  const perceivedSplDb = view.species
    ? livestockPerceivedSplDb(currentSplDb, view.species, effectiveWindMs ? length(effectiveWindMs) : 0)
    : currentSplDb

  // Check for human, herding dog, vehicle, or bedded fawn/wildlife deconfliction.
  const obstacles = view.obstacles ?? []
  const humanOrDogNearby = obstacles.some(o =>
    (o.kind === 'human' || o.kind === 'dog')
    && (distance(o.position, middle) * metresPerUnit < 115 || distance(o.position, view.drone) * metresPerUnit < 115),
  )
  const vehicleNearby = obstacles.some(o =>
    o.kind === 'vehicle' && distance(o.position, middle) * metresPerUnit < 95,
  )
  // Convert any bedded fawn/wildlife obstacle into a temporary exclusion ring
  // so the mob is smoothly steered around it.
  const wildlifeRings: Ring[] = obstacles
    .filter(o => o.kind === 'fawn' || o.kind === 'wildlife')
    .map((o) => {
      const r = 18 / metresPerUnit
      return [
        [o.position.x - r, o.position.y - r],
        [o.position.x + r, o.position.y - r],
        [o.position.x + r, o.position.y + r],
        [o.position.x - r, o.position.y + r],
      ]
    })
  const activeExclusions = wildlifeRings.length > 0 ? [...exclusions, ...wildlifeRings] : exclusions

  // Advance waypoints (tail-aware at gates).
  const arriveRadius = ARRIVE_RADIUS_M / metresPerUnit
  const last = corridor.points.length - 1
  while (memory.legIndex < last) {
    const [wx, wy] = corridor.points[memory.legIndex]!
    const wp = vec(wx, wy)
    const isGateLeg = view.gate != null && distance(wp, view.gate) * metresPerUnit < 20
    const legHeading = normalise(sub(wp, activeMiddle))

    if (isGateLeg) {
      const tailRef = tailPercentilePoint(animals, activeMiddle, legHeading, confirmedImmobileSet, 0.08)
      const tailNearOrPast = distance(tailRef, wp) <= arriveRadius * 1.15
        || (view.destination != null && pointInRing(tailRef, view.destination))
      if (!tailNearOrPast)
        break
    }
    else if (distance(activeMiddle, wp) > arriveRadius) {
      break
    }

    memory.legIndex++
  }

  const [tx, ty] = corridor.points[Math.min(memory.legIndex, last)] ?? [activeMiddle.x, activeMiddle.y]
  const target = vec(tx, ty)

  const rawHeading = normalise(sub(target, activeMiddle))
  const fallbackHeading = rawHeading.x === 0 && rawHeading.y === 0
    ? (() => {
        const awayFromMob = normalise(sub(activeMiddle, view.drone))
        return awayFromMob.x === 0 && awayFromMob.y === 0 ? vec(0, -1) : awayFromMob
      })()
    : rawHeading
  const corridorProgressMs = dot(mobVelMs, fallbackHeading)

  // Front-vs-rear accordion compression & lead-shoulder lateral drift.
  const { frontVelMs, rearVelMs, frontLateralDriftM } = herdFrontRearKinematics(
    tracks,
    activeMiddle,
    fallbackHeading,
    target,
    metresPerUnit,
    dt,
    confirmedImmobileSet,
  )
  const accordionCompressing = !((memory.initialSpreadM ?? 0) > 175 && memory.phase === 'gather_subgroup')
    && rearVelMs > frontVelMs + 0.34
    && frontVelMs < 0.35

  // Empirical flight-zone discovery.
  if (
    memory.observedFlightZoneM === 0
    && corridorProgressMs >= 0.35
    && distress.ratio <= envelope.maxDistressRatio
    && Number.isFinite(closestApproachM)
  ) {
    memory.observedFlightZoneM = Number(closestApproachM.toFixed(1))
  }

  // Destination arrival & leader-follow release detection (counted on active
  // animals so healthy stragglers are never left behind, while genuinely
  // confirmed immobile/downed animals do not block completion).
  const onDestCount = view.destination
    ? activeAnimals.filter(animal => pointInRing(animal, view.destination!)).length
    : 0
  const activeOnOriginCount = view.origin
    ? activeAnimals.filter(animal => pointInRing(animal, view.origin!)).length
    : 0
  const onDestination = onDestCount / Math.max(activeAnimals.length, 1)

  if (
    !memory.leaderFollowTriggered
    && view.destination
    && onDestCount >= 3
    && onDestination < 0.35
  ) {
    // First few leaders stepped through the gate: briefly hold steady pressure
    // so the rest follow naturally via social attraction.
    memory.leaderFollowTriggered = true
    memory.leaderFollowPauseSeconds = 5
  }
  else if (memory.leaderFollowPauseSeconds > 0) {
    memory.leaderFollowPauseSeconds = Math.max(0, memory.leaderFollowPauseSeconds - dt)
  }

  let arrived = false
  if (view.destination) {
    if (onDestination >= ARRIVED_FULL_SHARE) {
      // A real stockdog does not call off while the tail is still 1 m inside
      // the gate mouth; walk the mob clear of the gatepost throat so a farmer
      // can shut the gate cleanly without stock drifting back out.
      const hasTimeForClearance = view.driveMinutes < envelope.maxDriveMinutes * 0.85
      if (view.gate && hasTimeForClearance && activeAnimals.length > 0) {
        const destCenter = ringCentroid(view.destination)
        const intoBlock = normalise(sub(destCenter, view.gate))
        const desiredMobClearM = clamp(distance(destCenter, view.gate) * metresPerUnit * 0.52, 30, 82)
        const desiredTailClearM = desiredMobClearM * 0.65
        const mobClearM = dot(sub(activeMiddle, view.gate), intoBlock) * metresPerUnit
        let tailClearM = Number.POSITIVE_INFINITY
        for (const a of activeAnimals)
          tailClearM = Math.min(tailClearM, dot(sub(a, view.gate), intoBlock) * metresPerUnit)

        const defensiveClear = memory.defensiveMobDetected && tailClearM >= 30
        if ((mobClearM >= desiredMobClearM && tailClearM >= desiredTailClearM) || defensiveClear) {
          arrived = true
        }
        else {
          memory.tailFinishSeconds += dt
          const clearCapSec = memory.defensiveMobDetected ? 12 : 60
          if (memory.tailFinishSeconds >= clearCapSec)
            arrived = true
        }
      }
      else {
        arrived = true
      }
    }
    else if (onDestination >= ARRIVED_MIN_SHARE) {
      memory.tailFinishSeconds += dt
      const timeAlmostUp = view.driveMinutes >= envelope.maxDriveMinutes - 0.15
      const allOffOriginAndAlmostDone = activeOnOriginCount === 0
        && onDestination >= 0.99
        && memory.tailFinishSeconds >= 24
        && corridorProgressMs < 0.12
      if (memory.tailFinishSeconds >= MAX_TAIL_FINISH_SECONDS || timeAlmostUp || allOffOriginAndAlmostDone)
        arrived = true
    }
    else {
      memory.tailFinishSeconds = 0
    }
  }
  else {
    arrived = memory.legIndex >= last && distance(activeMiddle, target) <= arriveRadius
  }

  // Water-trough drinking grace (up to 18 s if herd stops calmly at water).
  const atWater = (view.attractors ?? []).some(a =>
    a.kind === 'water' && distance(a.position, middle) * metresPerUnit < 28,
  )
  const drinkingGrace = atWater && view.mobSpeedMs < 0.35 && memory.waterPauseSeconds < 18
  if (drinkingGrace)
    memory.waterPauseSeconds += dt

  // Perception-dropout ratio.
  const missingHeadRatio = view.expectedHead && view.expectedHead > 0
    ? clamp(1 - tracks.length / view.expectedHead, 0, 1)
    : 0

  // Compute early breakaway intercept BEFORE computing agitation so 1 to 3
  // stubborn animals trotting away from a distant drone (> 1.45x standoff)
  // toward flank grass are calmly headed off rather than triggering a false
  // drone-panic backoff loop that lets them split unchecked.
  const earlyBreakaway = !view.braceHold
    ? findBreakaway(tracks, activeMiddle, fallbackHeading, confirmedImmobileSet, view.destination, activeExclusions, metresPerUnit, dt)
    : null
  const isBreakawayOnlyNotDronePanic = earlyBreakaway != null
    && distress.ratio <= envelope.maxDistressRatio
    && closestApproachM >= envelope.minStandoffM * 1.34
    && view.mobSpeedMs < effectiveMaxWalkMs * 0.56
    && distress.startleRatio < 0.14
    && distress.approachingDroneIndices.length === 0
    && currentSplDb < envelope.maxReceivedSplDb - 1.5

  // Agitation score.
  // During calm stray-pocket gathers (initial paddock gather or fetching a
  // detached pocket back to company), a few strays voluntarily trotting to
  // rejoin the herd raises p90SpeedMs without distress or bolting; soften the
  // p90 trigger slightly while keeping hard bolting and distress guards intact.
  const postGatherRejoinGrace = memory.gatherCompletedAtSec != null
    && (memory.elapsedSeconds - memory.gatherCompletedAtSec) <= 45
  const calmPostGatherStrayTrot = postGatherRejoinGrace
    && distress.bolting <= 3
    && distress.ratio === 0
    && distress.startleRatio < 0.10
    && distress.peak < 0.60
    && view.mobSpeedMs < effectiveMaxWalkMs * 0.64
    && currentSplDb < envelope.maxReceivedSplDb - 4
  const calmStrayRejoin = (memory.phase === 'gather_subgroup' || memory.initialGatherComplete === false || postGatherRejoinGrace)
    && distress.bolting === 0
    && distress.ratio <= envelope.maxDistressRatio * 0.5
    && view.mobSpeedMs < effectiveMaxWalkMs * 0.65
    && distress.peak < 0.72
  const calmRearCatchup = distress.bolting === 0
    && distress.ratio === 0
    && distress.startleRatio < 0.10
    && distress.peak < 0.58
    && view.mobSpeedMs < effectiveMaxWalkMs * 0.56
    && closestApproachM >= envelope.minStandoffM * 1.35
  const p90WalkFactor = calmPostGatherStrayTrot ? 2.35 : calmStrayRejoin ? 1.85 : calmRearCatchup ? 1.55 : 1.35
  const calmFarMob = closestApproachM > envelope.minStandoffM * 1.5 && view.mobSpeedMs < effectiveMaxWalkMs * 0.5
  const distressEaseRatio = envelope.maxDistressRatio * (calmFarMob ? 0.88 : TOO_FAST)
  const crushShare = tracks.length > 0 ? distress.crushCount / tracks.length : 0
  const fenceBounceDuringGather = memory.phase === 'gather_subgroup'
    && closestApproachM >= envelope.minStandoffM * 1.42
    && distress.ratio === 0
    && distress.peak < 0.62
  const agitation = Math.max(
    distress.ratio / Math.max(distressEaseRatio, 1e-6) * EASE_AT,
    view.mobSpeedMs / Math.max(effectiveMaxWalkMs, 1e-6) * EASE_AT / TOO_FAST,
    distress.p90SpeedMs / Math.max(effectiveMaxWalkMs * p90WalkFactor, 1e-6) * EASE_AT / TOO_FAST,
    !isBreakawayOnlyNotDronePanic && distress.peak >= 0.75 ? EASE_AT * 1.15 : 0,
    distress.startleRatio >= 0.16 ? EASE_AT * 1.55 : 0,
    distress.millingIndex >= 0.68 && corridorProgressMs < 0.25 && (distress.peak >= 0.22 || distress.ratio > 0 || distress.crushCount > 0) ? EASE_AT * 1.15 : 0,
    distress.crushCount >= 4 && crushShare >= 0.08 ? EASE_AT * 1.4 : 0,
    distress.juvenileSeparated ? EASE_AT * 1.5 : 0,
    (!fenceBounceDuringGather && distress.approachingDroneIndices.length > 0) ? EASE_AT * 1.35 : 0,
    distress.frozenIndices.length >= Math.max(2, Math.ceil(tracks.length * 0.12)) ? EASE_AT * 1.1 : 0,
    (memory.breaches.split ?? 0) > 2 ? EASE_AT * 1.25 : 0,
    (envelope.maxReceivedSplDb >= 50 ? Math.max(currentSplDb, perceivedSplDb - 2.0) : currentSplDb) > envelope.maxReceivedSplDb - 1.2 ? EASE_AT * 1.2 : 0,
  )

  const easing = agitation > EASE_AT
  const isMobDistressEase = easing && !(
    distress.approachingDroneIndices.length > 0
    && distress.ratio <= envelope.maxDistressRatio * TOO_FAST
    && view.mobSpeedMs <= effectiveMaxWalkMs * TOO_FAST
    && distress.peak < 0.78
    && distress.startleRatio < 0.16
  )

  if (easing) {
    if (isMobDistressEase && !memory.inEaseEpisode) {
      memory.inEaseEpisode = true
      memory.easeOffs++
      memory.sessionMinStandoffM = Math.min(
        envelope.minStandoffM * 1.45,
        memory.sessionMinStandoffM + envelope.minStandoffM * 0.04,
      )
      // On genuine individual distress (spooked flighty animals), step the
      // working altitude floor up decisively so the aircraft climbs clear,
      // while capping the persistent floor so a calm stalled herd can still be
      // gently re-contacted once settled.
      const isMidGateLocalizedSqueeze = memory.phase === 'gate_pace'
        && distress.ratio <= envelope.maxDistressRatio
        && distress.startleRatio < 0.15
      const altBump = isMidGateLocalizedSqueeze
        ? 10.0
        : (distress.peak >= 0.72 || distress.ratio > envelope.maxDistressRatio * 0.5 ? 28.0 : 9.0)
      const workingAltFloorCap = Math.min(shearMaxAltM * 0.75, Math.max(envelope.minAltitudeM + 30, 56))
      memory.sessionMinAltitudeM = Math.min(
        workingAltFloorCap,
        memory.sessionMinAltitudeM + altBump,
      )
      if (view.driveMinutes < 1.2 && distress.ratio >= 0.05 && closestApproachM >= envelope.minStandoffM * 1.85) {
        memory.flightyMobDetected = true
        memory.sessionMinAltitudeM = Math.max(memory.sessionMinAltitudeM, Math.min(shearMaxAltM * 0.78, Math.max(envelope.minAltitudeM + 34, 54)))
      }
    }
    memory.agitatedTicks += dt
    if (isMobDistressEase)
      memory.totalAgitatedSeconds += dt
    memory.calmStreakSeconds = 0
    memory.idealWalkSeconds = 0
  }
  else {
    memory.agitatedTicks = Math.max(0, memory.agitatedTicks - dt)
    const trulyCalm = agitation <= EASE_AT * 0.85
      && distress.ratio <= envelope.maxDistressRatio * 0.5
      && distress.peak < 0.62
      && distress.approachingDroneIndices.length === 0
      && distress.startleRatio < 0.10
      && closestApproachM >= envelope.minStandoffM
    if (trulyCalm)
      memory.calmStreakSeconds += dt
    else
      memory.calmStreakSeconds = Math.max(0, memory.calmStreakSeconds - dt * 0.5)

    if (memory.calmStreakSeconds >= 6)
      memory.inEaseEpisode = false

    // After sustained calm (`>= 18 s`) with sluggish mob pace (`< 0.34 m/s`),
    // gently relax a previously ratcheted working-altitude floor back toward
    // the envelope's normal working floor so an early transient climb does not
    // starve pressure for the rest of the move. If a large mob already revealed
    // flighty individuals, keep an elevated protective floor (`minAlt + 20 m`)
    // so we never dive back into their flight zone mid-drive.
    const relaxFloorM = memory.flightyMobDetected
      ? Math.max(envelope.minAltitudeM + 34, 54)
      : memory.defensiveMobDetected
        ? Math.max(envelope.minAltitudeM + 26, 46)
        : envelope.minAltitudeM
    if (
      memory.calmStreakSeconds >= 18
      && view.mobSpeedMs < 0.34
      && memory.sessionMinAltitudeM > relaxFloorM
    ) {
      memory.sessionMinAltitudeM = Math.max(
        relaxFloorM,
        memory.sessionMinAltitudeM - 0.55 * dt,
      )
    }
    if (
      (memory.initialSpreadM ?? 0) > 220
      && animals.length <= 60
      && memory.initialGatherComplete === true
      && view.driveMinutes >= 8
      && memory.calmStreakSeconds >= 10
      && distress.peak < 0.25
      && !memory.flightyMobDetected
      && memory.standoffMultiple > 1.25
    ) {
      memory.standoffMultiple = Math.max(1.25, memory.standoffMultiple - 0.04 * dt)
    }
  }

  // Evaluate hard welfare envelope limits.
  const agitatedFraction = memory.elapsedSeconds > 0
    ? memory.totalAgitatedSeconds / memory.elapsedSeconds
    : 0

  // Closed-gate verification: never drive stock into a latched or blocked gate.
  let gateClosedBreach: Breach | null = null
  if (view.gateStatus === 'closed') {
    gateClosedBreach = {
      kind: 'gate_closed',
      reason: 'The gate between blocks is closed; stopping immediately before applying pressure.',
    }
  }
  else if (view.gateStatus === 'unverified' && view.gate && onDestCount === 0) {
    const frontNearGate = animals.some(a => distance(a, view.gate!) * metresPerUnit < 14)
    if (frontNearGate && corridorProgressMs < 0.08)
      memory.suspectedClosedGateSeconds += dt
    else
      memory.suspectedClosedGateSeconds = Math.max(0, memory.suspectedClosedGateSeconds - dt)

    if (memory.suspectedClosedGateSeconds >= 45) {
      gateClosedBreach = {
        kind: 'gate_closed',
        reason: 'Lead animals stood against an unverified gate for 45 seconds without crossing; stopping for a gate check.',
      }
    }
  }

  // Initial paddock-gather latch: if the mob starts already gathered (`>= 75%`
  // in one main body AND compact `<= 115 m` radius, not strung out 350 m along
  // a fence), split protection is armed immediately from tick 0. If it starts
  // naturally dispersed or ribboned across the origin grazing block, stay in
  // initial gather until `>= 88%` are merged and compact.
  const splitReachUnits = (envelope.minStandoffM * 2.4) / metresPerUnit
  const activeBunches = groups(activeAnimals, splitReachUnits)
  const largestActiveBunch = activeBunches.reduce((best, b) => Math.max(best, b.length), 0)
  const activeTogether = activeAnimals.length === 0 ? 1 : largestActiveBunch / activeAnimals.length
  const activeSpreadM = activeAnimals.reduce((r, a) => Math.max(r, distance(a, activeMiddle) * metresPerUnit), 0)
  const compactRadiusM = Math.max(72, 26 + Math.sqrt(Math.max(activeAnimals.length, 1)) * 6.5)
  const wideInitial = (memory.initialSpreadM ?? 0) > 175
  if (memory.initialGatherComplete === undefined) {
    memory.initialSpreadM = activeSpreadM
    memory.initialGatherComplete = activeTogether >= 0.75 && activeSpreadM <= compactRadiusM
  }
  else if (
    !memory.initialGatherComplete
    && !easing
    && (
      (activeTogether >= 0.92 && activeSpreadM <= compactRadiusM)
      || (wideInitial && activeTogether >= 0.999 && activeSpreadM <= Math.max(compactRadiusM, 98))
    )
  ) {
    memory.initialGatherComplete = true
    memory.gatherCompletedAtSec = memory.elapsedSeconds
    // Post-gather transition cushion: after winding close to push 3 to 5 strays,
    // step back gently off the 1.0 floor before driving the reunited herd so it
    // transitions calmly without stalling or surging.
    memory.standoffMultiple = wideInitial
      ? clamp(memory.standoffMultiple, 1.12, 1.28)
      : Math.max(memory.standoffMultiple, activeSpreadM <= 180 ? 1.44 : 1.26)
    memory.gatherAnchorCenter = null
  }
  const widePaddockGather = (memory.initialSpreadM ?? 0) > 175

  const suppressSplitDuringInitialGather = !memory.initialGatherComplete
    || memory.phase === 'gather_subgroup'
    || (memory.gatherTargetCenter != null && (memory.phase === 'soft_backoff' || memory.phase === 'hold_settle' || memory.phase === 'freeze_yield'))

  const envelopeAbort = assess(
    {
      closestApproachM,
      distressRatio: distress.ratio,
      mobSpeedMs: view.mobSpeedMs,
      p90SpeedMs: distress.p90SpeedMs,
      driveMinutes: view.driveMinutes,
      animals,
      exclusions,
      metresPerUnit,
      tickSeconds: dt,
      receivedSplDb: currentSplDb,
      easeOffs: memory.easeOffs,
      agitatedFraction,
      crushCount: distress.crushCount,
      juvenileSeparated: distress.juvenileSeparated,
      missingHeadRatio,
      suppressSplitDuringInitialGather,
      precomputedSplitBunches: confirmedImmobileSet.size === 0 ? activeBunches : undefined,
    },
    envelope,
    memory.breaches,
  )
  const batteryRthBreach: Breach | null = (
    view.batteryPct != null
    && view.rthReservePct != null
    && view.batteryPct <= view.rthReservePct
  )
    ? {
        kind: 'battery_rth',
        reason: `Battery reached ${view.batteryPct.toFixed(0)}% (wind-adjusted RTH reserve ${view.rthReservePct.toFixed(0)}%); climbing clear for safe return to home.`,
      }
    : null
  const abort = gateClosedBreach ?? batteryRthBreach ?? envelopeAbort

  // Wind component toward the nearest animal for noise-bounded climb.
  const toNearestDir = normalise(sub(nearestAnimalPos, view.drone))
  const windTowardAnimalMs = view.windMs ? dot(view.windMs, toNearestDir) : 0
  const urgentYieldClimb = (
    memory.phase === 'freeze_yield'
    || memory.phase === 'soft_backoff'
    || (memory.phase === 'hold_settle' && view.altitudeM < memory.sessionMinAltitudeM - 1)
  )
  const defensiveApproach = distress.approachingDroneIndices.length > 0
  if (defensiveApproach && memory.phase !== 'gather_subgroup') {
    memory.defensiveMobDetected = true
    // Learn the protective animal's personal challenge boundary (~56 m slant) on
    // first warning: hold an elevated working floor + wider standoff so she
    // stays calm with the herd instead of repeatedly stepping out to challenge.
    memory.sessionMinAltitudeM = Math.max(memory.sessionMinAltitudeM, Math.min(shearMaxAltM * 0.72, Math.max(envelope.minAltitudeM + 26, 46)))
    memory.sessionMinStandoffM = Math.max(memory.sessionMinStandoffM, envelope.minStandoffM * 1.44)
  }
  const safeDefensiveMargin = defensiveApproach && closestApproachM > envelope.minStandoffM + 14
  const quietTargetSplDb = envelope.maxReceivedSplDb - (
    defensiveApproach
      ? (safeDefensiveMargin ? 8.2 : 1.0)
      : urgentYieldClimb
        ? (closestApproachM > envelope.minStandoffM + 14 ? 7.8 : 4.2)
        : (envelope.maxReceivedSplDb >= 50 ? 7.8 : 6.5)
  )
  const nearImmobilePreview = [...confirmedImmobileSet].some(
    idx => distance(tracks[idx]!.position, view.drone) * metresPerUnit < envelope.minStandoffM * 2.2,
  )
  const wideRearReposition = widePaddockGather
    && memory.initialGatherComplete === true
    && (memory.phase === 'probe' || memory.phase === 'drive')
    && dot(normalise(sub(activeMiddle, view.drone)), fallbackHeading) < 0.35
  const wideOutrunClimb = widePaddockGather
    && ((memory.phase === 'gather_subgroup' && !memory.gatherWasAligned) || wideRearReposition)
    && closestApproachM >= 40
    && currentSplDb < envelope.maxReceivedSplDb - 8.2
  const climbCeilingMs = defensiveApproach
    ? (safeDefensiveMargin ? Math.min(envelope.maxClimbRateMs, 0.55) : envelope.maxClimbRateMs)
    : memory.phase === 'hold_settle'
      ? Math.min(envelope.maxClimbRateMs, 0.34)
      : urgentYieldClimb
        ? (closestApproachM > envelope.minStandoffM + 14 ? Math.min(envelope.maxClimbRateMs, 0.52) : Math.min(envelope.maxClimbRateMs, 0.85))
        : wideOutrunClimb
          ? Math.min(envelope.maxClimbRateMs, 0.34)
          : nearImmobilePreview
            ? Math.min(envelope.maxClimbRateMs, 0.22)
            : memory.phase === 'gate_pace'
              ? Math.min(envelope.maxClimbRateMs, envelope.maxReceivedSplDb <= 47 ? 0.05 : 0.24)
              : (memory.phase === 'gather_subgroup' && closestApproachM < 48)
                  ? Math.min(envelope.maxClimbRateMs, 0.24)
                  : envelope.maxReceivedSplDb < 50
                    ? Math.min(envelope.maxClimbRateMs, (windTowardAnimalMs > 1.5 ? 0.05 : 0.22))
                    : Math.min(envelope.maxClimbRateMs, 0.44)
  const quietClimbCap = maxQuietClimbRateMs(
    closestApproachM,
    memory.velocityMs,
    envelope.maxAccelMs2 * (safeDefensiveMargin ? 0.22 : 0.5),
    quietTargetSplDb,
    climbCeilingMs,
    windTowardAnimalMs,
    undefined,
    envelope.maxReceivedSplDb < 50
      ? ((memory.phase === 'gate_pace' || windTowardAnimalMs > 1.5) && envelope.maxReceivedSplDb <= 47 ? 0.04 : 0.10)
      : (defensiveApproach || urgentYieldClimb || (!nearImmobilePreview && memory.phase !== 'gate_pace' && !(memory.phase === 'gather_subgroup' && closestApproachM < 48))) ? 0.35 : 0.14,
    effectiveWindMs,
  )

  // Check wide-outrun road-intercept need, gate-balking, and gatherable subgroups.
  const hazardRisk = hazardInterceptCheck(tracks, exclusions, metresPerUnit, dt)
  const needsRoadGuard = hazardRisk.minTimeS < 14 && hazardRisk.animalPos != null && hazardRisk.hazardRing != null

  const nearGate = view.gate != null && distance(activeMiddle, view.gate) * metresPerUnit < 80
  const atGateMouth = view.gate != null && distance(activeMiddle, view.gate) * metresPerUnit < 48
  if (atGateMouth && !easing && corridorProgressMs < 0.14 && view.mobSpeedMs < 0.35)
    memory.gateBalkSeconds += dt
  else
    memory.gateBalkSeconds = Math.max(0, memory.gateBalkSeconds - dt * 2)

  // Border Collie stray & pocket detection (active throughout the move,
  // including near gates and hazard paddocks, with look-back sweep and corner peel).
  const dogStyle = dogStyleFor(view.species, envelope)
  const gatherReachM = Math.max(36, Math.min(envelope.minStandoffM * 1.45, 52))
  const gatherPlan = !easing
    ? findGatherPlan(
        animals,
        confirmedImmobileSet,
        view.drone,
        fallbackHeading,
        gatherReachM / metresPerUnit,
        metresPerUnit,
        view.origin,
        view.destination,
        view.gate,
        activeExclusions,
        memory.gatherTargetCenter,
        view.delegatedStrayCenter,
        !memory.initialGatherComplete,
        memory.gatherAnchorCenter ?? null,
      )
    : null
  if (gatherPlan) {
    memory.gatherTargetCenter = gatherPlan.strayCenter
    if (!memory.initialGatherComplete)
      memory.gatherAnchorCenter = gatherPlan.mainCenter
  }
  else if (!easing) {
    memory.gatherTargetCenter = null
    if (memory.initialGatherComplete)
      memory.gatherAnchorCenter = null
  }

  // Proactive breakaway detection: reuse early check when not easing or gathering.
  const breakawayPlan = (!easing && !gatherPlan && !view.braceHold) ? earlyBreakaway : null

  // Proactive maternal wait-and-call pacing: if juveniles stretch > 14 m behind
  // their nearest adult while moving, insert a calm 3 s regrouping pause BEFORE
  // the 28 m pair_split alarm can ever trigger.
  if (memory.maternalPauseSeconds > 0)
    memory.maternalPauseSeconds = Math.max(0, memory.maternalPauseSeconds - dt)
  if (memory.maternalCooldownSeconds > 0)
    memory.maternalCooldownSeconds = Math.max(0, memory.maternalCooldownSeconds - dt)
  const juvGapM = maxJuvenileSeparationM(tracks, metresPerUnit)
  if (juvGapM > 14 && view.mobSpeedMs > 0.35 && memory.maternalPauseSeconds <= 0 && memory.maternalCooldownSeconds <= 0 && !easing) {
    memory.maternalPauseSeconds = 3.0
    memory.maternalCooldownSeconds = 18
  }

  // Decay lie-down compliance pause & cooldown timers.
  if (memory.lieDownPauseSeconds > 0)
    memory.lieDownPauseSeconds = Math.max(0, memory.lieDownPauseSeconds - dt)
  if (memory.lieDownCooldownSeconds > 0)
    memory.lieDownCooldownSeconds = Math.max(0, memory.lieDownCooldownSeconds - dt)

  // Zero-lag backoff on collective startle (startleRatio >= 0.20).
  const needsActiveRetreat = (
    closestApproachM < envelope.minStandoffM + 2
    || distress.approachingDroneIndices.length > 0
    || distress.startleRatio >= 0.20
    || agitation > EASE_AT * GIVE_GROUND_AT
    || memory.agitatedTicks > 2
    || memory.altitudeM >= envelope.maxAltitudeM * 0.75
  )

  // Behavioral state transitions.
  if (abort) {
    memory.phase = 'abort'
  }
  else if (arrived) {
    memory.phase = 'arrived'
  }
  else if (humanOrDogNearby || vehicleNearby) {
    memory.phase = 'human_yield'
  }
  else if (missingHeadRatio > 0.2) {
    memory.phase = 'perception_hold'
  }
  else if (needsRoadGuard) {
    memory.phase = 'road_guard'
  }
  else if (easing) {
    memory.acclimateElapsedSeconds = envelope.acclimateSeconds
    memory.phase = needsActiveRetreat ? 'soft_backoff' : 'freeze_yield'
  }
  else if (memory.acclimateElapsedSeconds < envelope.acclimateSeconds) {
    memory.phase = 'acclimate'
    memory.acclimateElapsedSeconds += dt
  }
  else if (
    (memory.phase === 'freeze_yield' || memory.phase === 'soft_backoff' || memory.phase === 'hold_settle')
    && memory.calmStreakSeconds < envelope.settleSeconds
  ) {
    memory.phase = 'hold_settle'
  }
  else if (gatherPlan) {
    memory.phase = 'gather_subgroup'
  }
  else if (breakawayPlan) {
    memory.phase = 'head_breakaway'
  }
  else if (memory.gateBalkSeconds >= 18) {
    memory.phase = 'gate_balk_sweep'
  }
  else if (nearGate) {
    memory.phase = 'gate_pace'
  }
  else if (corridorProgressMs < effectiveMaxWalkMs * STALLED && memory.standoffMultiple > 1.25) {
    memory.phase = 'probe'
  }
  else {
    memory.phase = 'drive'
  }

  // Passing a confirmed stationary/immobile animal left behind? Enforce a wide,
  // quiet sanctuary pass-by so the aircraft never crowds a lame/birthing animal.
  const nearImmobile = [...confirmedImmobileSet].some(
    idx => distance(tracks[idx]!.position, view.drone) * metresPerUnit < envelope.minStandoffM * 2.2,
  )

  // Altitude and standoff control by phase.
  let desiredAltitudeM = memory.altitudeM
  const fullySettled = memory.calmStreakSeconds >= envelope.settleSeconds
    && memory.agitatedTicks === 0
    && (memory.breaches.speed ?? 0) === 0
    && distress.peak < 0.45

  // Reversible altitude relaxation: if the mob has been completely calm AND
  // stalled because a prior ease-off ratcheted the altitude floor above
  // flight-zone reach, quietly step the floor down at a gentle descent rate.
  // When working upwind of the mob, hold an extra wind-acoustic altitude margin
  // so downwind sound refraction stays well below the quiet ceiling without
  // losing flight-zone contact.
  const quietFloorBonusM = (widePaddockGather && envelope.maxReceivedSplDb >= 50) ? 8 : 0
  const quietBaseAltM = Math.min(shearMaxAltM, envelope.minAltitudeM + quietFloorBonusM)
  const rawWindBonusM = windTowardAnimalMs > 1.5
    ? clamp((windTowardAnimalMs - 1.5) * 3.0, 0, 15)
    : 0
  const windAcousticHeadroomDb = envelope.maxReceivedSplDb - currentSplDb
  const windBonusScale = (windAcousticHeadroomDb >= 2.0 && view.mobSpeedMs < effectiveMaxWalkMs * 0.45 && distress.peak < 0.55)
    ? clamp(1 - (windAcousticHeadroomDb - 1.5) * 0.28, 0.2, 1)
    : 1
  const windQuietAltM = rawWindBonusM > 0
    ? Math.min(shearMaxAltM - 0.5, Math.max(quietBaseAltM, envelope.minAltitudeM + rawWindBonusM * windBonusScale))
    : quietBaseAltM
  const minHardwareAltM = Math.max(envelope.minAltitudeM, dustMinAltM, fovMinAltM, obstacleAltFloorM, windQuietAltM)
  const flightyStallBonusM = (memory.stalledCalmSeconds >= 28 && distress.peak < 0.18 && windAcousticHeadroomDb >= 3.5)
    ? 14
    : 34
  const stalledRelaxFloorM = memory.flightyMobDetected
    ? Math.max(minHardwareAltM, envelope.minAltitudeM + flightyStallBonusM)
    : memory.defensiveMobDetected
      ? Math.max(minHardwareAltM, envelope.minAltitudeM + 26)
      : minHardwareAltM
  if (fullySettled && view.mobSpeedMs < 0.25 && corridorProgressMs < 0.12 && currentSplDb < envelope.maxReceivedSplDb - 3) {
    memory.stalledCalmSeconds += dt
    if (memory.stalledCalmSeconds >= 10 && memory.sessionMinAltitudeM > stalledRelaxFloorM) {
      memory.sessionMinAltitudeM = Math.max(
        stalledRelaxFloorM,
        memory.sessionMinAltitudeM - envelope.maxDescentRateMs * 0.75 * dt,
      )
    }
  }
  else {
    memory.stalledCalmSeconds = 0
  }

  // Border Collie outrun vs. lift alignment check when gathering strays.
  // Use hysteresis (`0.12` once aligned vs `0.42` to enter) and allow wide
  // corner-peel shoulders (`inCorner`) so the drone never thrashes between
  // `outrun_cast` and `peel_corner` when peeling stock out of a 90 deg corner.
  const gatherFetchDir = gatherPlan
    ? normalise(sub(gatherPlan.rejoinTarget, gatherPlan.strayCenter))
    : fallbackHeading
  const droneToStrayDir = gatherPlan
    ? normalise(sub(gatherPlan.strayCenter, view.drone))
    : fallbackHeading
  const alignDot = gatherPlan ? dot(droneToStrayDir, gatherFetchDir) : -1
  const alignEnterThreshold = gatherPlan?.inCorner ? 0.22 : 0.42
  const alignHoldThreshold = gatherPlan?.inCorner ? -0.15 : 0.15
  const gatherAligned = gatherPlan
    ? alignDot >= (memory.gatherWasAligned ? alignHoldThreshold : alignEnterThreshold)
    : false
  // Classic ISDS "Lift Pause": when the aircraft first reaches the top of its
  // wide outrun behind a stray pocket, pause silently for 2.5 to 3.5 s so the
  // strays lift their heads calmly and gather before walking up.
  if (memory.phase === 'gather_subgroup' && gatherAligned && !memory.gatherWasAligned)
    memory.liftPauseSeconds = dogStyle.liftPauseSec
  else if (memory.phase !== 'gather_subgroup' || !gatherAligned)
    memory.liftPauseSeconds = 0
  else if (memory.liftPauseSeconds > 0)
    memory.liftPauseSeconds = Math.max(0, memory.liftPauseSeconds - dt)
  memory.gatherWasAligned = gatherAligned

  // Proactive early-acclimation flightiness detection: if a mob already shows
  // flighty alarm (`peak >= 0.49`) from `>= 1.85x` standoff during the opening
  // 20 seconds (even while hovering quietly in `acclimate`), immediately lift
  // the working altitude floor and widen standoff BEFORE starting the drive.
  if (
    !memory.flightyMobDetected
    && !easing
    && !isBreakawayOnlyNotDronePanic
    && tracks.length >= 25
    && tracks.length < 80
    && view.driveMinutes < 0.35
    && distress.peak >= 0.49
    && closestApproachM >= envelope.minStandoffM * 1.85
    && memory.phase !== 'gather_subgroup'
    && memory.phase !== 'gate_pace'
  ) {
    memory.flightyMobDetected = true
    const flightyReliefAltM = Math.min(shearMaxAltM * 0.78, Math.max(envelope.minAltitudeM + 38, 58))
    memory.sessionMinAltitudeM = Math.max(memory.sessionMinAltitudeM, flightyReliefAltM)
    memory.sessionMinStandoffM = Math.max(memory.sessionMinStandoffM, envelope.minStandoffM * 1.32)
    memory.standoffMultiple = Math.max(memory.standoffMultiple, 1.85)
  }

  if (memory.phase === 'abort' || memory.phase === 'perception_hold' || memory.phase === 'human_yield') {
    desiredAltitudeM = Math.min(shearMaxAltM, view.altitudeM + quietClimbCap * dt)
  }
  else if (memory.phase === 'road_guard') {
    desiredAltitudeM = Math.min(shearMaxAltM, Math.max(view.altitudeM, envelope.minAltitudeM + 20))
  }
  else if (memory.phase === 'freeze_yield' || memory.phase === 'soft_backoff') {
    desiredAltitudeM = Math.min(shearMaxAltM, view.altitudeM + quietClimbCap * dt)
    if (memory.phase === 'soft_backoff') {
      const step = (closestApproachM < envelope.minStandoffM || distress.startleRatio >= 0.20)
        ? BACK_OFF_PER_SEC * 2.2 * dt
        : BACK_OFF_PER_SEC * dt
      memory.standoffMultiple = Math.min(MAX_STANDOFF_MULTIPLE, memory.standoffMultiple + step)
    }
  }
  else if (memory.phase === 'acclimate' || memory.phase === 'hold_settle' || memory.phase === 'arrived') {
    desiredAltitudeM = Math.min(shearMaxAltM, Math.max(memory.sessionMinAltitudeM, view.altitudeM))
  }
  else {
    // Proactive silent lift for a flighty individual (`peak >= 0.49`) in a large
    // open-pasture herd (`>= 80` head) before mob-wide agitation ever occurs:
    // climb smoothly above the flighty visual-intrusion threshold (~82 m slant)
    // and hold that floor so we never dive back into their flight zone mid-drive.
    // Not at the gate: a peak there is the squeeze of the gate mouth on the
    // animals in it, whether pacing them through or sweeping a balk, and
    // lifting away for good would leave the mob standing in the gateway.
    if (
      distress.peak >= 0.49
      && tracks.length >= 80
      && !isBreakawayOnlyNotDronePanic
      && memory.phase !== 'gather_subgroup'
      && memory.phase !== 'gate_pace'
      && memory.phase !== 'gate_balk_sweep'
    ) {
      memory.flightyMobDetected = true
      const flightyReliefAltM = Math.min(shearMaxAltM * 0.78, Math.max(envelope.minAltitudeM + 38, 58))
      memory.sessionMinAltitudeM = Math.max(memory.sessionMinAltitudeM, flightyReliefAltM)
      memory.sessionMinStandoffM = Math.max(memory.sessionMinStandoffM, envelope.minStandoffM * 1.24)
    }

    // Calm gate-funnel altitude relief: never work down at 20 m right on top of
    // a gate mouth once the leaders have crossed into the new paddock; glide up
    // quietly (+10 m at <= 0.24 m/s) so gatepost turns stay unhurried while
    // never climbing away from a mob that is balking before the gate.
    const gateReliefAltM = (
      memory.phase === 'gate_pace'
      && memory.gateBalkSeconds < 2
      && currentSplDb < envelope.maxReceivedSplDb - 6.5
      && view.driveMinutes < envelope.maxDriveMinutes * 0.72
      && (envelope.maxDriveMinutes > 12
        ? ((atGateMouth && corridorProgressMs >= 0.16) || onDestCount > 0 || distress.peak >= 0.34)
        : (envelope.maxReceivedSplDb <= 46 && tracks.length <= 60))
    )
      ? Math.min(shearMaxAltM, Math.max(minHardwareAltM, envelope.minAltitudeM + 10))
      : minHardwareAltM

    if (nearImmobile) {
      // Quiet high glide around a confirmed immobile lame animal to stay well below dB cap.
      desiredAltitudeM = Math.min(shearMaxAltM, Math.max(view.altitudeM, envelope.minStandoffM + 16))
    }
    else if (wideRearReposition) {
      // After fetching a gate-side pocket back to the main body, cast high
      // outside the reunited mob to reach the rear balance point cleanly
      // without crowding past their heads at low altitude.
      desiredAltitudeM = Math.min(shearMaxAltM, Math.max(view.altitudeM, envelope.minAltitudeM + 22))
    }
    else if (memory.phase === 'gather_subgroup') {
      // Outrun (casting around outside the stray): fly high so we never spook
      // or split the stray further away. On tight acoustic envelopes (< 50 dB),
      // hold altitude level during the top-of-outrun Lift Pause (zero BVI
      // descent slap!). Once walking up to fetch, hold a calm working floor
      // (+10 to +12 m above minimum on standard envelopes) so cornered or
      // scattered pockets lift calmly without low-altitude visual stress.
      const wideFetchCalmAltBonusM = ((memory.initialSpreadM ?? 0) > 220 && animals.length <= 60 && !memory.flightyMobDetected && distress.peak < 0.28 && !gatherPlan?.inCorner)
        ? 4
        : (widePaddockGather ? 12 : 10)
      const compactStrayFetchAlt = (
        gatherPlan
        && envelope.maxReceivedSplDb >= 50
        && (
          (activeSpreadM <= 220 && view.driveMinutes < 7.0 && distance(gatherPlan.strayCenter, gatherPlan.mainCenter) * metresPerUnit <= 160)
          || gatherPlan.inCorner
          || widePaddockGather
        )
      )
        ? Math.min(shearMaxAltM, Math.max(minHardwareAltM, envelope.minAltitudeM + wideFetchCalmAltBonusM))
        : minHardwareAltM
      const outrunAltBonusM = widePaddockGather ? 22 : 18
      const targetGatherAlt = (memory.liftPauseSeconds > 0 && envelope.maxReceivedSplDb < 50)
        ? view.altitudeM
        : gatherAligned
          ? compactStrayFetchAlt
          : Math.min(shearMaxAltM, Math.max(view.altitudeM, envelope.minAltitudeM + outrunAltBonusM))
      desiredAltitudeM = Math.min(shearMaxAltM, targetGatherAlt)
    }
    else if (view.altitudeM < Math.max(memory.sessionMinAltitudeM, windQuietAltM, gateReliefAltM)) {
      desiredAltitudeM = Math.min(shearMaxAltM, Math.max(memory.sessionMinAltitudeM, windQuietAltM, gateReliefAltM))
    }
    else if (
      fullySettled
      && view.mobSpeedMs < effectiveMaxWalkMs * 0.30
      && view.altitudeM > Math.max(memory.sessionMinAltitudeM, windQuietAltM, gateReliefAltM)
    ) {
      desiredAltitudeM = Math.max(Math.max(memory.sessionMinAltitudeM, windQuietAltM, gateReliefAltM), view.altitudeM - envelope.maxDescentRateMs * dt)
    }

    // Bud Williams positive-reinforcement & Border Collie "lie down / stand there"
    // micro-pause: when stock walk calmly in the ideal pace band, hold completely
    // still briefly so pressure immediately turns off as a reward.
    const inIdealWalkBand = corridorProgressMs >= effectiveMaxWalkMs * 0.45
      && corridorProgressMs <= effectiveMaxWalkMs * 0.85
      && !easing
    if (inIdealWalkBand) {
      memory.idealWalkSeconds += dt
      if (memory.idealWalkSeconds >= 12) {
        memory.standoffMultiple = Math.min(MAX_STANDOFF_MULTIPLE, memory.standoffMultiple + 0.03)
        if (memory.lieDownCooldownSeconds <= 0 && memory.phase === 'drive') {
          memory.lieDownPauseSeconds = dogStyle.lieDownSec
          memory.lieDownCooldownSeconds = 26
        }
        memory.idealWalkSeconds = 0
      }
    }
    else {
      memory.idealWalkSeconds = Math.max(0, memory.idealWalkSeconds - dt)
    }

    // Predictive "Lead-Eye" speed-derivative pacing: read mob acceleration
    // and ease pressure slightly BEFORE the mob crests above the serene
    // grazing-walk sweet spot (<= 47% of legal speed ceiling).
    const prevSpeed = memory.prevMobSpeedMs ?? view.mobSpeedMs
    const mobAccelMs2 = (view.mobSpeedMs - prevSpeed) / dt
    memory.prevMobSpeedMs = view.mobSpeedMs
    const predictedMobSpeedMs = view.mobSpeedMs + clamp(mobAccelMs2, 0, 0.35) * 2.5

    // Only close standoff when genuinely calm, not compressing accordion-style,
    // not during leader-follow or water-drinking grace, and not crowding a mob
    // that is already walking smoothly or approaching the quiet SPL comfort target.
    const tightClock = envelope.maxDriveMinutes <= 12
    const smoothPaceWindow = memory.initialGatherComplete === true
      && memory.easeOffs === 0
      && distress.approachingDroneIndices.length === 0
      && view.altitudeM <= envelope.minAltitudeM + 24
      && view.driveMinutes < envelope.maxDriveMinutes * (
        widePaddockGather
          ? 0.62
          : (tightClock ? (tracks.length <= 60 ? 0.62 : 0.45) : (tracks.length <= 60 ? 0.68 : 0.43))
      )
    const closeProgressRatio = widePaddockGather
      ? 0.38
      : smoothPaceWindow ? (tightClock ? (tracks.length <= 60 ? 0.36 : 0.39) : 0.34) : 0.38
    const closeSpeedRatio = widePaddockGather
      ? 0.42
      : smoothPaceWindow ? (tightClock ? (tracks.length <= 60 ? 0.42 : 0.46) : 0.40) : 0.52
    const easeSpeedRatio = widePaddockGather
      ? 0.39
      : tightClock ? (tracks.length <= 60 ? 0.41 : 0.47) : 0.37
    const effectivePredSpeedMs = tightClock ? view.mobSpeedMs : predictedMobSpeedMs
    const quietComfortFloorDb = envelope.maxReceivedSplDb - (envelope.maxReceivedSplDb >= 50 ? 7.6 : 5.2)
    const gateDensityPerM2 = view.gate ? gateCrowdDensityPerM2(animals, view.gate, metresPerUnit) : 0
    const gateThroatCrowded = memory.phase === 'gate_pace'
      && (
        distress.peak > 0.46
        || view.mobSpeedMs > effectiveMaxWalkMs * (tightClock ? 0.52 : 0.45)
        || (!tightClock && gateDensityPerM2 > 0.38)
      )
    const safeToClose = !easing
      && !accordionCompressing
      && !drinkingGrace
      && !gateThroatCrowded
      && memory.leaderFollowPauseSeconds <= 0
      && (memory.phase !== 'gate_balk_sweep' || memory.standoffMultiple > 1.45)
      && memory.calmStreakSeconds >= Math.min(envelope.settleSeconds * 0.35, 8)
      && distress.frozenIndices.length === 0
      && distress.crushCount === 0
      && !distress.juvenileSeparated
      && corridorProgressMs < effectiveMaxWalkMs * closeProgressRatio
      && effectivePredSpeedMs < effectiveMaxWalkMs * closeSpeedRatio
      && view.mobSpeedMs < effectiveMaxWalkMs * closeSpeedRatio
      && currentSplDb < envelope.maxReceivedSplDb - 2.0

    if (safeToClose) {
      const farStalledProbe = (tightClock || widePaddockGather) && memory.phase === 'probe' && corridorProgressMs < 0.15 && closestApproachM > (memory.sessionMinStandoffM + windBonusM) * 1.25 && distress.peak < 0.25
      const closeRate = memory.phase === 'gate_pace'
        ? CLOSE_IN_PER_SEC * 0.45
        : farStalledProbe
          ? CLOSE_IN_PER_SEC * 1.65
          : (memory.phase === 'gather_subgroup' && gatherAligned && distress.peak < 0.35 && currentSplDb < envelope.maxReceivedSplDb - 5)
              ? CLOSE_IN_PER_SEC * (widePaddockGather ? 1.85 : 1.45)
              : CLOSE_IN_PER_SEC
      const upwindNeedsContact = windTowardAnimalMs > 2.5
        && corridorProgressMs < effectiveMaxWalkMs * 0.28
        && currentSplDb < envelope.maxReceivedSplDb - 1.5
        && distress.peak < 0.52
        && view.driveMinutes > 0.6
      const minStandoffMult = (envelope.maxReceivedSplDb <= 47 && windTowardAnimalMs > 2.5 && !upwindNeedsContact && view.driveMinutes < envelope.maxDriveMinutes * 0.85)
        ? 1.10
        : (envelope.maxReceivedSplDb <= 46 && view.driveMinutes < envelope.maxDriveMinutes * (tracks.length <= 60 ? 0.60 : 0.44) && memory.phase !== 'gather_subgroup')
            ? (tracks.length <= 60 ? 1.28 : 1.17)
            : 1.0
      memory.standoffMultiple = Math.max(minStandoffMult, memory.standoffMultiple - closeRate * dt)
    }
    else {
      // Predictive lead-eye smooth-walk governor + universal anti-surge guard:
      //  - Inside `smoothPaceWindow`, gently release pressure BEFORE predicted
      //    mob speed crests past the calm walking band.
      //  - Outside `smoothPaceWindow`, proactively release pressure above
      //    `0.60 * maxWalk` so reunited mobs never surge into `TOO_FAST`.
      const speedRatio = view.mobSpeedMs / Math.max(effectiveMaxWalkMs, 1e-6)
      const predRatio = effectivePredSpeedMs / Math.max(effectiveMaxWalkMs, 1e-6)
      const universalAntiSurge = memory.initialGatherComplete === true && !smoothPaceWindow && speedRatio > 0.48
      const smoothPaceEase = smoothPaceWindow && (predRatio > easeSpeedRatio + 0.02 || speedRatio > easeSpeedRatio)
      if (
        accordionCompressing
        || universalAntiSurge
        || smoothPaceEase
        || (gateThroatCrowded && (view.mobSpeedMs > effectiveMaxWalkMs * 0.36 || distress.peak > 0.48))
        || (memory.phase === 'gate_pace' && corridorProgressMs > effectiveMaxWalkMs * (smoothPaceWindow ? (tightClock ? 0.48 : 0.37) : 0.45))
        || (currentSplDb > quietComfortFloorDb + 0.8 && corridorProgressMs >= effectiveMaxWalkMs * 0.32 && !tightClock)
      ) {
        const excessGain = universalAntiSurge
          ? clamp((speedRatio - 0.60) * 10.0, 0.55, 1.05)
          : smoothPaceEase
            ? clamp((Math.max(speedRatio, predRatio) - easeSpeedRatio) * 7.5, 0.54, 0.96)
            : 0.46
        // Anti-windup for smooth low-altitude pace easing: when altitude +
        // elevation-angle geometry already holds a wider slant than
        // `standoffMultiple`, start easing from the actual held slant instead
        // of wasting seconds unwinding deadband.
        const useAntiWindup = smoothPaceEase && !tightClock && view.altitudeM <= envelope.minAltitudeM + 14 && tracks.length <= 80
        const minGeomMult = useAntiWindup
          ? (view.altitudeM / dmath.sin(MAX_ELEVATION_RAD)) / Math.max(memory.sessionMinStandoffM + windBonusM, 1)
          : 0
        const baseMult = Math.max(memory.standoffMultiple, Math.min(MAX_STANDOFF_MULTIPLE, minGeomMult))
        // A calm mob at the gate is funnelled along the fence into the opening
        // and quickens for that whatever the aircraft does. Once the aircraft
        // is past the flight zone it has measured, it presses on nobody, so
        // backing further off cannot slow the mob and only loses contact.
        const gateRetreatCapMult = memory.phase === 'gate_pace' && distress.peak < 0.45 && (memory.observedFlightZoneM ?? 0) > 0
          ? (memory.observedFlightZoneM! * 1.15) / Math.max(memory.sessionMinStandoffM + windBonusM, 1)
          : MAX_STANDOFF_MULTIPLE
        memory.standoffMultiple = Math.max(
          memory.standoffMultiple,
          Math.min(MAX_STANDOFF_MULTIPLE, gateRetreatCapMult, baseMult + BACK_OFF_PER_SEC * excessGain * dt),
        )
      }
    }
  }

  // Smooth vertical velocity with acceleration limiting and BVI anti-slap
  // descent cap: when airspeed is low (< 0.85 m/s), descending faster than
  // ~0.18 m/s drops the aircraft through its own turbulent rotor wash, causing
  // sharp Blade-Vortex Interaction (BVI) acoustic slap.
  const currentAirspeedMs = length(effectiveWindMs ? sub(memory.velocityMs, effectiveWindMs) : memory.velocityMs)
  const bviDescentCapMs = (envelope.maxReceivedSplDb < 50 && currentAirspeedMs < 0.85)
    ? Math.min(envelope.maxDescentRateMs, 0.10 + 0.14 * (currentAirspeedMs / 0.85))
    : envelope.maxDescentRateMs
  const rawVz = clamp(
    (desiredAltitudeM - view.altitudeM) / dt,
    -bviDescentCapMs,
    quietClimbCap,
  )
  const maxDvz = envelope.maxAccelMs2 * 0.65 * dt
  memory.verticalVelMs = clamp(rawVz, memory.verticalVelMs - maxDvz, memory.verticalVelMs + maxDvz)
  const smoothMaxAlt = Math.max(shearMaxAltM, view.altitudeM - envelope.maxDescentRateMs * dt)
  const nextAltitudeM = clamp(view.altitudeM + memory.verticalVelMs * dt, envelope.minAltitudeM, smoothMaxAlt)
  memory.altitudeM = nextAltitudeM

  // Steering heading: hazard-flank guard + fence-pinning avoidance.
  let heading = steerAround(activeAnimals, activeMiddle, fallbackHeading, activeExclusions, metresPerUnit)
  heading = avoidFencePinning(activeMiddle, heading, view.origin, view.gate, view.gateWidthM ?? 14, metresPerUnit)

  // Standoff geometry (slant + max elevation angle cap).
  // When working upwind with ample acoustic headroom (>= 2 dB below ceiling)
  // and a slow/stalled calm mob, trim excess upwind standoff bonus so flight-zone
  // contact is preserved without approaching the acoustic ceiling.
  const effectiveWindBonusM = (windBonusM > 0 && windAcousticHeadroomDb >= 2.0 && view.mobSpeedMs < effectiveMaxWalkMs * 0.42 && distress.peak < 0.55)
    ? windBonusM * clamp(1 - (windAcousticHeadroomDb - 1.5) * 0.24, 0.30, 1)
    : windBonusM
  const effectiveBaseStandoffM = memory.sessionMinStandoffM + effectiveWindBonusM
  const targetSlantM = effectiveBaseStandoffM * memory.standoffMultiple
  const minGroundForElevation = nextAltitudeM / dmath.tan(MAX_ELEVATION_RAD)
  const groundM = Math.max(
    targetSlantM * MIN_GROUND_FRACTION,
    minGroundForElevation,
    Math.sqrt(Math.max(targetSlantM * targetSlantM - nextAltitudeM * nextAltitudeM, 0)),
  )
  const trueSlantStandoffM = dmath.hypot(groundM, nextAltitudeM)
  const standoffUnits = groundM / metresPerUnit

  // Compute nominal horizontal target and recognizable sheepdog maneuver.
  let desiredPos = view.drone
  let maneuver: DogManeuver = 'balance_drive'

  if (memory.phase === 'abort') {
    maneuver = 'abort'
    const awayDir = normalise(sub(view.drone, middle))
    const dir = awayDir.x === 0 && awayDir.y === 0 ? vec(0, -1) : awayDir
    desiredPos = clampToField(add(middle, scale(dir, Math.max(trueSlantStandoffM * 1.4, envelope.minStandoffM * 3.0) / metresPerUnit)))
  }
  else if (
    memory.phase === 'acclimate'
    || memory.phase === 'perception_hold'
    || memory.phase === 'hold_settle'
    || memory.phase === 'human_yield'
    || memory.phase === 'freeze_yield'
    || drinkingGrace
    || memory.leaderFollowPauseSeconds > 0
    || memory.maternalPauseSeconds > 0
    || memory.lieDownPauseSeconds > 0
    || view.braceHold
  ) {
    desiredPos = view.drone
    maneuver = memory.phase === 'acclimate'
      ? 'acclimate_hold'
      : memory.phase === 'human_yield'
        ? 'human_yield'
        : memory.phase === 'perception_hold'
          ? 'perception_hold'
          : memory.phase === 'freeze_yield'
            ? 'yield_climb'
            : memory.phase === 'hold_settle'
              ? 'settle_hold'
              : memory.maternalPauseSeconds > 0
                ? 'maternal_pace'
                : view.braceHold
                  ? 'brace_hold'
                  : 'lie_down_reward'
  }
  else if (memory.phase === 'arrived') {
    maneuver = 'arrived'
    const awayDir = normalise(sub(view.drone, middle))
    const dir = awayDir.x === 0 && awayDir.y === 0 ? scale(heading, -1) : awayDir
    desiredPos = clampToField(add(middle, scale(dir, Math.max(distance(view.drone, middle) * metresPerUnit, groundM * 1.15) / metresPerUnit)))
  }
  else if (memory.phase === 'road_guard' && hazardRisk.animalPos && hazardRisk.hazardRing) {
    maneuver = 'road_intercept'
    const awayFromHazard = outwardNormalFromRing(hazardRisk.animalPos, hazardRisk.hazardRing)
    const roadClearanceM = distanceToNearestRing(hazardRisk.animalPos, [hazardRisk.hazardRing]) * metresPerUnit
    if (roadClearanceM < envelope.minStandoffM + 12) {
      const tangentA = rotate(awayFromHazard, Math.PI / 2)
      const tangentB = rotate(awayFromHazard, -Math.PI / 2)
      const shoulderDir = dot(tangentA, heading) >= dot(tangentB, heading) ? tangentA : tangentB
      const safeDir = normalise(add(scale(shoulderDir, 0.78), scale(awayFromHazard, 0.62)))
      desiredPos = clampToField(add(hazardRisk.animalPos, scale(safeDir, groundM / metresPerUnit)))
    }
    else {
      const towardHazard = scale(awayFromHazard, -1)
      desiredPos = clampToField(add(hazardRisk.animalPos, scale(towardHazard, (groundM * 0.9) / metresPerUnit)))
    }
    desiredPos = orbitOutsideMob(view.drone, desiredPos, middle, animals, groundM, metresPerUnit)
  }
  else if (memory.phase === 'soft_backoff') {
    maneuver = 'yield_climb'
    const defensiveOnly = distress.approachingDroneIndices.length > 0 && !isMobDistressEase
    const focusIdx = distress.approachingDroneIndices[0] ?? (distress.worstIndex >= 0 ? distress.worstIndex : nearestIndex)
    const focusPos = focusIdx >= 0 && focusIdx < animals.length ? animals[focusIdx]! : activeMiddle
    const awayFromMob = normalise(sub(view.drone, activeMiddle))
    const rawAway = normalise(sub(view.drone, focusPos))
    // Never back off forward into the body of the mob: if retreating from one
    // individual would aim toward `activeMiddle`, retreat strictly away from the mob.
    const chosenAway = (awayFromMob.x !== 0 || awayFromMob.y !== 0) && dot(rawAway, awayFromMob) < 0.25
      ? awayFromMob
      : rawAway
    const baseDir = chosenAway.x === 0 && chosenAway.y === 0 ? scale(heading, -1) : chosenAway
    const dir = defensiveOnly
      ? normalise(add(scale(baseDir, 0.55), scale(rotate(baseDir, Math.PI / 2), 0.85)))
      : baseDir
    const currentGapM = distance(view.drone, focusPos) * metresPerUnit
    const retreatDistM = Math.max(groundM + 10, currentGapM + 14)
    desiredPos = clampToField(add(focusPos, scale(dir, retreatDistM / metresPerUnit)))
  }
  else if (memory.phase === 'head_breakaway' && breakawayPlan) {
    // Proactive Border Collie breakaway intercept: step smoothly ahead and
    // outside of the breaking animal's shoulder to turn its head back into
    // company BEFORE it ever separates 34 m from the flock.
    maneuver = 'head_breakaway'
    const interceptDir = normalise(add(scale(breakawayPlan.escapeDir, 0.72), scale(breakawayPlan.returnDir, -0.68)))
    const safeDir = interceptDir.x === 0 && interceptDir.y === 0 ? breakawayPlan.escapeDir : interceptDir
    const interceptGroundM = Math.max(groundM * 0.95, effectiveBaseStandoffM * 1.15)
    desiredPos = clampToField(add(breakawayPlan.predictedPos, scale(safeDir, interceptGroundM / metresPerUnit)))
    desiredPos = orbitOutsideMob(view.drone, desiredPos, activeMiddle, activeAnimals, groundM * 0.85, metresPerUnit)
  }
  else if (memory.phase === 'gather_subgroup' && gatherPlan) {
    // True Border Collie Outrun -> Lift Pause -> Peel/Fetch:
    const dir = gatherFetchDir.x === 0 && gatherFetchDir.y === 0 ? heading : gatherFetchDir
    const strayRadiusM = gatherPlan.strayPoints.reduce(
      (r, p) => Math.max(r, distance(p, gatherPlan.strayCenter) * metresPerUnit),
      0,
    )
    // Project along the fetch direction so wide lateral pockets do not push
    // the lift station 30 m too far behind the actual rear animal; individual
    // animal standoff is still strictly protected by `enforceStandoffBarrier`.
    const strayRearLagM = gatherPlan.strayPoints.reduce(
      (r, p) => Math.max(r, dot(sub(gatherPlan.strayCenter, p), dir) * metresPerUnit),
      0,
    )
    const effectiveStrayDepthM = widePaddockGather ? strayRearLagM : strayRadiusM
    const compactStrayLift = activeSpreadM <= 220
      && view.driveMinutes < 7.0
      && distance(gatherPlan.strayCenter, gatherPlan.mainCenter) * metresPerUnit <= 160
      && envelope.maxReceivedSplDb >= 50
    const liftGroundM = Math.max(
      Math.min(groundM * 0.90, effectiveBaseStandoffM * (compactStrayLift ? 1.42 : 1.25)),
      effectiveStrayDepthM + effectiveBaseStandoffM * (gatherPlan.inCorner ? 1.12 : compactStrayLift ? 1.20 : 1.05),
    )
    let liftPos = clampToField(sub(gatherPlan.strayCenter, scale(dir, liftGroundM / metresPerUnit)))

    // Fence-corner peel & draw: if tucked into a 90 deg paddock corner or
    // clamped tight against a boundary, step wider onto the open-side shoulder
    // so animals draw cleanly out along the wire rather than pinning into it.
    if (gatherPlan.inCorner || distance(liftPos, gatherPlan.strayCenter) * metresPerUnit < effectiveBaseStandoffM * 1.15) {
      const peelAngles = gatherPlan.inCorner ? [-0.62, 0.62, -1.05, 1.05] : [-0.62, 0.62]
      const scoreCorner = (pt: Vec, angleAbs: number): number => {
        const sep = distance(pt, gatherPlan.strayCenter) * metresPerUnit
        const inOriginBonus = view.origin && pointInRing(pt, view.origin) ? 28 : 0
        const borderPen = (pt.x <= 0.03 || pt.x >= 0.97 || pt.y <= 0.03 || pt.y >= 0.97) ? -35 : 0
        return Math.min(sep, liftGroundM * 1.05) + inOriginBonus + borderPen - angleAbs * 6
      }
      let bestLift = liftPos
      let bestScore = -1e9
      for (const ang of peelAngles) {
        const cand = clampToField(sub(gatherPlan.strayCenter, scale(rotate(dir, ang), liftGroundM / metresPerUnit)))
        const sc = scoreCorner(cand, Math.abs(ang))
        if (sc > bestScore) {
          bestScore = sc
          bestLift = cand
        }
      }
      liftPos = bestLift
    }

    if (!gatherAligned) {
      maneuver = 'outrun_cast'
      const outrunRadiusM = Math.max(strayRadiusM + 68 + dogStyle.outrunMarginBonusM, effectiveBaseStandoffM * 2.15)
      const fromStray = normalise(sub(view.drone, gatherPlan.strayCenter))
      const baseFrom = fromStray.x === 0 && fromStray.y === 0 ? scale(dir, -1) : fromStray
      const leftTan = vec(-baseFrom.y, baseFrom.x)
      const rightTan = vec(baseFrom.y, -baseFrom.x)
      const toLift = normalise(sub(liftPos, view.drone))

      const leftCand = clampToField(add(gatherPlan.strayCenter, scale(normalise(add(baseFrom, scale(leftTan, 0.95))), outrunRadiusM / metresPerUnit)))
      const rightCand = clampToField(add(gatherPlan.strayCenter, scale(normalise(add(baseFrom, scale(rightTan, 0.95))), outrunRadiusM / metresPerUnit)))
      const directOrbitCand = orbitOutsideMob(
        view.drone,
        liftPos,
        gatherPlan.strayCenter,
        gatherPlan.strayPoints,
        Math.max(effectiveBaseStandoffM * 1.15, strayRadiusM + 26),
        metresPerUnit,
      )
      const scoreOutrun = (cand: Vec): number => {
        const stepM = distance(cand, view.drone) * metresPerUnit
        const liftDistNow = distance(view.drone, liftPos) * metresPerUnit
        // Penalize candidates pinned/clamped against a field border or inside a
        // road hazard so the aircraft never deadlocks during an outrun cast.
        const stuckPenalty = (stepM < 15 && liftDistNow > 25) ? -140 : 0
        const borderPenalty = (cand.x <= 0.025 || cand.x >= 0.975 || cand.y <= 0.025 || cand.y >= 0.975) ? -75 : 0
        const inHazardPenalty = activeExclusions.some(r => pointInRing(cand, r)) ? -220 : 0
        const alignLift = dot(normalise(sub(cand, view.drone)), toLift)
        const mainSep = distance(cand, gatherPlan.mainCenter) * metresPerUnit
        const hazSep = activeExclusions.length > 0 ? distanceToNearestRing(cand, activeExclusions) * metresPerUnit : 100
        return stuckPenalty + borderPenalty + inHazardPenalty + alignLift * 50 + Math.min(mainSep, 120) * 0.4 + Math.min(hazSep, 60) * 0.8
      }
      const liftDistNowM = distance(view.drone, liftPos) * metresPerUnit
      const leftScore = scoreOutrun(leftCand) + (memory.outrunSide === -1 ? 28 : 0)
      const rightScore = scoreOutrun(rightCand) + (memory.outrunSide === 1 ? 28 : 0)
      const directScore = scoreOutrun(directOrbitCand)
      if (widePaddockGather && liftDistNowM > 85) {
        const wideDirect = orbitOutsideMob(
          view.drone,
          directOrbitCand,
          gatherPlan.mainCenter,
          gatherPlan.mainBody,
          Math.max(effectiveBaseStandoffM * 2.2, 56),
          metresPerUnit,
        )
        const wideProgressM = distance(wideDirect, view.drone) * metresPerUnit
        if (!activeExclusions.some(r => pointInRing(wideDirect, r)) && wideProgressM >= 14) {
          desiredPos = wideDirect
        }
        else if (rightScore > leftScore && rightScore >= directScore) {
          memory.outrunSide = 1
          desiredPos = rightCand
        }
        else if (leftScore >= directScore) {
          memory.outrunSide = -1
          desiredPos = leftCand
        }
        else {
          desiredPos = directOrbitCand
        }
      }
      else if (rightScore > leftScore && rightScore >= directScore) {
        memory.outrunSide = 1
        desiredPos = rightCand
      }
      else if (leftScore >= directScore) {
        memory.outrunSide = -1
        desiredPos = leftCand
      }
      else {
        desiredPos = directOrbitCand
      }
    }
    else if (memory.liftPauseSeconds > 0) {
      memory.outrunSide = undefined
      // Top-of-outrun ISDS Lift Pause: hold silently on balance point before walking up.
      maneuver = 'lift_pause'
      desiredPos = view.drone
    }
    else {
      maneuver = gatherPlan.inCorner ? 'peel_corner' : 'fetch_strays'
      desiredPos = liftPos
      desiredPos = orbitOutsideMob(view.drone, desiredPos, gatherPlan.mainCenter, gatherPlan.mainBody, groundM * 0.85, metresPerUnit)
    }
  }
  else {
    // Active calm driving (`probe`, `drive`, `gate_pace`, `gate_balk_sweep`).
    const finishingTail = view.destination != null && onDestination >= 0.70 && onDestination < ARRIVED_FULL_SHARE
    const effectiveRearWeight = finishingTail ? 0.78 : REAR_WEIGHT
    const lagCap = (effectiveBaseStandoffM * (finishingTail ? 3.2 : MAX_ANCHOR_LAG)) / metresPerUnit
    const rearPos = rearmostActive(animals, activeMiddle, heading, confirmedImmobileSet)
    const rearOffset = sub(rearPos, activeMiddle)
    const lag = length(rearOffset)
    const anchor = add(
      activeMiddle,
      scale(lag > lagCap ? scale(normalise(rearOffset), lagCap) : rearOffset, effectiveRearWeight),
    )

    // Adaptive width-matched Border Collie wearing + dynamic lead-heading balance
    // + gate-post leak guarding + rear blind-spot avoidance.
    // Once stock are actively flowing through a gate (`gate_pace` with animals
    // already on destination), hold steadier behind the funnel (`0.55x` weave)
    // so wing animals at the gate posts do not zig-zag laterally.
    const widthSpanRad = mobRearAngularSpanRad(animals, activeMiddle, heading, groundM, confirmedImmobileSet, metresPerUnit)
    const rawSweepAmp = memory.phase === 'gate_balk_sweep'
      ? GATE_BALK_SWEEP_RAD
      : clamp(widthSpanRad * 0.78, 0.16, 0.44)
    const sweepAmp = (memory.phase === 'gate_pace' && onDestCount > 0 && view.driveMinutes < envelope.maxDriveMinutes * 0.75)
      ? rawSweepAmp * 0.55
      : rawSweepAmp
    const sweepRate = (memory.phase === 'gate_balk_sweep' ? PENDULUM_RAD_PER_SEC * 1.28 : PENDULUM_RAD_PER_SEC) * dogStyle.weaveRateScale
    memory.pendulumPhase += sweepRate * dt

    const wearBias = memory.phase === 'gate_balk_sweep'
      ? 0
      : flankWearingBiasRad(animals, activeMiddle, heading, confirmedImmobileSet, metresPerUnit)
    const leadBalanceBias = memory.phase === 'gate_balk_sweep'
      ? 0
      : leadHeadingBalanceBiasRad(tracks, activeMiddle, heading, confirmedImmobileSet, metresPerUnit, dt)
    const gatePostLeak = memory.phase === 'gate_pace'
      ? detectGatePostLeak(animals, view.gate, view.gateWidthM ?? 20, heading, view.origin, confirmedImmobileSet, metresPerUnit)
      : 0

    let quarterAngle = clamp(dmath.sin(memory.pendulumPhase) * sweepAmp + wearBias + leadBalanceBias, -0.54, 0.54)

    if (gatePostLeak !== 0) {
      // Step onto the leaking gate-post shoulder to funnel wings cleanly into the mouth.
      quarterAngle = clamp(-gatePostLeak * 0.38 + wearBias * 0.32, -0.54, 0.54)
      maneuver = 'gate_post_guard'
    }
    else if (Math.abs(frontLateralDriftM) > 18 && memory.phase !== 'gate_balk_sweep') {
      const bendBias = clamp((Math.abs(frontLateralDriftM) - 18) / 35, 0, 1) * 0.32
      quarterAngle = clamp((frontLateralDriftM > 0 ? bendBias : -bendBias) + wearBias * 0.5 + leadBalanceBias * 0.5, -0.54, 0.54)
      maneuver = 'flank_wear'
    }
    else if (view.sunAzimuthRad != null && view.sunElevationRad != null && memory.phase !== 'gate_balk_sweep' && Math.abs(wearBias) < 0.08) {
      const leftPos = sub(anchor, scale(rotate(heading, -REAR_QUARTER_ANGLE_RAD), standoffUnits))
      const rightPos = sub(anchor, scale(rotate(heading, REAR_QUARTER_ANGLE_RAD), standoffUnits))
      const leftShadow = groundShadowPosition(leftPos, nextAltitudeM, view.sunAzimuthRad, view.sunElevationRad, metresPerUnit)
      const rightShadow = groundShadowPosition(rightPos, nextAltitudeM, view.sunAzimuthRad, view.sunElevationRad, metresPerUnit)
      quarterAngle = distance(leftShadow, activeMiddle) >= distance(rightShadow, activeMiddle)
        ? -REAR_QUARTER_ANGLE_RAD
        : REAR_QUARTER_ANGLE_RAD
      maneuver = 'balance_drive'
    }
    else {
      maneuver = memory.phase === 'gate_balk_sweep'
        ? 'balk_sweep'
        : memory.phase === 'gate_pace'
          ? 'gate_funnel'
          : (Math.abs(wearBias) > 0.12 || Math.abs(leadBalanceBias) > 0.12)
              ? 'flank_wear'
              : 'balance_drive'
    }

    // Rear blind-spot avoidance & steady cross-wind acoustic flank: hold the
    // quieter cross-wind flank (offset against the cross-track wind component)
    // without oscillating back across dead-upwind 0 deg, cutting wind-carried
    // rotor noise while walking the mob smoothly into the gate.
    const minQuarterRad = (windTowardAnimalMs > 2.5 && envelope.maxReceivedSplDb < 50 && memory.phase !== 'gate_balk_sweep')
      ? 0.66
      : 0.14
    if (Math.abs(quarterAngle) < minQuarterRad)
      quarterAngle = quarterAngle >= 0 ? minQuarterRad : -minQuarterRad

    const workDir = rotate(heading, quarterAngle)
    const primaryCandidate = clampToField(sub(anchor, scale(workDir, standoffUnits)))

    // When near exclusions or 3D obstacles, score 3 predictive arcs (`primary`,
    // `left`, `right`) to pick the smoothest, clearest stockdog flank line.
    if (activeExclusions.length > 0 || airspaceObstacles.length > 0) {
      const leftAlt = clampToField(sub(anchor, scale(rotate(heading, clamp(quarterAngle + 0.24, -0.62, 0.62)), standoffUnits)))
      const rightAlt = clampToField(sub(anchor, scale(rotate(heading, clamp(quarterAngle - 0.24, -0.62, 0.62)), standoffUnits)))
      desiredPos = chooseBestFlankArc(
        [primaryCandidate, leftAlt, rightAlt],
        view.drone,
        activeMiddle,
        heading,
        activeExclusions,
        airspaceObstacles,
        nextAltitudeM,
        metresPerUnit,
      )
    }
    else {
      desiredPos = primaryCandidate
    }

    if (distance(desiredPos, activeMiddle) * metresPerUnit < groundM * 0.9) {
      const left = clampToField(sub(anchor, scale(rotate(heading, -Math.PI / 2), standoffUnits)))
      const right = clampToField(sub(anchor, scale(rotate(heading, Math.PI / 2), standoffUnits)))
      const best = distance(left, activeMiddle) >= distance(right, activeMiddle) ? left : right
      if (distance(best, activeMiddle) > distance(desiredPos, activeMiddle))
        desiredPos = best
    }

    desiredPos = orbitOutsideMob(
      view.drone,
      desiredPos,
      activeMiddle,
      activeAnimals,
      wideRearReposition
        ? Math.max(effectiveBaseStandoffM * 2.25, 58)
        : Math.max(effectiveBaseStandoffM * 0.72, groundM * 0.8),
      metresPerUnit,
    )
  }
  memory.maneuver = maneuver

  // Enforce hard per-animal standoff CBF (inflated by uncertainty sigma),
  // wind-compensated iso-SPL quiet acoustic comfort contour on tight-dB
  // envelopes (<= 47 dB), ground exclusions, and 3D vertical airspace obstacles.
  let quietBarrierStandoffM = effectiveBaseStandoffM
  if (envelope.maxReceivedSplDb <= 45 && !easing) {
    quietBarrierStandoffM = Math.max(quietBarrierStandoffM, 66.6)
  }
  desiredPos = enforceStandoffBarrier(
    desiredPos,
    view.drone,
    nextAltitudeM,
    tracks,
    distress,
    memory.persistentStress,
    quietBarrierStandoffM,
    uncertaintySigmaM,
    activeExclusions,
    airspaceObstacles,
    metresPerUnit,
    confirmedImmobileSet,
  )

  // Velocity, quiet pass-by, airspeed, and acceleration limiting.
  const toTargetM = scale(sub(desiredPos, view.drone), metresPerUnit)
  const distToTargetM = length(toTargetM)
  const desiredDir = normalise(toTargetM)

  const towardMobDir = normalise(sub(middle, view.drone))
  const closingComponent = dot(desiredDir, towardMobDir)

  let speedCapMs = envelope.maxRepositionSpeedMs
  const farPaddockOutrun = !memory.initialGatherComplete
    && gatherPlan != null
    && (distance(gatherPlan.strayCenter, gatherPlan.mainCenter) * metresPerUnit > 140 || widePaddockGather)
  if (memory.phase === 'soft_backoff' || memory.phase === 'abort' || closingComponent < -0.25) {
    speedCapMs = (maneuver === 'outrun_cast' && envelope.maxReceivedSplDb <= 46)
      ? Math.min(envelope.maxRetreatSpeedMs, 1.75)
      : envelope.maxRetreatSpeedMs
  }
  else if (
    (maneuver === 'outrun_cast' || wideRearReposition)
    && closestApproachM >= (farPaddockOutrun || wideRearReposition ? 41 : !memory.initialGatherComplete ? 54 : 68)
    && currentSplDb <= envelope.maxReceivedSplDb - (farPaddockOutrun || wideRearReposition ? 8.2 : 3.5)
    && !(envelope.maxReceivedSplDb < 50 && closestApproachM < 90)
  ) {
    // Wide Border Collie outrun cast well outside every animal's flight zone
    // and well under the acoustic ceiling: glide briskly around the paddock
    // perimeter, then slow to a quiet crawl before lifting the pocket.
    speedCapMs = envelope.maxRetreatSpeedMs
  }
  else if (closingComponent > 0.25 && !((maneuver === 'outrun_cast' && farPaddockOutrun) || wideRearReposition)) {
    const marginM = Math.max(0, closestApproachM - targetSlantM)
    const creepScale = clamp(0.45 + marginM / 45, 0.45, 1.0)
    speedCapMs = envelope.maxApproachSpeedMs * creepScale * weatherPerception.approachSpeedScale
  }

  // Quiet pass-by speed cap when gliding past a stationary lame animal.
  if (nearImmobile && memory.phase !== 'soft_backoff' && memory.phase !== 'abort')
    speedCapMs = Math.min(speedCapMs, 1.2)

  // Coupled 3D thrust-noise budget: decouple brisk vertical climb from
  // high-speed horizontal thrust so rotors never combine vertical and
  // horizontal power at the same instant (eliminating +3 to +4 dB spikes),
  // except when breaking clear of an imminent standoff breach or defensive cow.
  const climbCouplingMinVz = envelope.maxReceivedSplDb < 50 ? 0.18 : 0.42
  if (
    memory.verticalVelMs > climbCouplingMinVz
    && !defensiveApproach
    && !farPaddockOutrun
    && closestApproachM > envelope.minStandoffM + 6
  ) {
    const climbFraction = clamp((memory.verticalVelMs - climbCouplingMinVz) / 0.65, 0, 1)
    const minHorizDuringClimb = envelope.maxReceivedSplDb < 50 ? 0.90 : 1.0
    speedCapMs = Math.min(speedCapMs, Math.max(minHorizDuringClimb, envelope.maxRepositionSpeedMs * (1 - 0.55 * climbFraction)))
  }

  const stoppingSpeedMs = Math.sqrt(2 * envelope.maxAccelMs2 * distToTargetM)
  let desiredSpeedMs = Math.min(speedCapMs, stoppingSpeedMs, distToTargetM / dt)

  let desiredVelMs = scale(desiredDir, desiredSpeedMs)
  if (effectiveWindMs) {
    const airVel = sub(desiredVelMs, effectiveWindMs)
    const maxQuietAirspeedMs = speedCapMs + Math.min(length(effectiveWindMs) * 0.55, 2.5)
    if (length(airVel) > maxQuietAirspeedMs) {
      const headwindFactor = clamp(maxQuietAirspeedMs / length(airVel), 0.35, 1.0)
      desiredSpeedMs *= headwindFactor
      desiredVelMs = scale(desiredDir, desiredSpeedMs)
    }
  }

  // Anti-raptor trajectory curvature smoothing: during calm driving, cap the
  // horizontal velocity heading turn rate so lateral sweeps glide smoothly
  // along wide arcs rather than darting sideways like a hunting hawk.
  const prevSpeedMs = length(memory.velocityMs)
  if (
    prevSpeedMs > 0.35
    && desiredSpeedMs > 0.35
    && (memory.phase === 'drive' || memory.phase === 'probe' || memory.phase === 'gate_pace' || memory.phase === 'gate_balk_sweep')
  ) {
    const prevDir = normalise(memory.velocityMs)
    const desDir = normalise(desiredVelMs)
    const angle = dmath.acos(clamp(dot(prevDir, desDir), -1, 1))
    const maxTurn = 1.15 * dt
    if (angle > maxTurn) {
      const sign = cross(prevDir, desDir) >= 0 ? 1 : -1
      desiredVelMs = scale(rotate(prevDir, sign * maxTurn), desiredSpeedMs)
    }
  }

  const dv = sub(desiredVelMs, memory.velocityMs)
  // Quiet acoustic acceleration soft-cap during calm probe/drive (and tight-dB
  // gathers) when approaching the acoustic comfort band, avoiding pitch chirps.
  const quietAccelScale = (
    safeDefensiveMargin && memory.phase === 'soft_backoff'
  )
    ? 0.36
    : (envelope.maxReceivedSplDb <= 45 && (maneuver === 'lie_down_reward' || closestApproachM < 72) && memory.phase !== 'soft_backoff')
        ? 0.24
        : (envelope.maxReceivedSplDb <= 47 && windTowardAnimalMs > 1.5 && memory.phase !== 'soft_backoff')
            ? 0.20
            : (envelope.maxReceivedSplDb <= 46 && tracks.length <= 60 && (maneuver === 'lie_down_reward' || currentSplDb > envelope.maxReceivedSplDb - 9.0) && memory.phase !== 'soft_backoff')
                ? 0.42
        : (
            (memory.phase === 'probe' || (memory.phase === 'drive' && envelope.maxDriveMinutes > 12) || (memory.phase === 'gather_subgroup' && envelope.maxReceivedSplDb < 50))
            && view.driveMinutes < envelope.maxDriveMinutes * 0.52
            && view.altitudeM <= envelope.minAltitudeM + 20
            && currentSplDb > envelope.maxReceivedSplDb - 10.5
          )
            ? 0.68
            : 1.0
  const maxDv = envelope.maxAccelMs2 * quietAccelScale * dt
  const dvLen = length(dv)
  const nextVelMs = dvLen <= maxDv
    ? desiredVelMs
    : add(memory.velocityMs, scale(normalise(dv), maxDv))

  const accelMs2 = length(sub(nextVelMs, memory.velocityMs)) / dt
  const jerkMs3 = Math.abs(accelMs2 - memory.prevAccelMs2) / dt
  memory.prevAccelMs2 = accelMs2
  memory.velocityMs = nextVelMs

  let moveTo = clampToField(add(view.drone, scale(nextVelMs, dt / metresPerUnit)))

  // Final immediate barrier guard in case an animal closed into standoff, or
  // curvature/inertia carried `moveTo` near a ground exclusion or 3D obstacle.
  const nextSlant = slantRangeM(tracks, moveTo, nextAltitudeM, metresPerUnit).slantM
  const hitsAirspaceObstacle = airspaceObstacles.some(obs =>
    nextAltitudeM < obs.maxHeightM + 10
    && distanceToNearestRing(moveTo, [obs.ring]) * metresPerUnit < (obs.clearanceM ?? 14),
  )
  const hitsExclusion = activeExclusions.some(ring =>
    distanceToNearestRing(moveTo, [ring]) * metresPerUnit < 8,
  )
  if (nextSlant < envelope.minStandoffM + 1.5 || hitsAirspaceObstacle || hitsExclusion) {
    const safePos = enforceStandoffBarrier(
      moveTo,
      view.drone,
      nextAltitudeM,
      tracks,
      distress,
      memory.persistentStress,
      effectiveBaseStandoffM,
      uncertaintySigmaM,
      activeExclusions,
      airspaceObstacles,
      metresPerUnit,
    )
    const escapeVec = sub(safePos, view.drone)
    const maxEscapeUnits = (envelope.maxRetreatSpeedMs * dt) / metresPerUnit
    moveTo = length(escapeVec) <= maxEscapeUnits
      ? safePos
      : clampToField(add(view.drone, scale(normalise(escapeVec), maxEscapeUnits)))
    memory.velocityMs = scale(sub(moveTo, view.drone), metresPerUnit / dt)
  }

  const speaker = speakerCue({
    view,
    envelope,
    distress,
    dt,
    easing,
    arrived,
    abort,
    moveTo,
    nextAltitudeM,
    nearestAnimalPos,
    closestApproachM,
    accelMs2,
    jerkMs3,
    corridorProgressMs,
    effectiveMaxWalkMs,
  }, memory)

  const finalSplDb = receivedSplDb(
    moveTo,
    nextAltitudeM,
    nearestAnimalPos,
    metresPerUnit,
    {
      horizontalVelMs: memory.velocityMs,
      verticalVelMs: memory.verticalVelMs,
      accelMs2,
      jerkMs3,
      windMs: view.windMs,
      speakerSpl1mDb: speaker.spl1mDb,
      surface: view.surface,
    },
  )

  const nearLivestock = closestApproachM < 120

  return {
    moveTo,
    altitudeM: Number(nextAltitudeM.toFixed(1)),
    speedMs: Number(length(memory.velocityMs).toFixed(2)),
    verticalRateMs: Number(memory.verticalVelMs.toFixed(2)),
    standoffM: Number(trueSlantStandoffM.toFixed(1)),
    receivedSplDb: Number(finalSplDb.toFixed(1)),
    phase: memory.phase,
    maneuver: memory.maneuver,
    speaker,
    visualStealth: {
      downwardLedsOff: nearLivestock,
      strobeSuppressed: nearLivestock,
    },
    distress,
    abort,
    arrived,
  }
}
