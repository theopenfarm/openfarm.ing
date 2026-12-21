import type { BeeHazardClass } from '../../Support/agronomy/bee-protection-b1b4'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { evaluateAsparagusRidge } from '../../Support/agronomy/asparagus-ridge'
import { evaluateBeeProtectionB1B4 } from '../../Support/agronomy/bee-protection-b1b4'
import { evaluateOilseedRapeAutumn } from '../../Support/agronomy/oilseed-rape-autumn'
import { evaluateSlurryStorageCapacity } from '../../Support/agronomy/slurry-storage-capacity'
import { evaluateThermalInversionSpray } from '../../Support/agronomy/thermal-inversion-spray'
import { evaluateTileDrainageMaintenance } from '../../Support/agronomy/tile-drainage-maintenance'

function getBody(request: RequestInstance): Record<string, any> {
  return (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
}

export const ThermalInversionSprayAction = new Action({
  name: 'ThermalInversionSprayAction',
  description: 'Detect nocturnal/dawn radiation temperature inversions (T_10m - T_2m) and wet-bulb Delta-T spray drift lockouts',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-thermal-inversion', 60).per('minute')
    const body = getBody(request)
    const data = evaluateThermalInversionSpray({
      parcelName: String(body.parcelName ?? 'Schlag-West-2'),
      tempAt2mC: Number(body.tempAt2mC ?? 14.0),
      tempAt10mC: Number(body.tempAt10mC ?? 13.6),
      relativeHumidityPct: Number(body.relativeHumidityPct ?? 65),
      windSpeedMs: Number(body.windSpeedMs ?? 2.4),
      dropletSpectrum: (body.dropletSpectrum ?? 'coarse') as 'fine' | 'medium' | 'coarse' | 'ultra_coarse',
    })
    return Response.json({ ok: true, data })
  },
})

export const TileDrainageAction = new Action({
  name: 'TileDrainageAction',
  description: 'Audit subsurface tile-drainage iron-ochre clogging risk, lateral flow blockage, and controlled-drainage weir advice',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-tile-drainage', 60).per('minute')
    const body = getBody(request)
    const data = evaluateTileDrainageMaintenance({
      drainSystemId: String(body.drainSystemId ?? 'DRAIN-POLDER-01'),
      ferrousIronMgPerL: Number(body.ferrousIronMgPerL ?? 1.2),
      drainWaterPh: Number(body.drainWaterPh ?? 6.7),
      measuredOutletFlowLSec: Number(body.measuredOutletFlowLSec ?? 4.2),
      expectedDesignFlowLSec: Number(body.expectedDesignFlowLSec ?? 5.0),
      yearsSinceLastJetFlush: Number(body.yearsSinceLastJetFlush ?? 2),
      waterTableDepthCm: Number(body.waterTableDepthCm ?? 85),
      drySpellForecastDays: Number(body.drySpellForecastDays ?? 5),
    })
    return Response.json({ ok: true, data })
  },
})

export const AsparagusRidgeAction = new Action({
  name: 'AsparagusRidgeAction',
  description: 'Manage asparagus (Spargel) ridge soil temp, black/white foil flips, Stemphylium risk, and Johanni harvest cutoff',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-asparagus-ridge', 60).per('minute')
    const body = getBody(request)
    const data = evaluateAsparagusRidge({
      parcelName: String(body.parcelName ?? 'Spargel-Nord'),
      ridgeCoreTempC: Number(body.ridgeCoreTempC ?? 19.5),
      currentFoilSide: (body.currentFoilSide ?? 'black_warming') as 'black_warming' | 'white_cooling' | 'none',
      leafWetnessHours: Number(body.leafWetnessHours ?? 4),
      airTempC: Number(body.airTempC ?? 18),
      harvestMonth: Number(body.harvestMonth ?? 5),
      harvestDay: Number(body.harvestDay ?? 15),
      standAgeYears: Number(body.standAgeYears ?? 5),
    })
    return Response.json({ ok: true, data })
  },
})

