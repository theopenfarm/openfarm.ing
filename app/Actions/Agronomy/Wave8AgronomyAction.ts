import { db } from '@stacksjs/database'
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
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { holdingId } from '../../Support/farmer-ownership'
import { parseStrictFiniteNumber } from '../../Support/validation-guards'
import { evaluateLivestockThermalWelfare } from '../../Support/herding/thermal-welfare'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { recordHoldingAudit } from '../../Support/security/holding-audit'
import { requireScopedHolding } from '../../Support/session'
import { wallTimeToIso } from '../../Support/local-time'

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
    if (Array.isArray(body.zones) && body.zones.length === 0) {
      return Response.json({ ok: false, message: 'Provide at least one spectral zone.' }, { status: 422 })
    }
    const zones = Array.isArray(body.zones)
      ? body.zones.slice(0, 250)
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
    // A claim states the farm's own loss: every figure comes from the request.
    const missing = ['fieldName', 'crop', 'cause', 'discoveredAtIso', 'expectedYieldTonnesHa', 'marketPriceEurPerTonne']
      .filter(key => body[key] === undefined || body[key] === null || String(body[key]).trim() === '')
    if (!Array.isArray(body.polygons) || body.polygons.length === 0)
      missing.push('polygons')
    if (missing.length > 0)
      return Response.json({ ok: false, message: `Required: ${missing.join(', ')}.` }, { status: 422 })

    let data
    try {
      data = buildAgriculturalDamageClaim({
        farmName: String(body.farmName ?? 'Open Farming Holding'),
        fieldName: String(body.fieldName),
        crop: String(body.crop),
        cause: body.cause as DamageCause,
        discoveredAtIso: String(body.discoveredAtIso),
        expectedYieldTonnesHa: Number(body.expectedYieldTonnesHa),
        marketPriceEurPerTonne: Number(body.marketPriceEurPerTonne),
        savedHarvestCostEurPerHa: body.savedHarvestCostEurPerHa !== undefined ? Number(body.savedHarvestCostEurPerHa) : undefined,
        polygons: body.polygons.slice(0, 200),
        municipalityOrInsurer: body.municipalityOrInsurer ? String(body.municipalityOrInsurer) : undefined,
      })
    }
    catch (error) {
      if (error instanceof RangeError)
        return Response.json({ ok: false, message: error.message }, { status: 422 })
      throw error
    }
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
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('agronomy-briefing', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'fmis:read')
    if (!scoped.ok)
      return scoped.response

    const body = getBody(request)
    const farmName = String(scoped.farmName ?? body.farmName ?? 'Open Farming Holding')

    // The briefing covers the field asked about, and only one on this holding.
    let fieldId: number | undefined
    if (body.fieldId !== undefined && body.fieldId !== null && String(body.fieldId).trim() !== '') {
      const requested = holdingId(body.fieldId)
      const field = requested
        ? await db.selectFrom('fields').select('id').where('id', '=', requested).where('farm_id', '=', scoped.farmId).where('deleted_at', 'is', null).executeTakeFirst()
        : undefined
      if (!field)
        return Response.json({ ok: false, error: 'No such field on this holding.' }, { status: 404, headers: scoped.headers })
      fieldId = requested!
    }
    // Readings are passed on as sent, or not at all; a missing one is never filled in.
    const measured = (key: string): number | undefined => {
      const value = body[key]
      if (value === undefined || value === null || String(value).trim() === '')
        return undefined
      return parseStrictFiniteNumber(value) ?? Number.NaN
    }

    const data = buildGroundedFarmBriefing({
      farmId: scoped.farmId,
      farmName,
      fieldId,
      question: body.question ? String(body.question) : undefined,
      ambientTempC: measured('ambientTempC'),
      relativeHumidityPct: measured('relativeHumidityPct'),
      gustSpeedMs: measured('gustSpeedMs'),
      rainMmH: measured('rainMmH'),
      visibilityM: measured('visibilityM'),
      dewPointC: measured('dewPointC'),
      inversionPresent: typeof body.inversionPresent === 'boolean' ? body.inversionPresent : undefined,
      windSpeedMs: measured('windSpeedMs'),
      crop: body.crop,
      bbchStage: measured('bbchStage'),
      rainfall48hMm: measured('rainfall48hMm'),
      leafWetnessHours48h: measured('leafWetnessHours48h'),
      tMinC: measured('tMinC'),
      tMaxC: measured('tMaxC'),
      effectiveRainfallMm7d: measured('effectiveRainfallMm7d'),
      soilAvailableWaterCapacityMm: measured('soilAvailableWaterCapacityMm'),
      currentSoilWaterPercentNfk: measured('currentSoilWaterPercentNfk'),
      slurryH2sPpm: measured('slurryH2sPpm'),
      slurryO2Pct: measured('slurryO2Pct'),
    })
    return Response.json({ ok: true, data }, { headers: scoped.headers })
  },
})

