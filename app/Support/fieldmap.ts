import type { FieldImagery, FieldReport } from './catalog'
import type { SiteLocale } from './translations'
import { formatNumber } from './translations'
import { escapeMarkup } from './markup'
import { REVIEW_BELOW_CONFIDENCE } from './review-threshold'

/**
 * Renders the demonstration field as SVG, server side, from the flight record.
 */

export interface FieldMapOptions {
  /** Which layers to draw. Detail pages use subsets to make one point at a time. */
  showDetections?: boolean
  showZones?: boolean
  /**
   * Draw sprayer tramline corridors. Defaults to `report.sample === true` so
   * real customer holdings do not get fictional demo tramlines overlaid.
   */
  showTramlines?: boolean
  showImagery?: boolean
  markerScale?: number
  /** Optional unique id seed when multiple maps share a title on one page. */
  id?: string
  /** Accessible description. Required: the map carries real information. */
  title: string
}

function boundaryPath(boundary: [number, number][]): string {
  const valid = boundary.filter(
    point => Array.isArray(point) && point.length >= 2 && Number.isFinite(point[0]) && Number.isFinite(point[1]),
  )
  if (valid.length === 0)
    return 'M 0 0 L 1 0 L 1 1 L 0 1 Z'

  return `${valid.map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${x.toFixed(4)} ${y.toFixed(4)}`).join(' ')} Z`
}

/** Escape anything that reaches an attribute or a text node. */
function imageryLayer(imagery: FieldImagery, clipId: string): string {
  if (!/^(\/[^/]|https:\/\/)/.test(imagery.url) || imagery.url.includes('..'))
    return ''

  const [minX, minY, maxX, maxY] = imagery.bounds
  const width = maxX - minX
  const height = maxY - minY

  if (!Number.isFinite(minX) || !Number.isFinite(minY) || !(width > 0) || !(height > 0))
    return ''

  return [
    `<g clip-path="url(#${clipId})">`,
    `<image class="orthomosaic" href="${escapeMarkup(imagery.url)}"`,
    ` x="${minX}" y="${minY}" width="${width}" height="${height}"`,
    ' preserveAspectRatio="none"/>',
    '</g>',
  ].join('')
}

export function renderFieldMap(report: FieldReport, options: FieldMapOptions): string {
  const {
    showDetections = true,
    showZones = true,
    showTramlines = report.sample === true,
    showImagery = false,
    markerScale = 1,
    id,
    title,
  } = options

  const safeScale = Number.isFinite(markerScale) && markerScale > 0 ? markerScale : 1
  const clipId = `field-clip-${Math.abs(hash(id ?? `${title}:${report.field}`))}`
  const parts: string[] = []
  const imagery = showImagery && report.imagery ? imageryLayer(report.imagery, clipId) : ''

  parts.push(`<defs><clipPath id="${clipId}"><path d="${boundaryPath(report.boundary)}"/></clipPath></defs>`)
  parts.push(`<path class="boundary" d="${boundaryPath(report.boundary)}"/>`)

  if (imagery)
    parts.push(imagery)

  if (showTramlines) {
    const lanes = [0.24, 0.42, 0.61, 0.79]
    const lines = lanes
      .map(x => `<line class="tramline" x1="${x}" y1="0" x2="${x}" y2="1"/>`)
      .join('')
    parts.push(`<g clip-path="url(#${clipId})">${lines}</g>`)
  }

  if (showZones && report.zones.length > 0) {
    const rects = report.zones
      .filter(z => [z.x, z.y, z.w, z.h].every(Number.isFinite))
      .map(z => `<rect class="zone" x="${Number(z.x)}" y="${Number(z.y)}" width="${Number(z.w)}" height="${Number(z.h)}"/>`)
      .join('')
    parts.push(`<g clip-path="url(#${clipId})">${rects}</g>`)
  }

  if (showDetections && report.detections.length > 0) {
    const dots = report.detections
      .filter(d => [d.x, d.y, d.area_m2, d.confidence].every(Number.isFinite))
      .map((d) => {
        const r = Math.min(0.014, Math.max(0.0035, Math.sqrt(Math.max(0, d.area_m2)) / 2600)) * safeScale
        const opacity = 0.55 + Math.min(1, Math.max(0, d.confidence)) * 0.45
        return `<circle class="detection" cx="${Number(d.x)}" cy="${Number(d.y)}" r="${r.toFixed(5)}" fill-opacity="${opacity.toFixed(2)}"/>`
      })
      .join('')
    parts.push(`<g clip-path="url(#${clipId})">${dots}</g>`)
  }

  const classes = imagery ? 'fieldmap fieldmap-imagery' : 'fieldmap'

  return [
    `<svg class="${classes}" viewBox="0 0 1 1" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${escapeMarkup(title)}" xmlns="http://www.w3.org/2000/svg">`,
    `<title>${escapeMarkup(title)}</title>`,
    ...parts,
    '</svg>',
  ].join('')
}