export const OilseedRapeAutumnAction = new Action({
  name: 'OilseedRapeAutumnAction',
  description: 'Audit winter oilseed rape (Winterraps) rosette readiness, flea-beetle pan counts, and Phoma lingam threshold',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-oilseed-rape', 60).per('minute')
    const body = getBody(request)
    const data = evaluateOilseedRapeAutumn({
      parcelName: String(body.parcelName ?? 'Raps-Ost-4'),
      leafCount: Number(body.leafCount ?? 9),
      rootCollarDiameterMm: Number(body.rootCollarDiameterMm ?? 9.5),
      epicotylLengthCm: Number(body.epicotylLengthCm ?? 1.1),
      fleaBeetlesPerYellowPan3Weeks: Number(body.fleaBeetlesPerYellowPan3Weeks ?? 25),
      phomaLeafSpotIncidencePct: Number(body.phomaLeafSpotIncidencePct ?? 6),
    })
    return Response.json({ ok: true, data })
  },
})

export const BeeProtectionAction = new Action({
  name: 'BeeProtectionAction',
  description: 'Enforce German Bienenschutzverordnung (B1-B4) pollinator rules and tank-mix ratings (insecticide mixes, pyrethroid + azole by NB6623/NB6612/NB6613)',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-bee-protection', 60).per('minute')
    const body = getBody(request)
    const data = evaluateBeeProtectionB1B4({
      parcelName: String(body.parcelName ?? 'Raps-Blueten-1'),
      productBeeClass: body.productBeeClass as BeeHazardClass,
      cropFlowering: Boolean(body.cropFlowering),
      floweringWeedsPresent: Boolean(body.floweringWeedsPresent),
      aphidHoneydewPresent: Boolean(body.aphidHoneydewPresent),
      applicationHourLocal24: body.applicationHourLocal24,
      isAfterEveningBeeFlight: body.isAfterEveningBeeFlight,
      tankMixContainsPyrethroid: Boolean(body.tankMixContainsPyrethroid),
      tankMixContainsAzoleFungicide: Boolean(body.tankMixContainsAzoleFungicide),
      pyrethroidMixNote: ['NB6623', 'NB6612', 'NB6613'].includes(String(body.pyrethroidMixNote)) ? body.pyrethroidMixNote : undefined,
      tankMixContainsOtherInsecticide: body.tankMixContainsOtherInsecticide === true,
      sunsetHourLocal24: body.sunsetHourLocal24 !== undefined ? Number(body.sunsetHourLocal24) : undefined,
    })
    return Response.json({ ok: true, data })
  },
})

export const SlurryStorageCapacityAction = new Action({
  name: 'SlurryStorageCapacityAction',
  description: 'Audit farm slurry and digestate storage capacity against German DueV §12 6-to-9-month reserve and 20 cm freeboard',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-slurry-storage', 60).per('minute')
    const body = getBody(request)
    const data = evaluateSlurryStorageCapacity({
      holdingName: String(body.holdingName ?? 'Hofgut-Nord'),
      monthlySlurryAndWashM3: Number(body.monthlySlurryAndWashM3 ?? 220),
      openLagoonSurfaceSqm: Number(body.openLagoonSurfaceSqm ?? 450),
      monthlyRainfallMm: Number(body.monthlyRainfallMm ?? 75),
      totalTankCapacityM3: Number(body.totalTankCapacityM3 ?? 1900),
      freeboardCm: Number(body.freeboardCm ?? 35),
      livestockDensityGvPerHa: Number(body.livestockDensityGvPerHa ?? 2.2),
      hasFloatingCover: body.hasFloatingCover !== undefined ? Boolean(body.hasFloatingCover) : true,
      hasRigidRainRoof: body.hasRigidRainRoof !== undefined ? Boolean(body.hasRigidRainRoof) : undefined,
      isLandlessHolding: body.isLandlessHolding !== undefined ? Boolean(body.isLandlessHolding) : undefined,
      tankWallHeightCm: body.tankWallHeightCm !== undefined ? Number(body.tankWallHeightCm) : undefined,
    })
    return Response.json({ ok: true, data })
  },
})

export default ThermalInversionSprayAction