export const PhiReiClearanceCheckAction = new Action({
  name: 'PhiReiClearanceCheckAction',
  description: 'List active PHI/REI spray lockouts and check field entry/grazing/harvest clearance',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-phi-rei-get', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'fmis:read')
    if (!scoped.ok)
      return scoped.response

    const rawFieldId = request.get('field_id')
    const fieldId = rawFieldId !== undefined && rawFieldId !== null && String(rawFieldId).trim() !== ''
      ? holdingId(rawFieldId)
      : null
    if (fieldId === null) {
      return Response.json({ ok: false, message: 'Provide a valid positive integer field_id.' }, { status: 422, headers: scoped.headers })
    }
    try {
      const existingField = await db.selectFrom('fields').selectAll().where('id', '=', fieldId).where('deleted_at', 'is', null).executeTakeFirst() as any
      if (!existingField || Number(existingField.farm_id) !== scoped.farmId) {
        return Response.json({ ok: false, message: 'Specified field_id does not belong to this holding.' }, { status: 403, headers: scoped.headers })
      }
    }
    catch {
      return Response.json({ ok: false, message: 'Subject lookup unavailable.' }, { status: 503, headers: scoped.headers })
    }
    const activity = (request.get('activity') ?? 'livestock_graze') as FieldEntryActivity
    const clearance = checkFieldEntryClearance(scoped.farmId, fieldId, activity)
    if (clearance.unavailable)
      return Response.json({ ok: false, clearance }, { status: 503, headers: scoped.headers })
    const lockouts = listFieldSprayLockouts(scoped.farmId)
    return Response.json({ ok: true, data: { clearance, lockouts } }, { headers: scoped.headers })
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
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'fmis:write')
    if (!scoped.ok)
      return scoped.response

    const body = getBody(request)
    const { actor, farmId } = scoped
    const productName = String(body.productName ?? request.get('product_name') ?? '').trim()
    if (!productName) {
      if (wantsHtml(request))
        return seeOther(`/dashboard/sustainability?farm=${farmId}&e=lockout`, request)
      return Response.json({ ok: false, message: 'Provide productName.' }, { status: 422, headers: scoped.headers })
    }

    const reiRaw = body.reiHours ?? request.get('rei_hours')
    const grazeRaw = body.grazingBanDays ?? request.get('grazing_ban_days')
    const phiRaw = body.phiDays ?? request.get('phi_days')
    const fieldNameRaw = body.fieldName ?? request.get('field_name')
    const activeRaw = body.activeIngredient ?? request.get('active_ingredient')

    const rawFieldId = body.fieldId ?? request.get('field_id')
    const fieldId = rawFieldId !== undefined && rawFieldId !== null && String(rawFieldId).trim() !== ''
      ? holdingId(rawFieldId)
      : null
    if (fieldId === null) {
      if (wantsHtml(request))
        return seeOther(`/dashboard/sustainability?farm=${farmId}&e=lockout`, request)
      return Response.json({ ok: false, message: 'Provide a valid positive integer fieldId.' }, { status: 422, headers: scoped.headers })
    }
    try {
      const existingField = await db.selectFrom('fields').selectAll().where('id', '=', fieldId).where('deleted_at', 'is', null).executeTakeFirst() as any
      if (!existingField || Number(existingField.farm_id) !== farmId) {
        if (wantsHtml(request))
          return seeOther(`/dashboard/sustainability?farm=${farmId}&e=lockout`, request)
        return Response.json({ ok: false, message: 'Specified fieldId does not belong to this holding.' }, { status: 403, headers: scoped.headers })
      }
    }
    catch {
      return Response.json({ ok: false, message: 'Subject lookup unavailable.' }, { status: 503, headers: scoped.headers })
    }

    // The intervals come from the product label. None is assumed: a default
    // shorter than the label's would clear a field too early.
    const parseRequiredStrict = (raw: unknown, label: string): number => {
      if (raw === undefined || raw === null || raw === '')
        throw new RangeError(`${label} is required: copy it from the product label.`)
      const parsed = parseStrictFiniteNumber(raw, { min: 0 })
      if (parsed === null)
        throw new RangeError(`${label} must be a non-negative finite number.`)
      return parsed
    }

    let record
    try {
      record = recordFieldSprayLockout({
        farmId,
        fieldId,
        fieldName: fieldNameRaw ? String(fieldNameRaw) : undefined,
        productName,
        activeIngredient: activeRaw ? String(activeRaw) : undefined,
        reiHours: parseRequiredStrict(reiRaw, 'reiHours'),
        grazingBanDays: parseRequiredStrict(grazeRaw, 'grazingBanDays'),
        phiDays: parseRequiredStrict(phiRaw, 'phiDays'),
        sprayedAt: body.sprayedAt ? String(body.sprayedAt) : undefined,
      })
    }
    catch (error) {
      const invalid = error instanceof RangeError
      if (invalid && wantsHtml(request))
        return seeOther(`/dashboard/sustainability?farm=${farmId}&e=lockout`, request)
      return Response.json({ ok: false, message: invalid ? error.message : 'Treatment ledger unavailable.' }, { status: invalid ? 422 : 503, headers: scoped.headers })
    }
    recordHoldingAudit(farmId, {
      actor: actor.email ?? `key:${actor.apiKeyId ?? 'api'}`,
      action: 'agronomy.phi_rei_lockout',
      target: `field:${record.fieldId}`,
      metadata: { productName: record.productName, phiDays: record.phiDays, reiHours: record.reiHours },
    })
    if (wantsHtml(request))
      return seeOther(`/dashboard/sustainability?farm=${farmId}&ok=lockout_recorded`, request)
    return Response.json({ ok: true, data: record }, { status: 201, headers: scoped.headers })
  },
})

