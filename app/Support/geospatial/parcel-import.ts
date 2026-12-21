/**
 * IACS / InVeKoS GeoJSON & KML Field Boundary Importer.
 *
 * Parses uploaded or pasted GeoJSON Polygon / FeatureCollection or KML Polygon
 * coordinates, validates WGS84 bounds and non-self-intersection, calculates
 * geodesic hectares and centroid, and projects the ring into normalized
 * `[0..1]` field space for Open Farming maps and herding corridors.
 */

export type LonLat = [number, number]

export interface ParsedParcelImport {
  name: string
  ring: LonLat[]
  holes: LonLat[][]
  normalizedBoundary: Array<[number, number]>
  centroidLat: number
  centroidLon: number
  hectares: number
  bbox: [number, number, number, number]
  sourceFormat: 'geojson' | 'kml'
}

function isValidLonLat(pt: unknown): pt is LonLat {
  return Array.isArray(pt)
    && pt.length >= 2
    && typeof pt[0] === 'number'
    && typeof pt[1] === 'number'
    && Number.isFinite(pt[0])
    && Number.isFinite(pt[1])
    && pt[0] >= -180
    && pt[0] <= 180
    && pt[1] >= -90
    && pt[1] <= 90
}

function orientation(p: LonLat, q: LonLat, r: LonLat): number {
  const val = (q[1] - p[1]) * (r[0] - q[0]) - (q[0] - p[0]) * (r[1] - q[1])
  if (Math.abs(val) < 1e-12)
    return 0
  return val > 0 ? 1 : 2
}

function onSegment(p: LonLat, q: LonLat, r: LonLat): boolean {
  return q[0] <= Math.max(p[0], r[0]) + 1e-12
    && q[0] >= Math.min(p[0], r[0]) - 1e-12
    && q[1] <= Math.max(p[1], r[1]) + 1e-12
    && q[1] >= Math.min(p[1], r[1]) - 1e-12
}

function segmentsIntersect(a1: LonLat, a2: LonLat, b1: LonLat, b2: LonLat): boolean {
  const o1 = orientation(a1, a2, b1)
  const o2 = orientation(a1, a2, b2)
  const o3 = orientation(b1, b2, a1)
  const o4 = orientation(b1, b2, a2)
  if (o1 !== o2 && o3 !== o4)
    return true
  if (o1 === 0 && onSegment(a1, b1, a2)) return true
  if (o2 === 0 && onSegment(a1, b2, a2)) return true
  if (o3 === 0 && onSegment(b1, a1, b2)) return true
  if (o4 === 0 && onSegment(b1, a2, b2)) return true
  return false
}

export function hasSelfIntersection(ring: readonly LonLat[]): boolean {
  const pts = ring.length > 1 && ring[0]![0] === ring[ring.length - 1]![0] && ring[0]![1] === ring[ring.length - 1]![1]
    ? ring.slice(0, -1)
    : ring
  const n = pts.length
  if (n < 4)
    return false
  for (let i = 0; i < n; i++) {
    const a1 = pts[i]!
    const a2 = pts[(i + 1) % n]!
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1)
        continue
      const b1 = pts[j]!
      const b2 = pts[(j + 1) % n]!
      if (segmentsIntersect(a1, a2, b1, b2))
        return true
    }
  }
  return false
}

export function computeGeodesicHectares(ring: readonly LonLat[]): number {
  if (ring.length < 3)
    return 0
  const meanLatRad = (ring.reduce((acc, p) => acc + p[1], 0) / ring.length) * (Math.PI / 180)
  const mPerDegLat = 111_132.92 - 559.82 * Math.cos(2 * meanLatRad)
  const mPerDegLon = 111_412.84 * Math.cos(meanLatRad)

  let sum = 0
  for (let i = 0; i < ring.length; i++) {
    const cur = ring[i]!
    const next = ring[(i + 1) % ring.length]!
    sum += (cur[0] * mPerDegLon) * (next[1] * mPerDegLat) - (next[0] * mPerDegLon) * (cur[1] * mPerDegLat)
  }
  return Math.round((Math.abs(sum) / 2 / 10_000) * 100) / 100
}

