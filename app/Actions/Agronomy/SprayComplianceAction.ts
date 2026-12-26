import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { approvePrescription, confirmNitrogen, confirmSpray, recordUnmappedSpray, sprayJournal } from '../../Support/agronomy/applications'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { BEE_HAZARD_CLASSES, PYRETHROID_MIX_NOTES } from '../../Support/agronomy/bee-protection-b1b4'
import { planMultiSortieMission } from '../../Support/agronomy/mission-planner'
import {
  evaluateBeeProtectionGate,
  evaluateDeltaTSprayWindow,
} from '../../Support/agronomy/spray-compliance'
import { fetchFieldWeather } from '../../Support/agronomy/weather-provider'
import { AssessmentRefusal, assessmentRefusal, bodyOrForm, defineAssessment, jsonBodyOf, maybe, need, parseAssessmentInput, publishRequest } from '../../Support/assessment'
import { holdingId } from '../../Support/farmer-ownership'
import { forecastDockEnergyAutonomy } from '../../Support/fleet/dock-energy'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { recordHoldingAudit } from '../../Support/security/holding-audit'
import { holdingForAction } from '../../Support/holding-request'
import { formatActorLabel, requireScopedHolding, resolveHoldingApiActor, userFromNativeRequest } from '../../Support/session'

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

    const access = await holdingForAction(request, farmer, 'prescriptions:read')
    if (!access.ok)
      return Response.json({ ok: false, message: access.message }, { status: access.status, headers: PRIVATE_JSON })
    const { farm } = access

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

const SPRAY_RECORD_FIELDS = {
  lockoutId: need.string({ maxLength: 120 }),
  crop: maybe.string({ maxLength: 80 }),
  eppoCode: need.string({ maxLength: 6 }),
  treatedHectares: need.number({ min: 0.0001, max: 1_000_000 }),
  rate: need.number({ min: 0.0001, max: 10_000 }),
  rateUnit: need.oneOf(['l_ha', 'kg_ha'] as const),
  bvlRegistrationNo: need.string({ maxLength: 60 }),
  beeClass: need.oneOf(BEE_HAZARD_CLASSES),
  operatorName: need.string({ maxLength: 120 }),
  operatorCertificateId: need.string({ maxLength: 80 }),
  // Left out, the record names the place by the field's own coordinates.
  iacsParcel: maybe.string({ maxLength: 40 }),
  growthStageBbch: maybe.integer({ min: 0, max: 99 }),
  typeOfUse: maybe.oneOf(['surface_treatment', 'seed_treatment', 'indoor_storage'] as const),
  targetOrganismEppo: maybe.string({ maxLength: 6 }),
  applicationStartTime: maybe.string({ maxLength: 32 }),
  windSpeedMs: maybe.number({ min: 0, max: 60 }),
  deltaTC: maybe.number({ min: 0, max: 40 }),
  waterwayBufferM: maybe.number({ min: 0, max: 10_000 }),
}

publishRequest('/api/compliance/spray-journal', SPRAY_RECORD_FIELDS)

export const SprayJournalRecordAction = new Action({
  name: 'SprayJournalRecordAction',
  description: 'Put a recorded spray that has no drone map in the spray journal',
  method: 'POST',
  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('spray-journal-record', 40).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'fmis:write')
    if (!scoped.ok)
      return scoped.response
    const { actor, farmId } = scoped
    const parsed = parseAssessmentInput(SPRAY_RECORD_FIELDS, bodyOrForm(request, {
      lockoutId: 'lockout_id',
      crop: 'crop',
      eppoCode: 'eppo_code',
      treatedHectares: 'treated_hectares',
      rate: 'rate',
      rateUnit: 'rate_unit',
      bvlRegistrationNo: 'bvl_registration_no',
      beeClass: 'bee_class',
      operatorName: 'operator_name',
      operatorCertificateId: 'operator_certificate_id',
      iacsParcel: 'iacs_parcel',
      growthStageBbch: 'growth_stage_bbch',
      typeOfUse: 'type_of_use',
      targetOrganismEppo: 'target_organism_eppo',
      applicationStartTime: 'application_start_time',
      windSpeedMs: 'wind_speed_ms',
      deltaTC: 'delta_t_c',
      waterwayBufferM: 'waterway_buffer_m',
    }))
    if (!parsed.ok)
      return wantsHtml(request) ? seeOther(`/dashboard/sustainability?farm=${farmId}&e=spray_record`, request) : assessmentRefusal(parsed, scoped.headers)
    const { lockoutId, rate, rateUnit, ...details } = parsed.input
    try {
      const entry = await recordUnmappedSpray(farmId, lockoutId, actor.userId, { ...details, ...(rateUnit === 'l_ha' ? { rateLPerHa: rate } : { rateKgPerHa: rate }) })
      recordHoldingAudit(farmId, {
        actor: formatActorLabel(actor),
        action: 'agronomy.spray_recorded',
        target: `spray:${entry.entryId}`,
        metadata: { productName: entry.productName, treatedHectares: entry.treatedHectares },
      })
      return wantsHtml(request)
        ? seeOther(`/dashboard/sustainability?farm=${farmId}&ok=spray_recorded`, request)
        : Response.json({ ok: true, data: entry }, { status: 201, headers: scoped.headers })
    }
    catch (error) {
      if (!(error instanceof RangeError))
        throw error
      return wantsHtml(request)
        ? seeOther(`/dashboard/sustainability?farm=${farmId}&e=spray_record`, request)
        : Response.json({ ok: false, message: error.message }, { status: 422, headers: scoped.headers })
    }
  },
})

