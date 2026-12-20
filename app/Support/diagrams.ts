/**
 * Technical SVG schematics for the marketing pages and capability detail views.
 *
 * Styled exclusively with CSS custom properties from `public/site.css`
 * (`--accent`, `--crop`, `--crop-soft`, `--line`, `--map-bg`, `--panel`,
 * `--text`, `--text-2`, `--text-3`) so every diagram follows light and dark
 * themes automatically with zero JavaScript.
 */

import { translationsFor } from './translations'

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export type DiagramLocale = 'en' | 'de' | 'nl'

/**
 * Three-step loop schematic: Scan (grid flight), Mark (detections), Treat (zones).
 */
export function renderLoopDiagram(stage: 'scan' | 'mark' | 'treat', title: string, locale: DiagramLocale = 'en'): string {
  const fieldPoly = '18,22 214,14 226,96 28,104'
  const scanLabel = locale === 'de' ? 'RTK-RASTER 1,0 CM/PX' : locale === 'nl' ? 'RTK-RASTER 1,0 CM/PX' : 'RTK GRID 1.0 CM/PX'
  const markLabel = locale === 'de' ? 'KONFIDENZ >= 0,75' : locale === 'nl' ? 'ZEKERHEID >= 0,75' : 'CONFIDENCE >= 0.75'
  const treatLabel = locale === 'de' ? 'ISOXML TEILBREITEN' : locale === 'nl' ? 'ISOXML SECTIEBESTURING' : 'ISOXML SECTION CONTROL'

  if (stage === 'scan') {
    return [
      `<svg class="tech-diagram" viewBox="0 0 240 118" role="img" aria-label="${esc(title)}" xmlns="http://www.w3.org/2000/svg">`,
      `<title>${esc(title)}</title>`,
      `<polygon class="td-field" points="${fieldPoly}"/>`,
      // Parallel survey grid lines
      '<path class="td-flight" d="M 38 30 L 204 24 M 204 24 C 212 24 212 42 204 42 L 36 48 M 36 48 C 28 48 28 66 36 66 L 208 60 M 208 60 C 216 60 216 78 208 78 L 40 84"/>',
      // RTK waypoints
      '<circle class="td-waypoint" cx="38" cy="30" r="2.4"/>',
      '<circle class="td-waypoint" cx="204" cy="24" r="2.4"/>',
      '<circle class="td-waypoint" cx="36" cy="48" r="2.4"/>',
      '<circle class="td-waypoint" cx="208" cy="60" r="2.4"/>',
      '<circle class="td-waypoint" cx="40" cy="84" r="2.4"/>',
      // Active drone + sensor footprint
      '<rect class="td-swath" x="112" y="34" width="32" height="22" rx="3"/>',
      '<circle class="td-drone-ring" cx="128" cy="45" r="9"/>',
      '<circle class="td-drone" cx="128" cy="45" r="3.6"/>',
      `<text class="td-label" x="22" y="114">${esc(scanLabel)}</text>`,
      '</svg>',
    ].join('')
  }

  if (stage === 'mark') {
    return [
      `<svg class="tech-diagram" viewBox="0 0 240 118" role="img" aria-label="${esc(title)}" xmlns="http://www.w3.org/2000/svg">`,
      `<title>${esc(title)}</title>`,
      `<polygon class="td-field" points="${fieldPoly}"/>`,
      // Subtle reference grid
      '<line class="td-grid" x1="78" y1="19" x2="82" y2="102"/>',
      '<line class="td-grid" x1="148" y1="16" x2="154" y2="99"/>',
      '<line class="td-grid" x1="23" y1="60" x2="220" y2="54"/>',
      // Detected clusters with confidence rings
      '<circle class="td-ring" cx="62" cy="42" r="11"/>',
      '<circle class="td-dot" cx="62" cy="42" r="3.6"/>',
      '<circle class="td-dot" cx="72" cy="48" r="2.4"/>',
      '<circle class="td-ring" cx="164" cy="36" r="13"/>',
      '<circle class="td-dot" cx="164" cy="36" r="4"/>',
      '<circle class="td-dot" cx="174" cy="43" r="2.6"/>',
      '<circle class="td-dot" cx="155" cy="44" r="2.2"/>',
      '<circle class="td-ring" cx="118" cy="76" r="10"/>',
      '<circle class="td-dot" cx="118" cy="76" r="3.2"/>',
      // Crosshair on highest confidence target
      '<path class="td-crosshair" d="M 164 19 L 164 25 M 164 47 L 164 53 M 147 36 L 153 36 M 175 36 L 181 36"/>',
      `<text class="td-label" x="22" y="114">${esc(markLabel)}</text>`,
      '</svg>',
    ].join('')
  }

  return [
    `<svg class="tech-diagram" viewBox="0 0 240 118" role="img" aria-label="${esc(title)}" xmlns="http://www.w3.org/2000/svg">`,
    `<title>${esc(title)}</title>`,
    `<polygon class="td-field" points="${fieldPoly}"/>`,
    // Boom section grid columns
    '<line class="td-grid" x1="60" y1="20" x2="64" y2="103"/>',
    '<line class="td-grid" x1="100" y1="18" x2="104" y2="101"/>',
    '<line class="td-grid" x1="140" y1="17" x2="144" y2="99"/>',
    '<line class="td-grid" x1="180" y1="15" x2="184" y2="97"/>',
    // Active prescription zones (only where detections clustered)
    '<rect class="td-zone" x="44" y="30" width="38" height="26" rx="3"/>',
    '<rect class="td-zone" x="142" y="24" width="44" height="30" rx="3"/>',
    '<rect class="td-zone" x="102" y="64" width="34" height="24" rx="3"/>',
    // Boom section control indicator bar at bottom
    '<rect class="td-boom-off" x="44" y="96" width="152" height="5" rx="2"/>',
    '<rect class="td-boom-on" x="44" y="96" width="38" height="5" rx="2"/>',
    '<rect class="td-boom-on" x="142" y="96" width="44" height="5" rx="2"/>',
    `<text class="td-label" x="22" y="114">${esc(treatLabel)}</text>`,
    '</svg>',
  ].join('')
}

