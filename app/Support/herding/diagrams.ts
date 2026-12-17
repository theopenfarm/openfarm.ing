/**
 * Graphical engineering schematics for the herding playground.
 *
 * Built in the same visual grammar as `app/Support/diagrams.ts`: pure SVG
 * styled exclusively with CSS custom properties from `public/site.css` so
 * every diagram tracks light and dark themes automatically with zero script.
 *
 * Where a diagram explains live controller physics (vertical pressure release,
 * aeroacoustic budget, safety ladder, or Stockmanship score), it reads the
 * active scenario's real envelope and measured figures rather than hardcoded
 * marketing numbers.
 */

import type { Envelope, LivestockSpecies } from './envelope'
import { DEFAULT_AIRFRAME_ACOUSTICS, SPECIES_AUDIOMETRIC_OFFSET_DB } from './acoustics'
import { clamp } from './geometry'

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * End-to-end 1 Hz closed-loop autonomous herding architecture schematic.
 *
 * Explains how perception, individual ethology scoring, stockdog maneuver
 * selection, aeroacoustic governance, EASA regulatory clamps, and TierSchG
 * black-box logging connect into one deterministic control loop.
 */
export function renderControlLoopDiagram(title = 'Closed-loop autonomous herding controller architecture'): string {
  const stages = [
    { x: 18, step: '01 SENSE', name: 'VISION + KALMAN', detail: 'Per-animal track & velocity', detail2: 'Dropout coasting + jitter filter', accent: false },
    { x: 162, step: '02 READ', name: 'INDIVIDUAL ETHOLOGY', detail: 'Bolt, hard-turn & split score', detail2: 'Watches worst animal, not mean', accent: false },
    { x: 306, step: '03 DECIDE', name: 'STOCKDOG PILOT', detail: '21 maneuvers & flight zone', detail2: 'Point-of-balance + gate pacing', accent: true },
    { x: 450, step: '04 GOVERN', name: 'ACOUSTIC + PACE', detail: 'Quiet climb & jerk soft-cap', detail2: 'Species audiogram + wind drag', accent: false },
    { x: 594, step: '05 CLAMP', name: 'EASA SETPOINT', detail: 'Hard 120 m AGL & geofence', detail2: '3D obstacle & quiet-RTH guard', accent: false },
  ]

  const parts: string[] = [
    `<svg class="herd-schematic tech-diagram" viewBox="0 0 740 226" role="img" aria-label="${esc(title)}" xmlns="http://www.w3.org/2000/svg">`,
    `<title>${esc(title)}</title>`,
    '<rect class="td-map-plate" x="4" y="4" width="732" height="218" rx="8"/>',
    // Top human authorisation & welfare envelope rail
    '<rect class="td-card" x="18" y="16" width="332" height="32" rx="5"/>',
    '<text class="td-label" x="28" y="30">HUMAN AUTHORISATION GATE</text>',
    '<text class="td-label-muted" x="28" y="42">FREEZES CORRIDOR + WELFARE ENVELOPE BEFORE TAKE-OFF</text>',
    '<rect class="td-card-accent" x="390" y="16" width="332" height="32" rx="5"/>',
    '<text class="td-label" x="400" y="30">TIERSCHG SEC. 3 BLACK-BOX RECORDER</text>',
    '<text class="td-label-muted" x="400" y="42">LOGS EVERY TICK, MANEUVER, EASE-OFF &amp; VET GAIT FLAG</text>',
    // Connectors from top rail into the control pipeline
    '<line class="td-flight" x1="368" y1="48" x2="368" y2="66"/>',
    '<path class="td-retreat" d="M 364 61 L 368 66 L 372 61"/>',
    '<line class="td-flight-alt" x1="658" y1="68" x2="658" y2="48"/>',
    '<path class="td-retreat" d="M 654 53 L 658 48 L 662 53"/>',
  ]

  stages.forEach((stage, index) => {
    const cls = stage.accent ? 'td-card-accent' : 'td-card'
    parts.push(
      `<rect class="${cls}" x="${stage.x}" y="68" width="128" height="86" rx="6"/>`,
      `<text class="td-label" x="${stage.x + 10}" y="86">${esc(stage.step)}</text>`,
      `<text class="td-label" x="${stage.x + 10}" y="104">${esc(stage.name)}</text>`,
      `<text class="td-label-muted" x="${stage.x + 10}" y="124">${esc(stage.detail)}</text>`,
      `<text class="td-label-muted" x="${stage.x + 10}" y="139">${esc(stage.detail2)}</text>`,
    )
    if (index < stages.length - 1) {
      const x1 = stage.x + 128
      const x2 = stages[index + 1]!.x
      parts.push(
        `<line class="td-flight" x1="${x1}" y1="111" x2="${x2}" y2="111"/>`,
        `<path class="td-retreat" d="M ${x2 - 5} 106 L ${x2 - 1} 111 L ${x2 - 5} 116"/>`,
      )
    }
  })

  // Closed-loop 1 Hz physical feedback arc along bottom
  parts.push(
    '<path class="td-flight" d="M 658 154 L 658 184 L 82 184 L 82 154"/>',
    '<path class="td-retreat" d="M 77 160 L 82 154 L 87 160"/>',
    '<rect class="td-field" x="234" y="170" width="272" height="26" rx="5"/>',
    '<text class="td-label" x="370" y="187" text-anchor="middle">1 HZ CLOSED LOOP: AIRCRAFT &lt;-&gt; PADDOCK &amp; HERD</text>',
    '<text class="td-label-muted" x="370" y="212" text-anchor="middle">DETERMINISTIC CONTROLLER MODULE: SAME CODE ON THIS PAGE, IN UNIT TESTS &amp; ON OFFBOARD FLIGHT</text>',
    '</svg>',
  )

  return parts.join('')
}

