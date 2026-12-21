/**
 * Client logic for `/playground/agronomy`: it calls the public agronomy and
 * fleet models and turns their answers into cards. Every word on a card comes
 * from the page's translations (`agronomyCards`, `agronomyLabels`), and each
 * sentence is built from the model's structured fields and the inputs the lab
 * sent, so the cards read the same in English, German and Dutch. The models'
 * own English prose stays in the raw JSON export.
 */
import type { Translations } from '../../app/Support/translations'

export type AgronomyLocale = 'en' | 'de' | 'nl'

export interface AgronomyInputs {
  airTemp: number
  humidity: number
  beeClass: 'B1' | 'B2' | 'B4'
  flowering: boolean
  localHour: number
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
}

export interface AgronomyPreset {
  id: 'spring' | 'heatwave' | 'wet_clay' | 'frost'
  inputs: Omit<AgronomyInputs, 'includeBriefing'>
}

export const AGRONOMY_PRESETS: readonly AgronomyPreset[] = [
  {
    id: 'spring',
    inputs: { airTemp: 18, humidity: 58, beeClass: 'B2', flowering: true, localHour: 14, axleLoadT: 9, rain72hMm: 28, dockSoc: 68, sunHours48h: 5 },
  },
  {
    id: 'heatwave',
    inputs: { airTemp: 31, humidity: 64, beeClass: 'B4', flowering: false, localHour: 15, axleLoadT: 7, rain72hMm: 4, dockSoc: 88, sunHours48h: 22 },
  },
  {
    id: 'wet_clay',
    inputs: { airTemp: 13, humidity: 86, beeClass: 'B1', flowering: true, localHour: 10, axleLoadT: 13, rain72hMm: 52, dockSoc: 44, sunHours48h: 3 },
  },
  {
    id: 'frost',
    inputs: { airTemp: 1, humidity: 82, beeClass: 'B4', flowering: true, localHour: 5, axleLoadT: 6, rain72hMm: 8, dockSoc: 76, sunHours48h: 12 },
  },
]