const BEE_FIELDS = {
  beeClass: need.oneOf(BEE_HAZARD_CLASSES),
  cropFloweringOrHoneydew: need.boolean(),
  floweringWeedsInField: need.boolean(),
  localHour24: need.number({ min: 0, max: 23.99 }),
  tankMixContainsPyrethroid: need.boolean(),
  tankMixContainsAzoleFungicide: need.boolean(),
  tankMixContainsOtherInsecticide: need.boolean(),
  // Without one of these the gate keeps a B2 pass where bees forage closed.
  isAfterEveningBeeFlight: maybe.boolean(),
  sunsetHourLocal24: maybe.number({ min: 0, max: 23.99 }),
  // Without the note a pyrethroid and azole mix is rated B1.
  pyrethroidMixNote: maybe.oneOf(PYRETHROID_MIX_NOTES),
  // Within 60 m of a hive a B1 or B2 pass during bee flight needs the beekeeper's consent; without the distance it stays closed.
  hiveDistanceM: maybe.number({ min: 0, max: 100_000, description: 'Metres to the nearest bee hive' }),
  beekeeperConsent: maybe.boolean(),
}

export const WeatherWindowAction = defineAssessment({
  name: 'WeatherWindowAction',
  description: 'Evaluate live/cached DWD/Open-Meteo weather, Delta-T spray window, and BienSchV B1-B4 bee gate',
  path: '/api/agronomy/weather-window',
  limit: 'weather-window',
  fields: {
    latitude: maybe.number({ min: -90, max: 90 }),
    longitude: maybe.number({ min: -180, max: 180 }),
    airTempC: maybe.number({ min: -60, max: 65 }),
    relativeHumidityPercent: maybe.number({ min: 0, max: 100 }),
    live: maybe.boolean(),
    // Without a bee class there is no bee verdict in the answer; with one, every fact the gate turns on is required.
    beeClass: maybe.oneOf(BEE_HAZARD_CLASSES),
    cropFloweringOrHoneydew: maybe.boolean(),
    floweringWeedsInField: maybe.boolean(),
    localHour24: maybe.number({ min: 0, max: 23.99 }),
    tankMixContainsPyrethroid: maybe.boolean(),
    tankMixContainsAzoleFungicide: maybe.boolean(),
    tankMixContainsOtherInsecticide: maybe.boolean(),
    isAfterEveningBeeFlight: BEE_FIELDS.isAfterEveningBeeFlight,
    sunsetHourLocal24: BEE_FIELDS.sunsetHourLocal24,
    pyrethroidMixNote: BEE_FIELDS.pyrethroidMixNote,
    hiveDistanceM: BEE_FIELDS.hiveDistanceM,
    beekeeperConsent: BEE_FIELDS.beekeeperConsent,
  },
  rules: {
    anyOf: [{ required: ['latitude', 'longitude'] }, { required: ['airTempC', 'relativeHumidityPercent'] }],
    dependentRequired: {
      latitude: ['longitude'],
      longitude: ['latitude'],
      airTempC: ['relativeHumidityPercent'],
      relativeHumidityPercent: ['airTempC'],
      beeClass: Object.entries(BEE_FIELDS).filter(([key, field]) => field.required && key !== 'beeClass').map(([key]) => key),
    },
  },
  evaluate: async (input, request) => {
    // Weather is looked up only for a position the caller gives: a spray
    // window judged on another place's weather would be worse than none.
    const position = input.latitude !== undefined && input.longitude !== undefined ? { latitude: input.latitude, longitude: input.longitude } : null
    const readings = input.airTempC !== undefined && input.relativeHumidityPercent !== undefined ? { airTempC: input.airTempC, humidity: input.relativeHumidityPercent } : null
    // Half a pair is a mistake, not a request to use the other source.
    if (!position && (input.latitude !== undefined || input.longitude !== undefined))
      throw new AssessmentRefusal('A position needs both latitude and longitude.')
    if (!readings && (input.airTempC !== undefined || input.relativeHumidityPercent !== undefined))
      throw new AssessmentRefusal('A reading from the field needs both airTempC and relativeHumidityPercent.')

    const bee = input.beeClass === undefined ? null : parseAssessmentInput(BEE_FIELDS, jsonBodyOf(request))
    if (bee && !bee.ok)
      return assessmentRefusal(bee)

    if (input.live) {
      const native = request as unknown as { headers: Headers, url?: string }
      if (native.headers?.get?.('cookie') && !isSameOriginRequest(native))
        return sameOriginRejection()
      if (!await resolveHoldingApiActor(native, 'fmis:read'))
        return Response.json({ ok: false, message: 'Authentication required for live upstream weather queries.' }, { status: 401, headers: PRIVATE_JSON })
    }

    const weather = position ? await fetchFieldWeather(position.latitude, position.longitude, { live: input.live === true }) : null
    const deltaT = readings ? evaluateDeltaTSprayWindow(readings.airTempC, readings.humidity) : weather?.deltaT
    if (!deltaT)
      throw new AssessmentRefusal('Provide the field\'s latitude and longitude, or airTempC and relativeHumidityPercent measured on site.')

    return { weather, deltaT, ...(bee ? { beeProtection: evaluateBeeProtectionGate(bee.input) } : {}) }
  },
})

