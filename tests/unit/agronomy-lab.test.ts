import { afterEach, describe, expect, it } from 'bun:test'
import { SpectralPassAction } from '../../app/Actions/Agronomy/CropPlanningActions'
import { CopperFungicideCapAction, DiseaseRiskAction, ThermalInversionSprayAction } from '../../app/Actions/Agronomy/CropProtectionActions'
import { GapSubsidyAction, GrainHedgingAction, GrossMarginAction } from '../../app/Actions/Agronomy/FarmFinanceActions'
import { SoilCompactionAction, SoilLabAction } from '../../app/Actions/Agronomy/SoilActions'
import { SiloCo2AerationAction } from '../../app/Actions/Agronomy/StorageActions'
import { FloodHydrologyAction, WaterBalanceAction } from '../../app/Actions/Agronomy/WaterActions'
import { ThermalWelfareAction } from '../../app/Actions/Herding/LivestockWelfareActions'
import { resolve } from 'node:path'
import { renderTemplate } from '@stacksjs/stx/render'
import FieldScienceAction from '../../app/Actions/Agronomy/FieldScienceAction'
import * as spray from '../../app/Actions/Agronomy/SprayComplianceAction'
import { MicrogridAgriPvAction } from '../../app/Actions/Fleet/FarmEnergyActions'
import { RoadTransportStvzoAction } from '../../app/Actions/Fleet/MachineryActions'
import { sunsetHourLocal } from '../../app/Support/agronomy/sunset'
import { assessmentRequestSchema } from '../../app/Support/assessment-schemas'
import type { AgronomyInputs } from '../../resources/functions/agronomy-lab'
import {
  AGRONOMY_PRESETS,
  buildAgronomyRequests,
  buildAgronomyShareQuery,
  humanizeAgronomyToken,
  labSunsetHour,
  parseAgronomyShareQuery,
  runAgronomyAssessment,
} from '../../resources/functions/agronomy-lab'
import { buildCurlSnippet, classifyApiDomain } from '../../resources/functions/api-explorer'
import { translationsFor } from '../../app/Support/translations'
import { callAction } from '../support/call-action'

const textFor = (locale: 'en' | 'de' | 'nl') => ({ locale, cards: translationsFor(locale).agronomyCards, labels: translationsFor(locale).agronomyLabels })

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

