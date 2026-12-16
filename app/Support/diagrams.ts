/**
 * Technical SVG schematics for the marketing pages and capability detail views.
 *
 * Styled exclusively with CSS custom properties from `public/site.css`
 * (`--accent`, `--crop`, `--crop-soft`, `--line`, `--map-bg`, `--panel`,
 * `--text`, `--text-2`, `--text-3`) so every diagram follows light and dark
 * themes automatically with zero JavaScript.
 */

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * Three-step loop schematic: Scan (grid flight), Mark (detections), Treat (zones).
 */
export function renderLoopDiagram(stage: 'scan' | 'mark' | 'treat', title: string): string {
  const fieldPoly = '18,22 214,14 226,96 28,104'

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
      '<text class="td-label" x="22" y="114">RTK GRID 1.0 CM/PX</text>',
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
      '<text class="td-label" x="22" y="114">CONFIDENCE >= 0.82</text>',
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
    '<text class="td-label" x="22" y="114">ISOXML SECTION CONTROL</text>',
    '</svg>',
  ].join('')
}

/**
 * Thermal dawn search schematic for wildlife detection before mowing.
 */
export function renderThermalSearchDiagram(title: string): string {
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
    '<text class="td-label" x="10" y="99">DAWN THERMAL  37.4 C  2 PINS LIVE</text>',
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
export function renderProtectionDiagram(title: string): string {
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
    '<text class="td-label-muted" x="42" y="48">PROTECTED BLOCK</text>',
    // Fixed thermal perimeter sensor on fence corner
    '<rect class="td-sensor" x="233" y="34" width="10" height="10" rx="2"/>',
    '<path class="td-sensor-fov" d="M 243 39 L 372 64 L 352 164 Z"/>',
    // Detected intrusion outside the fence
    '<circle class="td-intrusion-ring" cx="342" cy="118" r="14"/>',
    '<circle class="td-dot" cx="342" cy="118" r="4.5"/>',
    '<text class="td-label" x="304" y="148">DETECTED</text>',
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
    '<text class="td-label" x="220" y="174">HARD STANDOFF / NO CONTACT</text>',
    // Footer telemetry strip
    '<text class="td-label" x="14" y="246">SENSORY CUES ONLY: DIRECTIONAL AUDIO + LIGHT + VARIED PATH  |  ZERO CONTACT</text>',
    '</svg>',
  ].join('')
}
