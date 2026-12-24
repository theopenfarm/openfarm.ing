import { escapeMarkup } from '../markup'
import type { TreeUpdateRecord } from './catalog'

export interface TelemetryChartLabels {
  title: string
  canopyLegend: string
  rainfallLegend: string
}

/**
 * Deterministic server-rendered SVG field-instrument chart of canopy health (%)
 * and rainfall (mm) from a tree's chronological orchard journal entries.
 * Returns empty string when no journal entries carry telemetry readings.
 */
export function renderTreeTelemetrySvg(
  updates: readonly TreeUpdateRecord[],
  labels: TelemetryChartLabels,
): string {
  const chronological = [...updates]
    .filter(item => item.canopyHealthPct !== null || item.rainfallMm !== null)
    .reverse()
    .slice(-12)

  if (chronological.length === 0)
    return ''

  const width = 640
  const height = 210
  const padLeft = 44
  const padRight = 44
  const padTop = 28
  const padBottom = 38
  const plotW = width - padLeft - padRight
  const plotH = height - padTop - padBottom

  const maxRain = Math.max(20, ...chronological.map(item => item.rainfallMm ?? 0))
  const stepX = chronological.length > 1 ? plotW / (chronological.length - 1) : 0
  const xAt = (idx: number) => chronological.length > 1 ? padLeft + idx * stepX : padLeft + plotW / 2
  const yCanopy = (pct: number) => padTop + plotH - (Math.max(0, Math.min(100, pct)) / 100) * plotH
  const barH = (mm: number) => (Math.max(0, mm) / maxRain) * plotH

  const gridLines = [0, 50, 100].map((pct) => {
    const y = yCanopy(pct).toFixed(1)
    return [
      `<line x1="${padLeft}" y1="${y}" x2="${width - padRight}" y2="${y}" stroke="var(--line-soft)" stroke-width="1" />`,
      `<text x="${padLeft - 8}" y="${(Number(y) + 3.5).toFixed(1)}" text-anchor="end" fill="var(--text-3)" font-family="var(--mono)" font-size="10">${pct}%</text>`,
    ].join('')
  }).join('')

  const rainBars = chronological.map((item, idx) => {
    if (item.rainfallMm === null || item.rainfallMm <= 0)
      return ''
    const h = Math.max(2, barH(item.rainfallMm))
    const x = xAt(idx) - 9
    const y = padTop + plotH - h
    return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="18" height="${h.toFixed(1)}" rx="3" fill="var(--accent-wash)" stroke="var(--accent)" stroke-opacity="0.45" stroke-width="1" />`
  }).join('')

  const canopyPoints = chronological
    .map((item, idx) => item.canopyHealthPct !== null ? { x: xAt(idx), y: yCanopy(item.canopyHealthPct), pct: item.canopyHealthPct } : null)
    .filter((pt): pt is { x: number, y: number, pct: number } => pt !== null)

  const polyline = canopyPoints.length >= 2
    ? `<polyline fill="none" stroke="var(--crop)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" points="${canopyPoints.map(pt => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ')}" />`
    : ''

  const dots = canopyPoints.map(pt =>
    `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="4" fill="var(--panel)" stroke="var(--crop)" stroke-width="2.2" />`,
  ).join('')

  const dateLabels = chronological.map((item, idx) => {
    // Keep x-axis readable when there are many entries.
    if (chronological.length > 6 && idx !== 0 && idx !== chronological.length - 1 && idx % 2 !== 0)
      return ''
    const shortDate = item.recordedAt.slice(5, 10) || item.recordedAt.slice(0, 10)
    return `<text x="${xAt(idx).toFixed(1)}" y="${height - 12}" text-anchor="middle" fill="var(--text-3)" font-family="var(--mono)" font-size="10">${escapeMarkup(shortDate)}</text>`
  }).join('')

  const rightAxis = [
    `<text x="${width - padRight + 8}" y="${(padTop + 3.5).toFixed(1)}" text-anchor="start" fill="var(--text-3)" font-family="var(--mono)" font-size="10">${Math.round(maxRain)}mm</text>`,
    `<text x="${width - padRight + 8}" y="${(padTop + plotH + 3.5).toFixed(1)}" text-anchor="start" fill="var(--text-3)" font-family="var(--mono)" font-size="10">0mm</text>`,
  ].join('')

  const legend = [
    `<circle cx="${padLeft + 6}" cy="12" r="3.5" fill="var(--crop)" />`,
    `<text x="${padLeft + 15}" y="15.5" fill="var(--text-2)" font-size="11" font-weight="600">${escapeMarkup(labels.canopyLegend)}</text>`,
    `<rect x="${padLeft + 148}" y="7.5" width="10" height="9" rx="2" fill="var(--accent-wash)" stroke="var(--accent)" stroke-width="1" />`,
    `<text x="${padLeft + 164}" y="15.5" fill="var(--text-2)" font-size="11" font-weight="600">${escapeMarkup(labels.rainfallLegend)}</text>`,
  ].join('')

  return [
    `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeMarkup(labels.title)}" class="w-full h-auto block">`,
    `<title>${escapeMarkup(labels.title)}</title>`,
    legend,
    gridLines,
    rightAxis,
    rainBars,
    polyline,
    dots,
    dateLabels,
    `</svg>`,
  ].join('')
}