/**
 * 3D vertical pressure-release side elevation schematic.
 *
 * Visually proves why an aircraft beats a ground dog when stock unsettle:
 * climbing adds slant distance and drops rotor dB(A) while keeping the
 * horizontal point-of-balance angle locked behind the mob.
 */
export function renderVerticalPressureDiagram(
  envelope: Envelope,
  peakAltitudeM: number,
  peakSplDb: number,
  title = 'Side profile of vertical pressure-release climb',
): string {
  const minAlt = Math.round(envelope.minAltitudeM)
  const maxAlt = Math.round(envelope.maxAltitudeM)
  const peakAlt = Math.round(clamp(peakAltitudeM, minAlt, maxAlt))
  const standoff = Math.round(envelope.minStandoffM)

  // Map altitude between 0..maxAlt onto SVG y coordinates (ground y=184, ceiling y=32).
  const groundY = 184
  const ceilingY = 32
  const altY = (alt: number) => groundY - clamp(alt / Math.max(maxAlt, 1), 0.1, 1) * (groundY - ceilingY)

  const lowY = Math.min(groundY - 26, altY(minAlt))
  const highY = Math.max(ceilingY + 14, Math.min(lowY - 34, altY(Math.max(peakAlt, minAlt + 18))))

  return [
    `<svg class="herd-schematic tech-diagram" viewBox="0 0 420 232" role="img" aria-label="${esc(title)}" xmlns="http://www.w3.org/2000/svg">`,
    `<title>${esc(title)}</title>`,
    '<rect class="td-map-plate" x="4" y="4" width="412" height="224" rx="8"/>',
    // Open category ceiling line
    `<line class="td-grid" x1="20" y1="${ceilingY}" x2="400" y2="${ceilingY}"/>`,
    `<text class="td-label-muted" x="24" y="${ceilingY - 6}">CEILING ${maxAlt} M AGL (OPEN CATEGORY &lt;= 120 M)</text>`,
    // Ground line & pasture blocks
    `<rect class="td-field" x="20" y="${groundY}" width="380" height="16" rx="2"/>`,
    '<text class="td-label-muted" x="28" y="196">GRAZED BLOCK</text>',
    '<text class="td-label-muted" x="314" y="196">FRESH BLOCK</text>',
    // Herd cluster on ground (x=250..320)
    '<circle class="td-stock" cx="260" cy="179" r="4"/>',
    '<circle class="td-stock" cx="272" cy="178" r="4.2"/>',
    '<circle class="td-stock" cx="285" cy="179" r="4"/>',
    '<circle class="td-stock" cx="298" cy="178" r="4"/>',
    '<circle class="td-dot" cx="278" cy="172" r="3.2"/>',
    '<text class="td-label" x="252" y="164">HERD + FLIGHT ZONE</text>',
    // Flight zone arc over herd
    '<path class="td-standoff" d="M 192 184 A 88 88 0 0 1 368 184"/>',
    // Forward drive direction arrow
    '<path class="td-retreat" d="M 326 172 L 372 172 M 366 167 L 372 172 L 366 177"/>',
    '<text class="td-label-muted" x="328" y="163">CALM WALK</text>',
    // Vertical climb column locked at same horizontal point-of-balance (x=114)
    `<line class="td-grid" x1="114" y1="${highY}" x2="114" y2="${groundY}"/>`,
    `<line class="td-flight" x1="114" y1="${lowY - 6}" x2="114" y2="${highY + 8}"/>`,
    `<path class="td-retreat" d="M 109 ${highY + 14} L 114 ${highY + 8} L 119 ${highY + 14}"/>`,
    // Slant range lines from low and high drone positions to nearest animal (256, 178)
    `<line class="td-flight-alt" x1="114" y1="${lowY}" x2="256" y2="178"/>`,
    `<line class="td-flight" x1="114" y1="${highY}" x2="256" y2="178"/>`,
    // Low working drone ghost
    `<circle class="td-waypoint" cx="114" cy="${lowY}" r="5"/>`,
    `<text class="td-label-muted" x="24" y="${lowY + 3}">START ${minAlt} M</text>`,
    // Climbed pressure-release drone
    `<circle class="td-drone-ring" cx="114" cy="${highY}" r="14"/>`,
    `<circle class="td-drone" cx="114" cy="${highY}" r="5.5"/>`,
    `<text class="td-label" x="24" y="${highY - 4}">PEAK ${peakAlt} M</text>`,
    `<text class="td-label-muted" x="24" y="${highY + 9}">CLIMBS FIRST</text>`,
    // Slant standoff callout card
    '<rect class="td-card" x="228" y="46" width="166" height="58" rx="6"/>',
    `<text class="td-label" x="238" y="64">SLANT &gt;= ${standoff} M</text>`,
    `<text class="td-label-muted" x="238" y="80">PEAK NOISE ${peakSplDb.toFixed(1)} DB(A)</text>`,
    '<text class="td-label-muted" x="238" y="94">POSITION HELD BEHIND MOB</text>',
    // Footer
    '<text class="td-label-muted" x="210" y="218" text-anchor="middle">STEPPING UP CUTS ROTOR DB &amp; VISUAL LOOMING WITHOUT LOSING BALANCE</text>',
    '</svg>',
  ].join('')
}

