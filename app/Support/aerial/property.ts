import type { LonLat } from '../geospatial/parcel-import'
import type { GroundField } from './ground'
import type { GroundBox } from './sources'
import { db } from '@stacksjs/database'
import { fieldScope } from '../dashboard'
import { fromFieldSpace } from '../geospatial/parcel-import'
import { parseExclusions, parseGates } from '../herding/moves/inputs'
import { countText, fillPlaceholders, formatFigure, pageTranslations } from '../translations'
import { METRES_PER_DEGREE } from '../geospatial/great-circle'
import { groundOf } from './ground'
import { photosOf } from './photos'
import { AERIAL_SOURCES, PHOTO_HEIGHT, PHOTO_WIDTH } from './sources'

/**
 * A holding seen from above, marked up: every field outlined, numbered and
 * named, a bright line around the holding, its gates, no-fly areas, open
 * findings and herds.
 *
 * Positions are given twice: in the photo's own pixels for the drawing, and
 * in percent for labels, which keep their size however large the photo is
 * shown.
 */

/** How far outside the fields the line around the holding runs, on the ground. */
const HALO_M = 12
/** How thick it is drawn, in the photo's pixels. */
const HALO_WIDTH = 8
/** Findings beyond this many would hide the fields. */
const MAX_FINDINGS = 80

type Row = Record<string, any>

export interface MarkedField {
  id: number
  /** The number on the photo and in the list next to it. */
  number: number
  name: string
  crop: string
  hectares: number
  /** An SVG path; empty when only a position is known. */
  path: string
  left: number
  top: number
  herds: Array<{ name: string, head: number }>
}

export interface MarkedPhoto {
  /** Null while there is no photo: the outlines are then drawn on plain ground. */
  photo: { id: number, url: string, credit: string, licence: string, licenceUrl: string } | null
  /** No authority was asked yet, or none answered: another try follows. */
  pending: boolean
  key: string
  width: number
  height: number
  fields: MarkedField[]
  halo: { outer: number, inner: number }
  gates: Array<{ x: number, y: number }>
  exclusions: string[]
  findings: Array<{ id: number, x: number, y: number, label: string, severity: string }>
  scale: { metres: number, width: number }
}

/** What the viewer may see: null for all fields, a list for some, an empty one for none. */
export interface PropertyReach {
  fields: number[] | null
  detections: number[] | null
  herds: boolean
  /** Only these findings, for a page that lists them. */
  findingIds?: readonly number[]
}

/** From a place on the ground to the photo's pixels. The photo's edges are its box, so this is exact. */
export function placer([west, south, east, north]: GroundBox): (at: LonLat) => [number, number] {
  return ([lon, lat]) => [
    Number(((lon - west) / (east - west) * PHOTO_WIDTH).toFixed(1)),
    Number(((north - lat) / (north - south) * PHOTO_HEIGHT).toFixed(1)),
  ]
}

const LABEL = { left: -40, right: 230, up: 34, down: 34 }
const LABEL_MOVES = [[0, 0], [0, -70], [0, 70], [-90, 0], [90, 0], [-90, -70], [90, -70], [-90, 70], [90, 70], [0, -130], [0, 130]] as const

