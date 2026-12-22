/**
 * Client logic for `/playground/agronomy`: it calls the public agronomy and
 * fleet models and turns their answers into cards. Every word on a card comes
 * from the page's translations (`agronomyCards`, `agronomyLabels`), and each
 * sentence is built from the model's structured fields and the inputs the lab
 * sent, so the cards read the same in English, German and Dutch. The models'
 * own English prose stays in the raw JSON export.
 *
 * What the visitor did not set is an example, and the card says so: every
 * request is built in `buildAgronomyRequests`, and each card's `basis` line is
 * filled from the request it was sent.
 */
import type { SprayLimitBreach } from '../../app/Support/agronomy/spray-limits'
import type { Translations } from '../../app/Support/translations'
import { DEFAULT_BLOSSOM_DAMAGE_C } from '../../app/Support/agronomy/orchard-frost'
import { dewPointC } from '../../app/Support/agronomy/psychrometrics'
import { SPRAY_LIMITS } from '../../app/Support/agronomy/spray-limits'
import { sunsetHourLocal } from '../../app/Support/agronomy/sunset'

export type AgronomyLocale = 'en' | 'de' | 'nl'

export interface AgronomyInputs {
  airTemp: number
  humidity: number
  beeClass: 'B1' | 'B2' | 'B4'
  flowering: boolean
  /** Calendar date, `YYYY-MM-DD`; it decides when the sun sets. */
  date: string
  localHour: number
  windSpeed: number
  /** Air temperature 10 to 15 m above the ground, which shows an inversion. */
  tempAloft: number
  /** Cloud cover in eighths of the sky. */
  cloudOctas: number
  axleLoadT: number
  rain72hMm: number
  dockSoc: number
  sunHours48h: number
  /** When false (anonymous visitor), skip the auth-gated `/api/agronomy/briefing` call to avoid a 401 console/network row. */
  includeBriefing?: boolean
}

export interface AgronomyCard {
  label: string
  value: string
  detail: string
  tone: 'ok' | 'warn' | 'neutral'
  /** The example figures behind the answer; empty when every input was the visitor's. */
  basis: string
}

type CardBody = Pick<AgronomyCard, 'value' | 'detail' | 'tone'>

export interface AgronomyPreset {
  id: 'spring' | 'heatwave' | 'wet_clay' | 'frost'
  inputs: Omit<AgronomyInputs, 'includeBriefing'>
}

export const AGRONOMY_PRESETS: readonly AgronomyPreset[] = [
  {
    id: 'spring',
    inputs: { airTemp: 18, humidity: 58, beeClass: 'B2', flowering: true, date: '2026-05-08', localHour: 14, windSpeed: 2.8, tempAloft: 17.4, cloudOctas: 3, axleLoadT: 9, rain72hMm: 28, dockSoc: 68, sunHours48h: 5 },
  },
  {
    id: 'heatwave',
    inputs: { airTemp: 31, humidity: 64, beeClass: 'B4', flowering: false, date: '2026-07-20', localHour: 15, windSpeed: 2.2, tempAloft: 30.2, cloudOctas: 1, axleLoadT: 7, rain72hMm: 4, dockSoc: 88, sunHours48h: 22 },
  },
  {
    id: 'wet_clay',
    inputs: { airTemp: 13, humidity: 86, beeClass: 'B1', flowering: true, date: '2026-04-10', localHour: 10, windSpeed: 3.6, tempAloft: 12.5, cloudOctas: 8, axleLoadT: 13, rain72hMm: 52, dockSoc: 44, sunHours48h: 3 },
  },
  {
    id: 'frost',
    inputs: { airTemp: 1, humidity: 82, beeClass: 'B4', flowering: true, date: '2026-04-24', localHour: 5, windSpeed: 0.6, tempAloft: 4, cloudOctas: 0, axleLoadT: 6, rain72hMm: 8, dockSoc: 76, sunHours48h: 12 },
  },
]

interface PostResult {
  ok: boolean
  /** 0 when the request never reached the server. */
  status: number
  data: Record<string, any> | null
}

export function normalizeAgronomyLocale(raw: string | null | undefined): AgronomyLocale {
  const code = String(raw ?? '').trim().toLowerCase().slice(0, 2)
  if (code === 'de')
    return 'de'
  if (code === 'nl')
    return 'nl'
  return 'en'
}

export type AgronomyCardText = Translations['agronomyCards']
export type AgronomyLabelText = Translations['agronomyLabels']

/** The page's strings for the cards, in its language. */
export interface AgronomyText {
  locale: AgronomyLocale
  cards: AgronomyCardText
  labels: AgronomyLabelText
}

const FORMAT_LOCALES: Record<AgronomyLocale, string> = { en: 'en-GB', de: 'de-DE', nl: 'nl-NL' }

/**
 * A model's enum value in words. Labels are keyed by model, because two models
 * can return the same token with different meanings (`healthy`).
 */
export function humanizeAgronomyToken(model: string, token: unknown, labels: AgronomyLabelText): string {
  const raw = String(token ?? '').trim()
  if (!raw || raw === '-')
    return '-'
  const mapped = (labels as Record<string, string>)[`${model}_${raw}`]
  if (mapped)
    return mapped
  return raw.replace(/_/g, ' ')
}

/** Fills `{name}` placeholders; values are formatted by the caller. */
function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => name in values ? values[name]! : whole)
}