/**
 * Aeroacoustic & species audiogram budget schematic.
 *
 * Visualises how rotor hover SPL, climb/accel/jerk penalties, inverse-square
 * slant attenuation, grass absorption, and species hearing offset stay below
 * the active welfare ceiling.
 */
export function renderAcousticBudgetDiagram(
  species: LivestockSpecies,
  envelope: Envelope,
  peakSplDb: number,
  title = 'Aeroacoustic and species audiogram sound budget',
): string {
  const ceiling = envelope.maxReceivedSplDb
  const headroom = Math.max(0, ceiling - peakSplDb)
  const speciesOffset = SPECIES_AUDIOMETRIC_OFFSET_DB[species] ?? 1.5
  const hoverBase = DEFAULT_AIRFRAME_ACOUSTICS.hoverSpl1mDb

  // Scale bar from 30 dB(A) to 65 dB(A) on x = 24..392 (width 368).
  const minDb = 30
  const maxDb = 65
  const xFor = (db: number) => 24 + clamp((db - minDb) / (maxDb - minDb), 0, 1) * 368
  const ceilingX = xFor(ceiling)
  const peakX = xFor(peakSplDb)
  const ambientX = xFor(36)

  const speciesRows: { key: LivestockSpecies, label: string, offset: number }[] = [
    { key: 'cattle', label: 'CATTLE (+1.5 DB)', offset: 1.5 },
    { key: 'goats', label: 'GOATS (+2.0 DB)', offset: 2.0 },
    { key: 'sheep', label: 'SHEEP (+3.0 DB)', offset: 3.0 },
    { key: 'horses', label: 'HORSES (+4.0 DB)', offset: 4.0 },
  ]

  const parts: string[] = [
    `<svg class="herd-schematic tech-diagram" viewBox="0 0 420 232" role="img" aria-label="${esc(title)}" xmlns="http://www.w3.org/2000/svg">`,
    `<title>${esc(title)}</title>`,
    '<rect class="td-map-plate" x="4" y="4" width="412" height="224" rx="8"/>',
    // Top formula strip
    '<rect class="td-card" x="18" y="16" width="384" height="44" rx="6"/>',
    `<text class="td-label" x="28" y="34">SOURCE ${hoverBase} DB(1M) + CLIMB / ACCEL / JERK / WIND</text>`,
    `<text class="td-label-muted" x="28" y="50">- 20 LOG10(SLANT M) - GRASS ABSORPTION + ${species.toUpperCase()} (+${speciesOffset.toFixed(1)} DB)</text>`,
    // Calibrated dB(A) ruler (30..65 dB)
    '<text class="td-label" x="24" y="80">RECEIVED AT NEAREST ANIMAL: DB(A)</text>',
    '<rect class="td-boom-off" x="24" y="92" width="368" height="16" rx="4"/>',
    // Ambient pasture zone
    `<rect class="td-field" x="24" y="92" width="${(ambientX - 24).toFixed(1)}" height="16" rx="4"/>`,
    // Measured peak span
    `<rect class="td-bar-pass" x="${ambientX.toFixed(1)}" y="92" width="${Math.max(4, peakX - ambientX).toFixed(1)}" height="16" rx="2"/>`,
    // Hard ceiling marker
    `<line class="td-flight" x1="${ceilingX.toFixed(1)}" y1="84" x2="${ceilingX.toFixed(1)}" y2="118"/>`,
    `<circle class="td-drone" cx="${peakX.toFixed(1)}" cy="100" r="4.5"/>`,
    // Scale labels
    '<text class="td-label-muted" x="24" y="126">30 DB</text>',
    `<text class="td-label" x="${Math.min(peakX - 18, ceilingX - 78).toFixed(1)}" y="138">PEAK ${peakSplDb.toFixed(1)} DB</text>`,
    `<text class="td-label" x="${Math.min(ceilingX + 5, 314).toFixed(1)}" y="126">LIMIT ${ceiling} DB</text>`,
    `<text class="td-label-muted" x="24" y="152">QUIET HEADROOM: ${headroom.toFixed(1)} DB BELOW ENVELOPE CEILING</text>`,
    // Species audiogram pills row
    '<text class="td-label-muted" x="24" y="172">SPECIES HIGH-FREQUENCY HEARING WEIGHTING (4 TO 16 KHZ)</text>',
  ]

  speciesRows.forEach((row, index) => {
    const bx = 20 + index * 96
    const active = row.key === species
    parts.push(
      `<rect class="${active ? 'td-card-accent' : 'td-card'}" x="${bx}" y="180" width="90" height="24" rx="4"/>`,
      `<text class="${active ? 'td-label' : 'td-label-muted'}" x="${bx + 45}" y="195" text-anchor="middle">${esc(row.label)}</text>`,
    )
  })

  parts.push(
    '<text class="td-label-muted" x="210" y="220" text-anchor="middle">CLIMB RATE IS CAPPED LIVE SO ROTOR PITCH NEVER SPIKES ABOVE CEILING</text>',
    '</svg>',
  )

  return parts.join('')
}

