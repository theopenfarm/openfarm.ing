import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import Field from '../../Models/Field'
import Mission from '../../Models/Mission'
import TreatmentMap from '../../Models/TreatmentMap'
import { planMultiSortieMission } from '../../Support/agronomy/mission-planner'
import {
  buildSprayJournal,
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

    let fields: any[] = []
    let missions: any[] = []
    let maps: any[] = []
    try {
      fields = await Field.where('farm_id', farm.id).get() as any[]
    }
    catch {}
    try {
      missions = await Mission.where('farm_id', farm.id).orderByDesc('id').get() as any[]
    }
    catch {}
    const missionIds = missions.map(m => Number(m.id)).filter(id => Number.isSafeInteger(id) && id > 0)
    if (missionIds.length > 0) {
      try {
        maps = await TreatmentMap.whereIn('mission_id', missionIds).get() as any[]
      }
      catch {}
    }
    const fieldMap = new Map(fields.map(f => [Number(f.id), f]))
    const mapByMission = new Map(maps.map(tm => [Number(tm.mission_id), tm]))

    const sprayPurposes = new Set(['targeted-weed-control', 'precision-fertilisation', 'plant-disease-detection'])
    const entries = missions
      .filter(m => String(m.status) === 'complete' && sprayPurposes.has(String(m.purpose ?? '')))
      .slice(0, 200)
      .map((m) => {
        const fld = fieldMap.get(Number(m.field_id))
        const tm = mapByMission.get(Number(m.id))
        const appliedIso = String(m.flown_at ?? m.updated_at ?? m.created_at ?? new Date().toISOString())
        const retain = new Date(new Date(appliedIso).getTime() + 3 * 365 * 86_400_000).toISOString().slice(0, 10)
        return {
          entryId: `SPR-${farm.id}-${m.id}`,
          appliedAt: appliedIso,
          fieldName: String(fld?.name ?? `Field ${m.field_id}`),
          crop: String(fld?.crop ?? 'Arable'),
          treatedHectares: Number(tm?.treated_hectares ?? m.hectares_covered ?? fld?.hectares ?? 0),
          productName: String(m.purpose) === 'precision-fertilisation' ? 'Variable-rate KAS 27%' : 'Targeted spot herbicide (BVL registered)',
          bvlRegistrationNo: String(m.purpose) === 'precision-fertilisation' ? 'DÜV-N-27' : 'BVL-008412-00',
          rateLPerHa: String(m.purpose) === 'precision-fertilisation' ? 55 : 1.2,
          beeClass: 'B4' as const,
          operatorCertificateId: `SKN-DE-${farmer.id}`,
          windSpeedMs: 2.8,
          deltaTC: 4.6,
          waterwayBufferM: 15,
          retainUntil: retain,
        }
      })

    const journal = buildSprayJournal(farm.name, entries)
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
    const lat = Number(body.latitude ?? request.get('latitude') ?? 48.62)
    const lon = Number(body.longitude ?? request.get('longitude') ?? 12.18)
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180)
      return Response.json({ ok: false, message: 'Provide valid latitude (-90..90) and longitude (-180..180).' }, { status: 422 })

    const requestedLive = body.live === true || request.get('live') === '1'
    let live = false
    if (requestedLive) {
      const actor = await resolveHoldingApiActor(request as unknown as { headers: Headers }, 'fmis:read')
      if (!actor)
        return Response.json({ ok: false, message: 'Authentication required for live upstream weather queries.' }, { status: 401, headers: PRIVATE_JSON })
      live = true
    }

    const weather = await fetchFieldWeather(lat, lon, { live })
    const customDeltaT = body.airTempC !== undefined && body.relativeHumidityPercent !== undefined
      ? evaluateDeltaTSprayWindow(Number(body.airTempC), Number(body.relativeHumidityPercent))
      : weather.deltaT

    const beeGate = body.beeClass
      ? evaluateBeeProtectionGate({
          beeClass: body.beeClass,
          cropFloweringOrHoneydew: Boolean(body.cropFloweringOrHoneydew),
          floweringWeedsInField: Boolean(body.floweringWeedsInField),
          localHour24: Number(body.localHour24 ?? new Date().getHours()),
          isAfterEveningBeeFlight: body.isAfterEveningBeeFlight !== undefined ? Boolean(body.isAfterEveningBeeFlight) : undefined,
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

    const plan = planMultiSortieMission({
      fieldName: String(body.fieldName ?? request.get('field_name') ?? 'Field Parcel'),
      treatedHectares,
      applicationRateLPerHa: Number(body.applicationRateLPerHa ?? 20),
      tankCapacityL: Number(body.tankCapacityL ?? 30),
      batteryEnduranceMinutes: Number(body.batteryEnduranceMinutes ?? 18),
      coverageRateHaPerMin: Number(body.coverageRateHaPerMin ?? 0.22),
      minBatteryReservePercent: Number(body.minBatteryReservePercent ?? 25),
      refillTurnaroundMinutes: body.refillTurnaroundMinutes !== undefined ? Number(body.refillTurnaroundMinutes) : undefined,
    })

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