/**
 * A point that lies on the parcel: its area centroid (holes taken out) when that
 * falls inside, else the middle of the widest stretch of field along the
 * centroid's latitude. A vertex average, or even the centroid of an L- or
 * U-shaped field, can sit on the neighbour's land; this point never does.
 * Worked out in a local flat projection, which over one parcel is exact enough.
 */
export function parcelRepresentativePoint(ring: readonly LonLat[], holes: readonly (readonly LonLat[])[] = []): LonLat {
  const lat0 = ring.reduce((sum, [, lat]) => sum + lat, 0) / ring.length
  const kx = Math.cos((lat0 * Math.PI) / 180)
  const toXY = ([lon, lat]: LonLat): LonLat => [lon * kx, lat]
  const rings = [ring, ...holes].map(r => r.map(toXY))

  // Area centroid: each ring's signed contribution, holes with the sign that removes them.
  let area = 0
  let cx = 0
  let cy = 0
  for (const [index, r] of rings.entries()) {
    let a = 0
    let x = 0
    let y = 0
    for (let i = 0; i < r.length; i++) {
      const [x1, y1] = r[i]!
      const [x2, y2] = r[(i + 1) % r.length]!
      const cross = x1 * y2 - x2 * y1
      a += cross
      x += (x1 + x2) * cross
      y += (y1 + y2) * cross
    }
    // Either winding: |a| is twice the ring's area, sign(a) * x its moment; holes subtract.
    const keep = index === 0 ? 1 : -1
    area += keep * Math.abs(a)
    cx += keep * Math.sign(a) * x
    cy += keep * Math.sign(a) * y
  }
  const inside = (point: LonLat) => pointInPlanarRing(point, rings[0]!) && !rings.slice(1).some(h => pointInPlanarRing(point, h))
  if (area > 0) {
    const centroid: LonLat = [cx / (3 * area), cy / (3 * area)]
    if (inside(centroid))
      return [centroid[0] / kx, centroid[1]]
  }

  // Otherwise the midpoint of the widest interior run along a horizontal line.
  const ys = rings[0]!.map(([, y]) => y)
  const minY = Math.min(...ys)
  const maxY = Math.max(...ys)
  const candidates = [area > 0 ? cy / (3 * area) : (minY + maxY) / 2, ...Array.from({ length: 15 }, (_, i) => minY + ((i + 1) / 16) * (maxY - minY))]
  let best: { width: number, point: LonLat } | null = null
  for (const y of candidates) {
    const xs: number[] = []
    for (const r of rings) {
      for (let i = 0; i < r.length; i++) {
        const [x1, y1] = r[i]!
        const [x2, y2] = r[(i + 1) % r.length]!
        if ((y1 > y) !== (y2 > y))
          xs.push(x1 + ((y - y1) * (x2 - x1)) / (y2 - y1))
      }
    }
    xs.sort((a, b) => a - b)
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const width = xs[i + 1]! - xs[i]!
      if (!best || width > best.width)
        best = { width, point: [(xs[i]! + xs[i + 1]!) / 2, y] }
    }
    if (best && y === candidates[0])
      break
  }
  const point = best?.point ?? rings[0]![0]!
  return [point[0] / kx, point[1]]
}

function pointInPlanarRing([x, y]: LonLat, ring: readonly LonLat[]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!
    const [xj, yj] = ring[j]!
    if ((yi > y) !== (yj > y) && x < xi + ((y - yi) * (xj - xi)) / (yj - yi))
      inside = !inside
  }
  return inside
}

