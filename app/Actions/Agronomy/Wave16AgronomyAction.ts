import type { VendingSlot } from '../../Support/agronomy/farm-vending'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { evaluateBiogasFermenter } from '../../Support/agronomy/biogas-fermenter'
import { evaluateCrcfMrv } from '../../Support/agronomy/crcf-mrv'
import { evaluateCtfTramline } from '../../Support/agronomy/ctf-tramline'
import { evaluateFarmVending } from '../../Support/agronomy/farm-vending'
import { evaluatePlasticsRecycling } from '../../Support/agronomy/plastics-recycling'
import { evaluateWoodchipBiomass } from '../../Support/agronomy/woodchip-biomass'

function getBody(request: RequestInstance): Record<string, any> {
  return (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
}

export const CtfTramlineAction = new Action({
  name: 'CtfTramlineAction',
  description: 'Plan Controlled-Traffic Farming (CTF) tramline alignment, wheeled area %, and diesel savings',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-ctf', 60).per('minute')
    const body = getBody(request)
    const data = evaluateCtfTramline({
      baseModuleWidthM: Number(body.baseModuleWidthM ?? 9),
      combineHeaderWidthM: Number(body.combineHeaderWidthM ?? 9),
      seedDrillWidthM: Number(body.seedDrillWidthM ?? 9),
      sprayerBoomWidthM: Number(body.sprayerBoomWidthM ?? 27),
      tireTrackWidthM: Number(body.tireTrackWidthM ?? 0.65),
      arableHectares: Number(body.arableHectares ?? 180),
    })
    return Response.json({ ok: true, data })
  },
})

export const BiogasFermenterAction = new Action({
  name: 'BiogasFermenterAction',
  description: 'Monitor biogas digester FOS/TAC acidosis ratio, cleaned H2S desulfurization, and gasholder flare safety',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-biogas', 60).per('minute')
    const body = getBody(request)
    const data = evaluateBiogasFermenter({
      regime: (body.regime ?? 'mesophilic') as 'mesophilic' | 'thermophilic',
      digesterTempC: Number(body.digesterTempC ?? 40.5),
      fosMgPerL: Number(body.fosMgPerL ?? 2800),
      tacMgPerL: Number(body.tacMgPerL ?? 9500),
      rawBiogasH2sPpm: Number(body.rawBiogasH2sPpm ?? 650),
      cleanedBiogasH2sPpm: Number(body.cleanedBiogasH2sPpm ?? 80),
      methanePct: Number(body.methanePct ?? 53),
      gasholderFillPct: Number(body.gasholderFillPct ?? 68),
    })
    return Response.json({ ok: true, data })
  },
})

export const WoodchipBiomassAction = new Action({
  name: 'WoodchipBiomassAction',
  description: 'Grade wood-chip biomass (ISO 17225-4), compute kWh/Srm, and detect pile self-heating fire risk',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-woodchip', 60).per('minute')
    const body = getBody(request)
    const data = evaluateWoodchipBiomass({
      speciesGroup: (body.speciesGroup ?? 'spruce_softwood') as 'spruce_softwood' | 'beech_oak_hardwood',
      moisturePct: Number(body.moisturePct ?? 24),
      ashPct: Number(body.ashPct ?? 0.8),
      bulkVolumeSrm: Number(body.bulkVolumeSrm ?? 140),
      pileCoreTempC: Number(body.pileCoreTempC ?? 32),
      heatingOilEurPerLiter: body.heatingOilEurPerLiter !== undefined ? Number(body.heatingOilEurPerLiter) : 1.05,
    })
    return Response.json({ ok: true, data })
  },
})

export const FarmVendingAction = new Action({
  name: 'FarmVendingAction',
  description: 'Audit unstaffed Regiomat/Milchtankstelle vending cold-lock (> 7 C), JuSchG age-gate, and restock alerts',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-farm-vending', 60).per('minute')
    const body = getBody(request)
    const slots: VendingSlot[] = Array.isArray(body.slots)
      ? body.slots
      : [{ sku: 'raw_milk_1L', category: 'raw_milk_dairy', stockRemaining: 12, restockThreshold: 5, ageGateEnabled: false }]
    const data = evaluateFarmVending({
      chillerTempC: Number(body.chillerTempC ?? 4.2),
      slots,
      expectedCashEur: Number(body.expectedCashEur ?? 240),
      countedCashEur: Number(body.countedCashEur ?? 240),
    })
    return Response.json({ ok: true, data })
  },
})

export const PlasticsRecyclingAction = new Action({
  name: 'PlasticsRecyclingAction',
  description: 'Track agricultural LDPE/ERDE recycling eligibility, EN 17033 mulch compliance, and microplastic risk',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-plastics', 60).per('minute')
    const body = getBody(request)
    const data = evaluatePlasticsRecycling({
      silageFilmKg: Number(body.silageFilmKg ?? 180),
      baleNetWrapKg: Number(body.baleNetWrapKg ?? 45),
      mulchFilmKg: Number(body.mulchFilmKg ?? 60),
      mulchCertifiedEn17033: Boolean(body.mulchCertifiedEn17033),
      filmFieldExposureMonths: Number(body.filmFieldExposureMonths ?? 6),
      broomCleanSorted: body.broomCleanSorted !== false,
    })
    return Response.json({ ok: true, data })
  },
})

export const CrcfMrvAction = new Action({
  name: 'CrcfMrvAction',
  description: 'Audit carbon-farming project against EU CRCF (Reg. 2024/3012) QU.A.L.ITY criteria and reversal buffer',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-crcf-mrv', 60).per('minute')
    const body = getBody(request)
    const data = evaluateCrcfMrv({
      practiceType: (body.practiceType ?? 'soil_carbon_farming') as 'soil_carbon_farming' | 'agroforestry_paludiculture' | 'biochar_permanent',
      grossRemovedTonnesCo2e: Number(body.grossRemovedTonnesCo2e ?? 160),
      baselineVerifiedByLabOrModel: body.baselineVerifiedByLabOrModel !== false,
      additionalityProven: body.additionalityProven !== false,
      monitoringCommitmentYears: Number(body.monitoringCommitmentYears ?? 7),
      coBenefitBiodiversityPositive: body.coBenefitBiodiversityPositive !== false,
      tillageReversalEventDetected: Boolean(body.tillageReversalEventDetected),
    })
    return Response.json({ ok: true, data })
  },
})

export default CtfTramlineAction
