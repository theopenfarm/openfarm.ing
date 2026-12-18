import type { DamageCause } from '../../Support/agronomy/damage-claim'
import type { LotStage } from '../../Support/agronomy/lot-traceability'
import type { FieldEntryActivity } from '../../Support/agronomy/phi-rei-lockout'
import type { SoilTexture } from '../../Support/agronomy/soil-lab'
import type { LivestockSpecies } from '../../Support/herding/thermal-welfare'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { buildAgriculturalDamageClaim } from '../../Support/agronomy/damage-claim'
import { buildGroundedFarmBriefing } from '../../Support/agronomy/farm-copilot'
import { listHarvestLots, recordHarvestLotEvent, verifyHarvestLot } from '../../Support/agronomy/lot-traceability'
import { checkFieldEntryClearance, listFieldSprayLockouts, recordFieldSprayLockout } from '../../Support/agronomy/phi-rei-lockout'
import { evaluateSoilLabReport } from '../../Support/agronomy/soil-lab'
import { evaluateSpectralPass } from '../../Support/agronomy/spectral-indices'
import { farmFor } from '../../Support/dashboard'
import { evaluateLivestockThermalWelfare } from '../../Support/herding/thermal-welfare'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { recordHoldingAudit } from '../../Support/security/holding-audit'
import { resolveHoldingApiActor, userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

function getBody(request: RequestInstance): Record<string, any> {
  return (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
}

export const SoilLabAction = new Action({
  name: 'SoilLabAction',
  description: 'Evaluate VDLUFA soil classes (A-E), CaO variable-rate liming, and DueV P/K/Mg recommendations',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-soil-lab', 60).per('minute')
    const body = getBody(request)
    const ph = Number(body.ph ?? request.get('ph') ?? 6.1)
    if (!Number.isFinite(ph) || ph < 3 || ph > 10)
      return Response.json({ ok: false, message: 'Provide valid soil pH (3.0 to 10.0).' }, { status: 422 })

    const data = evaluateSoilLabReport({
      fieldName: String(body.fieldName ?? 'Sampled Parcel'),
      soilTexture: (body.soilTexture ?? 'loam') as SoilTexture,
      ph,
      p2o5MgPer100g: Number(body.p2o5MgPer100g ?? 14),
      k2oMgPer100g: Number(body.k2oMgPer100g ?? 16),
      mgMgPer100g: Number(body.mgMgPer100g ?? 9),
      humusPct: body.humusPct !== undefined ? Number(body.humusPct) : undefined,
      expectedRemovalP2o5KgHa: body.expectedRemovalP2o5KgHa !== undefined ? Number(body.expectedRemovalP2o5KgHa) : undefined,
      expectedRemovalK2oKgHa: body.expectedRemovalK2oKgHa !== undefined ? Number(body.expectedRemovalK2oKgHa) : undefined,
    })
    return Response.json({ ok: true, data })
  },
})

export const SpectralPassAction = new Action({
  name: 'SpectralPassAction',
  description: 'Compute NDVI/NDRE/NDWI/EVI/SAVI indices and rank urgent drone scouting targets',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-spectral', 60).per('minute')
    const body = getBody(request)
    const zones = Array.isArray(body.zones) && body.zones.length > 0
      ? body.zones
      : [{
          zoneId: 'Z-1',
          fieldName: String(body.fieldName ?? 'North Wheat'),
          areaHectares: Number(body.areaHectares ?? 18),
          green: Number(body.green ?? 0.09),
          red: Number(body.red ?? 0.06),
          redEdge: Number(body.redEdge ?? 0.21),
          nir: Number(body.nir ?? 0.44),
          swir: Number(body.swir ?? 0.16),
          previousNdvi: body.previousNdvi !== undefined ? Number(body.previousNdvi) : undefined,
        }]
    return Response.json({ ok: true, data: evaluateSpectralPass(zones) })
  },
})