export function projectRingToFieldSpace(ring: readonly LonLat[], holes: readonly (readonly LonLat[])[] = []): {
  normalizedBoundary: Array<[number, number]>
  centroidLat: number
  centroidLon: number
  bbox: [number, number, number, number]
} {
  let minLon = Number.POSITIVE_INFINITY
  let maxLon = Number.NEGATIVE_INFINITY
  let minLat = Number.POSITIVE_INFINITY
  let maxLat = Number.NEGATIVE_INFINITY

  for (const [lon, lat] of ring) {
    if (lon < minLon) minLon = lon
    if (lon > maxLon) maxLon = lon
    if (lat < minLat) minLat = lat
    if (lat > maxLat) maxLat = lat
  }

  const spanLon = Math.max(1e-7, maxLon - minLon)
  const spanLat = Math.max(1e-7, maxLat - minLat)

  const normalizedBoundary: Array<[number, number]> = ring.map(([lon, lat]) => [
    Math.round((((lon - minLon) / spanLon) * 0.92 + 0.04) * 10000) / 10000,
    Math.round(((1 - (lat - minLat) / spanLat) * 0.92 + 0.04) * 10000) / 10000,
  ])

  const [centroidLon, centroidLat] = parcelRepresentativePoint(ring, holes)
  return {
    normalizedBoundary,
    centroidLon: Math.round(centroidLon * 1_000_000) / 1_000_000,
    centroidLat: Math.round(centroidLat * 1_000_000) / 1_000_000,
    bbox: [minLon, minLat, maxLon, maxLat],
  }
}

/** Compare simple rings by crossing edges and by interior spans in each
 * horizontal band. Adjacent treatment zones may share edges but not area. */
export function ringRelation(a: LonLat[], b: LonLat[], strict = false): 'inside' | 'outside' | 'overlap' {
  for (const [i, p] of a.entries()) {
    const q = a[(i + 1) % a.length]!
    for (const [j, r] of b.entries()) {
      const t = b[(j + 1) % b.length]!
      if (!segmentsIntersect(p, q, r, t))
        continue
      if (strict || [orientation(p, q, r), orientation(p, q, t), orientation(r, t, p), orientation(r, t, q)].every(Boolean))
        return 'overlap'
    }
  }
  function spans(points: LonLat[], y: number) {
    const xs: number[] = []
    for (const [i, p] of points.entries()) {
      const q = points[(i + 1) % points.length]!
      if ((p[1] > y) !== (q[1] > y))
        xs.push(p[0] + (y - p[1]) * (q[0] - p[0]) / (q[1] - p[1]))
    }
    return xs.sort((x, z) => x - z)
  }
  let inside = false
  let outside = false
  const levels = [...new Set([...a, ...b].map(p => p[1]))].sort((x, y) => x - y)
  for (let i = 1; i < levels.length; i++) {
    const y = (levels[i]! + levels[i - 1]!) / 2
    const left = spans(a, y)
    const right = spans(b, y)
    for (let l = 0; l < left.length; l += 2) {
      let contained = false
      for (let r = 0; r < right.length; r += 2) {
        if (left[l]! < right[r + 1]! - 1e-12 && left[l + 1]! > right[r]! + 1e-12)
          inside = true
        if (left[l]! >= right[r]! - 1e-12 && left[l + 1]! <= right[r + 1]! + 1e-12)
          contained = true
      }
      if (!contained)
        outside = true
      if (inside && outside)
        return 'overlap'
    }
  }
  return inside ? 'inside' : 'outside'
}

export function projectHolding(parcels: Array<{ ring: LonLat[], holes: LonLat[][] }>) {
  const all = parcels.flatMap(p => p.ring)
  const { bbox: [west, south, east, north] } = projectRingToFieldSpace(all)
  const xScale = 111412.84 * Math.cos((north + south) * Math.PI / 360)
  const yScale = 111132.92 - 559.82 * Math.cos((north + south) * Math.PI / 180)
  const metresPerUnit = Math.max((east - west) * xScale, (north - south) * yScale)
  if (!(metresPerUnit > 0))
    throw new RangeError('Invalid holding extent.')
  function project([lon, lat]: LonLat): LonLat {
    return [(lon - west) * xScale / metresPerUnit, (north - lat) * yScale / metresPerUnit]
  }
  /** The inverse of `project`: a point of the holding's plan back to longitude and latitude. */
  function unproject([x, y]: LonLat): LonLat {
    return [west + x * metresPerUnit / xScale, north - y * metresPerUnit / yScale]
  }
  return { metresPerUnit, parcels: parcels.map(p => ({ ring: p.ring.map(project), holes: p.holes.map(h => h.map(project)) })), project, unproject }
}