/**
 * Thermal dawn search schematic for wildlife detection before mowing.
 */
export function renderThermalSearchDiagram(title: string, locale: DiagramLocale = 'en'): string {
  const thermalLabel = locale === 'de'
    ? 'MORGEN-THERMIK  37,4 C  2 PINS LIVE'
    : locale === 'nl'
      ? 'OCHTEND-THERMIEK  37,4 C  2 PINS LIVE'
      : 'DAWN THERMAL  37.4 C  2 PINS LIVE'
  return [
    `<svg class="tech-diagram" viewBox="0 0 240 104" role="img" aria-label="${esc(title)}" xmlns="http://www.w3.org/2000/svg">`,
    `<title>${esc(title)}</title>`,
    '<rect class="td-thermal-bg" x="6" y="6" width="228" height="80" rx="6"/>',
    // Swath scan lines
    '<path class="td-grid" d="M 18 24 L 222 24 M 18 46 L 222 46 M 18 68 L 222 68"/>',
    // Warm fawn signatures
    '<circle class="td-heat-outer" cx="68" cy="36" r="14"/>',
    '<circle class="td-heat-inner" cx="68" cy="36" r="6.5"/>',
    '<circle class="td-dot" cx="68" cy="36" r="2.5"/>',
    '<circle class="td-heat-outer" cx="168" cy="58" r="12"/>',
    '<circle class="td-heat-inner" cx="168" cy="58" r="5.5"/>',
    '<circle class="td-dot" cx="168" cy="58" r="2.2"/>',
    // GPS pin brackets
    '<path class="td-crosshair" d="M 52 24 L 58 24 M 52 24 L 52 30 M 84 48 L 78 48 M 84 48 L 84 42"/>',
    '<path class="td-crosshair" d="M 154 46 L 160 46 M 154 46 L 154 52 M 182 70 L 176 70 M 182 70 L 182 64"/>',
    `<text class="td-label" x="10" y="99">${esc(thermalLabel)}</text>`,
    '</svg>',
  ].join('')
}

/**
 * Non-lethal perimeter and livestock protection schematic.
 *
 * Shows a protected pasture/crop block, perimeter thermal trigger, varied
 * non-lethal aerial approach, hard minimum standoff circle, directional
 * acoustic wave arcs and spotlight cone. Strictly zero contact.
 */
