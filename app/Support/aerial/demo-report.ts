import type { FieldReport } from '../catalog'
import { escapeMarkup } from '../markup'
import { AERIAL_SOURCES, PHOTO_HEIGHT, PHOTO_WIDTH } from './sources'

/**
 * The demonstration field of the public field report on a photo of the ground
 * it is laid out on. The photo is a file of the site: Bavaria's survey
 * authority publishes it as open data, taken for 12.72494,48.8126 to
 * 12.73664,48.81838.
 */
export const REPORT_PHOTO = '/images/photos/lindenbach-from-above.webp'
/** Where the field's own square, 0 to 1 on each axis, lies on that photo, in its pixels. */
const SQUARE = { left: 286.3, top: 92, size: 1016.5 }

const at = (x: number, y: number) => `${(SQUARE.left + x * SQUARE.size).toFixed(1)} ${(SQUARE.top + y * SQUARE.size).toFixed(1)}`

export function reportFromAbove(report: FieldReport, title: string) {
  const { credit, licence, licenceUrl } = AERIAL_SOURCES['de-by']!
  const outline = `M${report.boundary.map(([x, y]) => at(Number(x), Number(y))).join('L')}Z`
  const zones = report.zones.filter(zone => [zone.x, zone.y, zone.w, zone.h].every(Number.isFinite))
    .map(zone => `M${at(zone.x, zone.y)}h${(zone.w * SQUARE.size).toFixed(1)}v${(zone.h * SQUARE.size).toFixed(1)}h${(-zone.w * SQUARE.size).toFixed(1)}Z`).join('')
  const xs = report.boundary.map(([x]) => Number(x))
  const ys = report.boundary.map(([, y]) => Number(y))
  const middle = (values: number[], start: number, of: number) => Number(((start + (Math.min(...values) + Math.max(...values)) / 2 * SQUARE.size) / of * 100).toFixed(1))
  return {
    credit,
    licence,
    licenceUrl,
    left: middle(xs, SQUARE.left, PHOTO_WIDTH),
    top: middle(ys, SQUARE.top, PHOTO_HEIGHT),
    svg: `<svg class="aerial-marks" viewBox="0 0 ${PHOTO_WIDTH} ${PHOTO_HEIGHT}" role="img" aria-label="${escapeMarkup(title)}"><clipPath id="report-field"><path d="${outline}"/></clipPath><path d="${zones}" clip-path="url(#report-field)" style="fill:rgb(224 122 62 / 0.55)"/><path d="${outline}" class="aerial-edge"/><path d="${outline}" class="aerial-field"/></svg>`,
  }
}