function finalizeRing(
  name: string,
  rawRing: LonLat[],
  sourceFormat: 'geojson' | 'kml',
  holeRings: readonly LonLat[][] = [],
): { ok: true, parcel: ParsedParcelImport } | { ok: false, error: string } {
  for (const [index, points] of [rawRing, ...holeRings].entries()) {
    const bad = points.findIndex(pt => !isValidLonLat(pt))
    if (bad >= 0)
      return { ok: false, error: `Ring ${index + 1}, coordinate ${bad + 1} is malformed.` }
  }
  if (holeRings.length > 25)
    return { ok: false, error: 'More than 25 holes in one polygon.' }
  const deduped = rawRing.length > 1
    && rawRing[0]![0] === rawRing[rawRing.length - 1]![0]
    && rawRing[0]![1] === rawRing[rawRing.length - 1]![1]
    ? rawRing.slice(0, -1)
    : rawRing

  if (deduped.length < 3)
    return { ok: false, error: 'Polygon must have at least 3 distinct vertices.' }
  if (deduped.length > 500)
    return { ok: false, error: 'Polygon exceeds the 500-vertex safety ceiling; simplify boundary first.' }
  if (hasSelfIntersection(deduped))
    return { ok: false, error: 'Polygon boundary has a self-intersection (bowtie); fix geometry before importing.' }

  const outerHa = computeGeodesicHectares(deduped)
  const holes: LonLat[][] = []
  let holeHa = 0
  for (const hole of holeRings) {
    const cleanHole = hole.length > 1
      && hole[0]![0] === hole[hole.length - 1]![0]
      && hole[0]![1] === hole[hole.length - 1]![1]
      ? hole.slice(0, -1)
      : hole
    if (cleanHole.length < 3)
      return { ok: false, error: 'Polygon hole ring must have at least 3 distinct vertices.' }
    if (cleanHole.length > 500)
      return { ok: false, error: 'Polygon hole ring exceeds the 500-vertex safety ceiling.' }
    if (hasSelfIntersection(cleanHole))
      return { ok: false, error: 'Polygon hole ring has a self-intersection (bowtie); fix geometry before importing.' }
    if (ringRelation(cleanHole, deduped, true) !== 'inside' || holes.some(h => ringRelation(cleanHole, h, true) !== 'outside'))
      return { ok: false, error: 'Holes must lie strictly inside the boundary and be disjoint.' }
    holes.push(cleanHole)
    holeHa += computeGeodesicHectares(cleanHole)
  }
  const hectares = Math.round(Math.max(0, outerHa - holeHa) * 100) / 100
  if (hectares <= 0.01)
    return { ok: false, error: 'Polygon net area is too small (< 0.01 ha).' }

  const proj = projectRingToFieldSpace(deduped, holes)
  return {
    ok: true,
    parcel: {
      name: name.trim().slice(0, 140) || 'Imported Parcel',
      ring: deduped,
      holes,
      normalizedBoundary: proj.normalizedBoundary,
      centroidLat: proj.centroidLat,
      centroidLon: proj.centroidLon,
      hectares,
      bbox: proj.bbox,
      sourceFormat,
    },
  }
}

function parseKmlCoordBlock(block: string): LonLat[] {
  const tokens = block.trim().split(/\s+/)
  const ring: LonLat[] = []
  for (const tok of tokens) {
    const parts = tok.split(',')
    if (parts.length < 2 || parts.length > 3 || parts.some(p => !p.trim() || !Number.isFinite(Number(p))))
      ring.push([Number.NaN, Number.NaN])
    else
      ring.push([Number(parts[0]), Number(parts[1])])
  }
  return ring
}