export const MissionSplitAction = defineAssessment({
  name: 'MissionSplitAction',
  description: 'Split a large field prescription into safe tank-mix and >=25% battery reserve sorties',
  path: '/api/agronomy/mission-split',
  limit: 'mission-split',
  fields: {
    fieldName: maybe.string({ maxLength: 120 }),
    treatedHectares: need.number({ min: 0.0001 }),
    applicationRateLPerHa: need.number({ min: 0.0001 }),
    tankCapacityL: need.number({ min: 0.0001 }),
    batteryEnduranceMinutes: need.number({ min: 0.1 }),
    coverageRateHaPerMin: need.number({ min: 0.0001 }),
    returnMinutes: need.number({ min: 0.01 }),
    /** As long as the flight back when not given. */
    outboundMinutes: maybe.number({ min: 0.01 }),
    // The planner never goes below 25 %, and shows the ground time it counts with.
    minBatteryReservePercent: maybe.number({ min: 0, max: 99 }),
    refillTurnaroundMinutes: maybe.number({ min: 0 }),
  },
  evaluate: (input) => {
    try {
      return planMultiSortieMission({ ...input, fieldName: input.fieldName ?? '' })
    }
    catch (error) {
      throw error instanceof RangeError ? new AssessmentRefusal(error.message) : error
    }
  },
})

export const DockEnergyAction = defineAssessment({
  name: 'DockEnergyAction',
  description: 'Forecast 48-hour off-grid solar and LiFePO4 edge dock autonomy',
  path: '/api/fleet/dock-energy',
  limit: 'dock-energy',
  fields: {
    dockName: maybe.string({ maxLength: 120 }),
    batteryCapacityWh: need.number({ min: 1 }),
    currentSocPercent: need.number({ min: 0, max: 100 }),
    solarArrayWattsPeak: need.number({ min: 0 }),
    expectedSunHoursNext48h: need.number({ min: 0, max: 48 }),
    baseLoadWatts: need.number({ min: 0 }),
    ambientTempC: need.number({ min: -60, max: 75 }),
    plannedDroneCharges48h: need.number({ min: 0 }),
    energyPerDroneChargeWh: need.number({ min: 0.1 }),
  },
  evaluate: input => forecastDockEnergyAutonomy({ ...input, dockName: input.dockName ?? '' }),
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
    const access = await holdingForAction(request, farmer, 'prescriptions:write')
    if (!access.ok || access.farm.id !== farmId)
      return new Response(null, { status: access.ok ? 403 : access.status, headers: PRIVATE_JSON })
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
