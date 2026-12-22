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

export const BRIEFING_CROPS = ['winter_wheat', 'winter_barley', 'winter_rapeseed', 'potato', 'sugar_beet', 'maize'] as const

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
  crop?: typeof BRIEFING_CROPS[number]
  bbchStage?: number
  /** Rain over the last 48 hours (mm), for the disease models. */
  rainfall48hMm?: number
  /** Hours of leaf wetness over the last 48 hours, for the disease models. */
  leafWetnessHours48h?: number
  /** For the water balance: the week's minimum and maximum temperatures, rain, and the soil's water. */
  tMinC?: number
  tMaxC?: number
  effectiveRainfallMm7d?: number
  soilAvailableWaterCapacityMm?: number
  currentSoilWaterPercentNfk?: number
  /** The day and place the water demand is worked out for. */
  dateIso?: string
  latitude?: number
  /** Slurry pit air. Without both readings the briefing says to stay out. */
  slurryH2sPpm?: number
  slurryO2Pct?: number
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

/** A reading the caller supplied, or null: nothing is filled in with a typical value. */
function reading(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** The crops each disease model was built for; no other crop is run through them. */
const DISEASE_MODEL_CROP: Partial<Record<NonNullable<GroundedBriefingInput['crop']>, 'winter_wheat' | 'potato' | 'oilseed_rape'>> = {
  winter_wheat: 'winter_wheat',
  potato: 'potato',
  winter_rapeseed: 'oilseed_rape',
}
const WATER_MODEL_CROP: Partial<Record<NonNullable<GroundedBriefingInput['crop']>, 'winter_wheat' | 'maize' | 'potato'>> = {
  winter_wheat: 'winter_wheat',
  maize: 'maize',
  potato: 'potato',
}

function notAssessed(category: GroundedBriefingItem['category'], headline: string, recommendation: string, citation: string): GroundedBriefingItem {
  return { category, severity: 'advisory', headline, recommendation, citation }
}

/**
 * Each item is worked out from what the caller supplied. An item whose
 * readings were not supplied says it was not assessed, rather than reporting
 * on typical weather, a typical field or a typical crop.
 */
export function buildGroundedFarmBriefing(input: GroundedBriefingInput): GroundedFarmBriefing {
  const fieldId = Number.isSafeInteger(input.fieldId) && input.fieldId! > 0 ? input.fieldId! : null
  const tempC = reading(input.ambientTempC)
  const rh = reading(input.relativeHumidityPct)
  const windMs = reading(input.windSpeedMs)
  const crop = input.crop
  const bbch = reading(input.bbchStage)
  const items: GroundedBriefingItem[] = []

  // 1. PHI / REI lockout check (check all 3 activities: scout, graze, harvest)
  if (fieldId === null) {
    items.push(notAssessed('legal_lockout', 'No field selected: spray lockouts not checked',
      'Choose a field to check its REI and PHI (Wartezeit) lockouts.', 'engine:phi-rei-lockout'))
  }
  else {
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
  }

  // 2. Spray Delta-T & drift microclimate
  const complete = [input.ambientTempC, input.relativeHumidityPct, input.windSpeedMs, input.gustSpeedMs,
    input.rainMmH, input.visibilityM, input.dewPointC].every(Number.isFinite) && typeof input.inversionPresent === 'boolean'
  if (tempC === null || rh === null || windMs === null || !complete) {
    items.push({
      category: 'spray_window',
      severity: 'block',
      headline: 'Incomplete weather observations',
      recommendation: 'Measure temperature, humidity, wind, gusts, rain, visibility, dew point and inversion on site before spraying.',
      citation: 'engine:spray-compliance and weather window',
    })
  }
  else {
    const spray = evaluateDeltaTSprayWindow(tempC, rh)
    const weather = evaluateWeatherWindow({
      windSpeedMs: windMs, gustSpeedMs: input.gustSpeedMs!, rainMmH: input.rainMmH!, temperatureC: tempC,
      humidityPercent: rh, dewPointC: input.dewPointC!, visibilityM: input.visibilityM!, inversionPresent: input.inversionPresent!,
    })
    const open = weather.sprayingPermitted && spray.sprayPermitted
    items.push({
      category: 'spray_window',
      severity: open ? 'ok' : 'block',
      headline: open ? `Spray window open (Delta-T ${spray.deltaTC} C)` : 'Spray window closed',
      recommendation: [spray.advisory, ...weather.reasons].join(' '),
      citation: 'engine:spray-compliance and weather window',
    })
  }

  // 3. Livestock THI thermal welfare
  if (tempC === null || rh === null) {
    items.push(notAssessed('livestock_welfare', 'No temperature and humidity reading: heat stress not assessed',
      'Supply the current temperature and humidity to assess the herd\'s heat load.', 'engine:thermal-welfare (NRC/NOAA THI)'))
  }
  else if (windMs === null && tempC <= 10) {
    // In the cold the wind decides: still air would hide the wind chill.
    items.push(notAssessed('livestock_welfare', 'No wind reading: cold stress not assessed',
      'Supply the current wind speed to assess wind chill on the herd.', 'engine:thermal-welfare (NRC/NOAA THI)'))
  }
  else {
    // Without a wind reading the air is taken as still, the harder case for heat stress.
    const welfare = evaluateLivestockThermalWelfare({
      species: 'dairy_cattle',
      ambientTempC: tempC,
      relativeHumidityPct: rh,
      windSpeedMs: windMs ?? 0,
      solarLoad: 'partly_cloudy',
    })
    items.push({
      category: 'livestock_welfare',
      severity: !welfare.herdingPermitted ? 'block' : welfare.band === 'comfortable' ? 'ok' : 'advisory',
      headline: welfare.thi === null ? 'Heat stress not assessed' : `Livestock THI ${welfare.thi} (${welfare.band.replace(/_/g, ' ')})`,
      recommendation: windMs === null ? `${welfare.recommendedWindow} No wind reading: assessed as still air.` : welfare.recommendedWindow,
      citation: 'engine:thermal-welfare (NRC/NOAA THI)',
    })
  }

  // 4. Disease risk, for crops the models cover, on the readings they need.
  const diseaseCrop = crop ? DISEASE_MODEL_CROP[crop] : undefined
  const rain48 = reading(input.rainfall48hMm)
  const wet48 = reading(input.leafWetnessHours48h)
  if (!diseaseCrop) {
    items.push(notAssessed('disease_risk', crop ? `No disease model for ${crop.replace(/_/g, ' ')}` : 'No crop given: disease risk not assessed',
      'Scout the crop directly; the disease models cover winter wheat, potato and oilseed rape.', 'engine:disease-models'))
  }
  else if (tempC === null || rh === null || bbch === null || rain48 === null || wet48 === null) {
    items.push(notAssessed('disease_risk', 'Disease risk not assessed: readings missing',
      'Supply the growth stage (BBCH), temperature, humidity, 48 h rainfall and 48 h leaf wetness.', 'engine:disease-models'))
  }
  else {
    const disease = evaluateCropDiseaseRisk({
      crop: diseaseCrop,
      bbchStage: bbch,
      avgTempC: tempC,
      relativeHumidityPercent: rh,
      rainfall48hMm: rain48,
      leafWetnessHours48h: wet48,
    })
    // The briefing leads with the pathogen most at risk, whichever the model lists first.
    const topDisease = [...disease.pathogens].sort((a, b) => b.score0To100 - a.score0To100)[0]
    const highRisk = disease.pathogens.filter(p => p.risk === 'high_scout_now')
    items.push(topDisease
      ? {
          category: 'disease_risk',
          severity: highRisk.length > 0 ? 'advisory' : 'ok',
          headline: `${topDisease.pathogen}: ${topDisease.risk.replace(/_/g, ' ')} (${topDisease.score0To100}/100)`,
          recommendation: highRisk.length > 1 ? highRisk.map(p => p.advisory).join(' ') : topDisease.advisory,
          citation: 'engine:disease-models',
        }
      : notAssessed('disease_risk', 'Disease risk not assessed: a reading is out of range',
          'Check the growth stage (BBCH), temperature, humidity, 48 h rainfall and 48 h leaf wetness.', 'engine:disease-models'))
  }

  // 5. FAO-56 Soil water balance, only from a measured soil water state.
  const waterCrop = crop ? WATER_MODEL_CROP[crop] : undefined
  const tMin = reading(input.tMinC)
  const tMax = reading(input.tMaxC)
  const rain7 = reading(input.effectiveRainfallMm7d)
  const awc = reading(input.soilAvailableWaterCapacityMm)
  const nfk = reading(input.currentSoilWaterPercentNfk)
  if (waterCrop && bbch !== null && tMin !== null && tMax !== null && rain7 !== null && awc !== null && nfk !== null) {
    const water = computeSoilWaterBalance({
      crop: waterCrop,
      bbchStage: bbch,
      tMinC: tMin,
      tMaxC: tMax,
      effectiveRainfallMm7d: rain7,
      soilAvailableWaterCapacityMm: awc,
      currentSoilWaterPercentNfk: nfk,
      dateIso: input.dateIso,
      latitude: input.latitude,
    })
    items.push(water.recommendedIrrigationMm === null
      ? notAssessed('irrigation', 'Soil water not assessed: a reading is out of range', water.advisory, 'engine:evapotranspiration (FAO-56 Hargreaves)')
      : {
          category: 'irrigation',
          severity: water.recommendedIrrigationMm > 0 ? 'advisory' : 'ok',
          headline: `FAO-56 ET0 ${water.et0MmPerDay} mm/d, projected nFK ${water.projectedNfkPercent}%`,
          recommendation: water.advisory,
          citation: 'engine:evapotranspiration (FAO-56 Hargreaves)',
        })
  }
  else {
    items.push(notAssessed('irrigation', 'Soil water not assessed',
      'Supply the crop (wheat, maize or potato), growth stage, the week\'s minimum and maximum temperatures and rain, and the soil\'s water capacity and current nFK.',
      'engine:evapotranspiration (FAO-56 Hargreaves)'))
  }

  // 6. Optional Slurry / Storage hazard check
  if (input.slurryH2sPpm !== undefined || input.slurryO2Pct !== undefined) {
    const hazard = evaluateStorageHazard({
      facilityKind: 'slurry_pit',
      facilityName: 'Main Slurry Pit',
      h2sPpm: input.slurryH2sPpm,
      o2Pct: input.slurryO2Pct,
      agitatorRunning: true,
    })
    items.push({
      category: 'storage_safety',
      severity: hazard.severity === 'critical_lockout' ? 'block' : hazard.severity === 'advisory' ? 'advisory' : 'ok',
      headline: !hazard.assessed
        ? 'Slurry pit air not measured: do not enter'
        : hazard.humanEntryLockout
          ? 'Slurry pit human-entry lockout active'
          : hazard.severity === 'advisory' ? hazard.reasons[0]! : 'Slurry pit gas readings within limits',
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