export function renderProtectionDiagram(title: string, locale: DiagramLocale = 'en'): string {
  const c = locale === 'de'
    ? { block: 'GESCHÜTZTER SCHLAG', det: 'ERKANNT', standoff: 'MINDESTABSTAND / KEIN KONTAKT', foot: 'NUR SINNESREIZE: TON + LICHT  |  KEIN KONTAKT' }
    : locale === 'nl'
      ? { block: 'BESCHERMD PERCEEL', det: 'GEDETECTEERD', standoff: 'HARDE AFSTAND / GEEN CONTACT', foot: 'ALLEEN ZINTUIGSIGNALEN: GELUID + LICHT  |  GEEN CONTACT' }
      : { block: 'PROTECTED BLOCK', det: 'DETECTED', standoff: 'HARD STANDOFF / NO CONTACT', foot: 'SENSORY CUES ONLY: AUDIO + LIGHT  |  ZERO CONTACT' }
  return [
    `<svg class="protection-diagram tech-diagram" viewBox="0 0 420 260" role="img" aria-label="${esc(title)}" xmlns="http://www.w3.org/2000/svg">`,
    `<title>${esc(title)}</title>`,
    // Outer perimeter field
    '<rect class="td-map-plate" x="12" y="12" width="396" height="214" rx="8"/>',
    // Protected pasture / crop block on the left
    '<polygon class="td-field" points="28,32 238,26 246,204 34,208"/>',
    // Fence line highlight
    '<line class="td-fence" x1="238" y1="26" x2="246" y2="204"/>',
    // Calm livestock herd inside the protected block
    '<circle class="td-stock" cx="84" cy="96" r="4"/>',
    '<circle class="td-stock" cx="98" cy="108" r="4"/>',
    '<circle class="td-stock" cx="76" cy="118" r="4"/>',
    '<circle class="td-stock" cx="112" cy="94" r="4"/>',
    '<circle class="td-stock" cx="92" cy="128" r="4"/>',
    '<circle class="td-stock" cx="120" cy="116" r="4"/>',
    '<circle class="td-stock" cx="106" cy="136" r="4"/>',
    `<text class="td-label-muted" x="42" y="48">${esc(c.block)}</text>`,
    // Fixed thermal perimeter sensor on fence corner
    '<rect class="td-sensor" x="233" y="34" width="10" height="10" rx="2"/>',
    '<path class="td-sensor-fov" d="M 243 39 L 372 64 L 352 164 Z"/>',
    // Detected intrusion outside the fence
    '<circle class="td-intrusion-ring" cx="342" cy="118" r="14"/>',
    '<circle class="td-dot" cx="342" cy="118" r="4.5"/>',
    `<text class="td-label" x="304" y="148">${esc(c.det)}</text>`,
    // Varied non-lethal approach path from dock
    '<rect class="td-dock" x="44" y="178" width="16" height="16" rx="3"/>',
    '<text class="td-label-muted" x="66" y="190">DOCK</text>',
    '<path class="td-flight" d="M 60 184 C 132 184 190 158 264 114"/>',
    '<path class="td-flight-alt" d="M 60 180 C 122 140 198 86 264 114"/>',
    // Aircraft holding hard minimum standoff
    '<circle class="td-standoff" cx="264" cy="114" r="44"/>',
    // Directional spotlight cone & acoustic waves toward intrusion (never touching)
    '<polygon class="td-beam" points="264,114 328,96 328,134"/>',
    '<path class="td-wave" d="M 284 102 A 22 22 0 0 1 284 126"/>',
    '<path class="td-wave" d="M 294 96 A 32 32 0 0 1 294 132"/>',
    '<path class="td-wave" d="M 304 90 A 42 42 0 0 1 304 138"/>',
    '<circle class="td-drone" cx="264" cy="114" r="5"/>',
    // Retreat arrow away from fence
    '<path class="td-retreat" d="M 358 118 L 392 118 M 384 112 L 392 118 L 384 124"/>',
    `<text class="td-label" x="254" y="174">${esc(c.standoff)}</text>`,
    // Footer telemetry strip
    `<text class="td-label-muted" x="210" y="246" text-anchor="middle">${esc(c.foot)}</text>`,
    '</svg>',
  ].join('')
}

/**
 * Geofenced yard and perimeter intruder detection schematic.
 *
 * Shows a property-line geofence enclosing machinery sheds, fuel bay and gate,
 * a hardware privacy-masked public road outside the boundary, fixed gate
 * thermal trigger, docked verification flight holding observation standoff
 * inside the holding, and encrypted alert handoff. Strictly observe and alert,
 * zero autonomous pursuit or confrontation.
 */
