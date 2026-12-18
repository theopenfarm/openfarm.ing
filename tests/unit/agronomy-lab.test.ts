import { afterEach, describe, expect, it } from 'bun:test'
import {
  buildAgronomyShareQuery,
  humanizeAgronomyToken,
  parseAgronomyShareQuery,
  runAgronomyAssessment,
} from '../../resources/functions/agronomy-lab'
import { buildCurlSnippet, classifyApiDomain } from '../../resources/functions/api-explorer'

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

describe('Agronomy lab client helper & API explorer', () => {
  it('unwraps { ok: true, data } envelopes, humanizes tokens, localizes in EN/DE/NL, and skips 401 briefing when anonymous', async () => {
    const calledUrls: string[] = []
    const fixtures: Record<string, { status: number, body: unknown }> = {
      '/api/agronomy/weather-window': {
        status: 200,
        body: {
          ok: true,
          data: {
            deltaT: { deltaTC: 5, band: 'optimal', advisory: 'Delta-T 5 C is inside the optimal 2-8 C spray window.' },
            beeProtection: { allowed: false, reason: 'BienSchV daytime block.' },
          },
        },
      },
      '/api/agronomy/assess': {
        status: 200,
        body: { ok: true, data: { compaction: { trafficabilityScore: 34, advisory: 'High subsoil compaction risk.' } } },
      },
      '/api/fleet/dock-energy': {
        status: 200,
        body: { ok: true, data: { projected48hSocPercent: 47, status: 'healthy' } },
      },
      '/api/agronomy/disease-risk': {
        status: 200,
        body: { ok: true, data: { overallRisk: 'high_scout_now', pathogens: [{ pathogen: 'Septoria tritici', score0To100: 59 }] } },
      },
      '/api/agronomy/gross-margin': {
        status: 200,
        body: { ok: true, data: { marginGainEurHa: 207.8, totalHoldingGainEur: 24936 } },
      },
      '/api/agronomy/gap-subsidy': {
        status: 200,
        body: { ok: true, data: { totalEstimatedAnnualEur: 16150 } },
      },
      '/api/agronomy/water-balance': {
        status: 200,
        body: { ok: true, data: { et0MmPerDay: 3.9, advisory: 'Soil moisture healthy.' } },
      },
      '/api/agronomy/soil-lab': {
        status: 200,
        body: { ok: true, data: { classes: { p2o5: 'C', k2o: 'C', mg: 'C' }, caoLimeKgHa: 2160 } },
      },
      '/api/agronomy/spectral': {
        status: 200,
        body: { ok: true, data: { zones: [{ ndvi: 0.76, ndre: 0.354, scoutingPriority: 'healthy' }] } },
      },
      '/api/herding/thermal-welfare': {
        status: 200,
        body: { ok: true, data: { thi: 63.9, band: 'comfortable', recommendedWindow: 'Any daylight window' } },
      },
      '/api/agronomy/briefing': {
        status: 401,
        body: { ok: false, message: 'Sign in required.' },
      },
      '/api/agronomy/soil-compaction': {
        status: 200,
        body: { ok: true, data: { status: 'block_heavy_machinery', safetyFactor: 0.46, recommendedMaxTirePressureBar: 0.68, guidance: 'Defer heavy axle passes.' } },
      },
      '/api/agronomy/flood-hydrology': {
        status: 200,
        body: { ok: true, data: { alertLevel: 'watch', runoffDepthMm: 1.8, runoffVolumeM3: 1710, evacuateLivestock: false } },
      },
      '/api/fleet/microgrid-agripv': {
        status: 200,
        body: { ok: true, data: { dinSpec91434Compliant: true, dispatchAction: 'charge_battery_and_precool', selfConsumptionPct: 81.5, batterySetPointKw: 25 } },
      },
      '/api/agronomy/grain-hedging': {
        status: 200,
        body: { ok: true, data: { effectiveFarmGateEurPerTonne: 230, projectedHedgeRatioPct: 50, verdict: 'lock_profitable_tranche', guidance: 'Locks EUR 32/t.' } },
      },
      '/api/agronomy/thermal-inversion': {
        status: 200,
        body: { ok: true, data: { sprayAllowed: true, riskLevel: 'safe', reasons: ['Boundary layer stable.'] } },
      },
      '/api/agronomy/copper-cap': {
        status: 200,
        body: { ok: true, data: { projectedSevenYearKgCuHa: 17.8, sevenYearCapKgCuHa: 28, passPermitted: true, findings: ['Within statutory cap.'] } },
      },
      '/api/agronomy/silo-co2': {
        status: 200,
        body: { ok: true, data: { aerationFanAction: 'hold_already_cool', spoilageState: 'normal', findings: [], recommendations: ['Grain stable.'] } },
      },
      '/api/fleet/road-transport': {
        status: 200,
        body: { ok: true, data: { roadLegal: true, violations: [], recommendations: ['Cleared for public-road transit.'] } },
      },
    }

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      calledUrls.push(url)
      const hit = fixtures[url]
      if (!hit)
        return new Response(JSON.stringify({ ok: false, message: `Unexpected URL ${url}` }), { status: 404 })
      return new Response(JSON.stringify(hit.body), { status: hit.status, headers: { 'Content-Type': 'application/json' } })
    }) as typeof fetch

    const baseInputs = {
      airTemp: 18,
      humidity: 58,
      beeClass: 'B2' as const,
      flowering: true,
      localHour: 14,
      axleLoadT: 9,
      rain72hMm: 28,
      dockSoc: 68,
      sunHours48h: 5,
      includeBriefing: false,
    }

    const resultEn = await runAgronomyAssessment(baseInputs, 'en')
    expect(resultEn.error).toBe('')
    expect(resultEn.cards.length).toBe(19)
    expect(calledUrls).not.toContain('/api/agronomy/briefing')

    const byEn = new Map(resultEn.cards.map(card => [card.label, card]))
    expect(byEn.get('Delta-T spray drift')?.value).toBe('5 C (Optimal)')
    expect(byEn.get('Delta-T spray drift')?.tone).toBe('ok')
    expect(byEn.get('BienSchV (B2)')?.value).toBe('Blocked')
    expect(byEn.get('Disease pressure')?.value).toBe('Scout now (59/100)')
    expect(byEn.get('Livestock THI welfare')?.value).toBe('63.9 (Comfortable)')
    expect(byEn.get('Livestock THI welfare')?.tone).toBe('ok')
    expect(byEn.get('Subsoil 35 cm compaction')?.value).toBe('Defer heavy axle (SF 0.46)')
    expect(byEn.get('Agri-PV & EEG §51 dispatch')?.value).toBe('Charge & pre-cool (81.5% self)')
    expect(byEn.get('Morning field briefing')?.value).toBe('Sign in for holding briefing')

    const resultDe = await runAgronomyAssessment(baseInputs, 'de')
    const byDe = new Map(resultDe.cards.map(card => [card.label, card]))
    expect(byDe.get('Delta-T Spritzabdrift')?.value).toBe('5 C (Optimal)')
    expect(byDe.get('BienSchV (B2)')?.value).toBe('Gesperrt')
    expect(byDe.get('Krankheitsdruck')?.value).toBe('Sofort prüfen (59/100)')
    expect(byDe.get('Tierwohl THI-Wärmestress')?.value).toBe('63.9 (Komfortzone)')
    expect(byDe.get('Unterboden-Verdichtung (35 cm)')?.value).toBe('Schwere Achsen sperren (SF 0.46)')
    expect(byDe.get('Morgen-Feldbriefing')?.value).toBe('Für Betriebsbriefing anmelden')

    expect(humanizeAgronomyToken('heat_alert', 'nl')).toBe('Hittewaarschuwing')

    const query = buildAgronomyShareQuery(baseInputs)
    const parsed = parseAgronomyShareQuery(query)
    expect(parsed.airTemp).toBe(18)
    expect(parsed.beeClass).toBe('B2')
    expect(parsed.flowering).toBe(true)
    expect(parsed.rain72hMm).toBe(28)

    expect(classifyApiDomain('/api/herding/export')).toBe('Herding & Livestock')
    expect(classifyApiDomain('/api/agronomy/soil-lab')).toBe('Precision Agronomy')
    expect(buildCurlSnippet('POST', '/api/agronomy/soil-lab')).toContain('-X POST')
    expect(buildCurlSnippet('GET', '/api/field-report')).not.toContain('-X ')
  })
})
