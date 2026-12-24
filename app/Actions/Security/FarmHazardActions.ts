import { AssessmentRefusal, defineAssessment, maybe, need } from '../../Support/assessment'
import { evaluateBarnFireAndLightning } from '../../Support/security/barn-fire-lightning'
import { EPIDEMIC_DISEASE_KINDS, evaluateBiosecurityQuarantine, HOLDING_LIVESTOCK_KINDS } from '../../Support/security/biosecurity-quarantine'
import { evaluateStorageHazard, REQUIRED_STORAGE_READINGS, STORAGE_FACILITY_KINDS, STORAGE_READING_RANGES } from '../../Support/security/storage-hazard'

/** A number a sensor could really have reported; which ones are required depends on the facility. */
const reading = (key: keyof typeof STORAGE_READING_RANGES) => maybe.number(STORAGE_READING_RANGES[key])

export const StorageHazardEvaluateAction = defineAssessment({
  name: 'StorageHazardEvaluateAction',
  description: 'Evaluate grain-silo mycotoxin/fire, cold-store drift, and slurry-pit H2S/CH4/O2 life-safety telemetry',
  path: '/api/security/storage-hazard',
  limit: 'security-storage-hazard',
  fields: {
    facilityKind: need.oneOf(STORAGE_FACILITY_KINDS),
    facilityName: maybe.string({ maxLength: 120 }),
    h2sPpm: reading('h2sPpm'),
    ch4LelPct: reading('ch4LelPct'),
    nh3Ppm: reading('nh3Ppm'),
    o2Pct: reading('o2Pct'),
    agitatorRunning: maybe.boolean(),
    grainMoisturePct: reading('grainMoisturePct'),
    grainTempC: reading('grainTempC'),
    tempRiseCPerWeek: reading('tempRiseCPerWeek'),
    coPpm: reading('coPpm'),
    storeTempC: reading('storeTempC'),
    targetMinC: reading('targetMinC'),
    targetMaxC: reading('targetMaxC'),
    doorOpenMinutes: reading('doorOpenMinutes'),
  },
  refusalNote: 'Nothing was assessed. Do not enter a slurry pit or silo: not measured.',
  evaluate: (input) => {
    const missing = REQUIRED_STORAGE_READINGS[input.facilityKind].filter(key => input[key] === undefined)
    if (missing.length > 0)
      throw new AssessmentRefusal(`Required for this kind of facility: ${missing.join(', ')}.`, missing)
    return evaluateStorageHazard({ ...input, facilityName: input.facilityName ?? '' })
  },
})

export const BiosecurityEvaluateAction = defineAssessment({
  name: 'BiosecurityEvaluateAction',
  description: 'Evaluate ASF (ASP), Avian Influenza (HPAI), and Bluetongue (BTV-3) Sperrzone biosecurity protocols',
  path: '/api/security/biosecurity',
  limit: 'security-biosecurity',
  fields: {
    holdingName: maybe.string({ maxLength: 120 }),
    livestockKind: need.oneOf(HOLDING_LIVESTOCK_KINDS),
    disease: need.oneOf(EPIDEMIC_DISEASE_KINDS),
    distanceToOutbreakKm: need.number({ min: 0, max: 20_000 }),
    // Inside a zone, a protection nobody confirmed is a gap.
    wheelDisinfectionActive: maybe.boolean(),
    indoorHousingActive: maybe.boolean(),
    visitorLogEnforced: maybe.boolean(),
    doublePerimeterFenceIntact: maybe.boolean(),
  },
  evaluate: input => evaluateBiosecurityQuarantine({ ...input, holdingName: input.holdingName ?? '' }),
})

export const BarnFireLightningAction = defineAssessment({
  name: 'BarnFireLightningAction',
  description: 'Monitor hay-barn spontaneous-combustion core probe (>= 70 C) and DIN EN 62305 lightning/PV SPD surge compliance',
  path: '/api/security/barn-fire',
  limit: 'security-barn-fire',
  fields: {
    barnName: maybe.string(),
    baleCoreTempC: need.number({ min: -50, max: 1000 }),
    baleMoisturePct: need.number({ min: 0, max: 100 }),
    hasPvArray: need.boolean(),
    // Counts as missing until confirmed.
    pvSpdType12Installed: maybe.boolean(),
    daysSinceLightningInspection: need.integer({ min: 0, max: 100_000 }),
    lightningClass: need.oneOf(['LPS-I', 'LPS-II', 'LPS-III']),
  },
  refusalNote: 'The stack is not assessed: do not move or open bales until its core temperature has been measured.',
  evaluate: input => evaluateBarnFireAndLightning({ ...input, barnName: input.barnName ?? '' }),
})