export function renderIntruderDetectionDiagram(title: string, locale: DiagramLocale = 'en'): string {
  const t = translationsFor(locale).diagrams
  return [
    `<svg class="protection-diagram tech-diagram" viewBox="0 0 420 260" role="img" aria-label="${esc(title)}" xmlns="http://www.w3.org/2000/svg">`,
    `<title>${esc(title)}</title>`,
    '<rect class="td-map-plate" x="12" y="12" width="396" height="214" rx="8"/>',
    // Geofenced farmyard and sheds inside property boundary
    '<polygon class="td-field" points="26,28 292,28 292,208 26,208"/>',
    // Property line fence
    '<line class="td-fence" x1="292" y1="28" x2="292" y2="208"/>',
    // Masked public road outside property boundary (shortened cleanly above alert badge)
    '<rect class="td-card" x="304" y="28" width="90" height="118" rx="4"/>',
    '<path class="td-grid" d="M 304 58 L 394 58 M 304 88 L 394 88 M 304 118 L 394 118"/>',
    `<text class="td-label-muted" x="349" y="50" text-anchor="middle">${esc(t.intruderPrivacyMask)}</text>`,
    `<text class="td-label-muted" x="349" y="64" text-anchor="middle">${esc(t.intruderPublicRoad)}</text>`,
    `<text class="td-label-muted" x="349" y="78" text-anchor="middle">${esc(t.intruderNotRecorded)}</text>`,
    // Machinery shed & fuel bay inside yard
    '<rect class="td-card" x="44" y="54" width="76" height="44" rx="4"/>',
    `<text class="td-label-muted" x="82" y="79" text-anchor="middle">${esc(t.intruderMachinery)}</text>`,
    '<rect class="td-card" x="44" y="112" width="68" height="32" rx="4"/>',
    `<text class="td-label-muted" x="78" y="131" text-anchor="middle">${esc(t.intruderFuelBay)}</text>`,
    `<text class="td-label-muted" x="40" y="44">${esc(t.intruderHolding)}</text>`,
    // Fixed gate thermal trigger sensor on perimeter gate
    '<rect class="td-sensor" x="287" y="46" width="10" height="10" rx="2"/>',
    '<path class="td-sensor-fov" d="M 287 51 L 210 88 L 236 164 L 287 154 Z"/>',
    // Intrusion trigger inside the gate
    '<circle class="td-intrusion-ring" cx="256" cy="126" r="14"/>',
    '<circle class="td-dot" cx="256" cy="126" r="4.5"/>',
    '<path class="td-crosshair" d="M 256 106 L 256 112 M 256 140 L 256 146 M 236 126 L 242 126 M 270 126 L 276 126"/>',
    `<text class="td-label" x="218" y="160">${esc(t.intruderGateTrigger)}</text>`,
    // Dock & verification flight holding observation standoff inside property line
    '<rect class="td-dock" x="44" y="176" width="16" height="16" rx="3"/>',
    `<text class="td-label-muted" x="66" y="188">${esc(t.intruderDock)}</text>`,
    '<path class="td-flight" d="M 60 182 C 110 176 144 148 184 106"/>',
    '<circle class="td-standoff" cx="184" cy="106" r="36"/>',
    '<circle class="td-drone" cx="184" cy="106" r="5"/>',
    `<text class="td-label" x="136" y="64">${esc(t.intruderStandoff)}</text>`,
    // Encrypted alert handoff badge cleanly separated below privacy-mask block
    '<rect class="td-card-accent" x="304" y="158" width="90" height="48" rx="4"/>',
    `<text class="td-label" x="349" y="178" text-anchor="middle">${esc(t.intruderAlert)}</text>`,
    `<text class="td-label-muted" x="349" y="193" text-anchor="middle">${esc(t.intruderRecipients)}</text>`,
    // Footer telemetry strip
    `<text class="td-label-muted" x="210" y="246" text-anchor="middle">${esc(t.intruderFoot)}</text>`,
    '</svg>',
  ].join('')
}

/**
 * One airframe, modular payloads schematic.
 *
 * Explains visually why scouting, wildlife rescue, automated herding and
 * non-lethal protection share one open airframe and swap payloads per job.
 */