export const DamageClaimAction = new Action({
  name: 'DamageClaimAction',
  description: 'Build SHA-256 sealed Wildschaden (BJagdG §29/§34) or hail loss-adjustment claim dossier',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-damage-claim', 40).per('minute')
    const body = getBody(request)
    const polygons = Array.isArray(body.polygons) && body.polygons.length > 0
      ? body.polygons
      : [{ label: 'Damaged Strip A', areaHectares: Number(body.areaHectares ?? 2.4), severityPct: Number(body.severityPct ?? 75) }]

    const data = buildAgriculturalDamageClaim({
      farmName: String(body.farmName ?? 'Open Farming Holding'),
      fieldName: String(body.fieldName ?? 'South Maize'),
      crop: String(body.crop ?? 'Silage Maize'),
      cause: (body.cause ?? 'wild_boar_wildschaden') as DamageCause,
      discoveredAtIso: String(body.discoveredAtIso ?? new Date().toISOString()),
      expectedYieldTonnesHa: Number(body.expectedYieldTonnesHa ?? 42),
      marketPriceEurPerTonne: Number(body.marketPriceEurPerTonne ?? 55),
      savedHarvestCostEurPerHa: body.savedHarvestCostEurPerHa !== undefined ? Number(body.savedHarvestCostEurPerHa) : undefined,
      polygons,
      municipalityOrInsurer: body.municipalityOrInsurer ? String(body.municipalityOrInsurer) : undefined,
    })
    return Response.json({ ok: true, data })
  },
})

export const ThermalWelfareAction = new Action({
  name: 'ThermalWelfareAction',
  description: 'Evaluate livestock Temperature-Humidity Index (THI) heat stress and wind chill for herding',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('herding-thermal-welfare', 60).per('minute')
    const body = getBody(request)
    const data = evaluateLivestockThermalWelfare({
      species: (body.species ?? 'dairy_cattle') as LivestockSpecies,
      ambientTempC: Number(body.ambientTempC ?? 27),
      relativeHumidityPct: Number(body.relativeHumidityPct ?? 65),
      windSpeedMs: Number(body.windSpeedMs ?? 2.2),
      solarLoad: (body.solarLoad ?? 'full_sun') as 'shaded' | 'partly_cloudy' | 'full_sun',
      headCount: Number(body.headCount ?? 45),
      emergencyMove: Boolean(body.emergencyMove),
    })
    return Response.json({ ok: true, data })
  },
})

export const GroundedBriefingAction = new Action({
  name: 'GroundedBriefingAction',
  description: 'Compose a zero-hallucination cited farm morning briefing from verified safety and agronomy engines',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-briefing', 60).per('minute')
    const body = getBody(request)
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    const farm = farmer?.id ? await farmFor(Number(farmer.id)) : null
    const farmId = Number(farm?.id ?? body.farmId ?? 1)
    const farmName = String(farm?.name ?? body.farmName ?? 'Open Farming Demo Holding')

    const data = buildGroundedFarmBriefing({
      farmId,
      farmName,
      fieldId: Number(body.fieldId ?? 1),
      question: body.question ? String(body.question) : undefined,
      ambientTempC: body.ambientTempC !== undefined ? Number(body.ambientTempC) : undefined,
      relativeHumidityPct: body.relativeHumidityPct !== undefined ? Number(body.relativeHumidityPct) : undefined,
      windSpeedMs: body.windSpeedMs !== undefined ? Number(body.windSpeedMs) : undefined,
      crop: body.crop,
      bbchStage: body.bbchStage !== undefined ? Number(body.bbchStage) : undefined,
      slurryH2sPpm: body.slurryH2sPpm !== undefined ? Number(body.slurryH2sPpm) : undefined,
    })
    return Response.json({ ok: true, data })
  },
})

export const PhiReiClearanceCheckAction = new Action({
  name: 'PhiReiClearanceCheckAction',
  description: 'List active PHI/REI spray lockouts and check field entry/grazing/harvest clearance',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-phi-rei-get', 60).per('minute')
    const actor = await resolveHoldingApiActor(request as unknown as { headers: Headers }, 'fmis:read')
    if (!actor)
      return Response.json({ ok: false, message: 'Sign in or provide scoped API key.' }, { status: 401, headers: PRIVATE_JSON })

    const farmId = actor.farmId ?? Number((await farmFor(actor.userId))?.id ?? 1)
    const fieldId = Number(request.get('field_id') ?? 1)
    const activity = (request.get('activity') ?? 'livestock_graze') as FieldEntryActivity
    const clearance = checkFieldEntryClearance(farmId, fieldId, activity)
    const lockouts = listFieldSprayLockouts(farmId)
    return Response.json({ ok: true, data: { clearance, lockouts } }, { headers: PRIVATE_JSON })
  },
})

