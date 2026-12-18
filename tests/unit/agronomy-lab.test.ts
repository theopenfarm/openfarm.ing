import { afterEach, describe, expect, it } from 'bun:test'
import { runAgronomyAssessment } from '../../resources/functions/agronomy-lab'

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

describe('Agronomy lab client helper', () => {
  it('unwraps { ok: true, data } envelopes and populates all 14 public cards plus auth-gated briefing', async () => {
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
    }

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      const hit = fixtures[url]
      if (!hit)
        return new Response(JSON.stringify({ ok: false, message: `Unexpected URL ${url}` }), { status: 404 })
      return new Response(JSON.stringify(hit.body), { status: hit.status, headers: { 'Content-Type': 'application/json' } })
    }) as typeof fetch

    const result = await runAgronomyAssessment({
      airTemp: 18,
      humidity: 58,
      beeClass: 'B2',
      flowering: true,
      localHour: 14,
      axleLoadT: 9,
      rain72hMm: 28,
      dockSoc: 68,
      sunHours48h: 5,
    })

    expect(result.error).toBe('')
    expect(result.cards.length).toBe(15)

    const byLabel = new Map(result.cards.map(card => [card.label, card]))
    expect(byLabel.get('Delta-T spray drift')?.value).toBe('5 C (optimal)')
    expect(byLabel.get('Delta-T spray drift')?.tone).toBe('ok')
    expect(byLabel.get('BienSchV (B2)')?.value).toBe('Blocked')
    expect(byLabel.get('Soil trafficability')?.value).toBe('34 / 100')
    expect(byLabel.get('Solar dock 48h SoC')?.value).toBe('47% (healthy)')
    expect(byLabel.get('Disease pressure')?.value).toBe('high_scout_now (59/100)')
    expect(byLabel.get('Livestock THI welfare')?.value).toBe('63.9 (comfortable)')
    expect(byLabel.get('Livestock THI welfare')?.tone).toBe('ok')
    expect(byLabel.get('FAO-56 water balance')?.value).toBe('ET0 3.9 mm/d')
    expect(byLabel.get('VDLUFA soil lab')?.value).toBe('P C / K C / Mg C')
    expect(byLabel.get('Spectral pass (NDVI / NDRE)')?.value).toBe('0.76 / 0.354')
    expect(byLabel.get('Gross margin (120 ha)')?.value).toBe('+EUR 207.8/ha')
    expect(byLabel.get('Morning field briefing')?.value).toBe('Sign in for holding briefing')
    expect(byLabel.get('Subsoil 35 cm compaction')?.value).toBe('block_heavy_machinery (SF 0.46)')
    expect(byLabel.get('SCS-CN flood hydrology')?.value).toBe('watch (1.8 mm)')
    expect(byLabel.get('Agri-PV & EEG §51 dispatch')?.value).toBe('charge_battery_and_precool (81.5% self)')
    expect(byLabel.get('MATIF forward hedge')?.value).toBe('EUR 230/t (50%)')
  })
})