describe('Agronomy lab client helper & API explorer', () => {
  it('unwraps { ok: true, data } envelopes, builds every card sentence in the page language, and skips the briefing when anonymous', async () => {
    const calledUrls: string[] = []
    const fixtures: Record<string, { status: number, body: unknown }> = {
      '/api/agronomy/weather-window': {
        status: 200,
        body: {
          ok: true,
          data: {
            deltaT: { deltaTC: 5, band: 'optimal', sprayPermitted: true, limitsBroken: [], advisory: 'Delta-T 5 C is inside the optimal 2-8 C spray window.' },
            beeProtection: { allowed: false, reason: 'BienSchV daytime block.' },
          },
        },
      },
      '/api/agronomy/assess': {
        status: 200,
        body: { ok: true, data: { compaction: { trafficabilityScore: 34, advisory: 'High subsoil compaction risk.' }, frost: { risk: 'watch', hoursUntilDamageThreshold: 3.4, inversionStrengthC: 2.1, mixingFlightEffective: true, advisory: 'Frost watch.' } } },
      },
      '/api/fleet/dock-energy': {
        status: 200,
        body: { ok: true, data: { projected48hSocPercent: 47, status: 'healthy' } },
      },
      '/api/agronomy/disease-risk': {
        status: 200,
        body: { ok: true, data: { overallRisk: 'high_scout_now', pathogens: [{ pathogen: 'Septoria tritici (leaf blotch)', score0To100: 59 }, { pathogen: 'Fusarium graminearum (head blight)', score0To100: 90 }] } },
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
        body: { ok: true, data: { effectiveFarmGateEurPerTonne: 230, netMarginEurPerTonne: 32, projectedHedgeRatioPct: 50, verdict: 'lock_profitable_tranche', guidance: 'Locks EUR 32/t.' } },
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
      date: '2026-05-08',
      localHour: 14,
      windSpeed: 2.8,
      tempAloft: 17.4,
      cloudOctas: 3,
      axleLoadT: 9,
      rain72hMm: 28,
      dockSoc: 68,
      sunHours48h: 5,
      includeBriefing: false,
    }

    const resultEn = await runAgronomyAssessment(baseInputs, textFor('en'))
    expect(resultEn.error).toBe('')
    expect(resultEn.cards.length).toBe(20)
    expect(calledUrls).not.toContain('/api/agronomy/briefing')

    const byEn = new Map(resultEn.cards.map(card => [card.label, card]))
    expect(byEn.get('Delta-T spray drift')?.value).toBe('5 °C (optimal)')
    expect(byEn.get('Delta-T spray drift')?.detail).toBe('Delta-T 5 °C is inside the 2 to 8 °C spray window.')
    expect(byEn.get('Delta-T spray drift')?.tone).toBe('ok')
    expect(byEn.get('Bee protection (B2)')?.value).toBe('Blocked')
    expect(byEn.get('Bee protection (B2)')?.detail).toBe('Where bees forage, B2 products may only be sprayed after bee flight, from 20:50 until 23:00. 14:00 is outside that window.')
    // The card names the highest-scoring pathogen, not the first one listed.
    expect(byEn.get('Radiation frost over blossom')?.value).toBe('Watch (18 °C)')
    expect(byEn.get('Radiation frost over blossom')?.detail).toBe('About 3.4 h until the blossom reaches the damage threshold of -1 °C. Get frost protection ready.')
    expect(byEn.get('Disease pressure')?.value).toBe('High, scout now (90/100)')
    expect(byEn.get('Disease pressure')?.detail).toBe('Highest risk in winter wheat: Fusarium head blight, 90/100.')
    expect(byEn.get('Livestock heat load (THI)')?.value).toBe('63.9 (comfortable)')
    expect(byEn.get('Livestock heat load (THI)')?.tone).toBe('ok')
    expect(byEn.get('Subsoil compaction at 35 cm')?.value).toBe('Hold heavy axles (safety factor 0.46)')
    expect(byEn.get('Agri-PV and EEG §51 dispatch')?.value).toBe('Charge and pre-cool (81.5% used on the farm)')
    expect(byEn.get('MATIF forward sale')?.detail).toBe('This tranche locks in €32.00/t above break-even, with 50% of the harvest sold.')
    expect(byEn.get('Gross margin (120 ha)')?.value).toBe('+€208/ha')
    expect(byEn.get('Morning field briefing')?.value).toBe('Sign in for your holding\'s briefing')

    const resultDe = await runAgronomyAssessment(baseInputs, textFor('de'))
    const byDe = new Map(resultDe.cards.map(card => [card.label, card]))
    expect(byDe.get('Delta-T Spritzabdrift')?.value).toBe('5 °C (optimal)')
    expect(byDe.get('Bienenschutz (B2)')?.value).toBe('Gesperrt')
    expect(byDe.get('Krankheitsdruck')?.value).toBe('Hoch, jetzt kontrollieren (90/100)')
    expect(byDe.get('Krankheitsdruck')?.detail).toBe('Höchstes Risiko im Winterweizen: Ährenfusariose, 90/100.')
    expect(byDe.get('Hitzebelastung der Tiere (THI)')?.value).toBe('63,9 (Komfortbereich)')
    expect(byDe.get('Unterbodenverdichtung in 35 cm')?.value).toBe('Schwere Achsen sperren (Sicherheitsfaktor 0,46)')
    expect(byDe.get('Deckungsbeitrag (120 ha)')?.value).toBe(`+${new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(207.8)}/ha`)
    expect(byDe.get('Morgen-Feldbriefing')?.value).toBe('Melden Sie sich für das Briefing Ihres Betriebs an')
    // No card keeps the English sentence on the German page.
    resultDe.cards.forEach((card, index) => expect(card.detail).not.toBe(resultEn.cards[index]!.detail))

    expect(humanizeAgronomyToken('thi', 'heat_alert', textFor('nl').labels)).toBe('hittewaarschuwing')
    expect(humanizeAgronomyToken('dock', 'healthy', textFor('en').labels)).not.toBe(humanizeAgronomyToken('spectral', 'healthy', textFor('en').labels))

    // A model that fails is named as failed, in the page's language, and the rest still show.
    fixtures['/api/agronomy/silo-co2'] = { status: 500, body: { ok: false, message: 'Internal error' } }
    const partialNl = await runAgronomyAssessment(baseInputs, textFor('nl'))
    expect(partialNl.error).toBe('Modellen zonder antwoord: 1 van 18. De overige resultaten worden getoond.')
    const siloNl = partialNl.cards.find(card => card.label === 'Graansilo: CO2 en dauwpunt')
    expect(siloNl?.value).toBe('Niet beschikbaar')
    expect(siloNl?.detail).toBe('Dit model kon niet antwoorden. Probeer het zo opnieuw.')
    expect(siloNl?.tone).toBe('warn')
    expect(partialNl.cards.filter(card => card.value !== 'Niet beschikbaar').length).toBe(19)

    // A model that refuses the figures, or is asked too often, says so on its card.
    fixtures['/api/agronomy/silo-co2'] = { status: 422, body: { ok: false, message: 'Provide grainMoisturePct.' } }
    fixtures['/api/fleet/road-transport'] = { status: 429, body: { ok: false, message: 'Too many requests' } }
    const refusedDe = await runAgronomyAssessment(baseInputs, textFor('de'))
    expect(refusedDe.cards.find(card => card.label === 'Getreidesilo: CO2 und Taupunkt')?.detail).toBe('Dieses Modell nimmt einen der Werte nicht an. Prüfen Sie die Bedingungen und starten Sie die Bewertung erneut.')
    expect(refusedDe.cards.find(card => card.label === translationsFor('de').agronomyCards.roadStvzo)?.detail).toBe('Zu viele Anfragen an dieses Modell. Warten Sie eine Minute und starten Sie die Bewertung erneut.')

    const query = buildAgronomyShareQuery(baseInputs)
    const parsed = parseAgronomyShareQuery(query)
    const { includeBriefing: _signedIn, ...shared } = baseInputs
    expect(parsed).toEqual(shared)
    expect(parseAgronomyShareQuery('?date=2026-02-30').date).toBeUndefined()

    expect(classifyApiDomain('/api/herding/export')).toBe('herding')
    expect(classifyApiDomain('/api/agronomy/soil-lab')).toBe('agronomy')
    expect(buildCurlSnippet('POST', '/api/agronomy/soil-lab')).toContain('-X POST')
    expect(buildCurlSnippet('GET', '/api/field-report')).not.toContain('-X ')
  })
})

/** The handler behind every calculator the lab posts to, as routes/api.ts maps them. */
const HANDLERS: Record<keyof ReturnType<typeof buildAgronomyRequests>, Parameters<typeof callAction>[0]> = {
  '/api/agronomy/weather-window': spray.WeatherWindowAction,
  '/api/agronomy/assess': FieldScienceAction,
  '/api/fleet/dock-energy': spray.DockEnergyAction,
  '/api/agronomy/disease-risk': DiseaseRiskAction,
  '/api/agronomy/gross-margin': GrossMarginAction,
  '/api/agronomy/gap-subsidy': GapSubsidyAction,
  '/api/agronomy/water-balance': WaterBalanceAction,
  '/api/agronomy/soil-lab': SoilLabAction,
  '/api/agronomy/spectral': SpectralPassAction,
  '/api/herding/thermal-welfare': ThermalWelfareAction,
  '/api/agronomy/soil-compaction': SoilCompactionAction,
  '/api/agronomy/flood-hydrology': FloodHydrologyAction,
  '/api/fleet/microgrid-agripv': MicrogridAgriPvAction,
  '/api/agronomy/grain-hedging': GrainHedgingAction,
  '/api/agronomy/thermal-inversion': ThermalInversionSprayAction,
  '/api/agronomy/copper-cap': CopperFungicideCapAction,
  '/api/agronomy/silo-co2': SiloCo2AerationAction,
  '/api/fleet/road-transport': RoadTransportStvzoAction,
}

const spring: AgronomyInputs = { ...AGRONOMY_PRESETS[0]!.inputs, includeBriefing: false }
/** The ends of what the page's inputs accept. */
const lowest: AgronomyInputs = { ...spring, airTemp: -30, humidity: 10, localHour: 0, windSpeed: 0, tempAloft: -30, cloudOctas: 0, axleLoadT: 1, rain72hMm: 0, dockSoc: 5, sunHours48h: 0 }
const highest: AgronomyInputs = { ...spring, airTemp: 55, humidity: 100, localHour: 23, windSpeed: 30, tempAloft: 60, cloudOctas: 8, axleLoadT: 20, rain72hMm: 300, dockSoc: 100, sunHours48h: 32 }

/** Answers the lab's requests with the real calculators. */
function serveRealCalculators() {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const { status, body } = await callAction(HANDLERS[String(input) as keyof typeof HANDLERS], JSON.parse(String(init?.body)))
    return Response.json(body, { status })
  }) as typeof fetch
}

