/**
 * Multispectral Vegetation Index Engine (NDVI, NDRE, NDWI, EVI, SAVI)
 * & Sentinel-2 / Drone Inter-Pass Change-Detection Priority Queue.
 */

export interface SpectralZoneBands {
  zoneId: string
  fieldName: string
  areaHectares: number
  blue?: number
  green: number
  red: number
  redEdge: number
  nir: number
  swir?: number
  previousNdvi?: number
}

export interface SpectralZoneAnalysis {
  zoneId: string
  fieldName: string
  areaHectares: number
  ndvi: number
  ndre: number
  ndwi: number | null
  evi: number
  savi: number
  ndviDelta: number | null
  vigorClass: 'bare_or_damaged' | 'stressed' | 'moderate' | 'vigorous'
  anomalyFlag: boolean
  scoutingPriority: 'urgent_drone_dispatch' | 'routine_check' | 'healthy'
  diagnosis: string
}

function safeRatio(num: number, den: number): number {
  if (!Number.isFinite(num) || !Number.isFinite(den) || Math.abs(den) < 1e-6)
    return 0
  return Number(Math.max(-1, Math.min(1, num / den)).toFixed(3))
}

function nonNeg(v: unknown, fallback = 0): number {
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 ? n : fallback
}

export function evaluateSpectralZone(zone: SpectralZoneBands): SpectralZoneAnalysis {
  const red = nonNeg(zone.red)
  const nir = nonNeg(zone.nir)
  const re = nonNeg(zone.redEdge)
  const green = nonNeg(zone.green)
  const blue = zone.blue !== undefined && Number.isFinite(Number(zone.blue)) ? nonNeg(zone.blue) : red * 0.6
  const hasSwir = zone.swir !== undefined && Number.isFinite(Number(zone.swir)) && Number(zone.swir) >= 0
  const swir = hasSwir ? Number(zone.swir) : null

  const ndvi = safeRatio(nir - red, nir + red)
  const ndre = safeRatio(nir - re, nir + re)
  // Do NOT fabricate a synthetic SWIR band from red * 0.9; omit NDWI when no SWIR band was measured.
  const ndwi = swir !== null ? safeRatio(nir - swir, nir + swir) : null
  const savi = safeRatio((nir - red) * 1.5, nir + red + 0.5)
  const evi = safeRatio(2.5 * (nir - red), nir + 6 * red - 7.5 * blue + 1)
  const ndviDelta = zone.previousNdvi !== undefined && Number.isFinite(Number(zone.previousNdvi))
    ? Number((ndvi - Number(zone.previousNdvi)).toFixed(3))
    : null

  let vigorClass: SpectralZoneAnalysis['vigorClass'] = 'vigorous'
  if (ndvi < 0.25)
    vigorClass = 'bare_or_damaged'
  else if (ndvi < 0.5)
    vigorClass = 'stressed'
  else if (ndvi < 0.72)
    vigorClass = 'moderate'

  const abruptDrop = ndviDelta !== null && ndviDelta <= -0.14
  const waterDeficit = ndwi !== null && ndwi < 0.05 && ndvi > 0.3
  const nitrogenStress = ndre < 0.22 && ndvi >= 0.45
  const anomalyFlag = abruptDrop || vigorClass === 'bare_or_damaged' || waterDeficit

  let scoutingPriority: SpectralZoneAnalysis['scoutingPriority'] = 'healthy'
  let diagnosis = `Canopy vigorous (NDVI ${ndvi}, NDRE ${ndre}, green reflectance ${green.toFixed(2)}).`

  if (abruptDrop) {
    scoutingPriority = 'urgent_drone_dispatch'
    diagnosis = `Abrupt NDVI drop (${ndviDelta}) detected between satellite passes: dispatch drone to inspect for lodging, hail strip, or wild-boar damage.`
  }
  else if (vigorClass === 'bare_or_damaged') {
    scoutingPriority = 'urgent_drone_dispatch'
    diagnosis = `Very low canopy cover (NDVI ${ndvi}, SAVI ${savi}): verify emergence gap or crop damage.`
  }
  else if (waterDeficit) {
    scoutingPriority = 'urgent_drone_dispatch'
    diagnosis = `Canopy moisture deficit detected (NDWI ${ndwi} < 0.05): verify irrigation or drought stress.`
  }
  else if (nitrogenStress || vigorClass === 'stressed') {
    scoutingPriority = 'routine_check'
    diagnosis = `Sub-optimal chlorophyll / nitrogen signal (NDRE ${ndre}, NDVI ${ndvi}): schedule variable-rate N assessment.`
  }

  return {
    zoneId: zone.zoneId,
    fieldName: zone.fieldName,
    areaHectares: Number(Math.max(0.01, nonNeg(zone.areaHectares, 0.01)).toFixed(2)),
    ndvi,
    ndre,
    ndwi,
    evi,
    savi,
    ndviDelta,
    vigorClass,
    anomalyFlag,
    scoutingPriority,
    diagnosis,
  }
}

export function evaluateSpectralPass(zones: SpectralZoneBands[]): {
  zones: SpectralZoneAnalysis[]
  urgentCount: number
  priorityQueue: SpectralZoneAnalysis[]
} {
  const analyzed = zones.map(evaluateSpectralZone)
  const rank = { urgent_drone_dispatch: 0, routine_check: 1, healthy: 2 }
  const priorityQueue = [...analyzed].sort((a, b) => rank[a.scoutingPriority] - rank[b.scoutingPriority] || a.ndvi - b.ndvi)
  return {
    zones: analyzed,
    urgentCount: analyzed.filter(z => z.scoutingPriority === 'urgent_drone_dispatch').length,
    priorityQueue,
  }
}
