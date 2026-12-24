import { db } from '@stacksjs/database'
import { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'bun:test'
import { BbchForecastAction } from '../../app/Actions/Agronomy/CropPlanningActions'
import { BufferCheckAction, ResistanceCheckAction } from '../../app/Actions/Agronomy/CropProtectionActions'
import { NutrientBalanceAction } from '../../app/Actions/Agronomy/NutrientActions'
import { FleetSummaryAction } from '../../app/Actions/Fleet/FleetSummaryAction'
import HealthMetricsAction from '../../app/Actions/Security/HealthMetricsAction'
import { EmergencyPassShowAction } from '../../app/Actions/Security/EmergencyPassActions'
import { UspaceCheckAction } from '../../app/Actions/Security/UspaceCheckAction'
import { verifyLatestPreDeployBackup } from '../../app/Commands/DbVerifyBackup'
import { forecastBbchStage } from '../../app/Support/agronomy/bbch-gdd'
import { computeNutrientBalance } from '../../app/Support/agronomy/nutrient-balance'
import { evaluateHerbicideResistanceRisk } from '../../app/Support/agronomy/resistance-guard'
import { evaluateDriftBufferZones } from '../../app/Support/geospatial/buffer-zones'
import { createFarmApiKey, verifyFarmApiKey } from '../../app/Support/integrations/scoped-keys'
import {
  buildSignedHoldingWebhook,
  listWebhooksForFarm,
  registerHoldingWebhook,
} from '../../app/Support/integrations/webhooks'
import { getScheduledJobHeartbeats, recordScheduledJobHeartbeat } from '../../app/Support/notifications/dispatcher'
import { buildSignedComplianceBundle, verifySignedComplianceBundle } from '../../app/Support/security/audit-bundle'
import { createEmergencyResponderPass, listEmergencyResponderPasses, revokeEmergencyResponderPass, verifyEmergencyResponderPass } from '../../app/Support/security/emergency-pass'
import { containsRawSecret, scrubSecretsFromObject } from '../../app/Support/security/secret-scrubber'
import { evaluateUspaceZones, parseEd269Zones } from '../../app/Support/security/uspace-ed269'
import { resolveApiKeyAccess } from '../../app/Support/session'
import { configureOperationalStorePath } from '../../app/Support/sqlite-kv'
import { grantFarmTeamAccess, listDelegatedGrantsForEmail } from '../../app/Support/team/access'
import { confirmFawnRescued, createKitzrettungLink, verifyKitzrettungToken } from '../../app/Support/wildlife/kitzrettung'

function makeMockRequest(options: {
  headers?: Record<string, string>
  params?: Record<string, string>
  query?: Record<string, unknown>
  jsonBody?: Record<string, unknown>
} = {}) {
  const hdrs = new Headers(options.headers ?? {})
  const params = options.params ?? {}
  const query = options.query ?? {}
  return {
    url: 'https://openfarm.ing/api/test',
    headers: hdrs,
    jsonBody: options.jsonBody,
    get(key: string) {
      return query[key] ?? options.jsonBody?.[key]
    },
    getParam(key: string) {
      return params[key]
    },
  } as unknown as RequestInstance
}

describe('SQLite Crash-Safe Persistence & Restart Survival', () => {
  it('persists webhooks, API keys, team grants, Kitzrettung confirmations, and heartbeats across SQLite close/reopen', () => {
    const dir = mkdtempSync(join(tmpdir(), 'of-kv-db-'))
    const dbPath = join(dir, 'ops.sqlite')
    try {
      configureOperationalStorePath(dbPath)

      const wh = registerHoldingWebhook({ farmId: 401, label: 'VdS Persisted', url: 'https://vds.example.de/hook', events: ['emergency.halt'] })
      expect(wh.ok).toBe(true)

      const apiKey = createFarmApiKey({ farmId: 401, userId: 9, label: 'Dock Persisted', scopes: ['fleet:read', 'edge:ingest'] })
      const grant = grantFarmTeamAccess({
        farmId: 401,
        email: 'collab@hof.de',
        displayName: 'Collab',
        role: 'contractor',
        fieldIds: [7],
        invitedByUserId: 9,
      })
      expect(grant.ok).toBe(true)

      const rescue = createKitzrettungLink('https://openfarm.ing', {
        farmId: 401,
        fieldId: 7,
        fieldName: 'Wiese Nord',
        mowStartsAt: new Date(Date.now() + 7_200_000).toISOString(),
        pins: [{ id: 'fawn-1', label: 'Fawn #1', lat: 52.61, lon: 10.07, confidence: 0.94, thermalDeltaC: 11.8 }],
      })
      expect(confirmFawnRescued(rescue.token, 'fawn-1', 'Max Volunteer').ok).toBe(true)
      recordScheduledJobHeartbeat('AuditIntegrityAndEnergy', 'ok', '0 broken')

      // Simulate full server restart by closing and reopening the SQLite file.
      configureOperationalStorePath(dbPath)

      expect(listWebhooksForFarm(401).some(item => item.label === 'VdS Persisted')).toBe(true)
      expect(verifyFarmApiKey(apiKey.plaintext, 'fleet:read').valid).toBe(true)
      expect(listDelegatedGrantsForEmail('collab@hof.de').some(g => g.farmId === 401)).toBe(true)
      const verifiedRescue = verifyKitzrettungToken(rescue.token)
      expect(verifiedRescue.valid && verifiedRescue.session.pins[0]?.rescued).toBe(true)
      expect(getScheduledJobHeartbeats().some(h => h.jobName === 'AuditIntegrityAndEnergy')).toBe(true)
    }
    finally {
      configureOperationalStorePath(null)
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('authenticates scoped Bearer of_live_... keys end-to-end with quota headers and rejects missing scopes', async () => {
    const created = createFarmApiKey({ farmId: 402, userId: 10, label: 'FMIS Reader', scopes: ['fleet:read'] })

    const ok = resolveApiKeyAccess({ headers: new Headers({ Authorization: `Bearer ${created.plaintext}` }) }, 'fleet:read')
    expect(ok.matched).toBe(true)
    expect(ok.valid).toBe(true)
    expect(ok.farmId).toBe(402)
    expect(ok.quotaHeaders['X-RateLimit-Limit']).toBeDefined()

    const wrongScope = resolveApiKeyAccess({ headers: new Headers({ Authorization: `Bearer ${created.plaintext}` }) }, 'edge:ingest')
    expect(wrongScope.valid).toBe(false)
    expect(wrongScope.status).toBe(403)

    // The summary reads the holding's registered drones; it no longer invents
    // reference ones, so a holding with none reports an empty fleet.
    await db.unsafe('CREATE TEMP TABLE drones (id INTEGER, farm_id INTEGER, callsign TEXT, model TEXT, flight_hours REAL)').execute()
    try {
      const fleetRes = await FleetSummaryAction.handle(makeMockRequest({
        headers: { Authorization: `Bearer ${created.plaintext}` },
      }))
      expect(fleetRes.status).toBe(200)
      expect(fleetRes.headers.get('x-ratelimit-remaining')).toBeTruthy()
      const empty = (await fleetRes.json()) as { data: { assets: unknown[], billing: Array<Record<string, unknown>> } }
      expect(empty.data.assets).toEqual([])
      expect(empty.data.billing).toMatchObject([{ farmId: 402, status: 'no_completed_tickets', rateEurPerHa: null, totalEur: null }])

      await db.unsafe('INSERT INTO temp.drones VALUES (1, 402, \'HS-01\', \'Survey Class B\', 12)').execute()
      const withDrone = await (await FleetSummaryAction.handle(makeMockRequest({
        headers: { Authorization: `Bearer ${created.plaintext}` },
      }))).json() as { data: { assets: { serial: string, dispatchPermitted: boolean, unrecorded: string[] }[] } }
      expect(withDrone.data.assets.map(a => a.serial)).toEqual(['HS-01'])
      // No insurance, registration or battery count on record: not cleared to fly.
      expect(withDrone.data.assets[0]!.dispatchPermitted).toBe(false)
      expect(withDrone.data.assets[0]!.unrecorded).toEqual(['insurance', 'operator_registration', 'battery_cycles', 'inspection'])
    }
    finally {
      await db.unsafe('DROP TABLE temp.drones').execute()
    }
  })
})

describe('Agronomy Resistance, Stoffstrombilanz, BBCH/GDD & Waterway Buffers', () => {
  it('flags consecutive HRAC Group 1/2 use on blackgrass and suggests MoA rotation', () => {
    const high = evaluateHerbicideResistanceRisk({
      parcelName: 'Schlag Ost',
      proposedHracGroup: '1',
      targetWeed: 'Blackgrass (Alopecurus myosuroides)',
      seasonYear: 2026,
      history: [{ seasonYear: 2025, productName: 'Axial 50', hracGroup: '1', targetWeed: 'blackgrass' }],
    })
    expect(high.riskLevel).toBe('high_resistance_risk')
    expect(high.recommendedAlternativeGroups.length).toBeGreaterThanOrEqual(2)
    expect(high.recommendedAlternativeGroups).not.toContain('1')

    // A run that ended years ago is no streak for this season.
    const stale = evaluateHerbicideResistanceRisk({
      parcelName: 'Schlag Ost', proposedHracGroup: '1', targetWeed: 'blackgrass', seasonYear: 2026,
      history: [{ seasonYear: 2019, productName: 'Axial 50', hracGroup: '1', targetWeed: 'blackgrass' }, { seasonYear: 2018, productName: 'Axial 50', hracGroup: '1', targetWeed: 'blackgrass' }],
    })
    expect(stale.consecutiveSeasonsSameMoa).toBe(0)
    expect(stale.riskLevel).toBe('low')
    // Last season and earlier this season: one season before, plus a repeat pass now.
    const repeat = evaluateHerbicideResistanceRisk({
      parcelName: 'Schlag Ost', proposedHracGroup: '15', targetWeed: 'kamille', seasonYear: 2026,
      history: [{ seasonYear: 2026, productName: 'Boxer', hracGroup: '15', targetWeed: 'kamille' }, { seasonYear: 2025, productName: 'Boxer', hracGroup: '15', targetWeed: 'kamille' }],
    })
    expect(repeat.consecutiveSeasonsSameMoa).toBe(1)
    expect(repeat.alreadyUsedThisSeason).toBe(true)
    expect(repeat.warnings.some(w => w.includes('this season'))).toBe(true)
  })

  it('computes the farm-gate N & P2O5 balance and flags >170 organic N, without certifying the repealed StoffBilV', () => {
    const compliant = computeNutrientBalance({
      farmName: 'Hofgut',
      seasonYear: 2026,
      arableHectares: 100,
      mineralNitrogenKg: 10_000,
      organicManureNitrogenKg: 4_000,
      legumeFixationNitrogenKg: 0,
      harvestNitrogenOfftakeKg: 11_000,
      mineralP2o5Kg: 2_000,
      organicP2o5Kg: 1_500,
      harvestP2o5OfftakeKg: 3_400,
      priorTwoYearsNitrogenBalanceKgHa: [35, 40],
    })
    expect(compliant).not.toHaveProperty('stoffBilVCompliant')
    expect(compliant.organicManureCompliant).toBe(true)
    expect(compliant.threeYearNitrogenBalanceKgHa).toBe(35)
    expect(compliant.ledgerSha256).toHaveLength(64)

    const overCap = computeNutrientBalance({
      farmName: 'OverCap Farm',
      seasonYear: 2026,
      arableHectares: 50,
      mineralNitrogenKg: 5_000,
      organicManureNitrogenKg: 9_500,
      legumeFixationNitrogenKg: 0,
      harvestNitrogenOfftakeKg: 4_000,
      mineralP2o5Kg: 1_500,
      organicP2o5Kg: 2_000,
      harvestP2o5OfftakeKg: 1_500,
    })
    expect(overCap.organicManureCompliant).toBe(false)
    // One year is no three-year average.
    expect(overCap.nBalanceKgHa).toBe(210)
    expect(overCap.threeYearNitrogenBalanceKgHa).toBeNull()
  })

  it('forecasts BBCH stages and links flowering BBCH 61-69 to BienSchV bee locks', () => {
    const flowering = forecastBbchStage({ crop: 'oilseed_rape', accumulatedGdd: 750 })
    expect(flowering.bbchCode).toBe(65)
    expect(flowering.floweringBeeLockActive).toBe(true)

    const tillering = forecastBbchStage({ crop: 'winter_wheat', accumulatedGdd: 300 })
    expect(tillering.bbchCode).toBe(21)
    expect(tillering.floweringBeeLockActive).toBe(false)
    // An unreadable sum or an unknown crop has no stage: it is neither NaN nor wheat at emergence.
    expect(() => forecastBbchStage({ crop: 'winter_wheat', accumulatedGdd: Number.NaN })).toThrow(RangeError)
    expect(() => forecastBbchStage({ crop: 'sunflower' as any, accumulatedGdd: 300 })).toThrow(RangeError)
  })

  it('verifies Haversine waterway & residential drift buffers and prescribes 90% anti-drift nozzles', () => {
    const close = evaluateDriftBufferZones(
      [[10.0, 52.6], [10.002, 52.6]],
      [{ id: 'w1', label: 'Lindenbach Creek', kind: 'waterway', coordinates: [10.0, 52.60004] }],
    )
    expect(close.compliant).toBe(false)
    expect(close.minimumDistanceMeters).toBeLessThan(10)
    expect(close.recommendedNozzleDriftReductionPercent).toBe(90)
  })
})

describe('EU U-Space ED-269, Feuerwehr Pass, Signed Bundle, Scrubber & Backup Verify', () => {
  it('parses EUROCAE ED-269 airspace JSON and blocks PROHIBITED intersections', () => {
    const zones = parseEd269Zones({
      features: [{
        identifier: 'DE-EDDM-CTR',
        name: 'Munich Airport CTR',
        restriction: 'PROHIBITED',
        upperLimit: 0,
        geometry: {
          coordinates: [[[11.7, 48.3], [11.9, 48.3], [11.9, 48.4], [11.7, 48.4], [11.7, 48.3]]],
        },
      }],
    })
    const blocked = evaluateUspaceZones([[11.8, 48.35]], zones)
    expect(blocked.status).toBe('PROHIBITED')
    expect(blocked.maxAglMeters).toBe(0)

    const clear = evaluateUspaceZones([[12.2, 48.62]], zones)
    expect(clear.status).toBe('CLEAR')
    expect(clear.flightPermittedWithoutExtraClearance).toBe(true)
  })

  it('issues & verifies 4h Feuerwehr emergency passes with no-referrer capability headers', async () => {
    const pass = createEmergencyResponderPass('https://openfarm.ing', {
      farmId: 1,
      farmName: 'Hofgut Lindenbach',
      responderKind: 'fire_brigade',
      gateLabel: 'East Barn Entrance',
      gateLat: 48.621,
      gateLon: 12.184,
      waterSourceNote: '',
    })
    expect(pass.url).toStartWith('https://openfarm.ing/emergency/1.')
    const verified = verifyEmergencyResponderPass(pass.token)
    expect(verified.valid).toBe(true)
    // A note the farmer left empty is not recorded, never an example.
    expect(verified.valid && verified.pass.payload.waterSourceNote).toBeNull()
    expect(verifyEmergencyResponderPass(`${pass.token}tamper`).valid).toBe(false)
    // No gate, no pass.
    expect(() => createEmergencyResponderPass('https://openfarm.ing', { farmId: 1, farmName: 'Hof', responderKind: 'police', gateLabel: 'Gate', gateLat: Number.NaN, gateLon: 12 })).toThrow(RangeError)
    // The farmer can end a pass early.
    const ended = createEmergencyResponderPass('https://openfarm.ing', { farmId: 1, farmName: 'Hof', responderKind: 'police', gateLabel: 'Gate', gateLat: 48.6, gateLon: 12.1 })
    expect(listEmergencyResponderPasses(1).some(p => p.id === ended.pass.id)).toBe(true)
    expect(revokeEmergencyResponderPass(1, ended.pass.id)).toBe(true)
    expect(verifyEmergencyResponderPass(ended.token).valid).toBe(false)

    const res = await EmergencyPassShowAction.handle(makeMockRequest({ params: { token: pass.token } }))
    expect(res.status).toBe(200)
    expect(res.headers.get('referrer-policy')).toBe('no-referrer')
    expect(res.headers.get('cache-control')).toContain('no-store')
  })

  it('verifies Ed25519-signed compliance bundles, scrubs webhook secrets, and verifies SQLite backups', () => {
    const bundle = buildSignedComplianceBundle({
      bundleId: 'OF-AUD-1',
      holdingName: 'Hofgut',
      artifacts: [{ filename: 'gap.csv', contentType: 'text/csv', content: 'ha,saved\n24.6,18.2' }],
    })
    expect(verifySignedComplianceBundle(bundle).valid).toBe(true)
    const tampered = { ...bundle, artifacts: [{ ...bundle.artifacts[0]!, content: 'ha,saved\n24.6,99.9' }] }
    expect(verifySignedComplianceBundle(tampered).valid).toBe(false)

    expect(containsRawSecret('Bearer abcdefghijklmnopqrstuvwx')).toBe(true)
    const scrubbed = scrubSecretsFromObject({ msg: 'key of_live_12345678_abcdefghijklmnop', password: 'pw' })
    expect(scrubbed.msg).toContain('[REDACTED_SECRET]')
    expect(scrubbed.password).toBe('[REDACTED]')

    const signedHook = buildSignedHoldingWebhook(
      { url: 'https://vds.example.de/hook', secret: 'whsec_0123456789abcdef0123456789abcdef' },
      'incident.escalated',
      { note: 'token of_live_12345678_abcdefghijklmnop' },
    )
    expect(signedHook.body).not.toContain('of_live_12345678')

    const backupDir = mkdtempSync(join(tmpdir(), 'of-backup-verify-'))
    try {
      const file = join(backupDir, 'pre-deploy-20260101T000000Z.sqlite')
      const db = new Database(file, { create: true })
      db.run('CREATE TABLE t (id INTEGER PRIMARY KEY); INSERT INTO t VALUES (1);')
      db.close()
      const sha = createHash('sha256').update(readFileSync(file)).digest('hex')
      writeFileSync(`${file}.sha256`, `${sha}  pre-deploy-20260101T000000Z.sqlite\n`, 'utf8')
      const receipt = verifyLatestPreDeployBackup(backupDir)
      expect(receipt.ok).toBe(true)
      expect(receipt.sqliteIntegrity).toBe('ok')
    }
    finally {
      rmSync(backupDir, { recursive: true, force: true })
    }
  })

  it('serves E2E handlers cleanly', async () => {
    expect((await ResistanceCheckAction.handle(makeMockRequest({ jsonBody: { proposedHracGroup: '2', targetWeed: 'blackgrass' } }))).status).toBe(422)
    expect((await ResistanceCheckAction.handle(makeMockRequest({ jsonBody: { proposedHracGroup: '2', targetWeed: 'blackgrass', seasonYear: 2026 } }))).status).toBe(422)
    expect((await ResistanceCheckAction.handle(makeMockRequest({ jsonBody: { proposedHracGroup: '2', targetWeed: 'blackgrass', seasonYear: 2026, history: [{ seasonYear: 2025, hracGroup: 15 }] } }))).status).toBe(200)
    expect((await NutrientBalanceAction.handle(makeMockRequest({ jsonBody: { arableHectares: 80, mineralNitrogenKg: 6000 } }))).status).toBe(422)
    expect((await BbchForecastAction.handle(makeMockRequest({ jsonBody: { crop: 'orchard', accumulatedGdd: 260 } }))).status).toBe(200)
    expect((await BufferCheckAction.handle(makeMockRequest({ jsonBody: { parcelVertices: [[10, 52.6]], sensitiveFeatures: [] } }))).status).toBe(422)
    expect((await UspaceCheckAction.handle(makeMockRequest({ jsonBody: { flightPoints: [[12.2, 48.62]], zones: [] } }))).status).toBe(422)
    expect((await UspaceCheckAction.handle(makeMockRequest({ jsonBody: { flightPoints: [[12.2, 48.62]], zones: [{ restriction: 'PROHIBITED', polygon: [[11.7, 48.3], [11.9, 48.3], [11.9, 48.4]] }] } }))).status).toBe(200)

    const metrics = await (await HealthMetricsAction.handle(makeMockRequest())).text()
    expect(metrics).toContain('openfarming_api_keys_active')
    expect(metrics).toContain('openfarming_webhooks_active')
    expect(metrics).toContain('openfarming_sqlite_store_rows')
  })
})
