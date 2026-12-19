/**
 * Externalized client logic for `/playground/agronomy`, keeping the SSR HTML
 * lean, sharing the compiled bundle across requests, and localizing all 15
 * deterministic agronomy and fleet cards in EN, DE, and NL.
 */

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

const ENUM_LABELS: Record<AgronomyLocale, Record<string, string>> = {
  en: {
    optimal: 'Optimal',
    ideal: 'Optimal',
    marginal: 'Marginal',
    avoid: 'Avoid',
    inversion: 'Inversion risk',
    evaporation: 'Evaporation risk',
    healthy: 'Healthy',
    low: 'Low',
    moderate: 'Moderate',
    elevated: 'Elevated',
    high: 'High',
    high_scout_now: 'Scout now',
    critical: 'Critical',
    comfortable: 'Comfortable',
    comfort: 'Comfortable',
    mild_stress: 'Mild stress',
    moderate_stress: 'Moderate stress',
    heat_alert: 'Heat alert',
    heat_danger: 'Heat danger',
    emergency: 'Emergency',
    cold_stress: 'Cold stress',
    safe: 'Safe',
    caution: 'Caution',
    block_heavy_machinery: 'Defer heavy axle',
    normal: 'Normal',
    watch: 'Watch',
    warning: 'Warning',
    evacuate: 'Evacuate',
    charge_battery_and_precool: 'Charge & pre-cool',
    discharge_peak_shave: 'Peak-shave discharge',
    export_surplus: 'Export surplus',
    curtail_pv: 'Curtail negative price',
    hold_battery: 'Hold reserve',
    lock_profitable_tranche: 'Lock profitable tranche',
    wait_for_rally: 'Wait for rally',
    hold_below_breakeven: 'Hold (below break-even)',
    over_hedged_washout_risk: 'Washout risk',
    degraded: 'Degraded',
    throttle: 'Throttle flights',
  },
  de: {
    optimal: 'Optimal',
    ideal: 'Optimal',
    marginal: 'Grenzwertig',
    avoid: 'Meiden',
    inversion: 'Inversionsrisiko',
    evaporation: 'Verdunstungsrisiko',
    healthy: 'Stabil',
    low: 'Niedrig',
    moderate: 'Mittel',
    elevated: 'Erhöht',
    high: 'Hoch',
    high_scout_now: 'Sofort prüfen',
    critical: 'Kritisch',
    comfortable: 'Komfortzone',
    comfort: 'Komfortzone',
    mild_stress: 'Leichter Stress',
    moderate_stress: 'Mäßiger Stress',
    heat_alert: 'Hitzewarnung',
    heat_danger: 'Hitzegefahr',
    emergency: 'Notfall',
    cold_stress: 'Kältestress',
    safe: 'Freigegeben',
    caution: 'Vorsicht',
    block_heavy_machinery: 'Schwere Achsen sperren',
    normal: 'Normal',
    watch: 'Beobachten',
    warning: 'Warnung',
    evacuate: 'Evakuieren',
    charge_battery_and_precool: 'Laden & vorkühlen',
    discharge_peak_shave: 'Lastspitze kappen',
    export_surplus: 'Überschuss einspeisen',
    curtail_pv: 'Bei Negativpreis drosseln',
    hold_battery: 'Reserve halten',
    lock_profitable_tranche: 'Gewinn-Tranche sichern',
    wait_for_rally: 'Auf Rally warten',
    hold_below_breakeven: 'Halten (unter Kostendeckung)',
    over_hedged_washout_risk: 'Überabsicherungs-Risiko',
    degraded: 'Reduziert',
    throttle: 'Flüge drosseln',
  },
  nl: {
    optimal: 'Optimaal',
    ideal: 'Optimaal',
    marginal: 'Randgeval',
    avoid: 'Vermijden',
    inversion: 'Inversierisico',
    evaporation: 'Verdampingsrisico',
    healthy: 'Gezond',
    low: 'Laag',
    moderate: 'Matig',
    elevated: 'Verhoogd',
    high: 'Hoog',
    high_scout_now: 'Direct inspecteren',
    critical: 'Kritiek',
    comfortable: 'Comfortabel',
    comfort: 'Comfortabel',
    mild_stress: 'Lichte stress',
    moderate_stress: 'Matige stress',
    heat_alert: 'Hittewaarschuwing',
    heat_danger: 'Hittegevaar',
    emergency: 'Noodgeval',
    cold_stress: 'Koudestress',
    safe: 'Veilig',
    caution: 'Voorzichtig',
    block_heavy_machinery: 'Zware assen uitstellen',
    normal: 'Normaal',
    watch: 'Waakzaam',
    warning: 'Waarschuwing',
    evacuate: 'Evacueren',
    charge_battery_and_precool: 'Laden & voorkoelen',
    discharge_peak_shave: 'Piekafvlakking',
    export_surplus: 'Overschot terugleveren',
    curtail_pv: 'Begrenzen bij negatieve prijs',
    hold_battery: 'Reserve aanhouden',
    lock_profitable_tranche: 'Winstgevende tranche vastzetten',
    wait_for_rally: 'Wachten op stijging',
    hold_below_breakeven: 'Aanhouden (onder kostprijs)',
    over_hedged_washout_risk: 'Over-hedge risico',
    degraded: 'Beperkt',
    throttle: 'Vluchten beperken',
  },
}