/**
 * Cooperative two-drone Brace & Anti-Pincer escape cone schematic.
 *
 * Shows the three hard invariants of `fleet.ts`:
 *  1. Driver-to-Wingman angle <= 120 deg -> >= 240 deg open escape cone
 *  2. Energetic acoustic summing <= maxReceivedSplDb
 *  3. Air-to-air separation >= 16 m horizontal OR >= 10 m vertical
 */
export function renderBraceGeometryDiagram(title = 'Two-drone cooperative Brace geometry and anti-pincer escape cone'): string {
  return [
    `<svg class="herd-schematic tech-diagram" viewBox="0 0 420 232" role="img" aria-label="${esc(title)}" xmlns="http://www.w3.org/2000/svg">`,
    `<title>${esc(title)}</title>`,
    '<rect class="td-map-plate" x="4" y="4" width="412" height="224" rx="8"/>',
    // Open >= 240 degree escape cone shaded in soft crop green
    '<path class="td-field" d="M 218 118 L 138 64 A 96 96 0 1 1 138 172 Z"/>',
    // Prohibited pincer wedge behind mob (<= 120 deg)
    '<path class="td-standoff" d="M 218 118 L 138 64 A 96 96 0 0 0 138 172 Z"/>',
    // Mob centroid & animals
    '<circle class="td-stock" cx="212" cy="112" r="4.2"/>',
    '<circle class="td-stock" cx="224" cy="116" r="4.2"/>',
    '<circle class="td-stock" cx="218" cy="126" r="4.2"/>',
    '<circle class="td-stock" cx="230" cy="108" r="4"/>',
    '<circle class="td-stock" cx="206" cy="122" r="4"/>',
    // Forward open escape arrow
    '<path class="td-retreat" d="M 244 118 L 308 118 M 301 112 L 308 118 L 301 124"/>',
    '<text class="td-label" x="256" y="102">&gt;= 240 DEG</text>',
    '<text class="td-label-muted" x="256" y="138">OPEN ESCAPE CONE</text>',
    // Driver aircraft at rear-left (108, 128)
    '<line class="td-flight" x1="108" y1="128" x2="218" y2="118"/>',
    '<circle class="td-drone-ring" cx="108" cy="128" r="13"/>',
    '<circle class="td-drone" cx="108" cy="128" r="5.5"/>',
    '<text class="td-label" x="22" y="130">DRIVER</text>',
    '<text class="td-label-muted" x="22" y="143">REAR BALANCE</text>',
    // Wingman aircraft at upper flank (148, 56)
    '<line class="td-flight-alt" x1="148" y1="56" x2="218" y2="118"/>',
    '<circle class="td-waypoint" cx="148" cy="56" r="6"/>',
    '<text class="td-label" x="22" y="54">WINGMAN</text>',
    '<text class="td-label-muted" x="22" y="67">HIGH FLANK GUARD</text>',
    // Air-to-air separation line between Driver and Wingman
    '<line class="td-fence" x1="108" y1="128" x2="148" y2="56"/>',
    '<text class="td-label" x="22" y="96">SEP &gt;= 16 M H</text>',
    '<text class="td-label-muted" x="22" y="108">OR &gt;= 10 M V</text>',
    // Pincer angle annotation
    '<text class="td-label" x="150" y="176">MAX PINCER &lt;= 120 DEG</text>',
    // Shared acoustic budget callout
    '<rect class="td-card" x="286" y="18" width="116" height="44" rx="5"/>',
    '<text class="td-label" x="294" y="34">1 SHARED BUDGET</text>',
    '<text class="td-label-muted" x="294" y="50">DB1 + DB2 &lt;= LIMIT</text>',
    '<text class="td-label-muted" x="210" y="218" text-anchor="middle">NEVER SURROUNDS STOCK: BOTH AIRCRAFT SHARE ONE ACOUSTIC CEILING</text>',
    '</svg>',
  ].join('')
}