export function renderPayloadMatrixDiagram(title: string, locale: DiagramLocale = 'en'): string {
  const c = locale === 'de'
    ? {
        airframe: 'GEMEINSAME RTK-PLATTFORM',
        bay: 'SCHNELLWECHSEL-NUTZLASTSCHACHT',
        payloads: [
          { x: 18, label: 'RGB 1 CM/PX', sub: 'Unkraut, Bestand' },
          { x: 162, label: '5-BAND MS', sub: 'Krankheit, N, Boden' },
          { x: 306, label: 'THERMIK', sub: 'Wild, Schutz' },
          { x: 450, label: 'TON + LICHT', sub: 'Hüten, Abwehr' },
        ],
      }
    : locale === 'nl'
      ? {
          airframe: 'GEDEELD RTK-PLATFORM',
          bay: 'SNELWISSEL-NUTTIGE-LAST',
          payloads: [
            { x: 18, label: 'RGB 1 CM/PX', sub: 'Onkruid, opkomst' },
            { x: 162, label: '5-BAND MS', sub: 'Ziekte, N, bodem' },
            { x: 306, label: 'THERMIEK', sub: 'Wild, bewaking' },
            { x: 450, label: 'GELUID + LICHT', sub: 'Drijven, afweren' },
          ],
        }
      : {
          airframe: 'SHARED RTK AIRFRAME',
          bay: 'QUICK-RELEASE PAYLOAD BAY',
          payloads: [
            { x: 18, label: 'RGB 1 CM/PX', sub: 'Weeds, yield, map' },
            { x: 162, label: '5-BAND MS', sub: 'Disease, N, soil' },
            { x: 306, label: 'THERMAL', sub: 'Wildlife, security' },
            { x: 450, label: 'AUDIO + SPOT', sub: 'Herding, deter' },
          ],
        }
  const payloads = c.payloads

  const parts: string[] = [
    `<svg class="tech-diagram" viewBox="0 0 584 214" role="img" aria-label="${esc(title)}" xmlns="http://www.w3.org/2000/svg">`,
    `<title>${esc(title)}</title>`,
    '<rect class="td-map-plate" x="4" y="4" width="576" height="206" rx="8"/>',
    // Top shared airframe bus
    '<rect class="td-field" x="176" y="22" width="232" height="44" rx="6"/>',
    '<circle class="td-drone" cx="204" cy="44" r="5"/>',
    '<circle class="td-drone-ring" cx="204" cy="44" r="11"/>',
    `<text class="td-label" x="226" y="40">${esc(c.airframe)}</text>`,
    `<text class="td-label-muted" x="226" y="54">${esc(c.bay)}</text>`,
    // Distribution rail
    '<line class="td-fence" x1="292" y1="66" x2="292" y2="96"/>',
    '<line class="td-fence" x1="80" y1="96" x2="512" y2="96"/>',
  ]

  for (const payload of payloads) {
    const cx = payload.x + 62
    parts.push(
      `<line class="td-flight" x1="${cx}" y1="96" x2="${cx}" y2="122"/>`,
      `<circle class="td-waypoint" cx="${cx}" cy="122" r="3"/>`,
      `<rect class="td-card" x="${payload.x}" y="128" width="124" height="62" rx="6"/>`,
      `<text class="td-label" x="${payload.x + 10}" y="152">${esc(payload.label)}</text>`,
      `<text class="td-label-muted" x="${payload.x + 10}" y="170">${esc(payload.sub)}</text>`,
    )
  }

  parts.push('</svg>')
  return parts.join('')
}

/**
 * Human-in-the-loop and regulatory gate diagram for How It Works.
 */
export function renderSafetyGateDiagram(title: string, locale: DiagramLocale = 'en'): string {
  const t = translationsFor(locale).diagrams
  const nodes = [
    { x: 16, tag: '01', name: t.gateSensorFlight, sub: t.gateSensorFlightSub, accent: false },
    { x: 158, tag: '02', name: t.gateModelScore, sub: t.gateModelScoreSub, accent: false },
    { x: 300, tag: '03', name: t.gateHuman, sub: t.gateHumanSub, accent: true },
    { x: 442, tag: '04', name: t.gateLogged, sub: t.gateLoggedSub, accent: false },
  ]

  const parts: string[] = [
    `<svg class="tech-diagram" viewBox="0 0 584 128" role="img" aria-label="${esc(title)}" xmlns="http://www.w3.org/2000/svg">`,
    `<title>${esc(title)}</title>`,
    '<rect class="td-map-plate" x="4" y="4" width="576" height="120" rx="8"/>',
  ]

  nodes.forEach((node, index) => {
    const cls = node.accent ? 'td-card-accent' : 'td-card'
    parts.push(
      `<rect class="${cls}" x="${node.x}" y="22" width="124" height="72" rx="6"/>`,
      `<text class="td-label" x="${node.x + 10}" y="42">${esc(node.tag)}</text>`,
      `<text class="td-label" x="${node.x + 10}" y="60">${esc(node.name)}</text>`,
      `<text class="td-label-muted" x="${node.x + 10}" y="78">${esc(node.sub)}</text>`,
    )
    if (index < nodes.length - 1) {
      const x1 = node.x + 124
      const x2 = nodes[index + 1]!.x
      parts.push(
        `<line class="td-flight" x1="${x1}" y1="58" x2="${x2}" y2="58"/>`,
        `<path class="td-retreat" d="M ${x2 - 6} 53 L ${x2 - 1} 58 L ${x2 - 6} 63"/>`,
      )
    }
  })

  parts.push(
    `<text class="td-label-muted" x="18" y="114">${esc(t.gateFoot)}</text>`,
    '</svg>',
  )
  return parts.join('')
}

/**
 * Capability-specific technical schematic for every entry in the catalog.
 */