export function parseParcelBoundary(rawText: string, fallbackName = 'Imported Parcel'): { ok: true, parcels: ParsedParcelImport[] } | { ok: false, error: string } {
  const trimmed = rawText.trim()
  if (!trimmed)
    return { ok: false, error: 'Provide GeoJSON or KML polygon content.' }
  if (trimmed.length > 512 * 1024)
    return { ok: false, error: 'Boundary payload exceeds 512 KiB limit.' }

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, any>
      const features = parsed.type === 'FeatureCollection' && Array.isArray(parsed.features)
        ? parsed.features
        : parsed.type === 'Feature'
          ? [parsed]
          : [{ type: 'Feature', properties: { name: fallbackName }, geometry: parsed }]

      const parcels: ParsedParcelImport[] = []
      for (let i = 0; i < features.length; i++) {
        const feat = features[i]
        const geom = feat?.geometry
        if (!geom || (geom.type !== 'Polygon' && geom.type !== 'MultiPolygon'))
          return { ok: false, error: 'All features must be polygons.' }
        const baseName = String(feat?.properties?.name ?? feat?.properties?.SCHLAGNAME ?? feat?.properties?.FLIK ?? `${fallbackName} ${i + 1}`)
        const polygonList: unknown[][][] = geom.type === 'Polygon'
          ? (Array.isArray(geom.coordinates) ? [geom.coordinates] : [])
          : (Array.isArray(geom.coordinates) ? geom.coordinates : [])

        if (!polygonList.length || parcels.length + polygonList.length > 25)
          return { ok: false, error: 'Import between 1 and 25 complete parcels.' }
        for (let pIdx = 0; pIdx < polygonList.length; pIdx++) {
          const poly = polygonList[pIdx]
          const outer = Array.isArray(poly?.[0]) ? poly[0] : null
          if (!outer)
            return { ok: false, error: 'Missing outer ring.' }
          const ring = outer as LonLat[]
          const rawHoles = Array.isArray(poly) ? poly.slice(1) : []
          const holes: LonLat[][] = []
          for (const h of rawHoles) {
            if (!Array.isArray(h))
              return { ok: false, error: 'GeoJSON polygon hole ring contains malformed or out-of-range coordinates.' }
            holes.push(h as LonLat[])
          }
          const name = polygonList.length === 1 ? baseName : `${baseName} (Part ${pIdx + 1})`
          const res = finalizeRing(name, ring, 'geojson', holes)
          if (!res.ok)
            return res
          parcels.push(res.parcel)
        }
      }
      if (parcels.length === 0)
        return { ok: false, error: 'No valid GeoJSON Polygon geometry found.' }
      return { ok: true, parcels }
    }
    catch {
      return { ok: false, error: 'Invalid GeoJSON JSON syntax.' }
    }
  }

function extractXmlTagBodies(source: string, tagName: string, maxItems = 50): string[] {
  const lower = source.toLowerCase()
  const openPrefix = `<${tagName.toLowerCase()}`
  const closeTag = `</${tagName.toLowerCase()}>`
  const out: string[] = []
  let pos = 0
  while (out.length < maxItems) {
    const startIdx = lower.indexOf(openPrefix, pos)
    if (startIdx === -1) break
    const afterName = lower[startIdx + openPrefix.length]
    if (afterName !== '>' && afterName !== ' ' && afterName !== '\t' && afterName !== '\n' && afterName !== '\r' && afterName !== '/') {
      pos = startIdx + openPrefix.length
      continue
    }
    const gtIdx = source.indexOf('>', startIdx)
    if (gtIdx === -1) break
    // Skip self-closing XML tags (e.g. <Polygon/> or <coordinates />) so we don't swallow subsequent elements.
    if (source[gtIdx - 1] === '/') {
      pos = gtIdx + 1
      continue
    }
    const closeIdx = lower.indexOf(closeTag, gtIdx + 1)
    if (closeIdx === -1) break
    out.push(source.slice(gtIdx + 1, closeIdx))
    pos = closeIdx + closeTag.length
  }
  return out
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, '\'')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&amp;/g, '&')
}