interface PostResult {
  ok: boolean
  data: Record<string, any> | null
  message?: string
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

/** The local hour the bee rules take as sunset; the lab sends it so the card can name it. */
const LAB_SUNSET_HOUR = 21

/** What the lab sends to the inversion, silo and road models, so their cards can quote it. */
function inversionInputs(inputs: AgronomyInputs) {
  return {
    parcelName: 'Schlag-West-2',
    tempAt2mC: inputs.airTemp,
    tempAt10mC: inputs.localHour <= 7 || inputs.localHour >= 20 ? inputs.airTemp + 1.1 : inputs.airTemp - 0.6,
    windSpeedMs: inputs.localHour <= 7 ? 0.6 : 2.8,
    relativeHumidityPct: inputs.humidity,
    dropletSpectrum: 'coarse',
  }
}

function siloInputs(inputs: AgronomyInputs) {
  return {
    siloId: 'SILO-WHEAT-02',
    grainMoisturePct: 14.5,
    grainTempC: Math.max(8, inputs.airTemp - 2),
    headspaceCo2Ppm: 580,
    ambientTempC: inputs.airTemp,
    ambientRelativeHumidityPct: inputs.humidity,
  }
}

function roadInputs(inputs: AgronomyInputs) {
  return {
    combinationLabel: 'Fendt-724 + Tandem-Tipper',
    grossWeightTonnes: Math.round(inputs.axleLoadT * 3.6),
    heaviestSingleAxleTonnes: inputs.axleLoadT,
    axleIsDriven: true,
    widthMeters: 2.95,
    heightMeters: 3.9,
    lengthMeters: 17.5,
    maxDesignSpeedKmh: 40,
    hasSection70ExemptionPermit: false,
    warningBoardsAndBeaconActive: true,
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
      return { ok: false, data: json, message: String(json?.message ?? json?.detail ?? `HTTP ${res.status}`) }
    const unwrapped = json && typeof json === 'object' && 'data' in json && json.data && typeof json.data === 'object'
      ? json.data as Record<string, any>
      : json
    return { ok: true, data: unwrapped }
  }
  catch (err) {
    if (err && typeof err === 'object' && 'name' in err && (err as { name?: string }).name === 'AbortError')
      throw err
    return { ok: false, data: null, message: 'Network error' }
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
  const inversionSent = inversionInputs(inputs)
  const siloSent = siloInputs(inputs)
  const roadSent = roadInputs(inputs)
  const copperSent = {
    parcelName: 'Schlag-West-2',
    crop: 'potato',
    scheme: 'eu_organic',
    priorSixYearsAppliedKgCuHa: 15.5,
    currentYearAppliedKgCuHa: 1.5,
    plannedNextPassKgCuHa: 0.8,
    topsoilCopperMgPerKg: 28,
  }

  const [wRes, aRes, dRes, disRes, gmRes, gapRes, wbRes, soilRes, specRes, thiRes, briefRes, compRes, floodRes, pvRes, hedgeRes, invRes, cuRes, siloRes, roadRes] = await Promise.all([
    postJson('/api/agronomy/weather-window', {
      airTempC: inputs.airTemp,
      relativeHumidityPercent: inputs.humidity,
      beeClass: inputs.beeClass,
      cropFloweringOrHoneydew: inputs.flowering,
      localHour24: inputs.localHour,
      sunsetHourLocal24: LAB_SUNSET_HOUR,
    }, signal),
    postJson('/api/agronomy/assess', {
      compaction: {
        rainfallLast72hMm: inputs.rain72hMm,
        topsoilMoisturePercent: 34,
        clayPercent: 28,
        machineryAxleLoadTonnes: inputs.axleLoadT,
      },
      frost: {
        airTempAt1_5mC: inputs.airTemp <= 4 ? inputs.airTemp : 0.4,
        inversionTempAt15mC: inputs.airTemp <= 4 ? inputs.airTemp + 3.0 : 3.2,
        dewPointC: -1.0,
        windSpeedMs: 0.7,
        cloudCoverOctas: 1,
      },
    }, signal),
    postJson('/api/fleet/dock-energy', {
      currentSocPercent: inputs.dockSoc,
      expectedSunHoursNext48h: inputs.sunHours48h,
      ambientTempC: inputs.airTemp,
    }, signal),
    postJson('/api/agronomy/disease-risk', {
      crop: 'winter_wheat',
      bbchStage: inputs.flowering ? 65 : 37,
      avgTempC: inputs.airTemp,
      relativeHumidityPercent: inputs.humidity,
      rainfall48hMm: Math.round(inputs.rain72hMm * 0.65),
      leafWetnessHours48h: inputs.humidity >= 75 ? 18 : 6,
    }, signal),
    postJson('/api/agronomy/gross-margin', { crop: 'Winter wheat', hectares: 120 }, signal),
    postJson('/api/agronomy/gap-subsidy', {
      arableHectares: 120,
      nonProductiveStripHectares: 4,
      diverseCropRotationEligible: true,
      chemicalFreeArableHectares: 25,
    }, signal),
    postJson('/api/agronomy/water-balance', {
      crop: 'potato',
      bbchStage: 55,
      tMinC: Math.max(2, inputs.airTemp - 6),
      tMaxC: inputs.airTemp + 5,
      effectiveRainfallMm7d: inputs.rain72hMm,
    }, signal),
    postJson('/api/agronomy/soil-lab', { soilTexture: 'loam', ph: 6.0, p2o5MgPer100g: 14, k2oMgPer100g: 16, mgMgPer100g: 8 }, signal),
    postJson('/api/agronomy/spectral', { fieldName: 'North Wheat', red: 0.06, redEdge: 0.21, nir: 0.44, previousNdvi: 0.78 }, signal),
    postJson('/api/herding/thermal-welfare', { species: 'dairy_cattle', ambientTempC: inputs.airTemp, relativeHumidityPct: inputs.humidity, solarLoad: 'partly_cloudy' }, signal),
    shouldFetchBriefing
      ? postJson('/api/agronomy/briefing', { ambientTempC: inputs.airTemp, relativeHumidityPct: inputs.humidity }, signal)
      : Promise.resolve<PostResult>({ ok: false, data: null, message: 'Sign in required' }),
    postJson('/api/agronomy/soil-compaction', {
      wheelLoadKn: Math.round(inputs.axleLoadT * 4.9),
      tirePressureBar: 1.6,
      tireWidthMm: 650,
      soilTexture: 'loam',
      soilMoisturePctFieldCapacity: Math.min(100, 58 + inputs.rain72hMm),
    }, signal),
    postJson('/api/agronomy/flood-hydrology', {
      catchmentHectares: 95,
      forecastRainfallMm24h: Math.round(inputs.rain72hMm * 0.8),
      soilGroup: 'C',
      antecedentMoisture: inputs.rain72hMm >= 35 ? 'AMC_III_WET' : 'AMC_II_NORMAL',
      riverGaugeCm: 410,
      leveeCrestCm: 500,
      riverRiseCmPerHour: 4,
      livestockPresentInFloodplain: true,
    }, signal),
    postJson('/api/fleet/microgrid-agripv', {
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
    }, signal),
    postJson('/api/agronomy/grain-hedging', {
      commodity: 'milling_wheat',
      expectedHarvestTonnes: 600,
      alreadyForwardSoldTonnes: 180,
      proposedNewSaleTonnes: 120,
      matifFuturesEurPerTonne: 242,
      regionalBasisEurPerTonne: -12,
      breakEvenCostEurPerTonne: 198,
      isPreHarvest: true,
    }, signal),
    postJson('/api/agronomy/thermal-inversion', inversionSent, signal),
    postJson('/api/agronomy/copper-cap', copperSent, signal),
    postJson('/api/agronomy/silo-co2', siloSent, signal),
    postJson('/api/fleet/road-transport', roadSent, signal),
  ])

  const models = [wRes, aRes, dRes, disRes, gmRes, gapRes, wbRes, soilRes, specRes, thiRes, compRes, floodRes, pvRes, hedgeRes, invRes, cuRes, siloRes, roadRes]
  const failedCount = models.filter(r => !r.ok).length
  const error = failedCount > 0
    ? fill(copy.partialError, { count: num(failedCount, 0), total: num(models.length, 0) })
    : ''
  const unavailable = (detail = copy.modelError): Pick<AgronomyCard, 'value' | 'detail' | 'tone'> => ({ value: copy.unavailable, detail, tone: 'neutral' })

  // Delta-T and the bee rules come from one model.
  const deltaT = wRes.data?.deltaT
  const deltaTCard = (): Pick<AgronomyCard, 'value' | 'detail' | 'tone'> => {
    if (!wRes.ok || !deltaT)
      return unavailable()
    const value = num(deltaT.deltaTC)
    const band = String(deltaT.band ?? '')
    const detail = !Number.isFinite(Number(deltaT.deltaTC)) || deltaT.deltaTC === null
      ? copy.deltaTInvalid
      : fill(band === 'optimal' ? copy.deltaTOptimal : band === 'marginal_evaporation' ? copy.deltaTMarginal : band === 'prohibited_evaporation' ? copy.deltaTEvaporation : copy.deltaTInversion, { value })
    return { value: fill(copy.deltaTValue, { value, band: label('deltaT', band) }), detail, tone: band === 'optimal' ? 'ok' : 'warn' }
  }

  const bee = wRes.data?.beeProtection
  const beeCard = (): Pick<AgronomyCard, 'value' | 'detail' | 'tone'> => {
    if (!wRes.ok || !bee)
      return unavailable()
    const beeClass = String(bee.beeClass ?? inputs.beeClass)
    const hour = num(inputs.localHour, 0)
    if (bee.allowed)
      return { value: copy.permitted, detail: fill(copy.beeAllowed, { class: beeClass, hour }), tone: 'ok' }
    const detail = beeClass === 'B1' && inputs.flowering
      ? fill(copy.beeB1Forage, { class: beeClass })
      : beeClass === 'B2' && inputs.flowering
        ? fill(copy.beeB2Window, { class: beeClass, sunset: num(LAB_SUNSET_HOUR, 0), hour })
        : copy.beeBlocked
    return { value: copy.blocked, detail, tone: 'warn' }
  }

  const traf = aRes.data?.compaction
  const trafCard = (): Pick<AgronomyCard, 'value' | 'detail' | 'tone'> => {
    if (!aRes.ok || !traf)
      return unavailable()
    const values = { score: num(traf.trafficabilityScore, 0), axle: num(inputs.axleLoadT) }
    return {
      value: `${values.score} / 100`,
      detail: fill(traf.heavyTractorSafe ? copy.trafSafe : copy.trafRisk, values),
      tone: traf.heavyTractorSafe ? 'ok' : 'warn',
    }
  }

  const dock = dRes.data
  const dockCard = (): Pick<AgronomyCard, 'value' | 'detail' | 'tone'> => {
    if (!dRes.ok || !dock)
      return unavailable()
    const status = String(dock.status ?? '')
    const values = { dark: num(dock.autonomyHoursRemaining), solar: num(dock.solarAssistedEnduranceHours) }
    return {
      value: fill(copy.dockValue, { soc: num(dock.projected48hSocPercent, 0), status: label('dock', status) }),
      detail: fill(status === 'healthy' ? copy.dockHealthy : status === 'conserve_scouting' ? copy.dockConserve : copy.dockCritical, values),
      tone: status === 'healthy' ? 'ok' : 'warn',
    }
  }

  const disease = disRes.data
  const diseaseCard = (): Pick<AgronomyCard, 'value' | 'detail' | 'tone'> => {
    if (!disRes.ok || !disease)
      return unavailable()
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
  const thiCard = (): Pick<AgronomyCard, 'value' | 'detail' | 'tone'> => {
    if (!thiRes.ok || !thi)
      return unavailable()
    const band = String(thi.band ?? '')
    const window = THI_WINDOWS[band]
    return {
      value: fill(copy.thiValue, { thi: num(thi.thi), band: label('thi', band) }),
      detail: window ? copy[window] : copy.modelError,
      tone: band === 'comfortable' ? 'ok' : 'warn',
    }
  }

  const water = wbRes.data
  const waterCard = (): Pick<AgronomyCard, 'value' | 'detail' | 'tone'> => {
    if (!wbRes.ok || !water)
      return unavailable()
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
  const soilCard = (): Pick<AgronomyCard, 'value' | 'detail' | 'tone'> => soilRes.ok && soil
    ? {
        value: `P ${soil.classes?.p2o5 ?? '-'} / K ${soil.classes?.k2o ?? '-'} / Mg ${soil.classes?.mg ?? '-'}`,
        detail: fill(copy.soilLabDetail, { kg: num(soil.caoLimeKgHa, 0) }),
        tone: 'neutral',
      }
    : unavailable()

  const zone = specRes.data?.zones?.[0]
  const spectralCard = (): Pick<AgronomyCard, 'value' | 'detail' | 'tone'> => specRes.ok && zone
    ? {
        value: `${num(zone.ndvi, 2)} / ${num(zone.ndre, 3)}`,
        detail: fill(copy.spectralDetail, { priority: label('spectral', zone.scoutingPriority) }),
        tone: zone.scoutingPriority === 'healthy' ? 'ok' : 'warn',
      }
    : unavailable()

  const margin = gmRes.data
  const marginCard = (): Pick<AgronomyCard, 'value' | 'detail' | 'tone'> => gmRes.ok && margin
    ? {
        value: `+${eur(margin.marginGainEurHa)}/ha`,
        detail: fill(copy.grossMarginDetail, { total: `+${eur(margin.totalHoldingGainEur)}`, cap: gapRes.ok ? eur(gapRes.data?.totalEstimatedAnnualEur) : '-' }),
        tone: 'ok',
      }
    : unavailable()

  const compaction = compRes.data
  const compactionCard = (): Pick<AgronomyCard, 'value' | 'detail' | 'tone'> => {
    if (!compRes.ok || !compaction)
      return unavailable()
    const status = String(compaction.status ?? '')
    const bar = num(compaction.recommendedMaxTirePressureBar, 2)
    return {
      value: fill(copy.compactionValue, { status: label('compaction', status), sf: num(compaction.safetyFactor, 2) }),
      detail: fill(status === 'safe' ? copy.compactionSafe : status === 'reduce_tire_pressure' ? copy.compactionReduce : copy.compactionBlock, { bar }),
      tone: status === 'safe' ? 'ok' : 'warn',
    }
  }

  const flood = floodRes.data
  const floodCard = (): Pick<AgronomyCard, 'value' | 'detail' | 'tone'> => floodRes.ok && flood
    ? {
        value: fill(copy.floodValue, { level: label('flood', flood.alertLevel), runoff: num(flood.runoffDepthMm) }),
        detail: fill(flood.evacuateLivestock ? copy.floodEvacuate : copy.floodClear, { volume: num(flood.runoffVolumeM3, 0) }),
        tone: flood.alertLevel === 'normal' ? 'ok' : 'warn',
      }
    : unavailable()

  const pv = pvRes.data
  const pvCard = (): Pick<AgronomyCard, 'value' | 'detail' | 'tone'> => pvRes.ok && pv
    ? {
        value: fill(copy.pvValue, { action: label('pv', pv.dispatchAction), pct: num(pv.selfConsumptionPct) }),
        detail: pv.dinSpec91434Compliant
          ? fill(copy.pvCompliant, { kw: num(pv.batterySetPointKw) })
          : fill(copy.pvBreach, { loss: num(pv.landLossPct), max: num(pv.maxAllowedLandLossPct), kw: num(pv.batterySetPointKw) }),
        tone: pv.dinSpec91434Compliant ? 'ok' : 'warn',
      }
    : unavailable()

  const hedge = hedgeRes.data
  const hedgeCard = (): Pick<AgronomyCard, 'value' | 'detail' | 'tone'> => {
    if (!hedgeRes.ok || !hedge)
      return unavailable()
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

  // The first reason the inversion model gives, in the order it checks them.
  const inversion = invRes.data
  const inversionCard = (): Pick<AgronomyCard, 'value' | 'detail' | 'tone'> => {
    if (!invRes.ok || !inversion)
      return unavailable()
    const gradientC = Number(inversion.verticalGradientC)
    const deltaTC = Number(inversion.deltaTC)
    const windMs = inversionSent.windSpeedMs
    const values = { gradient: num(gradientC, 2), deltaT: num(deltaTC, 2), wind: num(windMs) }
    const deadCalm = windMs < 0.8 && gradientC >= 0
    const detail = inversion.inversionDetected
      ? fill(deadCalm ? copy.invDeadCalm : copy.invSurface, values)
      : deltaTC > 10
        ? fill(copy.invDeltaHigh, values)
        : deltaTC > 8
          ? fill(copy.invDeltaElevated, values)
          : deltaTC < 2
            ? fill(copy.invDeltaLow, values)
            : windMs > 5
              ? fill(copy.invWind, values)
              : fill(copy.invStable, values)
    return {
      value: inversion.sprayAllowed ? copy.permitted : copy.blocked,
      detail,
      tone: inversion.riskLevel === 'safe' ? 'ok' : 'warn',
    }
  }

  const copper = cuRes.data
  const copperCard = (): Pick<AgronomyCard, 'value' | 'detail' | 'tone'> => {
    if (!cuRes.ok || !copper)
      return unavailable()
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
  const siloCard = (): Pick<AgronomyCard, 'value' | 'detail' | 'tone'> => {
    if (!siloRes.ok || !silo)
      return unavailable()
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
  const roadCard = (): Pick<AgronomyCard, 'value' | 'detail' | 'tone'> => {
    if (!roadRes.ok || !road)
      return unavailable()
    const sent = roadSent
    const axleLimit = sent.axleIsDriven ? 11.5 : 10
    const values = {
      weight: num(sent.grossWeightTonnes),
      axle: num(sent.heaviestSingleAxleTonnes),
      limit: num(axleLimit),
      height: num(sent.heightMeters, 2),
      width: num(sent.widthMeters, 2),
      length: num(sent.lengthMeters),
    }
    const needsPermit = sent.widthMeters > 3 || sent.lengthMeters > 18 || sent.grossWeightTonnes > 40
    const detail = road.roadLegal
      ? fill(copy.roadCleared, values)
      : sent.grossWeightTonnes > 40 && !sent.hasSection70ExemptionPermit
        ? fill(copy.roadGross40, values)
        : sent.grossWeightTonnes > 44
          ? fill(copy.roadGross44, values)
          : sent.heaviestSingleAxleTonnes > axleLimit
            ? fill(copy.roadAxle, values)
            : sent.heightMeters > 4
              ? fill(copy.roadHeight, values)
              : needsPermit && !sent.hasSection70ExemptionPermit
                ? fill(copy.roadPermit, values)
                : copy.blocked
    return { value: road.roadLegal ? copy.permitted : copy.blocked, detail, tone: road.roadLegal ? 'ok' : 'warn' }
  }

  const cards: AgronomyCard[] = [
    { label: copy.deltaT, ...deltaTCard() },
    { label: fill(copy.beeLabel, { class: inputs.beeClass }), ...beeCard() },
    { label: copy.soilTraf, ...trafCard() },
    { label: copy.dockSoc, ...dockCard() },
    { label: copy.disease, ...diseaseCard() },
    { label: copy.thi, ...thiCard() },
    { label: copy.water, ...waterCard() },
    { label: copy.soilLab, ...soilCard() },
    { label: copy.spectral, ...spectralCard() },
    { label: copy.grossMargin, ...marginCard() },
    {
      label: copy.briefing,
      value: briefRes.ok ? copy.briefingLive : copy.briefingSignIn,
      detail: briefRes.ok ? String(briefRes.data?.summary ?? '-') : copy.briefingSignInDetail,
      tone: 'neutral',
    },
    { label: copy.compaction, ...compactionCard() },
    { label: copy.flood, ...floodCard() },
    { label: copy.agriPv, ...pvCard() },
    { label: copy.matif, ...hedgeCard() },
    { label: copy.inversion, ...inversionCard() },
    { label: copy.copperCap, ...copperCard() },
    { label: copy.siloCo2, ...siloCard() },
    { label: copy.roadStvzo, ...roadCard() },
  ]
  return {
    cards,
    error,
    raw: {
      locale,
      inputs,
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
    hour: String(inputs.localHour),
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
