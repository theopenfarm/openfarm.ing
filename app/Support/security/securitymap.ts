import type { PrivacyMaskPolygon } from './privacy'

/**
 * Server-side SVG renderer for the Farm & Property Security tactical map.
 *
 * Draws the holding boundary, cross-hatched GDPR hardware privacy masks over
 * public roads and neighbouring houses, perimeter sensors, Livestock Guardian
 * Dogs, verified standoff drone orbit, OFR-1 ground rover track, and
 * directional acoustic cone clipped away from quiet neighbour zones.
 */

export interface SecurityMapPoint {
  x: number
  y: number
  label: string
  kind: 'sensor' | 'trigger' | 'guardian_dog' | 'threat' | 'dock' | 'drone' | 'rover' | 'neighbour'
}

export interface SecurityMapInput {
  id: string
  title: string
  propertyBoundary: [number, number][]
  privacyMasks: PrivacyMaskPolygon[]
  points: SecurityMapPoint[]
  droneTrack?: [number, number][]
  roverTrack?: [number, number][]
  standoffRing?: { cx: number, cy: number, r: number, label: string }
  acousticCone?: { origin: [number, number], bearingDeg: number, spreadDeg: number, length: number }
}

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function ringPath(ring: [number, number][]): string {
  const valid = ring.filter(pt => Number.isFinite(pt[0]) && Number.isFinite(pt[1]))
  if (valid.length < 3)
    return ''
  return `${valid.map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${(x * 640).toFixed(1)} ${(y * 400).toFixed(1)}`).join(' ')} Z`
}

function linePath(points: [number, number][]): string {
  const valid = points.filter(pt => Number.isFinite(pt[0]) && Number.isFinite(pt[1]))
  if (valid.length < 2)
    return ''
  return valid.map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${(x * 640).toFixed(1)} ${(y * 400).toFixed(1)}`).join(' ')
}

function conePath(cone: NonNullable<SecurityMapInput['acousticCone']>): string {
  const ox = cone.origin[0] * 640
  const oy = cone.origin[1] * 400
  const len = cone.length * 400
  const a1 = ((cone.bearingDeg - cone.spreadDeg / 2 - 90) * Math.PI) / 180
  const a2 = ((cone.bearingDeg + cone.spreadDeg / 2 - 90) * Math.PI) / 180
  const x1 = ox + Math.cos(a1) * len
  const y1 = oy + Math.sin(a1) * len
  const x2 = ox + Math.cos(a2) * len
  const y2 = oy + Math.sin(a2) * len
  return `M ${ox.toFixed(1)} ${oy.toFixed(1)} L ${x1.toFixed(1)} ${y1.toFixed(1)} A ${len.toFixed(1)} ${len.toFixed(1)} 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)} Z`
}

export function renderSecurityMap(input: SecurityMapInput): string {
  const hatchId = `sec-mask-${input.id.replace(/[^a-z0-9-]/gi, '')}`
  const parts: string[] = [
    `<svg class="h-auto w-full tech-diagram" viewBox="0 0 640 400" role="img" aria-label="${esc(input.title)}" xmlns="http://www.w3.org/2000/svg">`,
    `<title>${esc(input.title)}</title>`,
    `<defs><pattern id="${hatchId}" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="8" stroke="var(--text-3)" stroke-opacity="0.32" stroke-width="1.5"/></pattern></defs>`,
    '<rect class="td-map-plate" x="2" y="2" width="636" height="396" rx="8"/>',
  ]

  // GDPR hardware privacy masks (public roads & neighbour houses).
  for (const mask of input.privacyMasks) {
    const d = ringPath(mask.ring)
    if (!d)
      continue
    parts.push(
      `<path d="${d}" fill="url(#${hatchId})" stroke="var(--text-3)" stroke-width="1" stroke-dasharray="4 3"/>`,
    )
    const cx = (mask.ring.reduce((s, p) => s + p[0], 0) / mask.ring.length) * 640
    const cy = (mask.ring.reduce((s, p) => s + p[1], 0) / mask.ring.length) * 400
    parts.push(`<text class="td-label-muted" x="${cx.toFixed(1)}" y="${cy.toFixed(1)}" text-anchor="middle">${esc(mask.label)}</text>`)
  }

  // Registered property boundary geofence.
  const boundary = ringPath(input.propertyBoundary)
  if (boundary) {
    parts.push(`<path d="${boundary}" fill="var(--crop-soft)" fill-opacity="0.22" stroke="var(--crop)" stroke-width="2"/>`)
  }

  // Directional acoustic cone (shaped away from neighbour quiet zones).
  if (input.acousticCone) {
    parts.push(`<path d="${conePath(input.acousticCone)}" fill="var(--accent)" fill-opacity="0.16" stroke="var(--accent)" stroke-width="1" stroke-dasharray="3 3"/>`)
  }

  // Hard observation/deterrence standoff circle.
  if (input.standoffRing) {
    const cx = input.standoffRing.cx * 640
    const cy = input.standoffRing.cy * 400
    const r = input.standoffRing.r * 400
    parts.push(
      `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r.toFixed(1)}" fill="none" stroke="var(--accent)" stroke-width="1.5" stroke-dasharray="5 4"/>`,
      `<text class="td-label-muted" x="${cx.toFixed(1)}" y="${(cy - r - 6).toFixed(1)}" text-anchor="middle">${esc(input.standoffRing.label)}</text>`,
    )
  }

  // OFR-1 ground rover track.
  if (input.roverTrack && input.roverTrack.length >= 2) {
    parts.push(`<path d="${linePath(input.roverTrack)}" fill="none" stroke="var(--crop)" stroke-width="2.2" stroke-dasharray="6 3"/>`)
  }

  // Docked drone standoff track.
  if (input.droneTrack && input.droneTrack.length >= 2) {
    parts.push(`<path d="${linePath(input.droneTrack)}" fill="none" stroke="var(--accent)" stroke-width="2.2"/>`)
  }

  // Points of interest.
  for (const pt of input.points) {
    const cx = pt.x * 640
    const cy = pt.y * 400
    let fill = 'var(--text-2)'
    let radius = 4.5
    if (pt.kind === 'threat') {
      fill = '#d94826'
      radius = 6.5
    }
    else if (pt.kind === 'trigger') {
      fill = 'var(--accent)'
      radius = 5.5
    }
    else if (pt.kind === 'drone' || pt.kind === 'rover') {
      fill = 'var(--crop)'
      radius = 6
    }
    else if (pt.kind === 'guardian_dog') {
      fill = '#2c7a5b'
      radius = 5.5
    }
    else if (pt.kind === 'dock') {
      fill = 'var(--text)'
      radius = 5.5
    }
    parts.push(
      `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${radius}" fill="${fill}" stroke="var(--bg)" stroke-width="1.5"/>`,
      `<text class="td-label" x="${(cx + 8).toFixed(1)}" y="${(cy + 3.5).toFixed(1)}">${esc(pt.label)}</text>`,
    )
  }

  parts.push('</svg>')
  return parts.join('')
}
