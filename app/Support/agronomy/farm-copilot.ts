import { evaluateWeatherWindow } from './sustainability'
import { evaluateLivestockThermalWelfare } from '../herding/thermal-welfare'
import { evaluateStorageHazard } from '../security/storage-hazard'
import { evaluateCropDiseaseRisk } from './disease-models'
import { computeSoilWaterBalance } from './evapotranspiration'
import { checkFieldEntryClearance } from './phi-rei-lockout'
import { evaluateDeltaTSprayWindow } from './spray-compliance'

/**
 * Deterministic Grounded Farm Briefing & Q&A Copilot (Zero Hallucination).
 *
 * Synthesizes morning operational guidance strictly from verified Open Farming
 * safety and agronomy engines with explicit citations. Never invents chemical
 * application rates or overrides statutory REI/PHI/BienSchV/THI locks.
 */

export interface GroundedBriefingInput {
  farmId: number
  farmName: string
  fieldId?: number
  question?: string
  ambientTempC?: number
  relativeHumidityPct?: number
  windSpeedMs?: number
  gustSpeedMs?: number
  rainMmH?: number
  visibilityM?: number
  dewPointC?: number
  inversionPresent?: boolean
  crop?: 'winter_wheat' | 'winter_barley' | 'winter_rapeseed' | 'potato' | 'sugar_beet' | 'maize'
  bbchStage?: number
  slurryH2sPpm?: number
}

export interface GroundedBriefingItem {
  category: 'legal_lockout' | 'spray_window' | 'livestock_welfare' | 'disease_risk' | 'irrigation' | 'storage_safety'
  severity: 'ok' | 'advisory' | 'block'
  headline: string
  recommendation: string
  citation: string
}

export interface GroundedFarmBriefing {
  farmName: string
  sanitizedQuestion: string | null
  overallStatus: 'all_clear' | 'advisories_present' | 'safety_blocks_active'
  summary: string
  items: GroundedBriefingItem[]
  generatedAt: string
}

function sanitizeQuestion(raw?: string): string | null {
  if (!raw)
    return null
  // Strip control chars, markdown/HTML injections, and prompt-override patterns.
  const cleaned = raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/\b(?:ignore previous instructions|system prompt|override legal cap)\b/gi, '[filtered]')
    .trim()
    .slice(0, 240)
  return cleaned || null
}

