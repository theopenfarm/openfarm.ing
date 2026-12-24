import { describe, expect, it } from 'bun:test'
import { ParametricInsuranceAction } from '../../app/Actions/Agronomy/FarmFinanceActions'
import { DrainageNitrateAction } from '../../app/Actions/Agronomy/NutrientActions'
import { ApiaryPollinatorAction, GreenhouseVpdAction } from '../../app/Actions/Agronomy/SpecialtyCropActions'
import { HofladenRecallAction, OrganicAuditAction } from '../../app/Actions/Agronomy/TraceabilityActions'
import { ObstacleClearanceAction } from '../../app/Actions/Fleet/MachineryActions'
import { FeedRationAction } from '../../app/Actions/Herding/LivestockFeedActions'
import { FeatureKillSwitchListAction, FeatureKillSwitchUpdateAction } from '../../app/Actions/Security/AccessControlActions'
import { auditProjectTranslations } from '../../app/Commands/I18nAudit'
import { evaluateApiaryAndPollinators } from '../../app/Support/agronomy/apiary-pollinator'
import { evaluateDrainageNitrate } from '../../app/Support/agronomy/drainage-nitrate'
import { evaluateGreenhouseClimate } from '../../app/Support/agronomy/greenhouse-vpd'
import { buildHofladenLmivLabel, buildLotRecallManifest } from '../../app/Support/agronomy/hofladen-recall'
import { evaluateOrganicCertificationAudit } from '../../app/Support/agronomy/organic-audit'
import { evaluateParametricInsurance } from '../../app/Support/agronomy/parametric-insurance'
import { evaluateObstacleClearance } from '../../app/Support/fleet/obstacle-clearance'
import { evaluateFeedRationAndMethane } from '../../app/Support/herding/feed-ration'
import { createFarmApiKey } from '../../app/Support/integrations/scoped-keys'
import {
  evaluateOpenFarmProdPosture,
  HOLDING_FEATURE_KEYS,
  isHoldingFeatureEnabled,
  listHoldingFeaturePoliciesForFarm,
  setHoldingFeaturePolicy,
} from '../../app/Support/security/feature-killswitch'

function makeMockRequest(opts: {
  headers?: Record<string, string>
  query?: Record<string, string | number>
  jsonBody?: Record<string, unknown>
} = {}): any {
  const headers = new Headers(opts.headers ?? {})
  const q = opts.query ?? {}
  return {
    headers,
    url: 'https://openfarm.ing/api/test',
    jsonBody: opts.jsonBody ?? {},
    get: (key: string) => q[key],
  }
}