async function labCards(inputs: AgronomyInputs, locale: 'en' | 'de' | 'nl' = 'en') {
  const result = await runAgronomyAssessment(inputs, textFor(locale))
  const copy = translationsFor(locale).agronomyCards
  return { error: result.error, cards: result.cards, card: (key: keyof typeof copy) => result.cards.find(card => card.label === copy[key])! }
}

describe('the lab against the real calculators', () => {
  it('sends every field a calculator declares as required, and none of them refuses the bodies', async () => {
    for (const inputs of [spring, lowest, highest]) {
      for (const [path, body] of Object.entries(buildAgronomyRequests(inputs))) {
        const required = (assessmentRequestSchema(path)?.required ?? []) as string[]
        expect({ path, missing: required.filter(field => !(field in body)) }).toEqual({ path, missing: [] })
        const answer = await callAction(HANDLERS[path as keyof typeof HANDLERS], body)
        expect({ path, status: answer.status, message: answer.body.message }).toEqual({ path, status: 200, message: undefined })
      }
    }
  })

  it('fills every card and its example figures, for every preset and language', async () => {
    serveRealCalculators()
    for (const preset of AGRONOMY_PRESETS) {
      for (const locale of ['en', 'de', 'nl'] as const) {
        const { error, cards } = await labCards({ ...preset.inputs, includeBriefing: false }, locale)
        expect(error).toBe('')
        for (const card of cards) {
          const text = `${card.label} ${card.value} ${card.detail} ${card.basis}`
          expect({ preset: preset.id, text, open: /\{\w+\}|undefined|NaN/.test(text) }).toEqual({ preset: preset.id, text, open: false })
          expect(card.detail).not.toBe('')
        }
      }
    }
  }, 30_000)

  it('shows the frost result for the temperature, wind and sky the visitor set', async () => {
    serveRealCalculators()
    const frost = AGRONOMY_PRESETS.find(preset => preset.id === 'frost')!.inputs
    const cold = await labCards({ ...frost, airTemp: 0, includeBriefing: false })
    expect(cold.card('frost')).toMatchObject({ value: 'Act now (0 °C)', tone: 'warn' })
    expect(cold.card('frost').detail).toContain('The air above is 4 °C warmer')
    const windy = await labCards({ ...frost, airTemp: -0.5, windSpeed: 6, includeBriefing: false })
    expect(windy.card('frost').detail).toContain('Start sprinklers or heaters')
    expect((await labCards(spring)).card('frost')).toMatchObject({ value: 'None (18 °C)', tone: 'ok' })
  })

  it('closes the Delta-T card when the air breaks another limit, and names it', async () => {
    serveRealCalculators()
    // 27 °C at 70 % gives a good Delta-T in air that is too warm to spray.
    const { card } = await labCards({ ...spring, airTemp: 27, tempAloft: 26, humidity: 70 })
    expect(card('deltaT').value).toContain('do not spray')
    expect(card('deltaT')).toMatchObject({ detail: 'The air at 27 °C is above the 25 °C spraying limit.', tone: 'warn' })
    const windy = await labCards({ ...spring, windSpeed: 5.04 })
    expect(windy.card('inversion').tone).toBe('warn')
    expect(windy.card('inversion').detail).toContain('Wind of 5.04 m/s is above the 5 m/s spraying limit.')
  })

  it('opens the B2 evening window at the sunset of the chosen date', async () => {
    serveRealCalculators()
    const bee = async (date: string, localHour: number) => (await labCards({ ...spring, date, localHour })).cards[1]!
    // In May the sun is up at 20:00; in late September it has set.
    expect((await bee('2026-05-08', 20)).value).toBe('Blocked')
    expect((await bee('2026-05-08', 22)).value).toBe('Permitted')
    expect((await bee('2026-09-28', 20)).value).toBe('Permitted')
    // Without a readable date the sunset is unknown, so the window stays shut.
    const undated = await bee('', 22)
    expect(undated.value).toBe('Blocked')
    expect(undated.basis).toContain('the sunset is not known')
  })
})