export interface MapSwitchOptions extends FieldMapOptions {
  planLabel?: string
  imageryLabel?: string
  groupLabel?: string
}

/**
 * The map with a plan/imagery switch over it, when the flight has a stitch.
 *
 * Uses a semantic `<fieldset>` + `<legend class="sr-only">` wrapping the radio
 * inputs and labels so screen readers announce the radio group cleanly without
 * an invalid empty `role="radiogroup"`.
 */
export function renderFieldMapSwitch(report: FieldReport, options: MapSwitchOptions): string {
  const {
    planLabel = '{t:fieldReport.viewPlan}',
    imageryLabel = '{t:fieldReport.viewImagery}',
    groupLabel = '{t:fieldReport.mapViewLabel}',
    ...mapOptions
  } = options

  const wanted = mapOptions.showImagery !== false
  const map = renderFieldMap(report, { ...mapOptions, showImagery: wanted })

  if (!report.imagery || !wanted)
    return map

  const id = `mapview-${Math.abs(hash(options.id ?? `${options.title}:${report.field}`))}`

  return [
    '<fieldset class="mapswitch">',
    `<legend class="sr-only">${escapeMarkup(groupLabel)}</legend>`,
    `<input type="radio" class="mapswitch-input mapswitch-input-plan" name="${id}" id="${id}-plan" checked>`,
    `<input type="radio" class="mapswitch-input mapswitch-input-imagery" name="${id}" id="${id}-imagery">`,
    '<div class="mapswitch-tabs">',
    `<label class="mapswitch-tab mapswitch-tab-plan" for="${id}-plan">${escapeMarkup(planLabel)}</label>`,
    `<label class="mapswitch-tab mapswitch-tab-imagery" for="${id}-imagery">${escapeMarkup(imageryLabel)}</label>`,
    '</div>',
    map,
    '</fieldset>',
  ].join('')
}

/** Stable id suffix so two maps on one page cannot share a clipPath. */
function hash(value: string): number {
  let h = 2166136261
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h | 0
}

/** A field's area figures, written as the reader's language writes numbers. */
export interface FieldFigures {
  hectares: string
  treated: string
  untreated: string
  treatedPercent: string
  untreatedPercent: string
}

export function fieldFigures(report: FieldReport, locale: SiteLocale): FieldFigures {
  const rawPct = Number(report.treatedPercent)
  const pct = Number.isFinite(rawPct) ? Math.max(0, Math.min(100, rawPct)) : 0
  return {
    hectares: formatNumber(report.hectares, locale),
    treated: formatNumber(report.treatedHectares, locale),
    untreated: formatNumber(Math.max(0, report.hectares - report.treatedHectares), locale),
    treatedPercent: formatNumber(pct, locale, 1),
    untreatedPercent: formatNumber(100 - pct, locale, 1),
  }
}

