import { db } from '@stacksjs/database'
import type { RotationCrop } from '../../Support/agronomy/crop-rotation'
import type { LandCoverKind, SlurryApplicationMethod } from '../../Support/agronomy/slurry-spreading'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { evaluateCropRotation } from '../../Support/agronomy/crop-rotation'
import { calculateGrainDrying } from '../../Support/agronomy/grain-drying'
import { evaluateSilageAndBiogas } from '../../Support/agronomy/silage-biogas'
import { evaluateSlurrySpreadingGate } from '../../Support/agronomy/slurry-spreading'
import { evaluateDairyTankPickup } from '../../Support/herding/dairy-tank'
import { holdingId } from '../../Support/farmer-ownership'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { requireScopedHolding } from '../../Support/session'

function getBody(request: RequestInstance): Record<string, any> {
  return (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
}

export const SlurrySpreadingAction = new Action({
  name: 'SlurrySpreadingAction',
  description: 'Evaluate German DueV §6 slurry Sperrfrist, 1h bare-arable incorporation, strip-hose, and slope rules',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-slurry-gate', 60).per('minute')
    const body = getBody(request)
    const data = evaluateSlurrySpreadingGate({
      dateIso: String(body.dateIso ?? new Date().toISOString()),
      landCover: (body.landCover ?? 'bare_arable') as LandCoverKind,
      applicationMethod: (body.applicationMethod ?? 'trailing_hose') as SlurryApplicationMethod,
      plannedIncorporationMinutes: body.plannedIncorporationMinutes !== undefined && body.plannedIncorporationMinutes !== null
        ? Number(body.plannedIncorporationMinutes)
        : undefined,
      soilFrozen: Boolean(body.soilFrozen),
      snowCovered: Boolean(body.snowCovered),
      waterlogged: Boolean(body.waterlogged),
      slopePercent: body.slopePercent !== undefined ? Number(body.slopePercent) : 2,
      distanceToWaterwayM: body.distanceToWaterwayM !== undefined ? Number(body.distanceToWaterwayM) : 25,
      airTempC: body.airTempC !== undefined ? Number(body.airTempC) : 12,
      windSpeedMs: body.windSpeedMs !== undefined ? Number(body.windSpeedMs) : 3,
      nRateKgHa: body.nRateKgHa !== undefined ? Number(body.nRateKgHa) : undefined,
    })
    return Response.json({ ok: true, data })
  },
})

export const CropRotationAction = new Action({
  name: 'CropRotationAction',
  description: 'Audit multi-year Fruchtfolge break-crop intervals and EU GAEC 7 crop rotation compliance',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-crop-rotation', 60).per('minute')
    const body = getBody(request)
    const history = Array.isArray(body.previousCropsOldestFirst)
      ? body.previousCropsOldestFirst as RotationCrop[]
      : (['oilseed_rape', 'winter_wheat', 'maize'] as RotationCrop[])
    const data = evaluateCropRotation({
      fieldName: String(body.fieldName ?? 'North Loam'),
      previousCropsOldestFirst: history,
      proposedNextCrop: (body.proposedNextCrop ?? 'winter_barley') as RotationCrop,
      catchCropGrownBetween: Boolean(body.catchCropGrownBetween),
    })
    return Response.json({ ok: true, data })
  },
})

export const GrainDryingAction = new Action({
  name: 'GrainDryingAction',
  description: 'Calculate grain drying shrinkage, thermal kWh/EUR cost, and safe psychrometric EMC aeration gate',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-grain-drying', 60).per('minute')
    const body = getBody(request)
    const data = calculateGrainDrying({
      crop: (body.crop ?? 'wheat') as 'wheat' | 'barley' | 'maize' | 'rapeseed',
      wetTonnes: Number(body.wetTonnes ?? 120),
      initialMoisturePct: Number(body.initialMoisturePct ?? 18.5),
      targetMoisturePct: body.targetMoisturePct !== undefined ? Number(body.targetMoisturePct) : undefined,
      energyPriceEurPerKwh: body.energyPriceEurPerKwh !== undefined ? Number(body.energyPriceEurPerKwh) : 0.11,
      ambientTempC: body.ambientTempC !== undefined ? Number(body.ambientTempC) : 14,
      ambientRhPct: body.ambientRhPct !== undefined ? Number(body.ambientRhPct) : 65,
    })
    return Response.json({ ok: true, data })
  },
})

