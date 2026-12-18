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

export function projectRingToFieldSpace(ring: readonly LonLat[]): {
  normalizedBoundary: Array<[number, number]>
  centroidLat: number
  centroidLon: number
  bbox: [number, number, number, number]
} {
  let minLon = Number.POSITIVE_INFINITY
  let maxLon = Number.NEGATIVE_INFINITY
  let minLat = Number.POSITIVE_INFINITY
  let maxLat = Number.NEGATIVE_INFINITY
  let sumLon = 0
  let sumLat = 0

  for (const [lon, lat] of ring) {
    if (lon < minLon) minLon = lon
    if (lon > maxLon) maxLon = lon
    if (lat < minLat) minLat = lat
    if (lat > maxLat) maxLat = lat
    sumLon += lon
    sumLat += lat
  }

  const spanLon = Math.max(1e-7, maxLon - minLon)
  const spanLat = Math.max(1e-7, maxLat - minLat)

  const normalizedBoundary: Array<[number, number]> = ring.map(([lon, lat]) => [
    Math.round((((lon - minLon) / spanLon) * 0.92 + 0.04) * 10000) / 10000,
    Math.round(((1 - (lat - minLat) / spanLat) * 0.92 + 0.04) * 10000) / 10000,
  ])

  return {
    normalizedBoundary,
    centroidLon: Math.round((sumLon / ring.length) * 1_000_000) / 1_000_000,
    centroidLat: Math.round((sumLat / ring.length) * 1_000_000) / 1_000_000,
    bbox: [minLon, minLat, maxLon, maxLat],
  }
}

function finalizeRing(
  name: string,
  rawRing: LonLat[],
  sourceFormat: 'geojson' | 'kml',
  holeRings: readonly LonLat[][] = [],
): { ok: true, parcel: ParsedParcelImport } | { ok: false, error: string } {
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
    holeHa += computeGeodesicHectares(cleanHole)
  }
  const hectares = Math.round(Math.max(0, outerHa - holeHa) * 100) / 100
  if (hectares <= 0.01)
    return { ok: false, error: 'Polygon net area is too small (< 0.01 ha).' }

  const proj = projectRingToFieldSpace(deduped)
  return {
    ok: true,
    parcel: {
      name: name.trim().slice(0, 140) || 'Imported Parcel',
      ring: deduped,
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
    const parts = tok.split(',').map(Number)
    if (parts.length >= 2 && isValidLonLat([parts[0], parts[1]]))
      ring.push([parts[0]!, parts[1]!])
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
      for (let i = 0; i < Math.min(features.length, 25); i++) {
        const feat = features[i]
        const geom = feat?.geometry
        if (!geom || (geom.type !== 'Polygon' && geom.type !== 'MultiPolygon'))
          continue
        const baseName = String(feat?.properties?.name ?? feat?.properties?.SCHLAGNAME ?? feat?.properties?.FLIK ?? `${fallbackName} ${i + 1}`)
        const polygonList: unknown[][][] = geom.type === 'Polygon'
          ? (Array.isArray(geom.coordinates) ? [geom.coordinates] : [])
          : (Array.isArray(geom.coordinates) ? geom.coordinates.slice(0, 25) : [])

        for (let pIdx = 0; pIdx < polygonList.length; pIdx++) {
          if (parcels.length >= 25)
            break
          const poly = polygonList[pIdx]
          const outer = Array.isArray(poly?.[0]) ? poly[0] : null
          if (!outer)
            continue
          if (outer.some(pt => !isValidLonLat(pt)))
            return { ok: false, error: 'GeoJSON outer polygon ring contains malformed or out-of-range coordinates.' }
          const ring = outer as LonLat[]
          const rawHoles = Array.isArray(poly) ? poly.slice(1) : []
          const holes: LonLat[][] = []
          for (const h of rawHoles) {
            if (!Array.isArray(h) || h.some(pt => !isValidLonLat(pt)))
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

  if (trimmed.includes('<kml') || trimmed.includes('<coordinates>')) {
    const firstName = extractXmlTagBodies(trimmed, 'name', 1)[0]
    const baseName = firstName?.replace(/<[^>]{0,200}>/g, '').trim() || fallbackName
    const parcels: ParsedParcelImport[] = []

    const polygonBlocks = extractXmlTagBodies(trimmed, 'Polygon', 25)
    if (polygonBlocks.length > 0) {
      for (let i = 0; i < polygonBlocks.length; i++) {
        const block = polygonBlocks[i]!
        const outerBlock = extractXmlTagBodies(block, 'outerBoundaryIs', 1)[0]
        const outerCoords = outerBlock ? extractXmlTagBodies(outerBlock, 'coordinates', 1)[0] : undefined
        if (!outerCoords)
          continue
        const outerRing = parseKmlCoordBlock(outerCoords)
        const holeRings = extractXmlTagBodies(block, 'innerBoundaryIs', 25)
          .map(inner => extractXmlTagBodies(inner, 'coordinates', 1)[0] ?? '')
          .filter(Boolean)
          .map(coords => parseKmlCoordBlock(coords))
        const res = finalizeRing(polygonBlocks.length === 1 ? baseName : `${baseName} ${i + 1}`, outerRing, 'kml', holeRings)
        if (!res.ok)
          return res
        parcels.push(res.parcel)
      }
      if (parcels.length > 0)
        return { ok: true, parcels }
    }

    const coordBlocks = extractXmlTagBodies(trimmed, 'coordinates', 25)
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