export function humanizeAgronomyToken(token: unknown, locale: AgronomyLocale): string {
  const raw = String(token ?? '').trim()
  if (!raw || raw === '-')
    return '-'
  const mapped = ENUM_LABELS[locale][raw.toLowerCase()]
  if (mapped)
    return mapped
  return raw.replace(/_/g, ' ').replace(/\b\w/g, ch => ch.toUpperCase())
}

interface CardCopy {
  unavailable: string
  permitted: string
  blocked: string
  partialErrorPrefix: string
  partialErrorSuffix: string
  deltaT: string
  soilTraf: string
  dockSoc: string
  dockDetail: string
  disease: string
  diseaseDetailPrefix: string
  thi: string
  water: string
  soilLab: string
  soilLimePrefix: string
  spectral: string
  spectralDetailPrefix: string
  grossMargin: string
  holdingGainSuffix: string
  capSuffix: string
  briefing: string
  briefingLive: string
  briefingSignIn: string
  briefingSignInDetail: string
  compaction: string
  compactionPressurePrefix: string
  flood: string
  floodRunoffPrefix: string
  floodEvacPrefix: string
  required: string
  clear: string
  agriPv: string
  selfLabel: string
  compliant: string
  breach: string
  batterySetpoint: string
  matif: string
  inversion: string
  copperCap: string
  siloCo2: string
  roadStvzo: string
}

