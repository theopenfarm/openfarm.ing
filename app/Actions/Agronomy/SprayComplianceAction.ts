import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { approvePrescription, confirmNitrogen, confirmSpray, sprayJournal } from '../../Support/agronomy/applications'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { planMultiSortieMission } from '../../Support/agronomy/mission-planner'
import {
  evaluateBeeProtectionGate,
  evaluateDeltaTSprayWindow,
} from '../../Support/agronomy/spray-compliance'
import { fetchFieldWeather } from '../../Support/agronomy/weather-provider'
import { farmFor } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { forecastDockEnergyAutonomy } from '../../Support/fleet/dock-energy'
import { resolveHoldingApiActor, userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

export const SprayJournalAction = new Action({
  name: 'SprayJournalAction',
  description: 'Export statutory 3-year PflSchG §11 Spray Application Journal (Spritzbuch) as JSON or safe CSV',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('spray-journal', 60).per('minute')
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const farm = await farmFor(Number(farmer.id), holdingId(request.get('farm_id') ?? request.get('farm')))
    if (!farm?.id)
      return Response.json({ ok: false, message: 'No holding in scope.' }, { status: 403, headers: PRIVATE_JSON })

    let journal
    try {
      journal = await sprayJournal(Number(farm.id), farm.name, request.get('from') as string, request.get('until') as string)
    }
    catch (error) {
      return Response.json({ ok: false, message: error instanceof RangeError ? error.message : 'Application history unavailable.' },
        { status: error instanceof RangeError ? 422 : 503, headers: PRIVATE_JSON })
    }
    if (String(request.get('format') ?? 'json').toLowerCase() === 'csv') {
      return new Response(journal.csv, {
        status: 200,
        headers: {
          ...PRIVATE_JSON,
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="openfarming-spritzbuch-farm-${farm.id}.csv"`,
          'X-Journal-Sha256': journal.journalSha256,
        },
      })
    }

    return Response.json({ ok: true, data: journal }, { headers: PRIVATE_JSON })
  },
})

export const WeatherWindowAction = new Action({
  name: 'WeatherWindowAction',
  description: 'Evaluate live/cached DWD/Open-Meteo weather, Delta-T spray window, and BienSchV B1-B4 bee gate',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('weather-window', 60).per('minute')
    const body = (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
    // Weather is looked up only for a position the caller gives: a spray
    // window judged on another place's weather would be worse than none.
    const latRaw = body.latitude ?? request.get('latitude')
    const lonRaw = body.longitude ?? request.get('longitude')
    const hasPosition = latRaw !== undefined && latRaw !== null && latRaw !== '' && lonRaw !== undefined && lonRaw !== null && lonRaw !== ''
    const hasReadings = body.airTempC !== undefined && body.relativeHumidityPercent !== undefined
    const lat = Number(latRaw)
    const lon = Number(lonRaw)
    if (hasPosition && (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180))
      return Response.json({ ok: false, message: 'Provide valid latitude (-90..90) and longitude (-180..180).' }, { status: 422 })
    if (!hasPosition && !hasReadings)
      return Response.json({ ok: false, message: 'Provide the field\'s latitude and longitude, or airTempC and relativeHumidityPercent measured on site.' }, { status: 422 })

    const requestedLive = body.live === true || request.get('live') === '1'
    let live = false
    if (requestedLive) {
      const hasCookie = Boolean((request as unknown as { headers?: Headers }).headers?.get?.('cookie'))
      if (hasCookie && !isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
        return sameOriginRejection()
      const actor = await resolveHoldingApiActor(request as unknown as { headers: Headers }, 'fmis:read')
      if (!actor)
        return Response.json({ ok: false, message: 'Authentication required for live upstream weather queries.' }, { status: 401, headers: PRIVATE_JSON })
      live = true
    }

    const weather = hasPosition ? await fetchFieldWeather(lat, lon, { live }) : null
    const customDeltaT = hasReadings
      ? evaluateDeltaTSprayWindow(Number(body.airTempC), Number(body.relativeHumidityPercent))
      : weather!.deltaT

    const beeGate = body.beeClass
      ? evaluateBeeProtectionGate({
          beeClass: body.beeClass,
          cropFloweringOrHoneydew: Boolean(body.cropFloweringOrHoneydew),
          floweringWeedsInField: Boolean(body.floweringWeedsInField),
          localHour24: body.localHour24,
          isAfterEveningBeeFlight: body.isAfterEveningBeeFlight,
          sunsetHourLocal24: body.sunsetHourLocal24,
          tankMixContainsPyrethroid: body.tankMixContainsPyrethroid,
          tankMixContainsAzoleFungicide: body.tankMixContainsAzoleFungicide,
          pyrethroidMixNote: ['NB6623', 'NB6612', 'NB6613'].includes(String(body.pyrethroidMixNote)) ? body.pyrethroidMixNote : undefined,
          tankMixContainsOtherInsecticide: body.tankMixContainsOtherInsecticide === true,
        })
      : null

    return Response.json({
      ok: true,
      data: {
        weather,
        deltaT: customDeltaT,
        ...(beeGate ? { beeProtection: beeGate } : {}),
      },
    })
  },
})

export const MissionSplitAction = new Action({
  name: 'MissionSplitAction',
  description: 'Split a large field prescription into safe tank-mix and >=25% battery reserve sorties',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('mission-split', 60).per('minute')
    const body = (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
    const treatedHectares = Number(body.treatedHectares ?? request.get('treated_hectares') ?? 0)
    if (!Number.isFinite(treatedHectares) || treatedHectares <= 0)
      return Response.json({ ok: false, message: 'Provide positive treatedHectares.' }, { status: 422 })

    let plan
    try {
      plan = planMultiSortieMission({
      returnMinutes: body.returnMinutes === undefined ? undefined : Number(body.returnMinutes),
      fieldName: String(body.fieldName ?? request.get('field_name') ?? 'Field Parcel'),
      treatedHectares,
      applicationRateLPerHa: Number(body.applicationRateLPerHa ?? 20),
      tankCapacityL: Number(body.tankCapacityL ?? 30),
      batteryEnduranceMinutes: Number(body.batteryEnduranceMinutes ?? 18),
      coverageRateHaPerMin: Number(body.coverageRateHaPerMin ?? 0.22),
      minBatteryReservePercent: Number(body.minBatteryReservePercent ?? 25),
      refillTurnaroundMinutes: body.refillTurnaroundMinutes !== undefined ? Number(body.refillTurnaroundMinutes) : undefined,
    })

    }
    catch (error) {
      if (!(error instanceof RangeError))
        throw error
      return Response.json({ ok: false, message: error.message }, { status: 422 })
    }
    return Response.json({ ok: true, data: plan })
  },
})

export const DockEnergyAction = new Action({
  name: 'DockEnergyAction',
  description: 'Forecast 48-hour off-grid solar and LiFePO4 edge dock autonomy',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('dock-energy', 60).per('minute')
    const body = (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
    const forecast = forecastDockEnergyAutonomy({
      dockName: String(body.dockName ?? 'Pasture Solar Dock #1'),
      batteryCapacityWh: Number(body.batteryCapacityWh ?? 5120),
      currentSocPercent: Number(body.currentSocPercent ?? 78),
      solarArrayWattsPeak: Number(body.solarArrayWattsPeak ?? 800),
      expectedSunHoursNext48h: Number(body.expectedSunHoursNext48h ?? 7),
      baseLoadWatts: Number(body.baseLoadWatts ?? 35),
      ambientTempC: Number(body.ambientTempC ?? 6),
      plannedDroneCharges48h: Number(body.plannedDroneCharges48h ?? 6),
      energyPerDroneChargeWh: body.energyPerDroneChargeWh !== undefined ? Number(body.energyPerDroneChargeWh) : undefined,
    })
    return Response.json({ ok: true, data: forecast })
  },
})

export default SprayJournalAction

export const PrescriptionEvidenceAction = new Action({
  name: 'PrescriptionEvidenceAction',
  description: 'Approve a surveyed prescription or confirm a physical spray application',
  method: 'POST',
  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('prescription-evidence', 40).per('minute')
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return new Response(null, { status: 401, headers: PRIVATE_JSON })
    const data = (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
    const farmId = holdingId(data.farmId)
    const fieldId = holdingId(data.fieldId)
    const mapId = holdingId(data.mapId)
    if (!farmId || !fieldId || !mapId || !['approve', 'confirm', 'confirmNitrogen'].includes(data.intent))
      return Response.json({ ok: false, message: 'Supply holding, field, map and intent.' }, { status: 422, headers: PRIVATE_JSON })
    const farm = await farmFor(Number(farmer.id), farmId)
    if (Number(farm?.id) !== farmId)
      return new Response(null, { status: 403, headers: PRIVATE_JSON })
    try {
      const perform = data.intent === 'approve' ? approvePrescription : data.intent === 'confirmNitrogen' ? confirmNitrogen : confirmSpray
      const result = await perform(farmId, fieldId, mapId, Number(farmer.id), data)
      return Response.json({ ok: true, data: result }, { status: 201, headers: PRIVATE_JSON })
    }
    catch (error) {
      if (!(error instanceof RangeError))
        throw error
      return Response.json({ ok: false, message: error.message }, { status: 422, headers: PRIVATE_JSON })
    }
  },
})