function formatters(locale: AgronomyLocale) {
  const tag = FORMAT_LOCALES[locale]
  const num = (value: unknown, digits = 1): string => {
    const n = Number(value)
    return value != null && value !== '' && Number.isFinite(n) ? new Intl.NumberFormat(tag, { maximumFractionDigits: digits }).format(n) : '-'
  }
  const eur = (value: unknown, digits = 0): string => {
    const n = Number(value)
    return value != null && value !== '' && Number.isFinite(n)
      ? new Intl.NumberFormat(tag, { style: 'currency', currency: 'EUR', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n)
      : '-'
  }
  return { num, eur }
}

/** Highest-scoring pathogen, named in the page's language where the lab knows it. */
function pathogenName(raw: unknown, cards: AgronomyCardText): string {
  const name = String(raw ?? '')
  if (name.startsWith('Septoria tritici'))
    return cards.pathogenSeptoria
  if (name.startsWith('Fusarium graminearum'))
    return cards.pathogenFusarium
  return name.replace(/\s*\(.*\)\s*$/, '') || '-'
}

const THI_WINDOWS: Record<string, keyof AgronomyCardText> = {
  comfortable: 'thiWindowComfortable',
  heat_alert: 'thiWindowHeatAlert',
  heat_danger: 'thiWindowHeatDanger',
  heat_emergency: 'thiWindowHeatEmergency',
  cold_alert: 'thiWindowColdAlert',
  cold_danger: 'thiWindowColdDanger',
}

/** Where the lab's sun sets: the middle of Germany, whose bee rules it applies. The page says so. */
const LAB_PLACE = { latitude: 51, longitude: 10, timeZone: 'Europe/Berlin' }

export function labSunsetHour(date: string): number | null {
  return sunsetHourLocal(date, LAB_PLACE.latitude, LAB_PLACE.longitude, LAB_PLACE.timeZone)
}

/** 21.5 as 21:30. */
function clockTime(hour: number): string {
  const minutes = Math.round(hour * 60)
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`
}

/**
 * The body of every request the lab sends, by path. The visitor's inputs go in
 * as they are; all other figures are the example farm's, shown on the cards.
 */
export function buildAgronomyRequests(inputs: AgronomyInputs) {
  const sunset = labSunsetHour(inputs.date)
  const dewPoint = Number(dewPointC(inputs.airTemp, inputs.humidity).toFixed(1))
  return {
    '/api/agronomy/weather-window': {
      airTempC: inputs.airTemp,
      relativeHumidityPercent: inputs.humidity,
      beeClass: inputs.beeClass,
      cropFloweringOrHoneydew: inputs.flowering,
      floweringWeedsInField: inputs.flowering,
      localHour24: inputs.localHour,
      // Without a readable date the sunset is unknown, and the model keeps B2 closed.
      ...(sunset === null ? {} : { sunsetHourLocal24: sunset, isAfterEveningBeeFlight: inputs.localHour >= sunset }),
      tankMixContainsPyrethroid: false,
      tankMixContainsAzoleFungicide: false,
      tankMixContainsOtherInsecticide: false,
      // The page says it assumes no hive within 60 m, where the beekeeper would have to agree.
      hiveDistanceM: 100,
    },
    '/api/agronomy/assess': {
      compaction: {
        rainfallLast72hMm: inputs.rain72hMm,
        topsoilMoisturePercent: 34,
        clayPercent: 28,
        machineryAxleLoadTonnes: inputs.axleLoadT,
      },
      frost: {
        airTempAt1_5mC: inputs.airTemp,
        inversionTempAt15mC: inputs.tempAloft,
        dewPointC: dewPoint,
        windSpeedMs: inputs.windSpeed,
        cloudCoverOctas: inputs.cloudOctas,
        blossomDamageThresholdC: DEFAULT_BLOSSOM_DAMAGE_C,
      },
    },
    '/api/fleet/dock-energy': {
      dockName: 'Example dock',
      batteryCapacityWh: 5120,
      currentSocPercent: inputs.dockSoc,
      solarArrayWattsPeak: 800,
      expectedSunHoursNext48h: inputs.sunHours48h,
      baseLoadWatts: 35,
      ambientTempC: inputs.airTemp,
      plannedDroneCharges48h: 6,
      energyPerDroneChargeWh: 380,
    },
    '/api/agronomy/disease-risk': {
      crop: 'winter_wheat',
      bbchStage: inputs.flowering ? 65 : 37,
      avgTempC: inputs.airTemp,
      relativeHumidityPercent: inputs.humidity,
      rainfall48hMm: Math.round(inputs.rain72hMm * 0.65),
      leafWetnessHours48h: inputs.humidity >= 75 ? 18 : 6,
    },
    '/api/agronomy/gross-margin': {
      crop: 'Winter wheat',
      hectares: 120,
      expectedYieldTonnesHa: 8.2,
      marketPriceEurPerTonne: 215,
      seedCostEurHa: 95,
      blanketFertiliserEurHa: 240,
      blanketPlantProtectionEurHa: 165,
      blanketMachineryFuelEurHa: 140,
      targetedAreaShare: 0.25,
      droneServiceCostEurHa: 28,
      expectedYieldUpliftPercent: 2.5,
    },
    '/api/agronomy/gap-subsidy': {
      farmName: 'Example farm',
      applicationYear: 2026,
      arableHectares: 120,
      nonProductiveStripHectares: 4,
      diverseCropRotationEligible: true,
      extensiveGrasslandHectares: 0,
      chemicalFreeArableHectares: 25,
      agroforestryHectares: 0,
    },
    '/api/agronomy/water-balance': {
      crop: 'potato',
      bbchStage: 55,
      tMinC: inputs.airTemp - 6,
      tMaxC: inputs.airTemp + 5,
      extraterrestrialRadiationMmDay: 14.5,
      effectiveRainfallMm7d: inputs.rain72hMm,
      soilAvailableWaterCapacityMm: 120,
      currentSoilWaterPercentNfk: 54,
    },
    '/api/agronomy/soil-lab': {
      fieldName: 'Example field',
      soilTexture: 'loam',
      ph: 6.0,
      p2o5MgPer100g: 14,
      k2oMgPer100g: 16,
      mgMgPer100g: 8,
      humusPct: 2.4,
      expectedRemovalP2o5KgHa: 65,
      expectedRemovalK2oKgHa: 90,
    },
    '/api/agronomy/spectral': {
      zones: [{
        zoneId: 'example-zone',
        fieldName: 'Example field',
        areaHectares: 18,
        green: 0.09,
        red: 0.06,
        redEdge: 0.21,
        nir: 0.44,
        swir: 0.16,
        previousNdvi: 0.78,
      }],
    },
    '/api/herding/thermal-welfare': {
      species: 'dairy_cattle',
      ambientTempC: inputs.airTemp,
      relativeHumidityPct: inputs.humidity,
      windSpeedMs: inputs.windSpeed,
      solarLoad: 'partly_cloudy',
      headCount: 45,
      emergencyMove: false,
    },
    '/api/agronomy/soil-compaction': {
      // Half the axle's weight on each wheel, tonnes to kN.
      wheelLoadKn: Number((inputs.axleLoadT * 9.81 / 2).toFixed(1)),
      tirePressureBar: 1.6,
      tireWidthMm: 650,
      soilTexture: 'loam',
      soilMoisturePctFieldCapacity: Math.min(100, 58 + inputs.rain72hMm),
      passesCount: 1,
    },
    '/api/agronomy/flood-hydrology': {
      catchmentHectares: 95,
      forecastRainfallMm24h: Math.round(inputs.rain72hMm * 0.8),
      soilGroup: 'C',
      antecedentMoisture: inputs.rain72hMm >= 35 ? 'AMC_III_WET' : 'AMC_II_NORMAL',
      riverGaugeCm: 410,
      leveeCrestCm: 500,
      riverRiseCmPerHour: 4,
      livestockPresentInFloodplain: true,
      polderPumpsOnline: 2,
      polderPumpsRequired: 2,
    },
    '/api/fleet/microgrid-agripv': {
      agriPvCategory: 'cat1_elevated',
      totalParcelHa: 12,
      pvFootprintLossHa: 0.9,
      referenceCropYieldPct: 78,
      solarGenerationKw: Math.round(inputs.sunHours48h * 14),
      biogasChpKw: 65,
      farmLoadKw: 110,
      batterySocPct: inputs.dockSoc,
      batteryMaxChargeKw: 80,
      batteryMaxDischargeKw: 80,
      gridPeakCapKw: 95,
      epexSpotEurPerMwh: inputs.sunHours48h >= 16 ? -8 : 48,
      coldStorePreCoolHeadroomKw: 0,
    },
    '/api/agronomy/grain-hedging': {
      commodity: 'milling_wheat',
      expectedHarvestTonnes: 600,
      alreadyForwardSoldTonnes: 180,
      proposedNewSaleTonnes: 120,
      matifFuturesEurPerTonne: 242,
      regionalBasisEurPerTonne: -12,
      breakEvenCostEurPerTonne: 198,
      isPreHarvest: true,
      initialMarginPct: 12,
    },
    '/api/agronomy/thermal-inversion': {
      parcelName: 'Example field',
      tempAt2mC: inputs.airTemp,
      tempAt10mC: inputs.tempAloft,
      windSpeedMs: inputs.windSpeed,
      relativeHumidityPct: inputs.humidity,
      dropletSpectrum: 'coarse',
    },
    '/api/agronomy/copper-cap': {
      parcelName: 'Example field',
      crop: 'potato',
      scheme: 'eu_organic',
      priorSixYearsAppliedKgCuHa: 15.5,
      currentYearAppliedKgCuHa: 1.5,
      plannedNextPassKgCuHa: 0.8,
      topsoilCopperMgPerKg: 28,
    },
    '/api/agronomy/silo-co2': {
      siloId: 'Example silo',
      grainMoisturePct: 14.5,
      grainTempC: Math.max(8, inputs.airTemp - 2),
      headspaceCo2Ppm: 580,
      ambientTempC: inputs.airTemp,
      ambientRelativeHumidityPct: inputs.humidity,
    },
    '/api/fleet/road-transport': {
      combinationLabel: 'Example tractor and tandem tipper',
      grossWeightTonnes: Math.round(inputs.axleLoadT * 3.6),
      heaviestSingleAxleTonnes: inputs.axleLoadT,
      axleIsDriven: true,
      widthMeters: 2.95,
      heightMeters: 3.9,
      lengthMeters: 17.5,
      maxDesignSpeedKmh: 40,
      hasSection70ExemptionPermit: false,
      warningBoardsAndBeaconActive: true,
      escortVehicleAssigned: false,
    },
  }
}

async function postJson(url: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<PostResult> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify(body),
      signal,
    })
    const json = await res.json().catch(() => null) as Record<string, any> | null
    if (!res.ok)
      return { ok: false, status: res.status, data: null }
    const unwrapped = json && typeof json === 'object' && 'data' in json && json.data && typeof json.data === 'object'
      ? json.data as Record<string, any>
      : json
    return { ok: true, status: res.status, data: unwrapped }
  }
  catch (err) {
    if (err && typeof err === 'object' && 'name' in err && (err as { name?: string }).name === 'AbortError')
      throw err
    return { ok: false, status: 0, data: null }
  }
}

export async function runAgronomyAssessment(
  inputs: AgronomyInputs,
  text: AgronomyText,
  signal?: AbortSignal,
): Promise<{ cards: AgronomyCard[], error: string, raw: Record<string, unknown> }> {
  const { cards: copy, labels } = text
  const locale = normalizeAgronomyLocale(text.locale)
  const { num, eur } = formatters(locale)
  const label = (model: string, token: unknown) => humanizeAgronomyToken(model, token, labels)
  const shouldFetchBriefing = inputs.includeBriefing !== false
  const sent = buildAgronomyRequests(inputs)
  const ask = (path: keyof typeof sent) => postJson(path, sent[path], signal)
  const compactionSent = sent['/api/agronomy/assess'].compaction
  const frostSent = sent['/api/agronomy/assess'].frost
  const dockSent = sent['/api/fleet/dock-energy']
  const diseaseSent = sent['/api/agronomy/disease-risk']
  const marginSent = sent['/api/agronomy/gross-margin']
  const capSent = sent['/api/agronomy/gap-subsidy']
  const waterSent = sent['/api/agronomy/water-balance']
  const soilSent = sent['/api/agronomy/soil-lab']
  const spectralSent = sent['/api/agronomy/spectral'].zones[0]!
  const tireSent = sent['/api/agronomy/soil-compaction']
  const floodSent = sent['/api/agronomy/flood-hydrology']
  const pvSent = sent['/api/fleet/microgrid-agripv']
  const saleSent = sent['/api/agronomy/grain-hedging']
  const copperSent = sent['/api/agronomy/copper-cap']
  const siloSent = sent['/api/agronomy/silo-co2']
  const roadSent = sent['/api/fleet/road-transport']
  const sunset = labSunsetHour(inputs.date)

  const [wRes, aRes, dRes, disRes, gmRes, gapRes, wbRes, soilRes, specRes, thiRes, briefRes, compRes, floodRes, pvRes, hedgeRes, invRes, cuRes, siloRes, roadRes] = await Promise.all([
    ask('/api/agronomy/weather-window'),
    ask('/api/agronomy/assess'),
    ask('/api/fleet/dock-energy'),
    ask('/api/agronomy/disease-risk'),
    ask('/api/agronomy/gross-margin'),
    ask('/api/agronomy/gap-subsidy'),
    ask('/api/agronomy/water-balance'),
    ask('/api/agronomy/soil-lab'),
    ask('/api/agronomy/spectral'),
    ask('/api/herding/thermal-welfare'),
    shouldFetchBriefing
      ? postJson('/api/agronomy/briefing', {
          ambientTempC: inputs.airTemp,
          relativeHumidityPct: inputs.humidity,
          windSpeedMs: inputs.windSpeed,
          dewPointC: frostSent.dewPointC,
          inversionPresent: inputs.tempAloft > inputs.airTemp,
        }, signal)
      : Promise.resolve<PostResult>({ ok: false, status: 401, data: null }),
    ask('/api/agronomy/soil-compaction'),
    ask('/api/agronomy/flood-hydrology'),
    ask('/api/fleet/microgrid-agripv'),
    ask('/api/agronomy/grain-hedging'),
    ask('/api/agronomy/thermal-inversion'),
    ask('/api/agronomy/copper-cap'),
    ask('/api/agronomy/silo-co2'),
    ask('/api/fleet/road-transport'),
  ])

  const models = [wRes, aRes, dRes, disRes, gmRes, gapRes, wbRes, soilRes, specRes, thiRes, compRes, floodRes, pvRes, hedgeRes, invRes, cuRes, siloRes, roadRes]
  const failedCount = models.filter(r => !r.ok).length
  const error = failedCount > 0
    ? fill(copy.partialError, { count: num(failedCount, 0), total: num(models.length, 0) })
    : ''
  /** Says on the card itself why it has no answer. */
  const unavailable = (res: PostResult): CardBody => ({
    value: copy.unavailable,
    detail: res.status === 422 || res.status === 400
      ? copy.modelRefused
      : res.status === 429 ? copy.modelBusy : copy.modelError,
    tone: 'warn',
  })

  // Delta-T and the bee rules come from one model.
  const deltaT = wRes.data?.deltaT
  /** A spray limit the air breaks, in words. Wind and gusts are only judged where they are sent. */
  const limitText = (breach: SprayLimitBreach, deltaTC: string): string => {
    switch (breach) {
      case 'delta_t_low': return fill(copy.deltaTInversion, { value: deltaTC })
      case 'delta_t_high': return fill(copy.deltaTEvaporation, { value: deltaTC })
      case 'temperature_high': return fill(copy.limitTemperature, { value: num(inputs.airTemp, 2), max: num(SPRAY_LIMITS.temperatureMaxC) })
      case 'humidity_low': return fill(copy.limitHumidityLow, { value: num(inputs.humidity, 2), min: num(SPRAY_LIMITS.humidityMinPct) })
      case 'humidity_high': return fill(copy.limitHumidityHigh, { value: num(inputs.humidity, 2), max: num(SPRAY_LIMITS.humidityMaxPct) })
      case 'wind_high':
      case 'gust_high': return fill(copy.limitWind, { value: num(inputs.windSpeed, 2), max: num(SPRAY_LIMITS.windMaxMs) })
    }
  }
  const deltaTCard = (): CardBody => {
    if (!wRes.ok || !deltaT)
      return unavailable(wRes)
    if (deltaT.deltaTC === null || !Number.isFinite(Number(deltaT.deltaTC)))
      return { value: copy.blocked, detail: copy.deltaTInvalid, tone: 'warn' }
    const value = num(deltaT.deltaTC, 2)
    const band = String(deltaT.band ?? '')
    const broken = (deltaT.limitsBroken ?? []) as SprayLimitBreach[]
    // Good Delta-T in air that is too hot, too dry or too damp is still no window.
    const shownBand = !deltaT.sprayPermitted && (band === 'optimal' || band === 'marginal_evaporation') ? 'blocked' : band
    return {
      value: fill(copy.deltaTValue, { value, band: label('deltaT', shownBand) }),
      detail: deltaT.sprayPermitted
        ? fill(band === 'marginal_evaporation' ? copy.deltaTMarginal : copy.deltaTOptimal, { value })
        : broken.map(breach => limitText(breach, value)).join(' ') || copy.deltaTInvalid,
      tone: deltaT.sprayPermitted && band === 'optimal' ? 'ok' : 'warn',
    }
  }

  const bee = wRes.data?.beeProtection
  const beeCard = (): CardBody => {
    if (!wRes.ok || !bee)
      return unavailable(wRes)
    const beeClass = String(bee.beeClass ?? inputs.beeClass)
    const hour = num(inputs.localHour, 0)
    if (bee.allowed)
      return { value: copy.permitted, detail: fill(copy.beeAllowed, { class: beeClass, hour }), tone: 'ok' }
    const detail = beeClass === 'B1' && inputs.flowering
      ? fill(copy.beeB1Forage, { class: beeClass })
      : beeClass === 'B2' && inputs.flowering && sunset !== null
        ? fill(copy.beeB2Window, { class: beeClass, sunset: clockTime(sunset), hour })
        : copy.beeBlocked
    return { value: copy.blocked, detail, tone: 'warn' }
  }

  const traf = aRes.data?.compaction
  const trafCard = (): CardBody => {
    if (!aRes.ok || !traf)
      return unavailable(aRes)
    const values = { score: num(traf.trafficabilityScore, 0), axle: num(inputs.axleLoadT) }
    return {
      value: `${values.score} / 100`,
      detail: fill(traf.heavyTractorSafe ? copy.trafSafe : copy.trafRisk, values),
      tone: traf.heavyTractorSafe ? 'ok' : 'warn',
    }
  }

  const frost = aRes.data?.frost
  const frostCard = (): CardBody => {
    if (!aRes.ok || !frost)
      return unavailable(aRes)
    const risk = String(frost.risk ?? '')
    const values = { temp: num(inputs.airTemp), hours: num(frost.hoursUntilDamageThreshold), threshold: num(frostSent.blossomDamageThresholdC), inversion: num(frost.inversionStrengthC) }
    return {
      value: fill(copy.frostValue, { risk: label('frost', risk), temp: num(inputs.airTemp) }),
      detail: risk === 'critical_launch_mixing'
        ? fill(frost.mixingFlightEffective ? copy.frostMix : copy.frostNoMix, values)
        : risk === 'watch'
          ? fill(copy.frostWatch, values)
          : copy.frostNone,
      tone: risk === 'none' ? 'ok' : 'warn',
    }
  }

  const dock = dRes.data
  const dockCard = (): CardBody => {
    if (!dRes.ok || !dock)
      return unavailable(dRes)
    const status = String(dock.status ?? '')
    const values = { dark: num(dock.autonomyHoursRemaining), solar: num(dock.solarAssistedEnduranceHours) }
    return {
      value: fill(copy.dockValue, { soc: num(dock.projected48hSocPercent, 0), status: label('dock', status) }),
      detail: fill(status === 'healthy' ? copy.dockHealthy : status === 'conserve_scouting' ? copy.dockConserve : copy.dockCritical, values),
      tone: status === 'healthy' ? 'ok' : 'warn',
    }
  }

  const disease = disRes.data
  const diseaseCard = (): CardBody => {
    if (!disRes.ok || !disease)
      return unavailable(disRes)
    const pathogens = Array.isArray(disease.pathogens) ? disease.pathogens as Array<Record<string, any>> : []
    const top = pathogens.reduce<Record<string, any> | null>((best, p) => !best || Number(p.score0To100) > Number(best.score0To100) ? p : best, null)
    const score = num(top?.score0To100, 0)
    return {
      value: fill(copy.diseaseValue, { risk: label('disease', disease.overallRisk), score }),
      detail: top ? fill(copy.diseaseDetail, { pathogen: pathogenName(top.pathogen, copy), score }) : copy.modelError,
      tone: disease.overallRisk === 'low' ? 'ok' : 'warn',
    }
  }

  const thi = thiRes.data
  const thiCard = (): CardBody => {
    if (!thiRes.ok || !thi)
      return unavailable(thiRes)
    const band = String(thi.band ?? '')
    // Too warm to drive the herd already in the alert band: then the advice is to wait, not to walk slowly.
    const window = band === 'heat_alert' && thi.herdingPermitted === false ? 'thiWindowHeatDanger' : THI_WINDOWS[band]
    return {
      value: fill(copy.thiValue, { thi: num(thi.thi), band: label('thi', band) }),
      detail: window ? copy[window] : copy.modelError,
      tone: band === 'comfortable' ? 'ok' : 'warn',
    }
  }

  const water = wbRes.data
  const waterCard = (): CardBody => {
    if (!wbRes.ok || !water)
      return unavailable(wbRes)
    const irrigate = Number(water.recommendedIrrigationMm) > 0
    return {
      value: fill(copy.waterValue, { et0: num(water.et0MmPerDay) }),
      detail: irrigate
        ? fill(copy.waterIrrigate, { nfk: num(water.projectedNfkPercent, 0), etc: num(water.cropEtcMmPerDay), mm: num(water.recommendedIrrigationMm, 0) })
        : fill(copy.waterHealthy, { nfk: num(water.projectedNfkPercent, 0), days: num(water.daysUntilStressThreshold) }),
      tone: irrigate ? 'warn' : 'ok',
    }
  }

  const soil = soilRes.data
  const soilCard = (): CardBody => soilRes.ok && soil
    ? {
        value: `P ${soil.classes?.p2o5 ?? '-'} / K ${soil.classes?.k2o ?? '-'} / Mg ${soil.classes?.mg ?? '-'}`,
        detail: fill(copy.soilLabDetail, { kg: num(soil.caoLimeKgHa, 0) }),
        tone: 'neutral',
      }
    : unavailable(soilRes)

  const zone = specRes.data?.zones?.[0]
  const spectralCard = (): CardBody => specRes.ok && zone
    ? {
        value: `${num(zone.ndvi, 2)} / ${num(zone.ndre, 3)}`,
        detail: fill(copy.spectralDetail, { priority: label('spectral', zone.scoutingPriority) }),
        tone: zone.scoutingPriority === 'healthy' ? 'ok' : 'warn',
      }
    : unavailable(specRes)

  const margin = gmRes.data
  const signedEur = (value: unknown) => `${Number(value) > 0 ? '+' : ''}${eur(value)}`
  const marginCard = (): CardBody => gmRes.ok && margin
    ? {
        value: `${signedEur(margin.marginGainEurHa)}/ha`,
        detail: gapRes.ok
          ? fill(copy.grossMarginDetail, { total: signedEur(margin.totalHoldingGainEur), cap: eur(gapRes.data?.totalEstimatedAnnualEur) })
          : fill(copy.grossMarginNoCap, { total: signedEur(margin.totalHoldingGainEur) }),
        tone: gapRes.ok && Number(margin.marginGainEurHa) > 0 ? 'ok' : 'warn',
      }
    : unavailable(gmRes)

  const compaction = compRes.data
  const compactionCard = (): CardBody => {
    if (!compRes.ok || !compaction)
      return unavailable(compRes)
    const status = String(compaction.status ?? '')
    const bar = num(compaction.recommendedMaxTirePressureBar, 2)
    return {
      value: fill(copy.compactionValue, { status: label('compaction', status), sf: num(compaction.safetyFactor, 2) }),
      detail: fill(status === 'safe' ? copy.compactionSafe : status === 'reduce_tire_pressure' ? copy.compactionReduce : copy.compactionBlock, { bar }),
      tone: status === 'safe' ? 'ok' : 'warn',
    }
  }

  const flood = floodRes.data
  const floodCard = (): CardBody => floodRes.ok && flood
    ? {
        value: fill(copy.floodValue, { level: label('flood', flood.alertLevel), runoff: num(flood.runoffDepthMm) }),
        detail: fill(flood.evacuateLivestock ? copy.floodEvacuate : copy.floodClear, { volume: num(flood.runoffVolumeM3, 0) }),
        tone: flood.alertLevel === 'normal' ? 'ok' : 'warn',
      }
    : unavailable(floodRes)

  const pv = pvRes.data
  const pvCard = (): CardBody => pvRes.ok && pv
    ? {
        value: fill(copy.pvValue, { action: label('pv', pv.dispatchAction), pct: num(pv.selfConsumptionPct) }),
        detail: pv.dinSpec91434Compliant
          ? fill(copy.pvCompliant, { kw: num(pv.batterySetPointKw) })
          : fill(copy.pvBreach, { loss: num(pv.landLossPct), max: num(pv.maxAllowedLandLossPct), kw: num(pv.batterySetPointKw) }),
        tone: pv.dinSpec91434Compliant ? 'ok' : 'warn',
      }
    : unavailable(pvRes)

  const hedge = hedgeRes.data
  const hedgeCard = (): CardBody => {
    if (!hedgeRes.ok || !hedge)
      return unavailable(hedgeRes)
    const ratio = num(hedge.projectedHedgeRatioPct)
    const price = eur(hedge.effectiveFarmGateEurPerTonne, 2)
    const detail = hedge.verdict === 'block_over_hedged'
      // The lab always asks about a pre-harvest sale.
      ? fill(copy.matifOverPre, { ratio, cap: num(hedge.maxRecommendedPreHarvestPct) })
      : hedge.verdict === 'hold_below_breakeven'
        ? fill(copy.matifBelow, { price, gap: eur(Math.abs(Number(hedge.netMarginEurPerTonne)), 2) })
        : fill(copy.matifLock, { margin: eur(hedge.netMarginEurPerTonne, 2), ratio })
    return {
      value: fill(copy.matifValue, { price, ratio }),
      detail,
      tone: hedge.verdict === 'lock_profitable_tranche' ? 'ok' : 'warn',
    }
  }

  const inversion = invRes.data
  const inversionCard = (): CardBody => {
    if (!invRes.ok || !inversion)
      return unavailable(invRes)
    const values = { gradient: num(inversion.verticalGradientC, 2), deltaT: num(inversion.deltaTC, 2), wind: num(inputs.windSpeed) }
    const broken = (inversion.limitsBroken ?? []) as SprayLimitBreach[]
    const deadCalm = inputs.windSpeed < 0.8 && inputs.tempAloft >= inputs.airTemp
    const reasons = [
      ...(inversion.inversionDetected ? [fill(deadCalm ? copy.invDeadCalm : copy.invSurface, values)] : []),
      ...broken.map(breach => limitText(breach, values.deltaT)),
    ]
    const detail = reasons.length > 0
      ? reasons.join(' ')
      : fill(inversion.riskLevel === 'caution' ? copy.invDeltaElevated : copy.invStable, values)
    return {
      value: inversion.sprayAllowed ? copy.permitted : copy.blocked,
      detail,
      tone: inversion.riskLevel === 'safe' ? 'ok' : 'warn',
    }
  }

  const copper = cuRes.data
  const copperCard = (): CardBody => {
    if (!cuRes.ok || !copper)
      return unavailable(cuRes)
    const seven = Number(copper.projectedSevenYearKgCuHa)
    const annual = Number(copper.projectedAnnualKgCuHa)
    const sevenCap = Number(copper.sevenYearCapKgCuHa)
    const annualCap = Number(copper.annualCapKgCuHa)
    const detail = seven > sevenCap
      ? fill(copy.cuSevenYear, { used: num(seven, 2), cap: num(sevenCap) })
      : annual > annualCap
        ? fill(copy.cuAnnual, { used: num(annual, 2), cap: num(annualCap) })
        : copper.soilAccumulationWarning
          ? fill(copy.cuTopsoil, { mg: num(copperSent.topsoilCopperMgPerKg, 0) })
          : fill(copy.cuWithin, { annual: num(annual, 2), annualCap: num(annualCap), seven: num(seven, 2), sevenCap: num(sevenCap) })
    return {
      value: `${num(seven, 2)} / ${num(sevenCap)} kg Cu/ha`,
      detail,
      tone: copper.passPermitted && !copper.soilAccumulationWarning ? 'ok' : 'warn',
    }
  }

  // The silo model's first finding, else its recommendation, in its own order.
  const silo = siloRes.data
  const siloCard = (): CardBody => {
    if (!siloRes.ok || !silo)
      return unavailable(siloRes)
    const ppm = num(siloSent.headspaceCo2Ppm, 0)
    const grain = num(siloSent.grainTempC)
    const dew = num(silo.ambientDewPointC)
    const detail = silo.spoilageState === 'active_spoilage_outbreak'
      ? fill(copy.siloOutbreak, { ppm })
      : silo.spoilageState === 'early_respiration_watch'
        ? fill(copy.siloEarly, { ppm })
        : silo.condensationRisk
          ? fill(copy.siloCondensation, { dew, grain })
          : silo.rewettingRisk
            ? fill(copy.siloRewet, { rh: num(siloSent.ambientRelativeHumidityPct, 0), moisture: num(siloSent.grainMoisturePct) })
            : silo.aerationFanAction === 'run_cooling_fan'
              ? fill(copy.siloRun, { temp: num(siloSent.ambientTempC), dew })
              : fill(copy.siloStable, { grain, ppm })
    const fine = (silo.aerationFanAction === 'run_cooling_fan' || silo.aerationFanAction === 'hold_already_cool') && silo.spoilageState === 'normal'
    return { value: label('silo', silo.aerationFanAction), detail, tone: fine ? 'ok' : 'warn' }
  }

  // The road model's first violation, in the order it checks them.
  const road = roadRes.data
  const roadCard = (): CardBody => {
    if (!roadRes.ok || !road)
      return unavailable(roadRes)
    const axleLimit = roadSent.axleIsDriven ? 11.5 : 10
    const values = {
      weight: num(roadSent.grossWeightTonnes),
      axle: num(roadSent.heaviestSingleAxleTonnes),
      limit: num(axleLimit),
      height: num(roadSent.heightMeters, 2),
      width: num(roadSent.widthMeters, 2),
      length: num(roadSent.lengthMeters),
    }
    const needsPermit = roadSent.widthMeters > 3 || roadSent.lengthMeters > 18 || roadSent.grossWeightTonnes > 40
    const detail = road.roadLegal
      ? fill(copy.roadCleared, values)
      : roadSent.grossWeightTonnes > 40 && !roadSent.hasSection70ExemptionPermit
        ? fill(copy.roadGross40, values)
        : roadSent.grossWeightTonnes > 44
          ? fill(copy.roadGross44, values)
          : roadSent.heaviestSingleAxleTonnes > axleLimit
            ? fill(copy.roadAxle, values)
            : roadSent.heightMeters > 4
              ? fill(copy.roadHeight, values)
              : needsPermit && !roadSent.hasSection70ExemptionPermit
                ? fill(copy.roadPermit, values)
                : copy.blocked
    return { value: road.roadLegal ? copy.permitted : copy.blocked, detail, tone: road.roadLegal ? 'ok' : 'warn' }
  }

  const brief = briefRes.data
  const briefingCard = (): CardBody => {
    if (briefRes.status === 401 || briefRes.status === 403)
      return { value: copy.briefingSignIn, detail: copy.briefingSignInDetail, tone: 'neutral' }
    if (!briefRes.ok || !brief)
      return unavailable(briefRes)
    const items = Array.isArray(brief.items) ? brief.items as Array<Record<string, any>> : []
    const named = (severity: string) => items.filter(item => item.severity === severity).map(item => label('briefing', item.category)).join(', ')
    const blocked = named('block')
    const noted = named('advisory')
    return {
      value: label('briefing', brief.overallStatus),
      detail: [
        ...(blocked ? [fill(copy.briefingBlocked, { items: blocked })] : []),
        ...(noted ? [fill(copy.briefingNoted, { items: noted })] : []),
      ].join(' ') || copy.briefingClear,
      tone: brief.overallStatus === 'all_clear' ? 'ok' : 'warn',
    }
  }

  const cards: AgronomyCard[] = [
    { label: copy.deltaT, ...deltaTCard(), basis: '' },
    {
      label: fill(copy.beeLabel, { class: inputs.beeClass }),
      ...beeCard(),
      basis: sunset === null ? copy.basisBeeNoDate : fill(copy.basisBee, { sunset: clockTime(sunset) }),
    },
    { label: copy.inversion, ...inversionCard(), basis: copy.basisInversion },
    {
      label: copy.frost,
      ...frostCard(),
      basis: fill(copy.basisFrost, { threshold: num(frostSent.blossomDamageThresholdC), dew: num(frostSent.dewPointC) }),
    },
    {
      label: copy.soilTraf,
      ...trafCard(),
      basis: fill(copy.basisTraf, { moisture: num(compactionSent.topsoilMoisturePercent), clay: num(compactionSent.clayPercent) }),
    },
    {
      label: copy.dockSoc,
      ...dockCard(),
      basis: fill(copy.basisDock, {
        battery: num(dockSent.batteryCapacityWh),
        panels: num(dockSent.solarArrayWattsPeak),
        base: num(dockSent.baseLoadWatts),
        charges: num(dockSent.plannedDroneCharges48h),
        energy: num(dockSent.energyPerDroneChargeWh),
      }),
    },
    {
      label: copy.disease,
      ...diseaseCard(),
      basis: fill(copy.basisDisease, { bbch: num(diseaseSent.bbchStage), rain: num(diseaseSent.rainfall48hMm), wet: num(diseaseSent.leafWetnessHours48h) }),
    },
    { label: copy.thi, ...thiCard(), basis: fill(copy.basisThi, { head: num(sent['/api/herding/thermal-welfare'].headCount) }) },
    {
      label: copy.water,
      ...waterCard(),
      basis: fill(copy.basisWater, {
        bbch: num(waterSent.bbchStage),
        min: num(waterSent.tMinC),
        max: num(waterSent.tMaxC),
        radiation: num(waterSent.extraterrestrialRadiationMmDay),
        capacity: num(waterSent.soilAvailableWaterCapacityMm),
        nfk: num(waterSent.currentSoilWaterPercentNfk),
      }),
    },
    {
      label: copy.soilLab,
      ...soilCard(),
      basis: fill(copy.basisSoilLab, {
        ph: num(soilSent.ph),
        p: num(soilSent.p2o5MgPer100g),
        k: num(soilSent.k2oMgPer100g),
        mg: num(soilSent.mgMgPer100g),
        humus: num(soilSent.humusPct),
        removalP: num(soilSent.expectedRemovalP2o5KgHa),
        removalK: num(soilSent.expectedRemovalK2oKgHa),
      }),
    },
    {
      label: copy.spectral,
      ...spectralCard(),
      basis: fill(copy.basisSpectral, {
        ha: num(spectralSent.areaHectares),
        green: num(spectralSent.green, 2),
        red: num(spectralSent.red, 2),
        edge: num(spectralSent.redEdge, 2),
        nir: num(spectralSent.nir, 2),
        swir: num(spectralSent.swir, 2),
        previous: num(spectralSent.previousNdvi, 2),
      }),
    },
    {
      label: copy.grossMargin,
      ...marginCard(),
      basis: fill(copy.basisMargin, {
        ha: num(marginSent.hectares),
        yield: num(marginSent.expectedYieldTonnesHa),
        price: eur(marginSent.marketPriceEurPerTonne),
        seed: eur(marginSent.seedCostEurHa),
        fertiliser: eur(marginSent.blanketFertiliserEurHa),
        protection: eur(marginSent.blanketPlantProtectionEurHa),
        machinery: eur(marginSent.blanketMachineryFuelEurHa),
        share: num(marginSent.targetedAreaShare * 100),
        drone: eur(marginSent.droneServiceCostEurHa),
        uplift: num(marginSent.expectedYieldUpliftPercent),
        year: String(capSent.applicationYear),
        strips: num(capSent.nonProductiveStripHectares),
        free: num(capSent.chemicalFreeArableHectares),
      }),
    },
    { label: copy.briefing, ...briefingCard(), basis: '' },
    {
      label: copy.compaction,
      ...compactionCard(),
      basis: fill(copy.basisCompaction, {
        load: num(tireSent.wheelLoadKn),
        width: num(tireSent.tireWidthMm),
        bar: num(tireSent.tirePressureBar),
        moisture: num(tireSent.soilMoisturePctFieldCapacity),
      }),
    },
    {
      label: copy.flood,
      ...floodCard(),
      basis: fill(copy.basisFlood, {
        ha: num(floodSent.catchmentHectares),
        rain: num(floodSent.forecastRainfallMm24h),
        gauge: num(floodSent.riverGaugeCm),
        rise: num(floodSent.riverRiseCmPerHour),
        crest: num(floodSent.leveeCrestCm),
        online: num(floodSent.polderPumpsOnline),
        needed: num(floodSent.polderPumpsRequired),
      }),
    },
    {
      label: copy.agriPv,
      ...pvCard(),
      basis: fill(copy.basisAgriPv, {
        loss: num(pvSent.pvFootprintLossHa),
        ha: num(pvSent.totalParcelHa),
        yield: num(pvSent.referenceCropYieldPct),
        solar: num(pvSent.solarGenerationKw),
        biogas: num(pvSent.biogasChpKw),
        load: num(pvSent.farmLoadKw),
        battery: num(pvSent.batteryMaxChargeKw),
        cap: num(pvSent.gridPeakCapKw),
        price: eur(pvSent.epexSpotEurPerMwh),
      }),
    },
    {
      label: copy.matif,
      ...hedgeCard(),
      basis: fill(copy.basisMatif, {
        harvest: num(saleSent.expectedHarvestTonnes),
        sold: num(saleSent.alreadyForwardSoldTonnes),
        offered: num(saleSent.proposedNewSaleTonnes),
        futures: eur(saleSent.matifFuturesEurPerTonne),
        basis: eur(saleSent.regionalBasisEurPerTonne),
        cost: eur(saleSent.breakEvenCostEurPerTonne),
        margin: num(saleSent.initialMarginPct),
      }),
    },
    {
      label: copy.copperCap,
      ...copperCard(),
      basis: fill(copy.basisCopper, {
        prior: num(copperSent.priorSixYearsAppliedKgCuHa),
        year: num(copperSent.currentYearAppliedKgCuHa),
        next: num(copperSent.plannedNextPassKgCuHa),
        soil: num(copperSent.topsoilCopperMgPerKg),
      }),
    },
    {
      label: copy.siloCo2,
      ...siloCard(),
      basis: fill(copy.basisSilo, { moisture: num(siloSent.grainMoisturePct), temp: num(siloSent.grainTempC), ppm: num(siloSent.headspaceCo2Ppm) }),
    },
    {
      label: copy.roadStvzo,
      ...roadCard(),
      basis: fill(copy.basisRoad, {
        weight: num(roadSent.grossWeightTonnes),
        width: num(roadSent.widthMeters, 2),
        height: num(roadSent.heightMeters, 2),
        length: num(roadSent.lengthMeters),
        speed: num(roadSent.maxDesignSpeedKmh),
      }),
    },
  ]
  return {
    cards,
    error,
    raw: {
      locale,
      inputs,
      requests: sent,
      weatherWindow: wRes.data,
      assess: aRes.data,
      dockEnergy: dRes.data,
      diseaseRisk: disRes.data,
      grossMargin: gmRes.data,
      gapSubsidy: gapRes.data,
      waterBalance: wbRes.data,
      soilLab: soilRes.data,
      spectral: specRes.data,
      thermalWelfare: thiRes.data,
      soilCompaction: compRes.data,
      floodHydrology: floodRes.data,
      microgridAgriPv: pvRes.data,
      grainHedging: hedgeRes.data,
      thermalInversion: invRes.data,
      copperCap: cuRes.data,
      siloCo2: siloRes.data,
      roadTransport: roadRes.data,
    },
  }
}

export function buildAgronomyShareQuery(inputs: Omit<AgronomyInputs, 'includeBriefing'>): string {
  const params = new URLSearchParams({
    temp: String(inputs.airTemp),
    rh: String(inputs.humidity),
    bee: inputs.beeClass,
    flower: inputs.flowering ? '1' : '0',
    date: inputs.date,
    hour: String(inputs.localHour),
    wind: String(inputs.windSpeed),
    aloft: String(inputs.tempAloft),
    cloud: String(inputs.cloudOctas),
    axle: String(inputs.axleLoadT),
    rain: String(inputs.rain72hMm),
    soc: String(inputs.dockSoc),
    sun: String(inputs.sunHours48h),
  })
  return `?${params.toString()}`
}

export function parseAgronomyShareQuery(search: string): Partial<Omit<AgronomyInputs, 'includeBriefing'>> {
  const params = new URLSearchParams(search)
  const out: Partial<Omit<AgronomyInputs, 'includeBriefing'>> = {}
  const num = (key: string, min: number, max: number): number | null => {
    const raw = params.get(key)
    if (raw == null || raw === '')
      return null
    const parsed = Number(raw)
    if (!Number.isFinite(parsed))
      return null
    return Math.max(min, Math.min(max, parsed))
  }
  const t = num('temp', -30, 55)
  if (t !== null)
    out.airTemp = t
  const rh = num('rh', 10, 100)
  if (rh !== null)
    out.humidity = rh
  const bee = params.get('bee')
  if (bee === 'B1' || bee === 'B2' || bee === 'B4')
    out.beeClass = bee
  const flower = params.get('flower')
  if (flower === '0' || flower === '1')
    out.flowering = flower === '1'
  const hour = num('hour', 0, 23)
  if (hour !== null)
    out.localHour = Math.round(hour)
  const date = params.get('date')
  if (date && labSunsetHour(date) !== null)
    out.date = date
  const wind = num('wind', 0, 30)
  if (wind !== null)
    out.windSpeed = wind
  const aloft = num('aloft', -30, 60)
  if (aloft !== null)
    out.tempAloft = aloft
  const cloud = num('cloud', 0, 8)
  if (cloud !== null)
    out.cloudOctas = Math.round(cloud)
  const axle = num('axle', 1, 20)
  if (axle !== null)
    out.axleLoadT = axle
  const rain = num('rain', 0, 300)
  if (rain !== null)
    out.rain72hMm = rain
  const soc = num('soc', 5, 100)
  if (soc !== null)
    out.dockSoc = soc
  const sun = num('sun', 0, 32)
  if (sun !== null)
    out.sunHours48h = sun
  return out
}

export function readAgronomyClientContext(): {
  text: AgronomyText | null
  signedIn: boolean
  queryOverrides: Partial<Omit<AgronomyInputs, 'includeBriefing'>>
} {
  const lang = typeof document !== 'undefined' ? document.documentElement.lang : 'en'
  const root = typeof document !== 'undefined'
    ? document.querySelector<HTMLElement>('[data-agronomy-lab="1"]')
    : null
  const search = typeof location !== 'undefined' ? location.search : ''
  return {
    text: readAgronomyText(root, lang),
    signedIn: root?.dataset.signedIn === '1',
    queryOverrides: search ? parseAgronomyShareQuery(search) : {},
  }
}

/** The card strings the page renders into its root, in its language. */
function readAgronomyText(root: HTMLElement | null, lang: string): AgronomyText | null {
  try {
    const cards = JSON.parse(root?.dataset.cardText ?? '') as AgronomyCardText
    const labels = JSON.parse(root?.dataset.cardLabels ?? '') as AgronomyLabelText
    return cards && labels ? { locale: normalizeAgronomyLocale(lang), cards, labels } : null
  }
  catch {
    return null
  }
}

export function syncAgronomyUrl(inputs: Omit<AgronomyInputs, 'includeBriefing'>): void {
  if (typeof history === 'undefined' || typeof location === 'undefined')
    return
  history.replaceState(null, '', `${location.pathname}${buildAgronomyShareQuery(inputs)}`)
}

export function downloadAgronomyJson(payload: Record<string, unknown> | null): void {
  if (!payload || typeof Blob === 'undefined' || typeof URL === 'undefined' || typeof document === 'undefined')
    return
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
  const href = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = href
  link.download = 'openfarming-agronomy-assessment.json'
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(href), 1000)
}

export async function copyAgronomyShareUrl(inputs: Omit<AgronomyInputs, 'includeBriefing'>): Promise<boolean> {
  if (typeof location === 'undefined' || typeof navigator === 'undefined')
    return false
  const url = `${location.origin}${location.pathname}${buildAgronomyShareQuery(inputs)}`
  try {
    await navigator.clipboard?.writeText(url)
    return true
  }
  catch {
    return false
  }
}