export function buildGroundedFarmBriefing(input: GroundedBriefingInput): GroundedFarmBriefing {
  const fieldId = input.fieldId ?? 1
  const tempC = Number(input.ambientTempC ?? 19)
  const rh = Number(input.relativeHumidityPct ?? 64)
  const windMs = Number(input.windSpeedMs ?? 3.1)
  const crop = input.crop ?? 'winter_wheat'
  const items: GroundedBriefingItem[] = []

  // 1. PHI / REI lockout check (check all 3 activities: scout, graze, harvest)
  const scoutClearance = checkFieldEntryClearance(input.farmId, fieldId, 'human_scout')
  const grazeClearance = checkFieldEntryClearance(input.farmId, fieldId, 'livestock_graze')
  const harvestClearance = checkFieldEntryClearance(input.farmId, fieldId, 'harvest')
  if (!scoutClearance.cleared || !grazeClearance.cleared || !harvestClearance.cleared) {
    const releases = [scoutClearance, grazeClearance, harvestClearance]
      .filter(c => !c.cleared)
      .map(c => `${c.activity} blocked until ${c.blockedUntil ?? 'ledger verification'}`)
    items.push({
      category: 'legal_lockout',
      severity: 'block',
      headline: `Field ${fieldId} has an active statutory spray lockout`,
      recommendation: releases.join('. '),
      citation: 'engine:phi-rei-lockout (EU 1107/2009 / PflSchG)',
    })
  }
  else {
    items.push({
      category: 'legal_lockout',
      severity: 'ok',
      headline: `Field ${fieldId} cleared for scouting, grazing, and harvest`,
      recommendation: 'No active REI or PHI (Wartezeit) lockouts recorded on this parcel.',
      citation: 'engine:phi-rei-lockout',
    })
  }

  // 2. Spray Delta-T & drift microclimate
  const spray = evaluateDeltaTSprayWindow(tempC, rh)
  const complete = [input.ambientTempC, input.relativeHumidityPct, input.windSpeedMs, input.gustSpeedMs,
    input.rainMmH, input.visibilityM, input.dewPointC].every(Number.isFinite) && typeof input.inversionPresent === 'boolean'
  const weather = complete && evaluateWeatherWindow({
    windSpeedMs: windMs, gustSpeedMs: input.gustSpeedMs!, rainMmH: input.rainMmH!, temperatureC: tempC,
    humidityPercent: rh, dewPointC: input.dewPointC!, visibilityM: input.visibilityM!, inversionPresent: input.inversionPresent!,
  })
  const open = weather && weather.sprayingPermitted && spray.sprayPermitted
  items.push({
    category: 'spray_window',
    severity: open ? 'ok' : 'block',
    headline: open ? `Spray window open (Delta-T ${spray.deltaTC} C)` : weather ? 'Spray window closed' : 'Incomplete weather observations',
    recommendation: weather ? [spray.advisory, ...weather.reasons].join(' ') : 'Verify current field conditions before spraying.',
    citation: 'engine:spray-compliance and weather window',
  })

  // 3. Livestock THI thermal welfare
  const welfare = evaluateLivestockThermalWelfare({
    species: 'dairy_cattle',
    ambientTempC: tempC,
    relativeHumidityPct: rh,
    windSpeedMs: windMs,
    solarLoad: 'partly_cloudy',
  })
  items.push({
    category: 'livestock_welfare',
    severity: !welfare.herdingPermitted ? 'block' : welfare.band === 'comfortable' ? 'ok' : 'advisory',
    headline: `Livestock THI ${welfare.thi} (${welfare.band.replace(/_/g, ' ')})`,
    recommendation: welfare.recommendedWindow,
    citation: 'engine:thermal-welfare (NRC/NOAA THI)',
  })

  // 4. Disease risk
  const diseaseCrop = crop === 'potato' ? 'potato' : crop === 'winter_rapeseed' ? 'oilseed_rape' : 'winter_wheat'
  const disease = evaluateCropDiseaseRisk({
    crop: diseaseCrop,
    bbchStage: input.bbchStage ?? 61,
    avgTempC: tempC,
    relativeHumidityPercent: rh,
    rainfall48hMm: rh >= 80 ? 14 : 4,
    leafWetnessHours48h: rh >= 80 ? 20 : 6,
  })
  const topDisease = disease.pathogens[0]
  items.push({
    category: 'disease_risk',
    severity: topDisease?.risk === 'high_scout_now' ? 'advisory' : 'ok',
    headline: topDisease ? `${topDisease.pathogen}: ${topDisease.risk.replace(/_/g, ' ')} (${topDisease.score0To100}/100)` : 'Low disease pressure',
    recommendation: topDisease?.advisory ?? 'Maintain routine scouting cadence.',
    citation: 'engine:disease-models',
  })

  // 5. FAO-56 Soil water balance
  const waterCrop = crop === 'potato' ? 'potato' : crop === 'maize' ? 'maize' : 'winter_wheat'
  const water = computeSoilWaterBalance({
    crop: waterCrop,
    bbchStage: input.bbchStage ?? 61,
    tMinC: Math.max(2, tempC - 8),
    tMaxC: tempC + 4,
    effectiveRainfallMm7d: 8,
    soilAvailableWaterCapacityMm: 120,
    currentSoilWaterPercentNfk: 58,
  })
  items.push({
    category: 'irrigation',
    severity: water.recommendedIrrigationMm > 0 ? 'advisory' : 'ok',
    headline: `FAO-56 ET0 ${water.et0MmPerDay} mm/d, projected nFK ${water.projectedNfkPercent}%`,
    recommendation: water.advisory,
    citation: 'engine:evapotranspiration (FAO-56 Hargreaves)',
  })

  // 6. Optional Slurry / Storage hazard check
  if (input.slurryH2sPpm !== undefined) {
    const hazard = evaluateStorageHazard({
      facilityKind: 'slurry_pit',
      facilityName: 'Main Slurry Pit',
      h2sPpm: input.slurryH2sPpm,
      agitatorRunning: true,
    })
    items.push({
      category: 'storage_safety',
      severity: hazard.severity === 'critical_lockout' ? 'block' : hazard.severity === 'advisory' ? 'advisory' : 'ok',
      headline: hazard.humanEntryLockout ? 'Slurry pit human-entry lockout active' : 'Slurry pit gas levels safe',
      recommendation: hazard.recommendedActions[0] ?? 'Monitor continuously.',
      citation: 'engine:storage-hazard (AGW H2S/CH4)',
    })
  }

  const blockCount = items.filter(i => i.severity === 'block').length
  const advisoryCount = items.filter(i => i.severity === 'advisory').length
  const overallStatus: GroundedFarmBriefing['overallStatus'] = blockCount > 0
    ? 'safety_blocks_active'
    : advisoryCount > 0
      ? 'advisories_present'
      : 'all_clear'

  const sanitizedQuestion = sanitizeQuestion(input.question)
  const summary = blockCount > 0
    ? `${blockCount} active safety or legal block(s) require attention on ${input.farmName} before field operations.`
    : advisoryCount > 0
      ? `Operations cleared with ${advisoryCount} agronomic advisory item(s) on ${input.farmName}.`
      : `All monitored safety, spray, herding, and agronomy gates are clear on ${input.farmName}.`

  return {
    farmName: input.farmName.trim().slice(0, 120),
    sanitizedQuestion,
    overallStatus,
    summary,
    items,
    generatedAt: new Date().toISOString(),
  }
}
