import { evaluateBiogasFermenter } from '../../Support/agronomy/biogas-fermenter'
import { evaluateCrcfMrv } from '../../Support/agronomy/crcf-mrv'
import { evaluateCtfTramline } from '../../Support/agronomy/ctf-tramline'
import { evaluateFarmVending } from '../../Support/agronomy/farm-vending'
import { evaluatePlasticsRecycling } from '../../Support/agronomy/plastics-recycling'
import { evaluateWoodchipBiomass } from '../../Support/agronomy/woodchip-biomass'
import { defineAssessment, maybe, need } from '../../Support/assessment'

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

export const BiogasFermenterAction = defineAssessment({
  name: 'BiogasFermenterAction',
  description: 'Monitor biogas digester FOS/TAC acidosis ratio, cleaned H2S desulfurization, and gasholder flare safety',
  path: '/api/agronomy/biogas-fermenter',
  limit: 'agronomy-biogas',
  fields: {
    regime: need.oneOf(['mesophilic', 'thermophilic']),
    digesterTempC: need.number({ min: -40, max: 100 }),
    fosMgPerL: need.number({ min: 0 }),
    tacMgPerL: need.number({ min: 0 }),
    rawBiogasH2sPpm: need.number({ min: 0 }),
    cleanedBiogasH2sPpm: need.number({ min: 0 }),
    methanePct: need.number({ min: 0, max: 100 }),
    gasholderFillPct: need.number({ min: 0, max: 120 }),
  },
  evaluate: evaluateBiogasFermenter,
})

export const WoodchipBiomassAction = defineAssessment({
  name: 'WoodchipBiomassAction',
  description: 'Grade wood-chip biomass (ISO 17225-4), compute kWh/Srm, and detect pile self-heating fire risk',
  path: '/api/agronomy/woodchip-biomass',
  limit: 'agronomy-woodchip',
  fields: {
    speciesGroup: need.oneOf(['spruce_softwood', 'beech_oak_hardwood']),
    moisturePct: need.number({ min: 0, max: 99 }),
    ashPct: need.number({ min: 0, max: 100 }),
    bulkVolumeSrm: need.number({ min: 0 }),
    pileCoreTempC: need.number({ min: -40, max: 300 }),
    heatingOilEurPerLiter: need.number({ min: 0 }),
  },
  evaluate: evaluateWoodchipBiomass,
})

export const FarmVendingAction = defineAssessment({
  name: 'FarmVendingAction',
  description: 'Audit unstaffed Regiomat/Milchtankstelle vending cold-lock (> 7 C), JuSchG age-gate, and restock alerts',
  path: '/api/agronomy/farm-vending',
  limit: 'agronomy-farm-vending',
  fields: {
    chillerTempC: need.number({ min: -60, max: 80 }),
    slots: need.array(need.object({
      sku: need.string({ maxLength: 100 }),
      category: need.oneOf(['raw_milk_dairy', 'meat_sausage', 'eggs_produce', 'alcohol_wine_cider']),
      stockRemaining: need.integer({ min: 0 }),
      restockThreshold: need.integer({ min: 0 }),
      ageGateEnabled: need.boolean(),
    }), { minItems: 1, maxItems: 500 }),
    expectedCashEur: need.number({ min: 0 }),
    countedCashEur: need.number({ min: 0 }),
  },
  evaluate: evaluateFarmVending,
})

export const PlasticsRecyclingAction = defineAssessment({
  name: 'PlasticsRecyclingAction',
  description: 'Track agricultural LDPE/ERDE recycling eligibility, EN 17033 mulch compliance, and microplastic risk',
  path: '/api/agronomy/plastics-recycling',
  limit: 'agronomy-plastics',
  fields: {
    silageFilmKg: need.number({ min: 0 }),
    baleNetWrapKg: need.number({ min: 0 }),
    mulchFilmKg: need.number({ min: 0 }),
    mulchCertifiedEn17033: need.boolean(),
    filmFieldExposureMonths: need.number({ min: 0 }),
    broomCleanSorted: need.boolean(),
  },
  evaluate: evaluatePlasticsRecycling,
})

export const CrcfMrvAction = defineAssessment({
  name: 'CrcfMrvAction',
  description: 'Audit carbon-farming project against EU CRCF (Reg. 2024/3012) QU.A.L.ITY criteria and reversal buffer',
  path: '/api/agronomy/crcf-mrv',
  limit: 'agronomy-crcf-mrv',
  fields: {
    practiceType: need.oneOf(['soil_carbon_farming', 'agroforestry_paludiculture', 'biochar_permanent']),
    grossRemovedTonnesCo2e: need.number({ min: 0 }),
    baselineVerifiedByLabOrModel: need.boolean(),
    additionalityProven: need.boolean(),
    monitoringCommitmentYears: need.number({ min: 0 }),
    coBenefitBiodiversityPositive: need.boolean(),
    tillageReversalEventDetected: need.boolean(),
    // Biochar passes the storage criterion only with a yes.
    centuriesOfStorageDemonstrated: maybe.boolean(),
  },
  evaluate: evaluateCrcfMrv,
})

export default CtfTramlineAction