/** A place for a field's label, inside the field, that hides as few findings as can be. */
export function labelPlace(at: readonly [number, number], ring: readonly (readonly [number, number])[], dots: readonly (readonly [number, number])[]): [number, number] {
  const inside = ([x, y]: readonly [number, number]) => ring.reduce((within, [ax, ay], i) => {
    const [bx, by] = ring[(i + ring.length - 1) % ring.length]!
    return (ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax ? !within : within
  }, false)
  const hidden = ([x, y]: readonly [number, number]) => dots.filter(([dx, dy]) => dx > x + LABEL.left && dx < x + LABEL.right && dy > y - LABEL.up && dy < y + LABEL.down).length
  const places = LABEL_MOVES.map(([dx, dy]) => [at[0] + dx, at[1] + dy] as [number, number])
    .filter((place, i) => i === 0 || inside(place))
  return places.reduce((best, place) => hidden(place) < hidden(best) ? place : best)
}

const percent = (value: number, of: number) => Number(Math.min(97, Math.max(3, value / of * 100)).toFixed(2))

/** The longest round distance that fits into a fifth of the photo. */
function scaleBar([west, south, east, north]: GroundBox): MarkedPhoto['scale'] {
  const metres = (east - west) * METRES_PER_DEGREE * Math.cos((south + north) / 2 * Math.PI / 180)
  const length = [1000, 500, 200, 100, 50].find(step => step <= metres / 5) ?? 50
  return { metres: length, width: Number((length / metres * 100).toFixed(2)) }
}

async function openFindings(farmId: number, fields: ReadonlyMap<number, GroundField>, readable: number[] | null, only?: readonly number[]): Promise<Array<{ fieldId: number, id: number, label: string, severity: string, at: LonLat }>> {
  if (readable?.length === 0 || fields.size === 0)
    return []
  const ids = [...fields.keys()].filter(id => !readable || readable.includes(id))
  const rows: Row[] = []
  for (let i = 0; i < ids.length; i += 400) {
    rows.push(...await db.selectFrom('detections').select(['id', 'field_id', 'label', 'severity', 'x', 'y', 'latitude', 'longitude'])
      .where('farm_id', '=', farmId).where('field_id', 'in', ids.slice(i, i + 400)).where('status', 'in', ['open', 'review', 'confirmed'])
      .orderBy('id', 'desc').limit(only ? 2_000 : MAX_FINDINGS).execute() as Row[])
  }
  const listed = only && new Set(only)
  return rows.filter(row => !listed || listed.has(Number(row.id))).flatMap((row) => {
    const field = fields.get(Number(row.field_id))!
    const at: LonLat | null = row.latitude != null && row.longitude != null
      ? [Number(row.longitude), Number(row.latitude)]
      : field.ring && row.x != null && row.y != null ? fromFieldSpace([Number(row.x), Number(row.y)], field.space) : null
    return at ? [{ fieldId: field.id, id: Number(row.id), label: String(row.label ?? ''), severity: String(row.severity ?? ''), at }] : []
  }).slice(0, only ? undefined : MAX_FINDINGS)
}

/** Every marked-up photo of a holding, as far as the viewer may see its fields. */
export async function propertyFromAbove(farmId: number, reach: PropertyReach): Promise<MarkedPhoto[]> {
  const readable = fieldScope(reach.fields)
  if (readable?.length === 0)
    return []
  const parts = (await groundOf(farmId))
    .map(part => ({ ...part, fields: part.fields.filter(field => !readable || readable.includes(field.id)) }))
    .filter(part => part.fields.length > 0)
  if (parts.length === 0)
    return []
  const shown = new Map(parts.flatMap(part => part.fields).map(field => [field.id, field]))
  const [photos, without, findings, herds] = await Promise.all([
    photosOf(farmId),
    db.selectFrom('farm_aerials').select(['part']).where('farm_id', '=', farmId).where('outcome', '=', 'none').execute() as Promise<Row[]>,
    openFindings(farmId, shown, fieldScope(reach.detections), reach.findingIds),
    reach.herds
      ? db.selectFrom('herds').select(['name', 'head_count', 'field_id']).where('farm_id', '=', farmId).orderBy('name', 'asc').execute() as Promise<Row[]>
      : [],
  ])
  let number = 0
  return parts.map((part): MarkedPhoto => {
    const place = placer(part.box)
    const pathOf = (rings: readonly LonLat[][]) => rings.map(ring => `M${ring.map(at => place(at).join(' ')).join('L')}Z`).join('')
    const inPixels = PHOTO_WIDTH / ((part.box[2] - part.box[0]) * METRES_PER_DEGREE * Math.cos((part.box[1] + part.box[3]) / 2 * Math.PI / 180))
    const outer = Math.max(34, HALO_M * inPixels * 2)
    const stored = photos.get(part.key)
    const source = stored ? AERIAL_SOURCES[stored.source] : undefined
    const surveyed = part.fields.filter(field => field.ring)
    return {
      photo: stored && source ? { id: stored.id, url: stored.url, credit: source.credit, licence: source.licence, licenceUrl: source.licenceUrl } : null,
      pending: !without.some(row => row.part === part.key),
      key: part.key,
      width: PHOTO_WIDTH,
      height: PHOTO_HEIGHT,
      fields: part.fields.map((field) => {
        const dots = findings.map(finding => place(finding.at))
        const [x, y] = field.ring ? labelPlace(place(field.at), field.ring.map(place), dots) : place(field.at)
        return {
          id: field.id,
          number: ++number,
          name: field.name,
          crop: field.crop,
          hectares: field.hectares,
          path: field.ring ? pathOf([field.ring, ...field.holes]) : '',
          left: percent(x, PHOTO_WIDTH),
          top: percent(y, PHOTO_HEIGHT),
          herds: herds.filter(herd => Number(herd.field_id) === field.id).map(herd => ({ name: String(herd.name ?? ''), head: Number(herd.head_count ?? 0) })),
        }
      }),
      halo: { outer: Number(outer.toFixed(1)), inner: Number((outer - HALO_WIDTH * 2).toFixed(1)) },
      gates: surveyed.flatMap(field => parseGates(field.row.gates).map((gate) => {
        const [x, y] = place(fromFieldSpace([gate.x, gate.y], field.space))
        return { x, y }
      })),
      exclusions: surveyed.flatMap(field => parseExclusions(field.row.exclusions).map(ring => pathOf([ring.map(at => fromFieldSpace(at, field.space))]))),
      findings: findings.filter(finding => part.fields.some(field => field.id === finding.fieldId)).map(({ at, fieldId: _, ...finding }) => {
        const [x, y] = place(at)
        return { ...finding, x, y }
      }),
      scale: scaleBar(part.box),
    }
  })
}

export interface FieldPicture { url: string, viewBox: string, width: number, height: number, path: string }

/** A small picture of every outlined field: the same photo, cut to the field. */
export function fieldPictures(photos: readonly MarkedPhoto[]): Map<number, FieldPicture> {
  const pictures = new Map<number, FieldPicture>()
  for (const marked of photos) {
    for (const field of marked.fields.filter(item => item.path)) {
      const places = [...field.path.matchAll(/[ML](\S+) ([^LZ]+)/g)].map(match => [Number(match[1]), Number(match[2])] as const)
      const [xs, ys] = [places.map(place => place[0]), places.map(place => place[1])]
      const [left, top, right, bottom] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
      // As wide as the photo is, with a margin, and never past its edge.
      const width = Math.min(marked.width, Math.max((right - left), (bottom - top) * marked.width / marked.height) * 1.25)
      const height = width * marked.height / marked.width
      const x = Math.min(marked.width - width, Math.max(0, (left + right - width) / 2))
      const y = Math.min(marked.height - height, Math.max(0, (top + bottom - height) / 2))
      pictures.set(field.id, {
        url: marked.photo?.url ?? '',
        viewBox: [x, y, width, height].map(value => value.toFixed(1)).join(' '),
        width: marked.width,
        height: marked.height,
        path: field.path,
      })
    }
  }
  return pictures
}

/**
 * The photos with everything the page says about them, in the reader's
 * language. `findingHref` is where a finding on the photo leads; `herdLabels`
 * writes the animals on a field instead of its size.
 */
export function describedPhotos(photos: readonly MarkedPhoto[], options: { findingHref?: (id: number) => string, herdLabels?: boolean } = {}) {
  const copy = pageTranslations().aerial
  const size = (field: MarkedField) => `${formatFigure(field.hectares)} ha`
  const animals = (field: MarkedField) => field.herds.map(herd => fillPlaceholders(copy.herd, { head: herd.head, name: herd.name }))
  return photos.map((marked) => {
    const unsurveyed = marked.fields.filter(field => !field.path).length
    return {
      ...marked,
      outlines: marked.fields.map(field => field.path).filter(Boolean),
      alt: fillPlaceholders(marked.photo ? copy.alt : copy.altPlan, { names: marked.fields.map(field => field.name).join(', ') }),
      creditText: marked.photo ? fillPlaceholders(copy.credit, { credit: marked.photo.credit }).replace(/\.$/, ',') : '',
      positionText: unsurveyed > 0 ? countText(unsurveyed, copy.positionOne, copy.positionOther) : '',
      scale: { ...marked.scale, text: fillPlaceholders(copy.metres, { metres: marked.scale.metres }) },
      severities: ['high', 'medium', 'low'].filter(severity => marked.findings.some(finding => finding.severity === severity)),
      findings: marked.findings.map(finding => ({ ...finding, href: options.findingHref?.(finding.id) ?? '' })),
      fields: marked.fields.map(field => ({
        ...field,
        size: options.herdLabels && field.herds.length > 0 ? animals(field).join(', ') : size(field),
        about: [field.crop, size(field), ...animals(field)].filter(Boolean).join(' · '),
      })),
    }
  })
}

const escaped = (text: string) => text.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`)

/** The marked-up photo as one file that stands alone, for a printout, a contractor or a letter to an authority. */
export function markedPhotoFile(marked: MarkedPhoto, jpegBase64: string, words: { title: string, credit: string, hectares: (value: number) => string }): string {
  const { width, height } = marked
  const outlines = marked.fields.filter(field => field.path)
  const label = (field: MarkedField) => {
    const [x, y] = [field.left / 100 * width, field.top / 100 * height]
    return `<g font-size="24" text-anchor="middle"><text x="${x}" y="${y}" font-weight="700" class="w">${field.number}. ${escaped(field.name)}</text><text x="${x}" y="${y + 28}" class="w">${escaped(words.hectares(field.hectares))}</text></g>`
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height + 110}" width="${width}" height="${height + 110}" font-family="Helvetica, Arial, sans-serif">
<title>${escaped(words.title)}</title>
<style>.w{fill:#fff;stroke:#10150f;stroke-width:6;paint-order:stroke;stroke-linejoin:round}.o{fill:none;stroke-linejoin:round}</style>
<rect width="100%" height="100%" fill="#fff"/>
${jpegBase64 ? `<image href="data:image/jpeg;base64,${jpegBase64}" width="${width}" height="${height}"/>` : `<rect width="${width}" height="${height}" fill="#dfe5d3"/>`}
<mask id="around" maskUnits="userSpaceOnUse" x="0" y="0" width="${width}" height="${height}"><g stroke-linejoin="round">${outlines.map(field => `<path d="${field.path}" fill="#fff" stroke="#fff" stroke-width="${marked.halo.outer}"/>`).join('')}${outlines.map(field => `<path d="${field.path}" fill="#000" stroke="#000" stroke-width="${marked.halo.inner}"/>`).join('')}</g></mask>
<rect width="${width}" height="${height}" fill="#ffd21f" mask="url(#around)"/>
${outlines.map(field => `<path d="${field.path}" class="o" stroke="#10150f" stroke-width="8" stroke-opacity=".55"/><path d="${field.path}" class="o" stroke="#fff" stroke-width="4"/>`).join('')}
${marked.exclusions.map(path => `<path d="${path}" fill="#d92d20" fill-opacity=".3" stroke="#d92d20" stroke-width="4"/>`).join('')}
${marked.gates.map(gate => `<circle cx="${gate.x}" cy="${gate.y}" r="9" fill="#2f7bff" stroke="#fff" stroke-width="4"/>`).join('')}
${marked.fields.map(label).join('')}
<g transform="translate(40 ${height - 40})"><path d="M0 0H${marked.scale.width / 100 * width}" stroke="#10150f" stroke-width="12"/><path d="M0 0H${marked.scale.width / 100 * width}" stroke="#fff" stroke-width="6"/><text y="-16" font-size="24" class="w">${marked.scale.metres} m</text></g>
<g transform="translate(${width - 60} 70)"><path d="M0-40L16 10L0 0L-16 10Z" fill="#fff" stroke="#10150f" stroke-width="3"/><text y="40" text-anchor="middle" font-size="24" font-weight="700" class="w">N</text></g>
<text x="24" y="${height + 48}" font-size="32" font-weight="700" fill="#10150f">${escaped(words.title)}</text>
<text x="24" y="${height + 86}" font-size="20" fill="#3c463a">${escaped(words.credit)}</text>
</svg>
`
}