const COPY: Record<AgronomyLocale, CardCopy> = {
  en: {
    unavailable: 'Unavailable',
    permitted: 'Permitted',
    blocked: 'Blocked',
    partialErrorPrefix: 'Some agronomy models returned an error (',
    partialErrorSuffix: '). Showing available results.',
    deltaT: 'Delta-T spray drift',
    soilTraf: 'Soil trafficability',
    dockSoc: 'Solar dock 48h SoC',
    dockDetail: 'Projected battery reserve across the next two days of flight windows.',
    disease: 'Disease pressure',
    diseaseDetailPrefix: 'Primary pathogen model:',
    thi: 'Livestock THI welfare',
    water: 'FAO-56 water balance',
    soilLab: 'VDLUFA soil lab',
    soilLimePrefix: 'Recommended maintenance lime:',
    spectral: 'Spectral pass (NDVI / NDRE)',
    spectralDetailPrefix: 'Scouting priority:',
    grossMargin: 'Gross margin (120 ha)',
    holdingGainSuffix: 'holding gain plus',
    capSuffix: '/yr CAP eco-schemes.',
    briefing: 'Morning field briefing',
    briefingLive: 'Live synthesis',
    briefingSignIn: 'Sign in for holding briefing',
    briefingSignInDetail: 'Sign in to combine your private PHI/REI spray lockouts with live weather and THI checks.',
    compaction: 'Subsoil 35 cm compaction',
    compactionPressurePrefix: 'Max CTIS tire pressure',
    flood: 'SCS-CN flood hydrology',
    floodRunoffPrefix: 'Catchment runoff',
    floodEvacPrefix: 'floodplain livestock evacuation:',
    required: 'Required',
    clear: 'Clear',
    agriPv: 'Agri-PV & EEG §51 dispatch',
    selfLabel: 'self',
    compliant: 'compliant',
    breach: 'breach',
    batterySetpoint: 'battery setpoint',
    matif: 'MATIF forward hedge',
    inversion: 'Thermal inversion & Delta-T',
    copperCap: 'EU Copper 7-yr cap (2018/1981)',
    siloCo2: 'Grain silo CO2 & dew-point',
    roadStvzo: 'StVZO §32/§34 road transport',
  },
  de: {
    unavailable: 'Nicht verfügbar',
    permitted: 'Freigegeben',
    blocked: 'Gesperrt',
    partialErrorPrefix: 'Einige Agronomie-Modelle meldeten einen Fehler (',
    partialErrorSuffix: '). Verfügbare Ergebnisse werden angezeigt.',
    deltaT: 'Delta-T Spritzabdrift',
    soilTraf: 'Bodenbefahrbarkeit',
    dockSoc: 'Solar-Dock 48h Ladezustand',
    dockDetail: 'Prognostizierte Batteriereserve für die Flugfenster der nächsten zwei Tage.',
    disease: 'Krankheitsdruck',
    diseaseDetailPrefix: 'Leit-Erregermodell:',
    thi: 'Tierwohl THI-Wärmestress',
    water: 'FAO-56 Wasserbilanz',
    soilLab: 'VDLUFA Bodenlabor',
    soilLimePrefix: 'Empfohlene Erhaltungskalkung:',
    spectral: 'Spektralflug (NDVI / NDRE)',
    spectralDetailPrefix: 'Kontrollpriorität:',
    grossMargin: 'Deckungsbeitrag (120 ha)',
    holdingGainSuffix: 'Betriebsplus zuzüglich',
    capSuffix: '/Jahr GAP-Öko-Regelungen.',
    briefing: 'Morgen-Feldbriefing',
    briefingLive: 'Live-Synthese',
    briefingSignIn: 'Für Betriebsbriefing anmelden',
    briefingSignInDetail: 'Melden Sie sich an, um private Wartezeiten (PHI/REI) mit Live-Wetter und THI zu verbinden.',
    compaction: 'Unterboden-Verdichtung (35 cm)',
    compactionPressurePrefix: 'Max. CTIS-Reifendruck',
    flood: 'SCS-CN Hochwasser-Hydrologie',
    floodRunoffPrefix: 'Gebietsabfluss',
    floodEvacPrefix: 'Auen-Vieh-Evakuierung:',
    required: 'Erforderlich',
    clear: 'Entwarnung',
    agriPv: 'Agri-PV & EEG §51 Steuerung',
    selfLabel: 'Eigenverbrauch',
    compliant: 'konform',
    breach: 'Verstoß',
    batterySetpoint: 'Batterie-Sollwert',
    matif: 'MATIF-Terminabsicherung',
    inversion: 'Temperaturinversion & Delta-T',
    copperCap: 'EU-Kupfer 7-Jahres-Limit',
    siloCo2: 'Getreidesilo CO2 & Taupunkt',
    roadStvzo: 'StVZO §32/§34 Straßentransport',
  },
  nl: {
    unavailable: 'Niet beschikbaar',
    permitted: 'Toegestaan',
    blocked: 'Geblokkeerd',
    partialErrorPrefix: 'Enkele agronomiemodellen gaven een fout (',
    partialErrorSuffix: '). Beschikbare resultaten worden getoond.',
    deltaT: 'Delta-T spuitdrift',
    soilTraf: 'Bodem-berijdbaarheid',
    dockSoc: 'Zonne-dock 48u laadstatus',
    dockDetail: 'Verwachte accureserve voor de vluchtvensters van de komende twee dagen.',
    disease: 'Ziektedruk',
    diseaseDetailPrefix: 'Primair ziektemodel:',
    thi: 'Dierwelzijn THI-hittestress',
    water: 'FAO-56 waterbalans',
    soilLab: 'VDLUFA bodemlab',
    soilLimePrefix: 'Aanbevolen onderhoudsbekalking:',
    spectral: 'Spectraalvlucht (NDVI / NDRE)',
    spectralDetailPrefix: 'Inspectieprioriteit:',
    grossMargin: 'Brutomarge (120 ha)',
    holdingGainSuffix: 'bedrijfswinst plus',
    capSuffix: '/jr GLB-ecoregelingen.',
    briefing: 'Ochtend-veldbriefing',
    briefingLive: 'Live synthese',
    briefingSignIn: 'Log in voor bedrijfsbriefing',
    briefingSignInDetail: 'Log in om uw private spuitwachttijden (PHI/REI) met live weer en THI te combineren.',
    compaction: 'Ondergrondverdichting (35 cm)',
    compactionPressurePrefix: 'Max. CTIS-bandenspanning',
    flood: 'SCS-CN overstromingshydrologie',
    floodRunoffPrefix: 'Afvoervolume',
    floodEvacPrefix: 'uiterwaard-vee-evacuatie:',
    required: 'Vereist',
    clear: 'Vrij',
    agriPv: 'Agri-PV & EEG §51 sturing',
    selfLabel: 'eigen verbruik',
    compliant: 'conform',
    breach: 'afwijking',
    batterySetpoint: 'accu-instelpunt',
    matif: 'MATIF-termijnhedge',
    inversion: 'Temperatuurinversie & Delta-T',
    copperCap: 'EU-koper 7-jaarsplafond',
    siloCo2: 'Graansilo CO2 & dauwpunt',
    roadStvzo: 'StVZO §32/§34 wegtransport',
  },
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
  rawLocale: AgronomyLocale | string = 'en',
  signal?: AbortSignal,
): Promise<{ cards: AgronomyCard[], error: string, raw: Record<string, unknown> }> {
  const locale = normalizeAgronomyLocale(rawLocale)
  const copy = COPY[locale]
  const shouldFetchBriefing = inputs.includeBriefing !== false

  const [wRes, aRes, dRes, disRes, gmRes, gapRes, wbRes, soilRes, specRes, thiRes, briefRes, compRes, floodRes, pvRes, hedgeRes, invRes, cuRes, siloRes, roadRes] = await Promise.all([
    postJson('/api/agronomy/weather-window', {
      airTempC: inputs.airTemp,
      relativeHumidityPercent: inputs.humidity,
      beeClass: inputs.beeClass,
      cropFloweringOrHoneydew: inputs.flowering,
      localHour24: inputs.localHour,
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
    postJson('/api/agronomy/thermal-inversion', {
      parcelName: 'Schlag-West-2',
      tempAt2mC: inputs.airTemp,
      tempAt10mC: inputs.localHour <= 7 || inputs.localHour >= 20 ? inputs.airTemp + 1.1 : inputs.airTemp - 0.6,
      windSpeedMs: inputs.localHour <= 7 ? 0.6 : 2.8,
      relativeHumidityPct: inputs.humidity,
      dropletSpectrum: 'coarse',
    }, signal),
    postJson('/api/agronomy/copper-cap', {
      parcelName: 'Schlag-West-2',
      crop: 'potato',
      scheme: 'eu_organic',
      priorSixYearsAppliedKgCuHa: 15.5,
      currentYearAppliedKgCuHa: 1.5,
      plannedNextPassKgCuHa: 0.8,
      topsoilCopperMgPerKg: 28,
    }, signal),
    postJson('/api/agronomy/silo-co2', {
      siloId: 'SILO-WHEAT-02',
      grainMoisturePct: 14.5,
      grainTempC: Math.max(8, inputs.airTemp - 2),
      headspaceCo2Ppm: 580,
      ambientTempC: inputs.airTemp,
      ambientRelativeHumidityPct: inputs.humidity,
    }, signal),
    postJson('/api/fleet/road-transport', {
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
    }, signal),
  ])

  const failedModels = [wRes, aRes, dRes, disRes, gmRes, gapRes, wbRes, soilRes, specRes, thiRes, compRes, floodRes, pvRes, hedgeRes, invRes, cuRes, siloRes, roadRes].filter(r => !r.ok)
  const error = failedModels.length > 0
    ? `${copy.partialErrorPrefix}${failedModels[0]?.message ?? 'unavailable'}${copy.partialErrorSuffix}`
    : ''

  const beeAllowed = wRes.ok && Boolean(wRes.data?.beeProtection?.allowed)
  const trafScore = aRes.ok ? Number(aRes.data?.compaction?.trafficabilityScore ?? 0) : null
  const dock48 = dRes.ok ? Number(dRes.data?.projected48hSocPercent ?? 0) : null

  const cards: AgronomyCard[] = [
    {
      label: copy.deltaT,
      value: wRes.ok ? `${wRes.data?.deltaT?.deltaTC ?? '-'} C (${humanizeAgronomyToken(wRes.data?.deltaT?.band, locale)})` : copy.unavailable,
      detail: wRes.ok ? String(wRes.data?.deltaT?.advisory ?? '') : String(wRes.message ?? 'Error'),
      tone: !wRes.ok ? 'neutral' : (wRes.data?.deltaT?.band === 'optimal' || wRes.data?.deltaT?.band === 'ideal') ? 'ok' : 'warn',
    },
    {
      label: `BienSchV (${inputs.beeClass})`,
      value: !wRes.ok ? copy.unavailable : beeAllowed ? copy.permitted : copy.blocked,
      detail: wRes.ok ? String(wRes.data?.beeProtection?.reason ?? '') : String(wRes.message ?? 'Error'),
      tone: !wRes.ok ? 'neutral' : beeAllowed ? 'ok' : 'warn',
    },
    {
      label: copy.soilTraf,
      value: trafScore !== null ? `${trafScore} / 100` : copy.unavailable,
      detail: aRes.ok ? String(aRes.data?.compaction?.advisory ?? '') : String(aRes.message ?? 'Error'),
      tone: trafScore === null ? 'neutral' : trafScore >= 60 ? 'ok' : 'warn',
    },
    {
      label: copy.dockSoc,
      value: dock48 !== null ? `${dock48}% (${humanizeAgronomyToken(dRes.data?.status, locale)})` : copy.unavailable,
      detail: dRes.ok ? copy.dockDetail : String(dRes.message ?? 'Error'),
      tone: dock48 === null ? 'neutral' : dock48 >= 40 ? 'ok' : 'warn',
    },
    {
      label: copy.disease,
      value: disRes.ok ? `${humanizeAgronomyToken(disRes.data?.overallRisk, locale)} (${disRes.data?.pathogens?.[0]?.score0To100 ?? '-'}/100)` : copy.unavailable,
      detail: disRes.ok ? `${copy.diseaseDetailPrefix} ${disRes.data?.pathogens?.[0]?.pathogen ?? 'winter wheat'}.` : String(disRes.message ?? 'Error'),
      tone: !disRes.ok ? 'neutral' : disRes.data?.overallRisk === 'low' ? 'ok' : 'warn',
    },
    {
      label: copy.thi,
      value: thiRes.ok ? `${thiRes.data?.thi ?? '-'} (${humanizeAgronomyToken(thiRes.data?.band, locale)})` : copy.unavailable,
      detail: thiRes.ok ? String(thiRes.data?.recommendedWindow ?? '') : String(thiRes.message ?? 'Error'),
      tone: !thiRes.ok ? 'neutral' : (thiRes.data?.band === 'comfortable' || thiRes.data?.band === 'comfort') ? 'ok' : 'warn',
    },
    {
      label: copy.water,
      value: wbRes.ok ? `ET0 ${wbRes.data?.et0MmPerDay ?? '-'} mm/d` : copy.unavailable,
      detail: wbRes.ok ? String(wbRes.data?.advisory ?? '') : String(wbRes.message ?? 'Error'),
      tone: 'neutral',
    },
    {
      label: copy.soilLab,
      value: soilRes.ok ? `P ${soilRes.data?.classes?.p2o5 ?? '-'} / K ${soilRes.data?.classes?.k2o ?? '-'} / Mg ${soilRes.data?.classes?.mg ?? '-'}` : copy.unavailable,
      detail: soilRes.ok ? `${copy.soilLimePrefix} ${soilRes.data?.caoLimeKgHa ?? 0} kg/ha CaO.` : String(soilRes.message ?? 'Error'),
      tone: 'neutral',
    },
    {
      label: copy.spectral,
      value: specRes.ok ? `${specRes.data?.zones?.[0]?.ndvi ?? '-'} / ${specRes.data?.zones?.[0]?.ndre ?? '-'}` : copy.unavailable,
      detail: specRes.ok ? `${copy.spectralDetailPrefix} ${humanizeAgronomyToken(specRes.data?.zones?.[0]?.scoutingPriority, locale)}.` : String(specRes.message ?? 'Error'),
      tone: 'neutral',
    },
    {
      label: copy.grossMargin,
      value: gmRes.ok ? `+EUR ${gmRes.data?.marginGainEurHa ?? '-'}/ha` : copy.unavailable,
      detail: gmRes.ok ? `+EUR ${gmRes.data?.totalHoldingGainEur ?? '-'} ${copy.holdingGainSuffix} EUR ${gapRes.data?.totalEstimatedAnnualEur ?? '-'}${copy.capSuffix}` : String(gmRes.message ?? 'Error'),
      tone: gmRes.ok ? 'ok' : 'neutral',
    },
    {
      label: copy.briefing,
      value: briefRes.ok ? copy.briefingLive : copy.briefingSignIn,
      detail: briefRes.ok ? String(briefRes.data?.summary ?? '-') : copy.briefingSignInDetail,
      tone: 'neutral',
    },
    {
      label: copy.compaction,
      value: compRes.ok ? `${humanizeAgronomyToken(compRes.data?.status, locale)} (SF ${compRes.data?.safetyFactor ?? '-'})` : copy.unavailable,
      detail: compRes.ok ? `${copy.compactionPressurePrefix} ${compRes.data?.recommendedMaxTirePressureBar ?? '-'} bar. ${compRes.data?.guidance ?? ''}` : String(compRes.message ?? 'Error'),
      tone: !compRes.ok ? 'neutral' : compRes.data?.status === 'safe' ? 'ok' : 'warn',
    },
    {
      label: copy.flood,
      value: floodRes.ok ? `${humanizeAgronomyToken(floodRes.data?.alertLevel, locale)} (${floodRes.data?.runoffDepthMm ?? 0} mm)` : copy.unavailable,
      detail: floodRes.ok ? `${copy.floodRunoffPrefix} ${floodRes.data?.runoffVolumeM3 ?? 0} m³; ${copy.floodEvacPrefix} ${floodRes.data?.evacuateLivestock ? copy.required : copy.clear}.` : String(floodRes.message ?? 'Error'),
      tone: !floodRes.ok ? 'neutral' : floodRes.data?.alertLevel === 'normal' ? 'ok' : 'warn',
    },
    {
      label: copy.agriPv,
      value: pvRes.ok ? `${humanizeAgronomyToken(pvRes.data?.dispatchAction, locale)} (${pvRes.data?.selfConsumptionPct ?? '-'}% ${copy.selfLabel})` : copy.unavailable,
      detail: pvRes.ok ? `DIN SPEC 91434 ${pvRes.data?.dinSpec91434Compliant ? copy.compliant : copy.breach} · ${copy.batterySetpoint} ${pvRes.data?.batterySetPointKw ?? 0} kW.` : String(pvRes.message ?? 'Error'),
      tone: !pvRes.ok ? 'neutral' : pvRes.data?.dinSpec91434Compliant ? 'ok' : 'warn',
    },
    {
      label: copy.matif,
      value: hedgeRes.ok ? `EUR ${hedgeRes.data?.effectiveFarmGateEurPerTonne ?? '-'}/t (${hedgeRes.data?.projectedHedgeRatioPct ?? '-'}%)` : copy.unavailable,
      detail: hedgeRes.ok ? String(hedgeRes.data?.guidance ?? '') : String(hedgeRes.message ?? 'Error'),
      tone: !hedgeRes.ok ? 'neutral' : hedgeRes.data?.verdict === 'lock_profitable_tranche' ? 'ok' : 'warn',
    },
    {
      label: copy.inversion,
      value: invRes.ok ? (invRes.data?.sprayAllowed ? copy.permitted : copy.blocked) : copy.unavailable,
      detail: invRes.ok ? String(invRes.data?.reasons?.[0] ?? invRes.data?.riskLevel ?? '') : String(invRes.message ?? 'Error'),
      tone: !invRes.ok ? 'neutral' : invRes.data?.sprayAllowed ? 'ok' : 'warn',
    },
    {
      label: copy.copperCap,
      value: cuRes.ok ? `${cuRes.data?.projectedSevenYearKgCuHa ?? '-'} / ${cuRes.data?.sevenYearCapKgCuHa ?? 28} kg Cu/ha` : copy.unavailable,
      detail: cuRes.ok ? String(cuRes.data?.findings?.[0] ?? (cuRes.data?.passPermitted ? copy.permitted : copy.blocked)) : String(cuRes.message ?? 'Error'),
      tone: !cuRes.ok ? 'neutral' : cuRes.data?.passPermitted ? 'ok' : 'warn',
    },
    {
      label: copy.siloCo2,
      value: siloRes.ok ? (siloRes.data?.aerationFanAction === 'run_cooling_fan' || siloRes.data?.aerationFanAction === 'hold_already_cool' ? copy.permitted : copy.blocked) : copy.unavailable,
      detail: siloRes.ok ? String(siloRes.data?.findings?.[0] ?? siloRes.data?.recommendations?.[0] ?? siloRes.data?.spoilageState ?? '') : String(siloRes.message ?? 'Error'),
      tone: !siloRes.ok ? 'neutral' : (siloRes.data?.aerationFanAction === 'run_cooling_fan' || siloRes.data?.aerationFanAction === 'hold_already_cool') ? 'ok' : 'warn',
    },
    {
      label: copy.roadStvzo,
      value: roadRes.ok ? (roadRes.data?.roadLegal ? copy.permitted : copy.blocked) : copy.unavailable,
      detail: roadRes.ok ? String(roadRes.data?.violations?.[0] ?? roadRes.data?.recommendations?.[0] ?? copy.compliant) : String(roadRes.message ?? 'Error'),
      tone: !roadRes.ok ? 'neutral' : roadRes.data?.roadLegal ? 'ok' : 'warn',
    },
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
  locale: AgronomyLocale
  signedIn: boolean
  queryOverrides: Partial<Omit<AgronomyInputs, 'includeBriefing'>>
} {
  const lang = typeof document !== 'undefined' ? document.documentElement.lang : 'en'
  const root = typeof document !== 'undefined'
    ? document.querySelector<HTMLElement>('[data-agronomy-lab="1"]')
    : null
  const search = typeof location !== 'undefined' ? location.search : ''
  return {
    locale: normalizeAgronomyLocale(lang),
    signedIn: root?.dataset.signedIn === '1',
    queryOverrides: search ? parseAgronomyShareQuery(search) : {},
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
