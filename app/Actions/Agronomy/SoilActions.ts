import { evaluateCompostAndBiochar } from '../../Support/agronomy/compost-biochar'
import { evaluateCoverCropBiology } from '../../Support/agronomy/cover-crop-biology'
import { evaluateCropRotation, ROTATION_CROPS } from '../../Support/agronomy/crop-rotation'
import { evaluateCtfTramline } from '../../Support/agronomy/ctf-tramline'
import { evaluateGypsumLime } from '../../Support/agronomy/gypsum-lime'
import { evaluateSoilCompaction } from '../../Support/agronomy/soil-compaction'
import { DESIGNATED_EROSION_CLASSES, EROSION_TILLAGE_MODES, evaluateSoilErosion } from '../../Support/agronomy/soil-erosion'
import { evaluateSoilLabReport, SOIL_TEXTURES } from '../../Support/agronomy/soil-lab'
import { evaluateSoilSensorCalibration } from '../../Support/agronomy/soil-sensor-cal'
import { defineAssessment, maybe, need } from '../../Support/assessment'

export const SoilLabAction = defineAssessment({
  name: 'SoilLabAction',
  description: 'Evaluate VDLUFA soil classes (A-E), CaO variable-rate liming, and DüV P/K/Mg recommendations',
  path: '/api/agronomy/soil-lab',
  limit: 'agronomy-soil-lab',
  fields: {
    fieldName: maybe.string({ maxLength: 120 }),
    soilTexture: need.oneOf(SOIL_TEXTURES),
    ph: need.number({ min: 3, max: 10 }),
    p2o5MgPer100g: need.number({ min: 0 }),
    k2oMgPer100g: need.number({ min: 0 }),
    mgMgPer100g: need.number({ min: 0 }),
    humusPct: maybe.number({ min: 0, max: 100 }),
    // Left out, the engine gives the class and no dose.
    expectedRemovalP2o5KgHa: maybe.number({ min: 0 }),
    expectedRemovalK2oKgHa: maybe.number({ min: 0 }),
  },
  evaluate: evaluateSoilLabReport,
})

export const CropRotationAction = defineAssessment({
  name: 'CropRotationAction',
  description: 'Audit multi-year Fruchtfolge break-crop intervals and EU GAEC 7 crop rotation compliance',
  path: '/api/agronomy/crop-rotation',
  limit: 'agronomy-crop-rotation',
  fields: {
    fieldName: maybe.string({ maxLength: 120 }),
    previousCropsOldestFirst: need.array(need.oneOf(ROTATION_CROPS), { maxItems: 25 }),
    proposedNextCrop: need.oneOf(ROTATION_CROPS),
    catchCropGrownBetween: maybe.boolean(),
  },
  evaluate: input => evaluateCropRotation({ ...input, fieldName: input.fieldName ?? '' }),
})

export const SoilErosionAction = defineAssessment({
  name: 'SoilErosionAction',
  description: 'Evaluate ABAG/RUSLE annual soil loss and German GAEC 5 (KWasser1/2) slope plowing restrictions',
  path: '/api/agronomy/soil-erosion',
  limit: 'agronomy-soil-erosion',
  fields: {
    fieldName: maybe.string({ maxLength: 120 }),
    slopePercent: need.number({ min: 0, max: 200 }),
    slopeLengthM: need.number({ min: 0.1 }),
    tillageMode: need.oneOf(EROSION_TILLAGE_MODES),
    // Without its class or its R and K a field may not be ploughed; without R and K there is no loss figure.
    designatedErosionClass: maybe.oneOf(DESIGNATED_EROSION_CLASSES),
    rainfallErosivityR: maybe.number({ min: 0.1 }),
    soilErodibilityK: maybe.number({ min: 0.01, max: 1 }),
    // These two only ever lower the estimate, or lift a restriction, when they are true.
    contourFarming: maybe.boolean(),
    winterCoverCrop: maybe.boolean(),
    // The check blocks ploughing that turns on one of these and names it.
    immediateSowing: maybe.boolean(),
    wideRowCrop: maybe.boolean(),
    monthNumber: maybe.integer({ min: 1, max: 12 }),
    dayOfMonth: maybe.integer({ min: 1, max: 31 }),
  },
  evaluate: input => evaluateSoilErosion({ ...input, fieldName: input.fieldName ?? '' }),
})

export const SoilCompactionAction = defineAssessment({
  name: 'SoilCompactionAction',
  description: 'Evaluate Terranimo-style topsoil contact pressure and 35 cm subsoil compaction risk',
  path: '/api/agronomy/soil-compaction',
  limit: 'agronomy-soil-compaction',
  fields: {
    wheelLoadKn: need.number({ min: 0.1, max: 500 }),
    tirePressureBar: need.number({ min: 0.1, max: 10 }),
    tireWidthMm: need.number({ min: 50, max: 3000 }),
    soilTexture: need.oneOf(['sand', 'loam', 'silt', 'clay']),
    soilMoisturePctFieldCapacity: need.number({ min: 1, max: 200 }),
    passesCount: need.integer({ min: 1, max: 100 }),
  },
  evaluate: evaluateSoilCompaction,
})