describe('CEA Greenhouse, Apiary, Organic Bio-VO, Hofladen Recall, Drainage, TMR & Obstacles', () => {
  it('evaluates greenhouse VPD/Botrytis, apiary Varroa/Imker alerts, and EU Organic Bio-VO 2018/848 audits', () => {
    const gh = evaluateGreenhouseClimate({
      houseName: 'Tomato House 1',
      crop: 'tomato',
      airTempC: 18,
      leafTempC: 17,
      relativeHumidityPct: 92,
      co2Ppm: 520,
      roofVentOpenPct: 35,
    })
    expect(gh.botrytisRisk).toBe('high_heat_and_vent')
    expect(gh.co2DosingAction).toBe('pause_vents_open')

    const apiary = evaluateApiaryAndPollinators({
      apiaryName: 'South Meadow Hives',
      hiveCount: 15,
      naturalMiteDropPerDay: 8,
      monthNumber: 8,
      nearbySprayScheduledWithin48h: true,
      sprayBeeClass: 'B2',
      pollinationFeeEurPerHive: 65,
    })
    expect(apiary.varroaStatus).toBe('treat_urgently')
    expect(apiary.beekeeperAdvanceNoticeRequired).toBe(true)
    expect(apiary.pollinationRevenueEur).toBe(975)

    const org = evaluateOrganicCertificationAudit({
      farmName: 'Bio-Hof',
      crops: [{ crop: 'Weizen', kind: 'arable', sowingDateIso: '2025-10-01' }],
      conversionStartIso: '2023-01-01T00:00:00Z',
      proposedInputSubstances: ['neem_extract', 'glyphosate'],
      conventionalNeighborBufferM: 3,
      parallelConventionalSameCrop: true,
      checkedAtIso: '2026-06-01T00:00:00Z',
    })
    expect(org.crops[0]!.status).toBe('organic')
    expect(org.compliant).toBe(false)
    expect(org.prohibitedSubstances).toContain('glyphosate')
    expect(org.violations.length).toBeGreaterThanOrEqual(3)

    // 24 months run to the same date two years on, not to 730.6 average days.
    const audit = (checkedAtIso: string) => evaluateOrganicCertificationAudit({
      farmName: 'Bio-Hof', crops: [{ crop: 'Weizen', kind: 'arable', sowingDateIso: checkedAtIso }], conversionStartIso: '2024-03-01T00:00:00Z',
      proposedInputSubstances: [], conventionalNeighborBufferM: 10, parallelConventionalSameCrop: false, checkedAtIso,
    })
    expect(audit('2026-02-28T12:00:00Z').crops[0]!.status).toBe('conventional')
    expect(audit('2026-02-28T12:00:00Z').monthsInConversion).toBe(23)
    expect(audit('2026-03-01T00:00:00Z').crops[0]!.status).toBe('organic')
    expect(audit('not a date').compliant).toBe(false)
  })

  it('builds LMIV 14-allergen labels, lot recall manifests, drainage/TMR/parametric/VDE 0105 verdicts, and i18n audit', () => {
    const label = buildHofladenLmivLabel({
      productName: 'Raw Milk Cheese',
      producerName: 'Hofgut',
      lotCode: 'CH-2026-04',
      packedAtIso: '2026-06-01T08:00:00Z',
      shelfLifeDays: 21,
      ingredients: ['Raw cow milk', 'Sea salt', 'Rennet'],
      allergens: ['milk'],
      allergenReviewConfirmed: true,
      netWeightGrams: 400,
    })
    expect(label.ingredientsFormatted).toContain('RAW COW MILK')
    expect(label.lmivCompliant).toBe(true)

    // Peanut butter and coconut milk are not dairy; buttermilk and cream are.
    const spread = (ingredients: string[]) => buildHofladenLmivLabel({ productName: 'Aufstrich', producerName: 'Hofgut', lotCode: 'AS-1', packedAtIso: '2026-06-01T08:00:00Z', shelfLifeDays: 30, ingredients, allergens: [], allergenReviewConfirmed: true, netWeightGrams: 200 })
    expect(spread(['Peanut butter', 'Coconut milk']).ingredientsFormatted).toBe('PEANUT BUTTER, Coconut milk')
    expect(spread(['Buttermilk', 'Cream']).ingredientsFormatted).toBe('BUTTERMILK, CREAM')
    // Packed at 00:30 in Germany on 11 June: best before counts from 11 June, not the UTC 10 June.
    expect(spread(['Honey']).bestBeforeMhdIso).toBe('2026-07-01')
    expect(buildHofladenLmivLabel({ productName: 'Quark', producerName: 'Hofgut', lotCode: 'Q-1', packedAtIso: '2026-06-10T22:30:00Z', shelfLifeDays: 7, ingredients: ['Milk'], allergens: ['milk'], allergenReviewConfirmed: true, netWeightGrams: 250 }).bestBeforeMhdIso).toBe('2026-06-18')

    const recall = buildLotRecallManifest({
      lotCode: 'CH-2026-04',
      reason: 'Precautionary Listeria check',
      orders: [{ customerName: 'Bakery Nord', contact: 'orders@bakery.de', units: 12 }],
    })
    expect(recall.totalUnitsAffected).toBe(12)
    expect(recall.customerNotices[0]?.contactMasked).toBe('o***@bakery.de')

    const drain = evaluateDrainageNitrate({
      fieldName: 'East Drain',
      drainageNitrateMgPerL: 58,
      autumnResidualNminKgHa: 72,
      soilMoistureDeficitMm: 30,
      catchCropEstablished: false,
      controlledWeirInstalled: true,
    })
    expect(drain.euNitrateDirectiveCompliant).toBe(false)
    expect(drain.weirRecommendation).toBe('raise_weir_retain_water')

    const tmr = evaluateFeedRationAndMethane({
      herdName: 'Barn A',
      cowCount: 100,
      dailyMilkYieldKgEcmPerCow: 35,
      dryMatterIntakeKgPerCow: 23,
      rationNelMjPerKgDm: 6.9,
      rationCrudeProteinPct: 18.2,
      rationNdfPct: 25,
      methaneInhibitor3NopUsed: true,
    })
    expect(tmr.saraAcidosisRisk).toBe(true)
    expect(tmr.proteinExcessRisk).toBe(true)
    expect(tmr.annualHerdCh4SavedTonnesCo2e).toBeGreaterThan(100)

    const ins = evaluateParametricInsurance({
      policyNumber: 'WIX-99',
      insuredHectares: 100,
      sumInsuredEurPerHa: 800,
      seasonalRainMm: 110,
      baseline30YrRainMm: 220,
      floweringHeatDaysAbove32C: 8,
    })
    expect(ins.droughtTriggered).toBe(true)
    expect(ins.heatwaveTriggered).toBe(true)
    expect(ins.estimatedPayoutEur).toBeGreaterThan(20_000)
    // Half a hectare is paid as half a hectare, not rounded up to one.
    const half = evaluateParametricInsurance({ policyNumber: 'WIX-99', insuredHectares: 0.5, sumInsuredEurPerHa: 120, seasonalRainMm: 110, baseline30YrRainMm: 220, floweringHeatDaysAbove32C: 0 })
    expect(half.valid).toBe(true)
    expect(half.payoutRatePct).toBe(30)
    expect(half.estimatedPayoutEur).toBe(18)
    // No policy number, or a fractional count of heat days: nothing is certified.
    for (const bad of [{ policyNumber: '' }, { floweringHeatDaysAbove32C: 6.5 }]) {
      const refused = evaluateParametricInsurance({ policyNumber: 'WIX-99', insuredHectares: 1, sumInsuredEurPerHa: 800, seasonalRainMm: 110, baseline30YrRainMm: 220, floweringHeatDaysAbove32C: 8, ...bad })
      expect(refused.valid).toBe(false)
      expect(refused.triggerCertificateSha256).toBe('')
    }

    const power = evaluateObstacleClearance({
      assetKind: 'sprayer_boom',
      operatingHeightM: 7.5,
      boomOrSpanWidthM: 27,
      lineVoltageKv: 110,
      lineHeightM: 9.0,
      horizontalDistanceToLineM: 1.5,
      headlandWidthM: 8,
    })
    expect(power.cleared).toBe(false)
    expect(power.requiredElectricalClearanceM).toBe(4.0)

    const i18n = auditProjectTranslations()
    expect(i18n.baseKeyCount).toBeGreaterThan(50)
    expect(i18n.clean).toBe(true)
  })

  it('enforces holding kill-switches, production posture guard, and serves all E2E action handlers', async () => {
    setHoldingFeaturePolicy('autonomous_herding', { holdingId: 1101, enabled: false })
    expect(isHoldingFeatureEnabled('autonomous_herding', 1101).enabled).toBe(false)
    expect(isHoldingFeatureEnabled('autonomous_herding', 1102).enabled).toBe(true)
    setHoldingFeaturePolicy('autonomous_herding', { globalKillSwitch: true })
    expect(isHoldingFeatureEnabled('autonomous_herding', 1102).reason).toBe('global_kill_switch')
    setHoldingFeaturePolicy('autonomous_herding', { globalKillSwitch: false })
    expect(() => setHoldingFeaturePolicy('made_up_feature' as never, { holdingId: 1101, enabled: false })).toThrow(RangeError)
    // A holding sees every switch in the fixed set and only its own state.
    const listed = listHoldingFeaturePoliciesForFarm(1102)
    expect(listed.map(p => p.featureKey)).toEqual([...HOLDING_FEATURE_KEYS])
    expect(listed.find(p => p.featureKey === 'autonomous_herding')?.enabled).toBe(true)
    expect(listHoldingFeaturePoliciesForFarm(1101).find(p => p.featureKey === 'autonomous_herding')?.enabled).toBe(false)

    const badPosture = evaluateOpenFarmProdPosture({ APP_ENV: 'production', APP_DEBUG: 'true', APP_KEY: 'short' })
    expect(badPosture.passed).toBe(false)

    expect((await GreenhouseVpdAction.handle(makeMockRequest({ jsonBody: { airTempC: 22, relativeHumidityPct: 75 } }))).status).toBe(422)
    expect((await ApiaryPollinatorAction.handle(makeMockRequest({ jsonBody: { hiveCount: 10 } }))).status).toBe(422)
    expect((await OrganicAuditAction.handle(makeMockRequest({ jsonBody: { proposedInputSubstances: ['neem_extract'] } }))).status).toBe(422)
    expect((await OrganicAuditAction.handle(makeMockRequest({ jsonBody: { crops: [{ crop: 'Weizen', kind: 'arable' }], conversionStartIso: '2024-03-01', conventionalNeighborBufferM: 8, proposedInputSubstances: ['neem_extract'] } }))).status).toBe(422)
    const refusedShop = async (jsonBody: Record<string, unknown>) => {
      const res = await HofladenRecallAction.handle(makeMockRequest({ jsonBody }))
      return [res.status, (await res.json()).missingFields]
    }
    expect(await refusedShop({ mode: 'label', lotCode: 'L1' })).toEqual([422, ['productName', 'producerName', 'packedAtIso', 'shelfLifeDays', 'ingredients', 'allergens', 'netWeightGrams']])
    expect(await refusedShop({ mode: 'recall', lotCode: 'L1', orders: [] })).toEqual([422, ['reason']])
    expect((await HofladenRecallAction.handle(makeMockRequest({ jsonBody: { mode: 'recall', lotCode: 'L1', reason: 'Listeria check', orders: [] } }))).status).toBe(200)
    expect((await DrainageNitrateAction.handle(makeMockRequest({ jsonBody: { drainageNitrateMgPerL: 28 } }))).status).toBe(422)
    // No certificate for a policy that was not sent.
    expect((await ParametricInsuranceAction.handle(makeMockRequest({ jsonBody: { seasonalRainMm: 100, baseline30YrRainMm: 240 } }))).status).toBe(422)
    expect((await ParametricInsuranceAction.handle(makeMockRequest({ jsonBody: { policyNumber: 'WIX-99', insuredHectares: 12, sumInsuredEurPerHa: 900, seasonalRainMm: 100, baseline30YrRainMm: 240, floweringHeatDaysAbove32C: 2 } }))).status).toBe(200)
    expect((await FeedRationAction.handle(makeMockRequest({ jsonBody: { cowCount: 70 } }))).status).toBe(422)
    expect((await FeedRationAction.handle(makeMockRequest({ jsonBody: { cowCount: 70, dailyMilkYieldKgEcmPerCow: 34, dryMatterIntakeKgPerCow: 22, rationNelMjPerKgDm: 6.9, rationCrudeProteinPct: 16, rationNdfPct: 31 } }))).status).toBe(200)
    expect((await ObstacleClearanceAction.handle(makeMockRequest({ jsonBody: { lineVoltageKv: 20 } }))).status).toBe(422)
    expect((await ObstacleClearanceAction.handle(makeMockRequest({ jsonBody: { assetKind: 'sprayer_boom', boomOrSpanWidthM: 24, headlandWidthM: 14, lineVoltageKv: 20, lineHeightM: 12, operatingHeightM: 4, horizontalDistanceToLineM: 10 } }))).status).toBe(200)

    const key = createFarmApiKey({ farmId: 1109, userId: 1, label: 'Key', scopes: ['security:read', 'security:write'] })
    const headers = { Authorization: `Bearer ${key.plaintext}` }
    // Global kill-switch must require admin RBAC role (rejected with 403 for non-admin / API key).
    expect((await FeatureKillSwitchUpdateAction.handle(makeMockRequest({ headers, jsonBody: { featureKey: 'night_deterrence', globalKillSwitch: true } }))).status).toBe(403)
    expect((await FeatureKillSwitchUpdateAction.handle(makeMockRequest({ headers, jsonBody: { featureKey: 'night_deterrence', enabled: false } }))).status).toBe(200)
    expect((await FeatureKillSwitchListAction.handle(makeMockRequest({ headers, query: { feature: 'night_deterrence' } }))).status).toBe(200)
    // Listing all policies must not expose other holdings' overrides.
    const listRes = await FeatureKillSwitchListAction.handle(makeMockRequest({ headers }))
    expect(listRes.status).toBe(200)
    const listJson = await listRes.json() as { data: { policies: Array<Record<string, unknown>> } }
    expect(listJson.data.policies[0]).not.toHaveProperty('holdingOverrides')
  })
})