/** A compact bar showing treated ground against the rest of the field. */
export function renderTreatedBar(report: FieldReport, locale: SiteLocale = 'en'): string {
  const rawPct = Number(report.treatedPercent)
  const pct = Number.isFinite(rawPct) ? Math.max(0, Math.min(100, rawPct)) : 0
  const figures = fieldFigures(report, locale)
  const label = `${figures.treated} / ${figures.hectares} ha (${figures.treatedPercent}%)`
  return [
    '<svg viewBox="0 0 100 6" preserveAspectRatio="none" role="img"',
    ` aria-label="${escapeMarkup(label)}"`,
    ' style="width:100%;height:0.5rem;display:block;border-radius:3px;overflow:hidden" xmlns="http://www.w3.org/2000/svg">',
    `<title>${escapeMarkup(label)}</title>`,
    '<rect x="0" y="0" width="100" height="6" fill="var(--crop-soft)"/>',
    `<rect x="0" y="0" width="${pct.toFixed(2)}" height="6" fill="var(--accent)"/>`,
    '</svg>',
  ].join('')
}

/**
 * Model confidence distribution computed directly from the flight's detections.
 * Uses a diagonal hatch overlay on the review bar so red-green color-blind
 * readers can distinguish review vs accepted bars without relying on hue alone.
 */
export function renderConfidenceHistogram(report: FieldReport, title?: string): string {
  const gate = Math.round(REVIEW_BELOW_CONFIDENCE * 100)
  const step = (100 - gate) / 4
  const buckets = [
    { label: `<${gate}%`, min: 0, max: REVIEW_BELOW_CONFIDENCE, review: true },
    ...[0, 1, 2, 3].map((index) => {
      const from = gate + index * step
      // The last bar is closed at the top, so a score of exactly 1 is counted.
      return { label: `${from}-${from + step}%`, min: from / 100, max: index === 3 ? 1.01 : (from + step) / 100, review: false }
    }),
  ]

  const validDetections = report.detections.filter(d => Number.isFinite(d.confidence) && d.confidence >= 0 && d.confidence <= 1)
  const counts = buckets.map(bucket =>
    validDetections.filter(d => d.confidence >= bucket.min && d.confidence < bucket.max).length,
  )
  const maxCount = Math.max(1, ...counts)
  const label = title ?? `{t:fieldReport.confidenceChartTitle} (${validDetections.length})`
  const hatchId = `hist-hatch-${Math.abs(hash(label))}`

  const barWidth = 44
  const gap = 14
  const left = 14
  const baseY = 86
  const maxBarH = 56

  const parts: string[] = [
    `<svg class="tech-diagram" viewBox="0 0 310 116" role="img" aria-label="${escapeMarkup(label)}" xmlns="http://www.w3.org/2000/svg">`,
    `<title>${escapeMarkup(label)}</title>`,
    `<defs><pattern id="${hatchId}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="var(--bg)" stroke-opacity="0.38" stroke-width="1.5"/></pattern></defs>`,
    '<rect class="td-map-plate" x="2" y="2" width="306" height="112" rx="6"/>',
    `<line class="td-grid" x1="12" y1="${baseY}" x2="298" y2="${baseY}"/>`,
  ]

  buckets.forEach((bucket, index) => {
    const count = counts[index] ?? 0
    const h = count > 0 ? Math.max(6, Math.round((count / maxCount) * maxBarH)) : 2
    const x = left + index * (barWidth + gap)
    const y = baseY - h
    const barClass = bucket.review ? 'td-bar-review' : 'td-bar-pass'
    parts.push(
      `<rect class="${barClass}" x="${x}" y="${y}" width="${barWidth}" height="${h}" rx="3"/>`,
      ...(bucket.review ? [`<rect x="${x}" y="${y}" width="${barWidth}" height="${h}" rx="3" fill="url(#${hatchId})"/>`] : []),
      `<text class="td-label" x="${x + barWidth / 2}" y="${Math.max(20, y - 4)}" text-anchor="middle">${count}</text>`,
      `<text class="td-label-muted" x="${x + barWidth / 2}" y="${baseY + 15}" text-anchor="middle">${escapeMarkup(bucket.label)}</text>`,
    )
  })

  const thresholdX = left + barWidth + gap / 2
  parts.push(
    `<line class="td-flight" x1="${thresholdX}" y1="16" x2="${thresholdX}" y2="${baseY + 4}"/>`,
    `<text class="td-label-muted" x="${thresholdX + 4}" y="15">${gate}% GATE</text>`,
    '</svg>',
  )

  return parts.join('')
}