export const HarvestLotListAction = new Action({
  name: 'HarvestLotListAction',
  description: 'List and verify EU EC 178/2002 seed-to-silo traceability lots for the holding',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-lots-list', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'fmis:read')
    if (!scoped.ok)
      return scoped.response

    const lotCode = String(request.get('lot_code') ?? '').trim()
    if (lotCode)
      return Response.json({ ok: true, data: verifyHarvestLot(scoped.farmId, lotCode) }, { headers: scoped.headers })

    return Response.json({ ok: true, data: { lots: listHarvestLots(scoped.farmId) } }, { headers: scoped.headers })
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
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'fmis:write')
    if (!scoped.ok)
      return scoped.response

    const body = getBody(request)
    const lotCode = String(body.lotCode ?? request.get('lot_code') ?? '').trim()
    if (!lotCode) {
      if (wantsHtml(request))
        return seeOther(`/dashboard/sustainability?farm=${scoped.farmId}&e=lot`, request)
      return Response.json({ ok: false, message: 'Provide lotCode.' }, { status: 422, headers: scoped.headers })
    }

    const requestedFieldId = Number(body.fieldId ?? request.get('field_id') ?? 0)
    if (!Number.isSafeInteger(requestedFieldId) || requestedFieldId <= 0) {
      if (wantsHtml(request))
        return seeOther(`/dashboard/sustainability?farm=${scoped.farmId}&e=lot`, request)
      return Response.json({ ok: false, message: 'Provide a valid owned fieldId.' }, { status: 422, headers: scoped.headers })
    }
    let verifiedFieldId = requestedFieldId
    try {
      const ownedField = await db.selectFrom('fields').selectAll().where('id', '=', requestedFieldId).where('farm_id', '=', scoped.farmId).where('deleted_at', 'is', null).executeTakeFirst() as any
      if (!ownedField?.id) {
        if (wantsHtml(request))
          return seeOther(`/dashboard/sustainability?farm=${scoped.farmId}&e=lot`, request)
        return Response.json({ ok: false, message: 'Field not found on this holding.' }, { status: 404, headers: scoped.headers })
      }
      verifiedFieldId = Number(ownedField.id)
    }
    catch {
      return Response.json({ ok: false, message: 'Field lookup unavailable.' }, { status: 503, headers: scoped.headers })
    }

    const tonnesRaw = body.tonnes ?? request.get('tonnes')
    const moistureRaw = body.moisturePct ?? request.get('moisture_pct')
    const siloRaw = body.siloId ?? request.get('silo_id')
    const buyerRaw = body.buyerRef ?? request.get('buyer_ref')
    const varietyRaw = body.variety ?? request.get('variety')

    const stage = (body.stage ?? request.get('stage')) as LotStage
    if (stage === 'harvest_review' && scoped.actor.apiKeyId)
      return Response.json({ ok: false, message: 'A human reviewer must sign in.' }, { status: 403, headers: scoped.headers })
    // The console's datetime-local field sends the holding's wall-clock time with no zone.
    const enteredOccurred = body.occurredAt ?? body.timestampIso ?? request.get('occurred_at')
    const occurred = typeof enteredOccurred === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(enteredOccurred.trim())
      ? (wallTimeToIso(enteredOccurred) ?? enteredOccurred)
      : enteredOccurred
    let event
    try {
      if (occurred && (typeof occurred !== 'string' || !/T.*Z$/.test(occurred)))
        throw new RangeError('Use an ISO timestamp in UTC.')
      event = recordHarvestLotEvent({
        farmId: scoped.farmId,
        lotCode,
        fieldId: verifiedFieldId,
        stage,
        reviewedBy: stage === 'harvest_review' ? scoped.actor.userId : undefined,
        evidenceRef: String(body.evidenceRef ?? request.get('evidence_ref') ?? ''),
        crop: String(body.crop ?? request.get('crop') ?? ''),
        variety: varietyRaw ? String(varietyRaw) : undefined,
        tonnes: tonnesRaw !== undefined && tonnesRaw !== '' ? Number(tonnesRaw) : undefined,
        moisturePct: moistureRaw !== undefined && moistureRaw !== '' ? Number(moistureRaw) : undefined,
        siloId: siloRaw ? String(siloRaw) : undefined,
        buyerRef: buyerRaw ? String(buyerRaw) : undefined,
        timestampIso: occurred || undefined,
        sources: body.sources,
      })
    }
    catch (error) {
      const invalid = error instanceof RangeError
      return Response.json({ ok: false, message: invalid ? error.message : 'Lot ledger unavailable.' }, { status: invalid ? 422 : 503, headers: scoped.headers })
    }
    if (wantsHtml(request))
      return seeOther(`/dashboard/sustainability?farm=${scoped.farmId}&ok=lot_recorded`, request)
    return Response.json({ ok: true, data: event }, { status: 201, headers: scoped.headers })
  },
})

export default SoilLabAction