export const SilageBiogasAction = new Action({
  name: 'SilageBiogasAction',
  description: 'Evaluate Fahrsilo silage compaction density, aerobic feed-out speed, and biogas CH4 yield',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-silage-biogas', 60).per('minute')
    const body = getBody(request)
    const data = evaluateSilageAndBiogas({
      substrate: (body.substrate ?? 'maize_silage') as 'maize_silage' | 'grass_silage' | 'whole_crop_cereal',
      clampWidthM: Number(body.clampWidthM ?? 10),
      clampHeightM: Number(body.clampHeightM ?? 3.2),
      clampLengthM: Number(body.clampLengthM ?? 40),
      freshMassTonnes: Number(body.freshMassTonnes ?? 950),
      dryMatterPct: Number(body.dryMatterPct ?? 34),
      dailyFeedOutTonnes: Number(body.dailyFeedOutTonnes ?? 9),
      season: (body.season ?? 'summer') as 'winter' | 'summer',
      organicDmPct: body.organicDmPct !== undefined ? Number(body.organicDmPct) : undefined,
    })
    return Response.json({ ok: true, data })
  },
})

export const DairyTankPickupAction = new Action({
  name: 'DairyTankPickupAction',
  description: 'Verify bulk-tank SCC/TBC/freezing point/cooling curve and active TAMG milk withdrawal before dairy pickup',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('herding-dairy-tank', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers, url?: string }, 'fmis:read', { problemJson: true })
    if (!scoped.ok)
      return scoped.response

    const body = getBody(request)
    const rawHerdId = body.herdId ?? body.herd_id
    const herdId = rawHerdId !== undefined && rawHerdId !== null && String(rawHerdId).trim() !== ''
      ? holdingId(rawHerdId)
      : null
    if (herdId === null) {
      return Response.json({ ok: false, message: 'Provide a valid positive integer herdId.' }, { status: 422, headers: scoped.headers })
    }
    try {
      const existingHerd = await db.selectFrom('herds').selectAll().where('id', '=', herdId).where('deleted_at', 'is', null).executeTakeFirst() as any
      if (!existingHerd || Number(existingHerd.farm_id) !== scoped.farmId) {
        return Response.json({ ok: false, message: 'Specified herdId does not belong to this holding.' }, { status: 403, headers: scoped.headers })
      }
    }
    catch {
      return Response.json({ ok: false, message: 'Herd lookup unavailable.' }, { status: 503, headers: scoped.headers })
    }
    const tankId = typeof body.tankId === 'string' ? body.tankId.trim() : ''
    const sampledAtIso = typeof body.sampledAtIso === 'string' ? body.sampledAtIso.trim() : ''
    if (!tankId || !sampledAtIso) {
      return Response.json({ ok: false, message: 'Provide required tankId and sampledAtIso fields.' }, { status: 422, headers: scoped.headers })
    }
    const data = evaluateDairyTankPickup({
      farmId: scoped.farmId,
      herdId,
      tankId,
      sampledAtIso,
      volumeLiters: body.volumeLiters,
      tankTempC: body.tankTempC,
      minutesSinceMilkingEnd: body.minutesSinceMilkingEnd,
      somaticCellCountPerMl: body.somaticCellCountPerMl,
      totalBacterialCountPerMl: body.totalBacterialCountPerMl,
      freezingPointC: body.freezingPointC,
      dailyCollection: typeof body.dailyCollection === 'boolean' ? body.dailyCollection : undefined,
      processedWithinTwoHours: body.processedWithinTwoHours === true,
      // Always pin server UTC timestamp so callers cannot spoof past/future dates to bypass active TAMG milk withdrawal locks.
      checkedAtIso: new Date().toISOString(),
    })
    return Response.json({ ok: true, data }, { headers: scoped.headers })
  },
})

export default SlurrySpreadingAction