export const PhiReiLockoutCreateAction = new Action({
  name: 'PhiReiLockoutCreateAction',
  description: 'Record a statutory spray REI/PHI/grazing lockout on a parcel',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('agronomy-phi-rei-create', 40).per('minute')
    const actor = await resolveHoldingApiActor(request as unknown as { headers: Headers }, 'fmis:read')
    if (!actor)
      return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const body = getBody(request)
    const farmId = actor.farmId ?? Number((await farmFor(actor.userId))?.id ?? 1)
    const productName = String(body.productName ?? request.get('product_name') ?? '').trim()
    if (!productName)
      return Response.json({ ok: false, message: 'Provide productName.' }, { status: 422, headers: PRIVATE_JSON })

    const record = recordFieldSprayLockout({
      farmId,
      fieldId: Number(body.fieldId ?? request.get('field_id') ?? 1),
      fieldName: body.fieldName ? String(body.fieldName) : undefined,
      productName,
      activeIngredient: body.activeIngredient ? String(body.activeIngredient) : undefined,
      reiHours: body.reiHours !== undefined ? Number(body.reiHours) : 24,
      grazingBanDays: body.grazingBanDays !== undefined ? Number(body.grazingBanDays) : 14,
      phiDays: body.phiDays !== undefined ? Number(body.phiDays) : 21,
      sprayedAt: body.sprayedAt ? String(body.sprayedAt) : undefined,
    })
    recordHoldingAudit(farmId, {
      actor: actor.email ?? `key:${actor.apiKeyId ?? 'api'}`,
      action: 'agronomy.phi_rei_lockout',
      target: `field:${record.fieldId}`,
      metadata: { productName: record.productName, phiDays: record.phiDays, reiHours: record.reiHours },
    })
    return Response.json({ ok: true, data: record }, { status: 201, headers: PRIVATE_JSON })
  },
})

export const HarvestLotListAction = new Action({
  name: 'HarvestLotListAction',
  description: 'List and verify EU EC 178/2002 seed-to-silo traceability lots for the holding',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-lots-list', 60).per('minute')
    const actor = await resolveHoldingApiActor(request as unknown as { headers: Headers }, 'fmis:read')
    if (!actor)
      return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const farmId = actor.farmId ?? Number((await farmFor(actor.userId))?.id ?? 1)
    const lotCode = String(request.get('lot_code') ?? '').trim()
    if (lotCode)
      return Response.json({ ok: true, data: verifyHarvestLot(farmId, lotCode) }, { headers: PRIVATE_JSON })

    return Response.json({ ok: true, data: { lots: listHarvestLots(farmId) } }, { headers: PRIVATE_JSON })
  },
})

export const HarvestLotRecordAction = new Action({
  name: 'HarvestLotRecordAction',
  description: 'Append a SHA-256 chained EU EC 178/2002 harvest, silo, or delivery lot event with automatic PHI verification',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('agronomy-lots-create', 40).per('minute')
    const actor = await resolveHoldingApiActor(request as unknown as { headers: Headers }, 'fmis:read')
    if (!actor)
      return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const body = getBody(request)
    const farmId = actor.farmId ?? Number((await farmFor(actor.userId))?.id ?? 1)
    const lotCode = String(body.lotCode ?? request.get('lot_code') ?? '').trim()
    if (!lotCode)
      return Response.json({ ok: false, message: 'Provide lotCode.' }, { status: 422, headers: PRIVATE_JSON })

    const event = recordHarvestLotEvent({
      farmId,
      lotCode,
      fieldId: Number(body.fieldId ?? request.get('field_id') ?? 1),
      stage: (body.stage ?? request.get('stage') ?? 'harvest') as LotStage,
      crop: String(body.crop ?? request.get('crop') ?? 'Winter Wheat'),
      variety: body.variety ? String(body.variety) : undefined,
      tonnes: body.tonnes !== undefined ? Number(body.tonnes) : undefined,
      moisturePct: body.moisturePct !== undefined ? Number(body.moisturePct) : undefined,
      siloId: body.siloId ? String(body.siloId) : undefined,
      buyerRef: body.buyerRef ? String(body.buyerRef) : undefined,
      timestampIso: body.timestampIso ? String(body.timestampIso) : undefined,
    })
    return Response.json({ ok: true, data: event }, { status: 201, headers: PRIVATE_JSON })
  },
})

export default SoilLabAction