/**
 * Stacked area bar for high, medium and low severity weed area.
 * Includes a diagonal hatch overlay on the high-severity segment and 1-unit
 * background separators so segments remain distinct for color-blind viewers.
 */
export function renderSeverityBar(report: FieldReport): string {
  const validArea = (value: unknown) => {
    const n = Number(value)
    return Number.isFinite(n) && n > 0 ? n : 0
  }
  const high = report.detections.filter(d => d.severity === 'high').reduce((sum, d) => sum + validArea(d.area_m2), 0)
  const medium = report.detections.filter(d => d.severity === 'medium').reduce((sum, d) => sum + validArea(d.area_m2), 0)
  const low = report.detections.filter(d => d.severity === 'low').reduce((sum, d) => sum + validArea(d.area_m2), 0)
  const rawTotal = high + medium + low
  const highPct = rawTotal > 0 ? (high / rawTotal) * 100 : 0
  const medPct = rawTotal > 0 ? (medium / rawTotal) * 100 : 0
  const lowPct = rawTotal > 0 ? Math.max(0, 100 - highPct - medPct) : 0
  const label = `${Math.round(high)} m² / ${Math.round(medium)} m² / ${Math.round(low)} m²`
  const hatchId = `sev-hatch-${Math.abs(hash(`${report.field}:${rawTotal}`))}`

  return [
    `<svg viewBox="0 0 100 6" preserveAspectRatio="none" role="img" aria-label="${escapeMarkup(label)}"`,
    ' style="width:100%;height:0.5rem;display:block;border-radius:3px;overflow:hidden" xmlns="http://www.w3.org/2000/svg">',
    `<title>${escapeMarkup(label)}</title>`,
    `<defs><pattern id="${hatchId}" width="3" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(35)"><line x1="0" y1="0" x2="0" y2="6" stroke="var(--bg)" stroke-opacity="0.45" stroke-width="1"/></pattern></defs>`,
    '<rect x="0" y="0" width="100" height="6" fill="var(--crop-soft)"/>',
    `<rect x="0" y="0" width="${highPct.toFixed(2)}" height="6" fill="var(--accent)"/>`,
    `<rect x="0" y="0" width="${highPct.toFixed(2)}" height="6" fill="url(#${hatchId})"/>`,
    `<rect x="${highPct.toFixed(2)}" y="0" width="${medPct.toFixed(2)}" height="6" fill="var(--crop)"/>`,
    ...(highPct > 0 && medPct > 0 ? [`<line x1="${highPct.toFixed(2)}" y1="0" x2="${highPct.toFixed(2)}" y2="6" stroke="var(--bg)" stroke-width="0.9"/>`] : []),
    `<rect x="${(highPct + medPct).toFixed(2)}" y="0" width="${lowPct.toFixed(2)}" height="6" fill="var(--line)"/>`,
    ...(medPct > 0 && lowPct > 0 ? [`<line x1="${(highPct + medPct).toFixed(2)}" y1="0" x2="${(highPct + medPct).toFixed(2)}" y2="6" stroke="var(--bg)" stroke-width="0.9"/>`] : []),
    '</svg>',
  ].join('')
}