export function renderCapabilityDiagram(slug: string, title: string, locale: DiagramLocale = 'en'): string {
  if (slug === 'non-lethal-protection')
    return renderProtectionDiagram(title, locale)

  if (slug === 'intruder-detection')
    return renderIntruderDetectionDiagram(title, locale)

  if (slug === 'wildlife-rescue')
    return renderThermalSearchDiagram(title, locale)

  const t = translationsFor(locale).diagrams

  // Multispectral divergence: disease, pest, soil compaction
  if (slug === 'plant-disease-detection' || slug === 'pest-monitoring' || slug === 'soil-compaction') {
    return [
      `<svg class="tech-diagram" viewBox="0 0 360 200" role="img" aria-label="${esc(title)}" xmlns="http://www.w3.org/2000/svg">`,
      `<title>${esc(title)}</title>`,
      '<rect class="td-map-plate" x="6" y="6" width="348" height="188" rx="8"/>',
      '<polygon class="td-field" points="24,26 220,20 228,162 30,168"/>',
      // Divergent stress patches
      '<ellipse class="td-heat-outer" cx="152" cy="76" rx="34" ry="22"/>',
      '<ellipse class="td-heat-inner" cx="152" cy="76" rx="18" ry="11"/>',
      '<circle class="td-dot" cx="152" cy="76" r="3.5"/>',
      '<ellipse class="td-heat-outer" cx="84" cy="126" rx="22" ry="15"/>',
      '<circle class="td-dot" cx="84" cy="126" r="3"/>',
      // Ranked scouting path
      '<path class="td-flight" d="M 38 156 L 84 126 L 152 76"/>',
      '<circle class="td-waypoint" cx="38" cy="156" r="3.2"/>',
      // Right-hand spectral comparison bars
      '<rect class="td-card" x="242" y="26" width="98" height="138" rx="6"/>',
      `<text class="td-label" x="252" y="44">${esc(t.spectralBands)}</text>`,
      '<rect class="td-bar-pass" x="252" y="56" width="76" height="10" rx="2"/>',
      `<text class="td-label-muted" x="252" y="78">${esc(t.spectralBaseline)}</text>`,
      '<rect class="td-bar-review" x="252" y="92" width="46" height="10" rx="2"/>',
      `<text class="td-label-muted" x="252" y="114">${esc(t.spectralAnomaly)}</text>`,
      `<text class="td-label" x="252" y="142">${esc(t.spectralScoutRoute)}</text>`,
      `<text class="td-label-muted" x="252" y="156">${esc(t.spectralZonesRanked)}</text>`,
      `<text class="td-label-muted" x="24" y="185">${esc(t.spectralFoot)}</text>`,
      '</svg>',
    ].join('')
  }

  // Variable rate, terrain, seeding, yield counting
  if (slug === 'precision-fertilisation' || slug === 'field-mapping' || slug === 'drone-seeding' || slug === 'yield-forecasting') {
    return [
      `<svg class="tech-diagram" viewBox="0 0 360 200" role="img" aria-label="${esc(title)}" xmlns="http://www.w3.org/2000/svg">`,
      `<title>${esc(title)}</title>`,
      '<rect class="td-map-plate" x="6" y="6" width="348" height="188" rx="8"/>',
      '<polygon class="td-field" points="24,26 334,22 338,164 28,168"/>',
      // Contoured management zones
      '<path class="td-zone" d="M 48 54 C 110 38 172 52 214 84 C 240 104 202 146 138 148 C 78 150 38 112 48 54 Z"/>',
      '<path class="td-standoff" d="M 218 40 C 276 34 320 62 316 110 C 312 146 254 156 226 132 C 204 114 188 54 218 40 Z"/>',
      // Contour / flow lines
      '<path class="td-grid" d="M 32 76 Q 180 56 332 82"/>',
      '<path class="td-grid" d="M 30 118 Q 184 98 334 124"/>',
      `<text class="td-label" x="86" y="96">${esc(t.zoneHigh)}</text>`,
      `<text class="td-label" x="234" y="96">${esc(t.zoneBase)}</text>`,
      `<text class="td-label-muted" x="24" y="185">${esc(t.zonesFoot)}</text>`,
      '</svg>',
    ].join('')
  }

  // Thermal cold-pocket / irrigation anomaly
  if (slug === 'irrigation-analysis' || slug === 'frost-protection') {
    return [
      `<svg class="tech-diagram" viewBox="0 0 360 200" role="img" aria-label="${esc(title)}" xmlns="http://www.w3.org/2000/svg">`,
      `<title>${esc(title)}</title>`,
      '<rect class="td-map-plate" x="6" y="6" width="348" height="188" rx="8"/>',
      '<polygon class="td-field" points="24,26 334,26 334,162 24,162"/>',
      '<path class="td-grid" d="M 24 60 L 334 60 M 24 94 L 334 94 M 24 128 L 334 128"/>',
      // Thermal anomaly pockets
      '<circle class="td-heat-outer" cx="106" cy="112" r="34"/>',
      '<circle class="td-heat-inner" cx="106" cy="112" r="18"/>',
      '<circle class="td-dot" cx="106" cy="112" r="4"/>',
      '<circle class="td-standoff" cx="256" cy="68" r="28"/>',
      '<circle class="td-waypoint" cx="256" cy="68" r="4"/>',
      `<text class="td-label" x="72" y="156">${esc(t.thermalPocket)}</text>`,
      `<text class="td-label" x="224" y="108">${esc(t.thermalReference)}</text>`,
      `<text class="td-label-muted" x="24" y="185">${esc(t.thermalFoot)}</text>`,
      '</svg>',
    ].join('')
  }

  // Bird deterrence: block cameras + varied approach arcs
  if (slug === 'bird-deterrence') {
    return [
      `<svg class="tech-diagram" viewBox="0 0 360 200" role="img" aria-label="${esc(title)}" xmlns="http://www.w3.org/2000/svg">`,
      `<title>${esc(title)}</title>`,
      '<rect class="td-map-plate" x="6" y="6" width="348" height="188" rx="8"/>',
      '<polygon class="td-field" points="28,32 256,28 260,158 32,162"/>',
      // Crop rows
      '<path class="td-grid" d="M 48 32 L 50 160 M 92 31 L 94 160 M 136 30 L 138 159 M 180 29 L 182 159 M 224 28 L 226 158"/>',
      // Fixed block trigger camera
      '<rect class="td-sensor" x="28" y="34" width="10" height="10" rx="2"/>',
      '<path class="td-sensor-fov" d="M 38 39 L 194 56 L 172 132 Z"/>',
      // Varied flight trajectories
      '<path class="td-flight" d="M 314 146 C 270 112 224 94 176 88"/>',
      '<path class="td-flight-alt" d="M 314 146 C 276 58 228 46 176 88"/>',
      '<rect class="td-dock" x="308" y="140" width="14" height="14" rx="3"/>',
      '<circle class="td-drone" cx="212" cy="96" r="4.5"/>',
      '<circle class="td-intrusion-ring" cx="164" cy="88" r="14"/>',
      '<path class="td-retreat" d="M 164 70 L 164 40 M 158 46 L 164 40 L 170 46"/>',
      `<text class="td-label-muted" x="24" y="185">${esc(t.birdFoot)}</text>`,
      '</svg>',
    ].join('')
  }

  // Pollination support: controlled slow canopy airflow passes
  if (slug === 'pollination-support') {
    return [
      `<svg class="tech-diagram" viewBox="0 0 360 200" role="img" aria-label="${esc(title)}" xmlns="http://www.w3.org/2000/svg">`,
      `<title>${esc(title)}</title>`,
      '<rect class="td-map-plate" x="6" y="6" width="348" height="188" rx="8"/>',
      '<polygon class="td-field" points="28,30 332,30 332,158 28,158"/>',
      '<path class="td-grid" d="M 28 62 L 332 62 M 28 94 L 332 94 M 28 126 L 332 126"/>',
      '<path class="td-flight" d="M 48 46 L 308 46 C 320 46 320 78 308 78 L 52 78 C 40 78 40 110 52 110 L 308 110"/>',
      '<rect class="td-swath" x="150" y="66" width="44" height="24" rx="4"/>',
      '<circle class="td-drone" cx="172" cy="78" r="4.5"/>',
      `<text class="td-label-muted" x="24" y="185">${esc(t.pollinationFoot)}</text>`,
      '</svg>',
    ].join('')
  }

  // Docked fleet, flights as a service, livestock patrols
  if (slug === 'autonomous-network' || slug === 'drone-service' || slug === 'livestock-and-fences') {
    return [
      `<svg class="tech-diagram" viewBox="0 0 360 200" role="img" aria-label="${esc(title)}" xmlns="http://www.w3.org/2000/svg">`,
      `<title>${esc(title)}</title>`,
      '<rect class="td-map-plate" x="6" y="6" width="348" height="188" rx="8"/>',
      // Battery range circle around central dock
      '<circle class="td-standoff" cx="180" cy="96" r="78"/>',
      // Scattered blocks inside coverage radius
      '<polygon class="td-field" points="48,46 122,42 126,96 52,100"/>',
      '<polygon class="td-field" points="228,38 308,44 302,102 232,96"/>',
      '<polygon class="td-field" points="118,124 238,120 244,162 114,164"/>',
      // Patrol tracks from dock
      '<path class="td-flight" d="M 180 96 L 88 70 M 180 96 L 268 70 M 180 96 L 178 142"/>',
      '<rect class="td-dock" x="171" y="87" width="18" height="18" rx="4"/>',
      '<circle class="td-drone" cx="268" cy="70" r="4"/>',
      `<text class="td-label-muted" x="180" y="185" text-anchor="middle">${esc(t.fleetFoot)}</text>`,
      '</svg>',
    ].join('')
  }

  // Sustainability reporting: verified input reduction and audit ledger
  if (slug === 'sustainability-dashboard') {
    return [
      `<svg class="tech-diagram" viewBox="0 0 360 200" role="img" aria-label="${esc(title)}" xmlns="http://www.w3.org/2000/svg">`,
      `<title>${esc(title)}</title>`,
      '<rect class="td-map-plate" x="6" y="6" width="348" height="188" rx="8"/>',
      '<rect class="td-card" x="22" y="24" width="148" height="136" rx="6"/>',
      `<text class="td-label" x="34" y="44">${esc(t.sustainabilityApplied)}</text>`,
      '<rect class="td-boom-off" x="34" y="60" width="122" height="14" rx="3"/>',
      '<rect class="td-bar-review" x="34" y="60" width="22" height="14" rx="3"/>',
      `<text class="td-label-muted" x="34" y="88">${esc(t.sustainabilityHerbicide)}</text>`,
      '<rect class="td-boom-off" x="34" y="104" width="122" height="14" rx="3"/>',
      '<rect class="td-bar-pass" x="34" y="104" width="76" height="14" rx="3"/>',
      `<text class="td-label-muted" x="34" y="132">${esc(t.sustainabilityNitrogen)}</text>`,
      '<rect class="td-card-accent" x="188" y="24" width="150" height="136" rx="6"/>',
      `<text class="td-label" x="200" y="44">${esc(t.sustainabilityEvidence)}</text>`,
      `<text class="td-label-muted" x="200" y="70">${esc(t.sustainabilityLogs)}</text>`,
      `<text class="td-label-muted" x="200" y="92">${esc(t.sustainabilityPrescription)}</text>`,
      `<text class="td-label-muted" x="200" y="114">${esc(t.sustainabilityAsApplied)}</text>`,
      `<text class="td-label" x="200" y="142">${esc(t.sustainabilityExport)}</text>`,
      `<text class="td-label-muted" x="180" y="184" text-anchor="middle">${esc(t.sustainabilityFoot)}</text>`,
      '</svg>',
    ].join('')
  }

  // Field assistant: multi-layer flight + weather + parcel history synthesis
  if (slug === 'field-assistant') {
    return [
      `<svg class="tech-diagram" viewBox="0 0 360 200" role="img" aria-label="${esc(title)}" xmlns="http://www.w3.org/2000/svg">`,
      `<title>${esc(title)}</title>`,
      '<rect class="td-map-plate" x="6" y="6" width="348" height="188" rx="8"/>',
      '<rect class="td-card" x="20" y="26" width="120" height="36" rx="5"/>',
      `<text class="td-label" x="80" y="42" text-anchor="middle">${esc(t.assistantLayers)}</text>`,
      `<text class="td-label-muted" x="80" y="54" text-anchor="middle">${esc(t.assistantLayersSub)}</text>`,
      '<rect class="td-card" x="20" y="74" width="120" height="36" rx="5"/>',
      `<text class="td-label" x="80" y="90" text-anchor="middle">${esc(t.assistantWeather)}</text>`,
      `<text class="td-label-muted" x="80" y="102" text-anchor="middle">${esc(t.assistantSprayWindows)}</text>`,
      '<rect class="td-card" x="20" y="122" width="120" height="36" rx="5"/>',
      `<text class="td-label" x="80" y="138" text-anchor="middle">${esc(t.assistantHistory)}</text>`,
      `<text class="td-label-muted" x="80" y="150" text-anchor="middle">${esc(t.assistantSeasons)}</text>`,
      '<path class="td-flight" d="M 140 44 L 182 92 M 140 92 L 182 92 M 140 140 L 182 92"/>',
      '<rect class="td-card-accent" x="182" y="42" width="156" height="104" rx="6"/>',
      `<text class="td-label" x="194" y="64">${esc(t.assistantBrief)}</text>`,
      `<text class="td-label-muted" x="194" y="88">${esc(t.assistantNorth)}</text>`,
      `<text class="td-label-muted" x="194" y="108">${esc(t.assistantSouth)}</text>`,
      `<text class="td-label-muted" x="194" y="128">${esc(t.assistantEvidence)}</text>`,
      `<text class="td-label-muted" x="180" y="184" text-anchor="middle">${esc(t.assistantFoot)}</text>`,
      '</svg>',
    ].join('')
  }

  return renderSafetyGateDiagram(title, locale)
}
