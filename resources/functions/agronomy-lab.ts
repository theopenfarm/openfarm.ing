/**
 * Externalized client logic for `/playground/agronomy`, keeping the SSR HTML
 * lean and sharing the compiled bundle across requests.
 */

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
}

export interface AgronomyCard {
  label: string
  value: string
  detail: string
  tone: 'ok' | 'warn' | 'neutral'
}

interface PostResult {
  ok: boolean
  data: Record<string, any> | null
  message?: string
}

async function postJson(url: string, body: Record<string, unknown>): Promise<PostResult> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify(body),
    })
    const json = await res.json().catch(() => null) as Record<string, any> | null
    if (!res.ok)
      return { ok: false, data: json, message: String(json?.message ?? json?.detail ?? `HTTP ${res.status}`) }
    const unwrapped = json && typeof json === 'object' && 'data' in json && json.data && typeof json.data === 'object'
      ? json.data as Record<string, any>
      : json
    return { ok: true, data: unwrapped }
  }
  catch {
    return { ok: false, data: null, message: 'Network error' }
  }
}

export async function runAgronomyAssessment(
  inputs: AgronomyInputs,
): Promise<{ cards: AgronomyCard[], error: string }> {
  const [wRes, aRes, dRes, disRes, gmRes, gapRes, wbRes, soilRes, specRes, thiRes, briefRes, compRes, floodRes, pvRes, hedgeRes] = await Promise.all([
    postJson('/api/agronomy/weather-window', {
      airTempC: inputs.airTemp,
      relativeHumidityPercent: inputs.humidity,
      beeClass: inputs.beeClass,
      cropFloweringOrHoneydew: inputs.flowering,
      localHour24: inputs.localHour,
    }),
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
    }),
    postJson('/api/fleet/dock-energy', {
      currentSocPercent: inputs.dockSoc,
      expectedSunHoursNext48h: inputs.sunHours48h,
      ambientTempC: inputs.airTemp,
    }),
    postJson('/api/agronomy/disease-risk', {
      crop: 'winter_wheat',
      bbchStage: inputs.flowering ? 65 : 37,
      avgTempC: inputs.airTemp,
      relativeHumidityPercent: inputs.humidity,
      rainfall48hMm: Math.round(inputs.rain72hMm * 0.65),
      leafWetnessHours48h: inputs.humidity >= 75 ? 18 : 6,
    }),
    postJson('/api/agronomy/gross-margin', { crop: 'Winter wheat', hectares: 120 }),
    postJson('/api/agronomy/gap-subsidy', {
      arableHectares: 120,
      nonProductiveStripHectares: 4,
      diverseCropRotationEligible: true,
      chemicalFreeArableHectares: 25,
    }),
    postJson('/api/agronomy/water-balance', {
      crop: 'potato',
      bbchStage: 55,
      tMinC: Math.max(2, inputs.airTemp - 6),
      tMaxC: inputs.airTemp + 5,
      effectiveRainfallMm7d: inputs.rain72hMm,
    }),
    postJson('/api/agronomy/soil-lab', { soilTexture: 'loam', ph: 6.0, p2o5MgPer100g: 14, k2oMgPer100g: 16, mgMgPer100g: 8 }),
    postJson('/api/agronomy/spectral', { fieldName: 'North Wheat', red: 0.06, redEdge: 0.21, nir: 0.44, previousNdvi: 0.78 }),
    postJson('/api/herding/thermal-welfare', { species: 'dairy_cattle', ambientTempC: inputs.airTemp, relativeHumidityPct: inputs.humidity, solarLoad: 'partly_cloudy' }),
    postJson('/api/agronomy/briefing', { ambientTempC: inputs.airTemp, relativeHumidityPct: inputs.humidity }),
    postJson('/api/agronomy/soil-compaction', {
      wheelLoadKn: Math.round(inputs.axleLoadT * 4.9),
      tirePressureBar: 1.6,
      tireWidthMm: 650,
      soilTexture: 'loam',
      soilMoisturePctFieldCapacity: Math.min(100, 58 + inputs.rain72hMm),
    }),
    postJson('/api/agronomy/flood-hydrology', {
      catchmentHectares: 95,
      forecastRainfallMm24h: Math.round(inputs.rain72hMm * 0.8),
      soilGroup: 'C',
      antecedentMoisture: inputs.rain72hMm >= 35 ? 'AMC_III_WET' : 'AMC_II_NORMAL',
      riverGaugeCm: 410,
      leveeCrestCm: 500,
      riverRiseCmPerHour: 4,
      livestockPresentInFloodplain: true,
    }),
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
    }),
    postJson('/api/agronomy/grain-hedging', {
      commodity: 'milling_wheat',
      expectedHarvestTonnes: 600,
      alreadyForwardSoldTonnes: 180,
      proposedNewSaleTonnes: 120,
      matifFuturesEurPerTonne: 242,
      regionalBasisEurPerTonne: -12,
      breakEvenCostEurPerTonne: 198,
      isPreHarvest: true,
    }),
  ])

  const failedModels = [wRes, aRes, dRes, disRes, gmRes, gapRes, wbRes, soilRes, specRes, thiRes, compRes, floodRes, pvRes, hedgeRes].filter(r => !r.ok)
  const error = failedModels.length > 0
    ? `${failedModels.length} agronomy model(s) returned an error (${failedModels[0]?.message ?? 'unavailable'}). Showing available results.`
    : ''

  const beeAllowed = wRes.ok && Boolean(wRes.data?.beeProtection?.allowed)
  const trafScore = aRes.ok ? Number(aRes.data?.compaction?.trafficabilityScore ?? 0) : null
  const dock48 = dRes.ok ? Number(dRes.data?.projected48hSocPercent ?? 0) : null

  const cards: AgronomyCard[] = [
    {
      label: 'Delta-T spray drift',
      value: wRes.ok ? `${wRes.data?.deltaT?.deltaTC ?? '-'} C (${wRes.data?.deltaT?.band ?? '-'})` : 'Unavailable',
      detail: wRes.ok ? String(wRes.data?.deltaT?.advisory ?? '') : String(wRes.message ?? 'Error'),
      tone: !wRes.ok ? 'neutral' : (wRes.data?.deltaT?.band === 'optimal' || wRes.data?.deltaT?.band === 'ideal') ? 'ok' : 'warn',
    },
    {
      label: `BienSchV (${inputs.beeClass})`,
      value: !wRes.ok ? 'Unavailable' : beeAllowed ? 'Permitted' : 'Blocked',
      detail: wRes.ok ? String(wRes.data?.beeProtection?.reason ?? '') : String(wRes.message ?? 'Error'),
      tone: !wRes.ok ? 'neutral' : beeAllowed ? 'ok' : 'warn',
    },
    {
      label: 'Soil trafficability',
      value: trafScore !== null ? `${trafScore} / 100` : 'Unavailable',
      detail: aRes.ok ? String(aRes.data?.compaction?.advisory ?? '') : String(aRes.message ?? 'Error'),
      tone: trafScore === null ? 'neutral' : trafScore >= 60 ? 'ok' : 'warn',
    },
    {
      label: 'Solar dock 48h SoC',
      value: dock48 !== null ? `${dock48}% (${dRes.data?.status ?? '-'})` : 'Unavailable',
      detail: dRes.ok ? 'Projected battery reserve across the next two days of flight windows.' : String(dRes.message ?? 'Error'),
      tone: dock48 === null ? 'neutral' : dock48 >= 40 ? 'ok' : 'warn',
    },
    {
      label: 'Disease pressure',
      value: disRes.ok ? `${disRes.data?.overallRisk ?? '-'} (${disRes.data?.pathogens?.[0]?.score0To100 ?? '-'}/100)` : 'Unavailable',
      detail: disRes.ok ? `Primary pathogen model: ${disRes.data?.pathogens?.[0]?.pathogen ?? 'winter wheat'}.` : String(disRes.message ?? 'Error'),
      tone: !disRes.ok ? 'neutral' : disRes.data?.overallRisk === 'low' ? 'ok' : 'warn',
    },
    {
      label: 'Livestock THI welfare',
      value: thiRes.ok ? `${thiRes.data?.thi ?? '-'} (${thiRes.data?.band ?? '-'})` : 'Unavailable',
      detail: thiRes.ok ? String(thiRes.data?.recommendedWindow ?? '') : String(thiRes.message ?? 'Error'),
      tone: !thiRes.ok ? 'neutral' : (thiRes.data?.band === 'comfortable' || thiRes.data?.band === 'comfort') ? 'ok' : 'warn',
    },
    {
      label: 'FAO-56 water balance',
      value: wbRes.ok ? `ET0 ${wbRes.data?.et0MmPerDay ?? '-'} mm/d` : 'Unavailable',
      detail: wbRes.ok ? String(wbRes.data?.advisory ?? '') : String(wbRes.message ?? 'Error'),
      tone: 'neutral',
    },
    {
      label: 'VDLUFA soil lab',
      value: soilRes.ok ? `P ${soilRes.data?.classes?.p2o5 ?? '-'} / K ${soilRes.data?.classes?.k2o ?? '-'} / Mg ${soilRes.data?.classes?.mg ?? '-'}` : 'Unavailable',
      detail: soilRes.ok ? `Recommended maintenance lime: ${soilRes.data?.caoLimeKgHa ?? 0} kg/ha CaO.` : String(soilRes.message ?? 'Error'),
      tone: 'neutral',
    },
    {
      label: 'Spectral pass (NDVI / NDRE)',
      value: specRes.ok ? `${specRes.data?.zones?.[0]?.ndvi ?? '-'} / ${specRes.data?.zones?.[0]?.ndre ?? '-'}` : 'Unavailable',
      detail: specRes.ok ? `Scouting priority: ${specRes.data?.zones?.[0]?.scoutingPriority ?? '-'}.` : String(specRes.message ?? 'Error'),
      tone: 'neutral',
    },
    {
      label: 'Gross margin (120 ha)',
      value: gmRes.ok ? `+EUR ${gmRes.data?.marginGainEurHa ?? '-'}/ha` : 'Unavailable',
      detail: gmRes.ok ? `+EUR ${gmRes.data?.totalHoldingGainEur ?? '-'} holding gain plus EUR ${gapRes.data?.totalEstimatedAnnualEur ?? '-'}/yr CAP eco-schemes.` : String(gmRes.message ?? 'Error'),
      tone: gmRes.ok ? 'ok' : 'neutral',
    },
    {
      label: 'Morning field briefing',
      value: briefRes.ok ? 'Live synthesis' : 'Sign in for holding briefing',
      detail: briefRes.ok ? String(briefRes.data?.summary ?? '-') : 'Sign in to combine your private PHI/REI spray lockouts with live weather and THI checks.',
      tone: 'neutral',
    },
    {
      label: 'Subsoil 35 cm compaction',
      value: compRes.ok ? `${compRes.data?.status ?? '-'} (SF ${compRes.data?.safetyFactor ?? '-'})` : 'Unavailable',
      detail: compRes.ok ? `Max CTIS tire pressure ${compRes.data?.recommendedMaxTirePressureBar ?? '-'} bar. ${compRes.data?.guidance ?? ''}` : String(compRes.message ?? 'Error'),
      tone: !compRes.ok ? 'neutral' : compRes.data?.status === 'safe' ? 'ok' : 'warn',
    },
    {
      label: 'SCS-CN flood hydrology',
      value: floodRes.ok ? `${floodRes.data?.alertLevel ?? '-'} (${floodRes.data?.runoffDepthMm ?? 0} mm)` : 'Unavailable',
      detail: floodRes.ok ? `Catchment runoff ${floodRes.data?.runoffVolumeM3 ?? 0} m^3; floodplain livestock evacuation: ${floodRes.data?.evacuateLivestock ? 'Required' : 'Clear'}.` : String(floodRes.message ?? 'Error'),
      tone: !floodRes.ok ? 'neutral' : floodRes.data?.alertLevel === 'normal' ? 'ok' : 'warn',
    },
    {
      label: 'Agri-PV & EEG §51 dispatch',
      value: pvRes.ok ? `${pvRes.data?.dispatchAction ?? '-'} (${pvRes.data?.selfConsumptionPct ?? '-'}% self)` : 'Unavailable',
      detail: pvRes.ok ? `DIN SPEC 91434 ${pvRes.data?.dinSpec91434Compliant ? 'compliant' : 'breach'} · battery setpoint ${pvRes.data?.batterySetPointKw ?? 0} kW.` : String(pvRes.message ?? 'Error'),
      tone: !pvRes.ok ? 'neutral' : pvRes.data?.dinSpec91434Compliant ? 'ok' : 'warn',
    },
    {
      label: 'MATIF forward hedge',
      value: hedgeRes.ok ? `EUR ${hedgeRes.data?.effectiveFarmGateEurPerTonne ?? '-'}/t (${hedgeRes.data?.projectedHedgeRatioPct ?? '-'}%)` : 'Unavailable',
      detail: hedgeRes.ok ? String(hedgeRes.data?.guidance ?? '') : String(hedgeRes.message ?? 'Error'),
      tone: !hedgeRes.ok ? 'neutral' : hedgeRes.data?.verdict === 'lock_profitable_tranche' ? 'ok' : 'warn',
    },
  ]

  return { cards, error }
}