function extractNamespacedTagBodies(source: string, localTag: string, maxCount: number): string[] {
  const out: string[] = []
  const re = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${localTag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${localTag}\\s*>`, 'gi')
  let match: RegExpExecArray | null
  while ((match = re.exec(source)) !== null && out.length < maxCount) {
    out.push(match[1] ?? '')
  }
  return out
}

  if (/<(?:[a-zA-Z0-9_-]+:)?(?:kml|coordinates)\b/i.test(trimmed)) {
    // Strip XML comments before scanning tags so commented-out polygons or names never corrupt import.
    const cleanKml = trimmed.replace(/<!--[\s\S]*?-->/g, '')
    const docNameRaw = extractNamespacedTagBodies(cleanKml, 'name', 1)[0]
    const baseName = docNameRaw ? decodeXmlEntities(docNameRaw).replace(/<[^>]{0,200}>/g, '').trim() || fallbackName : fallbackName
    const parcels: ParsedParcelImport[] = []

    const extractPolygonFromBlock = (block: string, label: string): { ok: true, parcel: ParsedParcelImport } | { ok: false, error: string } => {
      const outerBlock = extractNamespacedTagBodies(block, 'outerBoundaryIs', 1)[0]
      const outerCoords = outerBlock ? extractNamespacedTagBodies(outerBlock, 'coordinates', 1)[0] : undefined
      if (!outerCoords)
        return { ok: false, error: 'Missing KML outer coordinates.' }
      const outerRing = parseKmlCoordBlock(outerCoords)
      const holeRings = extractNamespacedTagBodies(block, 'innerBoundaryIs', 26)
        .map(inner => extractNamespacedTagBodies(inner, 'coordinates', 1)[0] ?? '')
        .map(coords => parseKmlCoordBlock(coords))
      return finalizeRing(label, outerRing, 'kml', holeRings)
    }

    const totalOpenPolygons = (cleanKml.match(/<(?:[a-zA-Z0-9_-]+:)?Polygon\b(?![^>]*\/>)/gi) ?? []).length
    const allPolygonBlocks = extractNamespacedTagBodies(cleanKml, 'Polygon', 26)
    if (allPolygonBlocks.length > 25 || allPolygonBlocks.length !== totalOpenPolygons)
      return { ok: false, error: 'Malformed KML or more than 25 polygons.' }

    // Prefer per-<Placemark> parsing so each parcel preserves its own <name> tag.
    const placemarks = extractNamespacedTagBodies(cleanKml, 'Placemark', 26)
    if (placemarks.length > 0 && allPolygonBlocks.length > 0) {
      for (let i = 0; i < placemarks.length; i++) {
        const pm = placemarks[i]!
        const pmNameRaw = extractNamespacedTagBodies(pm, 'name', 1)[0]
        const pmName = pmNameRaw ? decodeXmlEntities(pmNameRaw).replace(/<[^>]{0,200}>/g, '').trim() : ''
        const pmPolys = extractNamespacedTagBodies(pm, 'Polygon', 26)
        for (let j = 0; j < pmPolys.length; j++) {
          if (parcels.length >= 25)
            return { ok: false, error: 'Malformed KML or more than 25 polygons.' }
          const label = pmName
            ? (pmPolys.length === 1 ? pmName : `${pmName} ${j + 1}`)
            : (allPolygonBlocks.length === 1 ? baseName : `${baseName} ${parcels.length + 1}`)
          const res = extractPolygonFromBlock(pmPolys[j]!, label)
          if (!res.ok)
            return res
          parcels.push(res.parcel)
        }
      }
      if (parcels.length > 0)
        return { ok: true, parcels }
    }

    if (allPolygonBlocks.length > 0) {
      for (let i = 0; i < allPolygonBlocks.length; i++) {
        const res = extractPolygonFromBlock(allPolygonBlocks[i]!, allPolygonBlocks.length === 1 ? baseName : `${baseName} ${i + 1}`)
        if (!res.ok)
          return res
        parcels.push(res.parcel)
      }
      if (parcels.length > 0)
        return { ok: true, parcels }
    }

    const coordBlocks = extractNamespacedTagBodies(cleanKml, 'coordinates', 26)
    if (coordBlocks.length > 25)
      return { ok: false, error: 'Import at most 25 parcels.' }
    if (coordBlocks.length === 0)
      return { ok: false, error: 'No <coordinates> block found in KML.' }
    for (let i = 0; i < coordBlocks.length; i++) {
      const ring = parseKmlCoordBlock(coordBlocks[i]!)
      const res = finalizeRing(coordBlocks.length === 1 ? baseName : `${baseName} ${i + 1}`, ring, 'kml')
      if (!res.ok)
        return res
      parcels.push(res.parcel)
    }
    return { ok: true, parcels }
  }

  return { ok: false, error: 'Unrecognized boundary format. Paste GeoJSON or KML.' }
}