describe('the agronomy lab page', () => {
  it('keeps the example figures in each card, and lets every measured input take a decimal', async () => {
    const html = await renderTemplate(resolve('resources/views/playground/agronomy.stx'), {
      context: {},
      options: { partialsDir: resolve('resources/partials'), layoutsDir: resolve('resources/views/layouts') },
      processClientScripts: false,
      templateOnly: true,
    })
    // A condition on a card can only be decided in the browser; one decided here would drop the figures.
    expect(html).toContain('{{ card.basis }}')
    const numberInputs = html.match(/<input type="number"[^>]*>/g) ?? []
    const wholeNumbers = numberInputs.filter(input => !input.includes('step="any"'))
    expect(numberInputs).toHaveLength(10)
    // The hour and the eighths of cloud are counted in whole numbers.
    expect(wholeNumbers.map(input => /:value="(\w+)\(\)"/.exec(input)?.[1])).toEqual(['localHour', 'cloudOctas'])
  })
})

describe('sunset', () => {
  it('matches published times and says when the sun does not set', () => {
    const berlin = (date: string) => sunsetHourLocal(date, 52.52, 13.405, 'Europe/Berlin')!
    expect(Math.abs(berlin('2026-06-21') - (21 + 33 / 60))).toBeLessThan(0.06)
    expect(Math.abs(berlin('2026-12-21') - (15 + 54 / 60))).toBeLessThan(0.06)
    expect(sunsetHourLocal('2026-06-21', 69.65, 18.96, 'Europe/Oslo')).toBeNull()
    expect(labSunsetHour('2026-13-01')).toBeNull()
  })
})
