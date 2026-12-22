/**
 * Multispectral Vegetation Index Engine (NDVI, NDRE, NDWI, EVI, SAVI)
 * & Sentinel-2 / Drone Inter-Pass Change-Detection Priority Queue.
 *
 * Bands are surface reflectance (0 to 1). A band that was not measured is never
 * estimated from another one: the index that needs it is null.
 */

export interface SpectralZoneBands {
  zoneId: string
  fieldName: string
  areaHectares: number
  blue?: number
  green?: number
  red: number
  redEdge: number
  nir: number
  swir?: number
  previousNdvi?: number
}

export interface SpectralZoneAnalysis {
  zoneId: string
  fieldName: string
  areaHectares: number | null
  ndvi: number | null
  ndre: number | null
  /** Null without a short-wave infrared band. */
  ndwi: number | null
  /** Null without a blue band. */
  evi: number | null
  savi: number | null
  ndviDelta: number | null
  vigorClass: 'bare_or_damaged' | 'stressed' | 'moderate' | 'vigorous' | 'not_assessed'
  anomalyFlag: boolean
  scoutingPriority: 'urgent_drone_dispatch' | 'routine_check' | 'healthy' | 'not_assessed'
  diagnosis: string
}

function band(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

/** An index within -1 to 1, or null where the bands give none. */
function ratio(num: number, den: number): number | null {
  return Math.abs(den) < 1e-6 ? null : Math.max(-1, Math.min(1, num / den))
}

const shown = (value: number | null): number | null => value === null ? null : Number(value.toFixed(3))

export function evaluateSpectralZone(zone: SpectralZoneBands): SpectralZoneAnalysis {
  const red = band(zone.red)
  const nir = band(zone.nir)
  const redEdge = band(zone.redEdge)
  const green = band(zone.green)
  const blue = band(zone.blue)
  const swir = band(zone.swir)

  const ndvi = red === null || nir === null ? null : ratio(nir - red, nir + red)
  const ndre = redEdge === null || nir === null ? null : ratio(nir - redEdge, nir + redEdge)
  const ndwi = swir === null || nir === null ? null : ratio(nir - swir, nir + swir)
  const savi = red === null || nir === null ? null : ratio((nir - red) * 1.5, nir + red + 0.5)
  const evi = red === null || nir === null || blue === null ? null : ratio(2.5 * (nir - red), nir + 6 * red - 7.5 * blue + 1)
  const ndviDelta = ndvi !== null && typeof zone.previousNdvi === 'number' && Number.isFinite(zone.previousNdvi) ? ndvi - zone.previousNdvi : null

  let vigorClass: SpectralZoneAnalysis['vigorClass'] = 'not_assessed'
  let scoutingPriority: SpectralZoneAnalysis['scoutingPriority'] = 'not_assessed'
  let diagnosis = 'The red, red-edge or near-infrared reading is missing: the canopy was not assessed.'
  let anomalyFlag = false

  if (ndvi !== null && ndre !== null) {
    vigorClass = ndvi < 0.25 ? 'bare_or_damaged' : ndvi < 0.5 ? 'stressed' : ndvi < 0.72 ? 'moderate' : 'vigorous'
    const abruptDrop = ndviDelta !== null && ndviDelta <= -0.14 + 1e-9
    const waterDeficit = ndwi !== null && ndwi < 0.05 && ndvi > 0.3
    const nitrogenStress = ndre < 0.22 && ndvi >= 0.45
    anomalyFlag = abruptDrop || vigorClass === 'bare_or_damaged' || waterDeficit

    if (abruptDrop) {
      scoutingPriority = 'urgent_drone_dispatch'
      diagnosis = `Abrupt NDVI drop (${shown(ndviDelta)}) detected between satellite passes: dispatch drone to inspect for lodging, hail strip, or wild-boar damage.`
    }
    else if (vigorClass === 'bare_or_damaged') {
      scoutingPriority = 'urgent_drone_dispatch'
      diagnosis = `Very low canopy cover (NDVI ${shown(ndvi)}, SAVI ${shown(savi)}): verify emergence gap or crop damage.`
    }
    else if (waterDeficit) {
      scoutingPriority = 'urgent_drone_dispatch'
      diagnosis = `Canopy moisture deficit detected (NDWI ${shown(ndwi)} < 0.05): verify irrigation or drought stress.`
    }
    else if (nitrogenStress || vigorClass === 'stressed') {
      scoutingPriority = 'routine_check'
      diagnosis = `Sub-optimal chlorophyll / nitrogen signal (NDRE ${shown(ndre)}, NDVI ${shown(ndvi)}): schedule variable-rate N assessment.`
    }
    else {
      scoutingPriority = 'healthy'
      const unchecked = [
        ...(ndwi === null ? ['canopy water (no short-wave infrared band)'] : []),
        ...(ndviDelta === null ? ['change since the last pass (no earlier NDVI)'] : []),
      ]
      diagnosis = `Canopy ${vigorClass} (NDVI ${shown(ndvi)}, NDRE ${shown(ndre)}${green === null ? '' : `, green reflectance ${green.toFixed(2)}`}).${unchecked.length > 0 ? ` Not assessed: ${unchecked.join('; ')}.` : ''}`
    }
  }

  return {
    zoneId: zone.zoneId,
    fieldName: zone.fieldName,
    areaHectares: band(zone.areaHectares),
    ndvi: shown(ndvi),
    ndre: shown(ndre),
    ndwi: shown(ndwi),
    evi: shown(evi),
    savi: shown(savi),
    ndviDelta: shown(ndviDelta),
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
  const rank = { urgent_drone_dispatch: 0, not_assessed: 1, routine_check: 2, healthy: 3 }
  const priorityQueue = [...analyzed].sort((a, b) => rank[a.scoutingPriority] - rank[b.scoutingPriority] || (a.ndvi ?? 0) - (b.ndvi ?? 0))
  return {
    zones: analyzed,
    urgentCount: analyzed.filter(z => z.scoutingPriority === 'urgent_drone_dispatch').length,
    priorityQueue,
  }
}