/**
 * 5-rung deterministic safety escalation ladder schematic.
 *
 * Highlights which rungs were active during the current scenario run so
 * shareholders can immediately see why calm moves stay on rungs 1-2 while
 * difficult or impossible moves climb cleanly to rungs 3-5 and stop safely.
 */
export function renderSafetyLadderDiagram(
  envelope: Envelope,
  status: string,
  easeOffs: number,
  peakAltitudeM: number,
  title = 'Five-rung deterministic safety escalation ladder',
): string {
  const climbed = peakAltitudeM > envelope.minAltitudeM * 1.35
  const eased = easeOffs > 0
  const stopped = status === 'aborted'

  const rungs = [
    { tag: '01', name: 'ACCLIMATE & PROBE', desc: 'Discover live flight zone quietly', active: true },
    { tag: '02', name: 'BALANCED WALK', desc: `Hold <= ${envelope.maxMobSpeedMs} m/s & >= ${envelope.minStandoffM} m`, active: !stopped || easeOffs > 0 },
    { tag: '03', name: 'CLIMB FIRST', desc: `Shed pressure up to ${Math.round(envelope.maxAltitudeM)} m AGL`, active: climbed },
    { tag: '04', name: 'EASE OFF & SETTLE', desc: `Back off & wait ${envelope.settleSeconds} s (${easeOffs}/${envelope.maxEaseOffs})`, active: eased },
    { tag: '05', name: 'QUIET RTH + HUMAN', desc: 'Detour clear of mob & hand off', active: stopped },
  ]

  const parts: string[] = [
    `<svg class="herd-schematic tech-diagram" viewBox="0 0 740 132" role="img" aria-label="${esc(title)}" xmlns="http://www.w3.org/2000/svg">`,
    `<title>${esc(title)}</title>`,
    '<rect class="td-map-plate" x="4" y="4" width="732" height="124" rx="8"/>',
  ]

  rungs.forEach((rung, index) => {
    const x = 16 + index * 144
    const cls = rung.active ? 'td-card-accent' : 'td-card'
    parts.push(
      `<rect class="${cls}" x="${x}" y="18" width="132" height="78" rx="6"/>`,
      `<text class="td-label" x="${x + 10}" y="36">${esc(rung.tag)} ${rung.active ? 'ENGAGED' : 'STANDBY'}</text>`,
      `<text class="td-label" x="${x + 10}" y="54">${esc(rung.name)}</text>`,
      `<text class="td-label-muted" x="${x + 10}" y="74">${esc(rung.desc)}</text>`,
    )
    if (index < rungs.length - 1) {
      const x1 = x + 132
      const x2 = x + 144
      parts.push(
        `<line class="td-flight" x1="${x1}" y1="57" x2="${x2}" y2="57"/>`,
        `<path class="td-retreat" d="M ${x2 - 5} 52 L ${x2 - 1} 57 L ${x2 - 5} 62"/>`,
      )
    }
  })

  const footer = stopped
    ? 'THIS RUN REACHED RUNG 05: CONTROLLER STOPPED INSIDE WELFARE LIMITS AND HANDED OFF TO A PERSON'
    : eased
      ? `THIS RUN USED RUNGS 01 TO 04 (${easeOffs} EASE-OFFS) AND FINISHED CALMLY WITHOUT HITTING ABORT`
      : climbed
        ? 'THIS RUN STAYED CALM ON RUNGS 01 TO 03 USING QUIET HEIGHT RELEASE ALONE'
        : 'THIS RUN FINISHED ON RUNGS 01 TO 02 WITH ZERO EASE-OFFS NEEDED'

  parts.push(
    `<text class="td-label-muted" x="370" y="116" text-anchor="middle">${esc(footer)}</text>`,
    '</svg>',
  )

  return parts.join('')
}