export const CompostBiocharAction = defineAssessment({
  name: 'CompostBiocharAction',
  description: 'Verify German BioAbfV compost hygienization and EBC/Puro biochar carbon removal',
  path: '/api/agronomy/compost-biochar',
  limit: 'agronomy-compost-biochar',
  fields: {
    carbonPct: need.number({ min: 0.1, max: 100 }),
    nitrogenPct: need.number({ min: 0.01, max: 100 }),
    moisturePct: need.number({ min: 0, max: 100 }),
    peakCoreTempC: need.number({ min: -40, max: 120 }),
    daysAbove55C: need.number({ min: 0 }),
    daysAbove60C: maybe.number({ min: 0 }),
    daysAbove65C: need.number({ min: 0 }),
    // Only for a biochar claim; without both lab values no durable carbon is credited.
    biocharDryTonnes: maybe.number({ min: 0 }),
    biocharOrganicCarbonPct: maybe.number({ min: 0, max: 100 }),
    biocharHToCorgMolarRatio: maybe.number({ min: 0.001, max: 5 }),
  },
  evaluate: evaluateCompostAndBiochar,
})

export const CoverCropBiologyAction = defineAssessment({
  name: 'CoverCropBiologyAction',
  description: 'Estimate cover-crop biological N-fixation, nitrate catch uptake, EU GAEC 6 compliance, and soil biology',
  path: '/api/agronomy/cover-crop',
  limit: 'agronomy-cover-crop',
  fields: {
    legumeSharePct: need.number({ min: 0, max: 100 }),
    biomassDryMatterTonnesPerHa: need.number({ min: 0 }),
    sowingDateIso: need.timestamp(),
    terminationDateIso: need.timestamp(),
    winterMinTempC: need.number({ min: -60, max: 40 }),
    frostSensitiveMix: need.boolean(),
    earthwormsPerM2: need.number({ min: 0 }),
    soilOrganicMatterPct: need.number({ min: 0, max: 100 }),
  },
  evaluate: evaluateCoverCropBiology,
})

export const CtfTramlineAction = defineAssessment({
  name: 'CtfTramlineAction',
  description: 'Plan Controlled-Traffic Farming (CTF) tramline alignment, wheeled area %, and diesel savings',
  path: '/api/agronomy/ctf-tramline',
  limit: 'agronomy-ctf',
  fields: {
    baseModuleWidthM: need.number({ min: 3, max: 60 }),
    combineHeaderWidthM: need.number({ min: 0.1, max: 60 }),
    seedDrillWidthM: need.number({ min: 0.1, max: 60 }),
    sprayerBoomWidthM: need.number({ min: 0.1, max: 100 }),
    tireTrackWidthM: need.number({ min: 0.01, max: 5 }),
    arableHectares: need.number({ min: 0 }),
  },
  evaluate: evaluateCtfTramline,
})

export const GypsumLimeAction = defineAssessment({
  name: 'GypsumLimeAction',
  description: 'Prescribe variable-rate agricultural gypsum (CaSO4), dolomite, or burnt lime for subsoil acidity/sodicity',
  path: '/api/agronomy/gypsum-lime',
  limit: 'agronomy-gypsum-lime',
  fields: {
    soilTexture: need.oneOf(['sand', 'loam', 'clay']),
    subsoilPh: need.number({ min: 0.1, max: 14 }),
    exchangeableSodiumPct: need.number({ min: 0, max: 100 }),
    caToMgRatio: need.number({ min: 0.01 }),
    cecMeqPer100g: need.number({ min: 0.01 }),
  },
  evaluate: evaluateGypsumLime,
})

export const SoilSensorCalAction = defineAssessment({
  name: 'SoilSensorCalAction',
  description: 'Calibrate TDR/capacitance soil-moisture probes via Topp dielectric equation, detect faults, and compute PAW%',
  path: '/api/agronomy/soil-sensor-cal',
  limit: 'agronomy-soil-sensor-cal',
  fields: {
    probeId: maybe.string(),
    dielectricPermittivity: need.number(),
    soilTempC: need.number({ min: -60, max: 80 }),
    bulkEcDsM: need.number({ min: 0 }),
    texture: need.oneOf(['sand', 'silt', 'loam', 'clay']),
    consecutiveIdenticalReadings: need.integer({ min: 1 }),
  },
  evaluate: ({ probeId = '', ...input }) => evaluateSoilSensorCalibration({ probeId, ...input }),
})