/**
 * Calibrated circular instrument gauge for the Stockmanship Score (0-100).
 */
export function renderScoreGauge(score: number, status: string): string {
  const safeScore = Math.round(clamp(score, 0, 100))
  const radius = 38
  const circumference = 2 * Math.PI * radius
  const dash = (safeScore / 100) * circumference
  const gap = circumference - dash
  const ringClass = status === 'aborted' ? 'herd-gauge-arc-abort' : 'herd-gauge-arc-ok'
  const label = `Stockmanship score ${safeScore} out of 100`

  return [
    `<svg class="herd-gauge" viewBox="0 0 96 96" role="img" aria-label="${esc(label)}" xmlns="http://www.w3.org/2000/svg">`,
    `<title>${esc(label)}</title>`,
    `<circle class="herd-gauge-track" cx="48" cy="48" r="${radius}"/>`,
    `<circle class="herd-gauge-arc ${ringClass}" cx="48" cy="48" r="${radius}"`,
    ` stroke-dasharray="${dash.toFixed(2)} ${gap.toFixed(2)}" transform="rotate(-90 48 48)"/>`,
    `<text class="herd-gauge-num" x="48" y="48" text-anchor="middle" dominant-baseline="central">${safeScore}</text>`,
    '<text class="herd-gauge-sub" x="48" y="66" text-anchor="middle">/ 100</text>',
    '</svg>',
  ].join('')
}
