import { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Job } from '@stacksjs/queue'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { verifyLatestPreDeployBackup } from '../../app/Commands/DbVerifyBackup'
import MonitorLoneWorkerCheckIns from '../../app/Jobs/MonitorLoneWorkerCheckIns'
import RunRetentionSweep, { evaluateRetentionSweep } from '../../app/Jobs/RunRetentionSweep'
import { evaluateColdChainReefer } from '../../app/Support/agronomy/cold-chain-reefer'
import { evaluateCoverCropBiology } from '../../app/Support/agronomy/cover-crop-biology'
import { evaluateFloodHydrology } from '../../app/Support/agronomy/flood-hydrology'
import { evaluateMycotoxinGuard } from '../../app/Support/agronomy/mycotoxin-guard'
import { evaluateOrganicCertificationAudit } from '../../app/Support/agronomy/organic-audit'
import { evaluateBeeProtectionGate } from '../../app/Support/agronomy/spray-compliance'
import { evaluateWeatherWindow } from '../../app/Support/agronomy/sustainability'
import { evaluateDroneNoiseBudget } from '../../app/Support/fleet/noise-budget'
import { evaluateEasaRemoteId } from '../../app/Support/fleet/remote-id'
import { evaluateDriftBufferZones } from '../../app/Support/geospatial/buffer-zones'
import { parseParcelBoundary } from '../../app/Support/geospatial/parcel-import'
import { evaluateDairyTankPickup } from '../../app/Support/herding/dairy-tank'
import { evaluatePoultryWelfare } from '../../app/Support/herding/poultry-welfare'
import { evaluateSwineWelfare } from '../../app/Support/herding/swine-welfare'
import { deleteHoldingWebhook, registerHoldingWebhook, validateOutboundWebhookUrl } from '../../app/Support/integrations/webhooks'
import { approveHoldingBreakGlass, requestHoldingBreakGlass } from '../../app/Support/security/breakglass-dlp'
import { lockHoldingCommitment, revealHoldingCommitment } from '../../app/Support/security/commit-reveal-lock'
import { signEdgeEntitlement, verifyEdgeEntitlement } from '../../app/Support/security/edge-entitlements'
import type { LoneWorkerSession } from '../../app/Support/security/lone-worker-safety'
import { checkInLoneWorkerSession, closeLoneWorkerSession, startLoneWorkerSession } from '../../app/Support/security/lone-worker-safety'
import { createInclusionProof, verifyInclusionProof } from '../../app/Support/security/merkle-audit'
import { combineHoldingRecoveryShares, splitHoldingRecoveryKey } from '../../app/Support/security/shamir-key-transparency'
import { configureOperationalStorePath, opsKvGet, opsKvSet } from '../../app/Support/sqlite-kv'
import { grantFarmTeamAccess } from '../../app/Support/team/access'
import { HttpRejectionError, normalizeHerdingMove } from '../../resources/native/openfarm-client'

const root = resolve(import.meta.dir, '../..')

// Runs a job's inline handler the way the worker does, failing loudly if the job
// only names an action instead of carrying a handler function.
async function runJobHandler(job: Job): Promise<unknown> {
  const handle = job.handle
  if (typeof handle !== 'function')
    throw new Error(`Job ${job.name ?? 'unknown'} has no inline handler`)
  return await handle.call(job, undefined)
}

describe('Round 2 Audit Regressions: Crypto, Auth, SSRF & Team Security', () => {
  beforeEach(() => {
    configureOperationalStorePath(':memory:')
  })

  afterEach(() => {
    configureOperationalStorePath(null)
  })

  it('enforces dual-approval on break-glass and rejects self-approval', () => {
    const rejectedScope = requestHoldingBreakGlass({
      farmId: 101,
      actorId: 'owner@farm.test',
      scope: '*',
      reason: 'Wildcard break-glass should be denied',
      ttlSeconds: 1800,
    })
    expect(rejectedScope.ok).toBe(false)

    const req = requestHoldingBreakGlass({
      farmId: 101,
      actorId: 'owner@farm.test',
      scope: 'legal_hold_release',
      reason: 'Emergency perimeter audit investigation',
      ttlSeconds: 1800,
    })
    expect(req.ok).toBe(true)
    if (!req.ok)
      return

    const selfApprove = approveHoldingBreakGlass(101, req.grant.id, 'owner@farm.test')
    expect(selfApprove.ok).toBe(false)

    const peerApprove = approveHoldingBreakGlass(101, req.grant.id, 'deputy@farm.test')
    expect(peerApprove.ok).toBe(true)
  })

  it('binds Ed25519 edge entitlements to expectedFarmId and rejects cross-farm reuse', () => {
    const now = Date.now()
    const token = signEdgeEntitlement({
      farmId: 201,
      hardwareId: 'dock-01',
      tier: 'enterprise',
      features: ['security_fusion', 'herding'],
      issuedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 3_600_000).toISOString(),
      issuer: 'openfarm.ing',
    })
    const ok = verifyEdgeEntitlement(token, { expectedFarmId: 201 })
    expect(ok.valid).toBe(true)

    const crossFarm = verifyEdgeEntitlement(token, { expectedFarmId: 202 })
    expect(crossFarm.valid).toBe(false)
  })

  it('enforces Shamir share caps and rejects duplicate or corrupted shares', () => {
    expect(() => splitHoldingRecoveryKey('super-secret-recovery-key', 33, 2)).toThrow()

    const shares = splitHoldingRecoveryKey('holding-master-key-2026', 3, 2)
    expect(() => combineHoldingRecoveryShares([shares[0]!, shares[0]!])).toThrow()

    const recovered = combineHoldingRecoveryShares([shares[0]!, shares[2]!])
    expect(recovered).toBe('holding-master-key-2026')
  })

  it('rejects commit-reveal re-reveals and verifies odd-leaf RFC 6962 Merkle proofs', () => {
    const locked = lockHoldingCommitment({
      farmId: 401,
      label: 'Grain forward sale bid',
      category: 'sealed_tender',
      payload: { b: 2, a: 1 },
      actor: 'farmer@farm.test',
    })
    const first = revealHoldingCommitment({
      farmId: 401,
      commitmentId: locked.record.id,
      saltHex: locked.saltHex,
      payload: { a: 1, b: 2 },
      actor: 'farmer@farm.test',
    })
    expect(first.valid).toBe(true)
    const second = revealHoldingCommitment({
      farmId: 401,
      commitmentId: locked.record.id,
      saltHex: locked.saltHex,
      payload: { a: 1, b: 2 },
      actor: 'farmer@farm.test',
    })
    expect(second.ok).toBe(false)
    expect(second.alreadyRevealed).toBe(true)

    const items = ['ev-0', 'ev-1', 'ev-2', 'ev-3', 'ev-4']
    for (let i = 0; i < items.length; i++) {
      const proof = createInclusionProof(items, i)
      expect(verifyInclusionProof(items[i]!, proof)).toBe(true)
    }
  })

  it('blocks IPv6 NAT64/ULA SSRF targets and prevents delegating owner role', () => {
    expect(validateOutboundWebhookUrl('https://[64:ff9b::10.0.0.1]/hook').safe).toBe(false)
    expect(validateOutboundWebhookUrl('https://[fc00::1]/hook').safe).toBe(false)
    expect(validateOutboundWebhookUrl('https://[::ffff:127.0.0.1]/hook').safe).toBe(false)

    const badRole = grantFarmTeamAccess({
      farmId: 501,
      email: 'guest@example.com',
      displayName: 'Guest',
      role: 'owner',
      invitedByUserId: 1,
    })
    expect(badRole.ok).toBe(false)
  })
})

describe('Round 2 Audit Regressions: Agronomy, Herding, Fleet & Geospatial Safety Gates', () => {
  it('fixes NRC THI scale, HACCP fail-closed cold-chain, EU 2024/1022 mycotoxins, GAEC 6, BienSchV B2, and EU 2021/1165 organic allowlist', () => {
    const hotThi = evaluateWeatherWindow({
      windSpeedMs: 3,
      gustSpeedMs: 4,
      rainMmH: 0,
      temperatureC: 32,
      humidityPercent: 70,
      dewPointC: 25,
      visibilityM: 10_000,
    })
    expect(hotThi.thiHeatIndex).toBeGreaterThan(80)
    expect(hotThi.herdingPermitted).toBe(false)

    const badReefer = evaluateColdChainReefer({
      product: 'soft_fruit_asparagus',
      tempSamplesC: [Number.NaN],
      sampleIntervalMinutes: 15,
    })
    expect(badReefer.quarantineRequired).toBe(true)

    const durum = evaluateMycotoxinGuard({
      commodity: 'durum_wheat',
      precedingCropIsMaize: false,
      noTillResidueOnSurface: false,
      floweringRainfallMm: 10,
      measuredDonUgPerKg: 1600,
    })
    expect(durum.donLimitUgPerKg).toBe(1500)
    expect(durum.eu2023915Compliant).toBe(false)

    // Reg. 2024/1022 lowered maize not for wet milling to 1500 ug/kg, the same as durum wheat.
    const maize = evaluateMycotoxinGuard({ commodity: 'maize', precedingCropIsMaize: true, noTillResidueOnSurface: false, floweringRainfallMm: 10, measuredDonUgPerKg: 1400 })
    expect(maize.donLimitUgPerKg).toBe(1500)
    // Within the DON limit, but nothing else was measured.
    expect(maize.eu2023915Compliant).toBeNull()

    const gaec6 = evaluateCoverCropBiology({
      legumeSharePct: 30,
      biomassDryMatterTonnesPerHa: 3.5,
      sowingDateIso: '2026-08-25',
      terminationDateIso: '2026-12-20',
      winterMinTempC: -4,
      frostSensitiveMix: true,
      earthwormsPerM2: 45,
      soilOrganicMatterPct: 2.8,
    })
    expect(gaec6.gaec6Compliant).toBe(false)

    const b2Evening = { beeClass: 'B2' as const, cropFloweringOrHoneydew: true, floweringWeedsInField: false, localHour24: 21 }
    expect(evaluateBeeProtectionGate({ ...b2Evening, sunsetHourLocal24: 20.75 }).allowed).toBe(true)
    // In June the sun is still up at 21:00, so the hour alone proves nothing.
    expect(evaluateBeeProtectionGate(b2Evening).allowed).toBe(false)
    // By day, on a crop bees leave alone, the nearest hive decides.
    const byDay = { ...b2Evening, localHour24: 11, cropFloweringOrHoneydew: false, floweringWeedsInField: false }
    expect(evaluateBeeProtectionGate(byDay).allowed).toBe(false)
    expect(evaluateBeeProtectionGate({ ...byDay, hiveDistanceM: 400 }).allowed).toBe(true)
    expect(evaluateBeeProtectionGate({ ...byDay, hiveDistanceM: 40 }).allowed).toBe(false)
    expect(evaluateBeeProtectionGate({ ...byDay, hiveDistanceM: 40, beekeeperConsent: true }).allowed).toBe(true)

    const syntheticOrganic = evaluateOrganicCertificationAudit({
      farmName: 'Biohof Test',
      crops: [{ crop: 'Weizen', kind: 'arable', sowingDateIso: '2023-10-01' }],
      conversionStartIso: '2020-01-01',
      proposedInputSubstances: ['novel-synthetic-xyz'],
      conventionalNeighborBufferM: 12,
      parallelConventionalSameCrop: false,
    })
    expect(syntheticOrganic.compliant).toBe(false)
  })

  it('enforces flood hydrology breachEtaHours=0, edge spray-drift buffers, TA Lärm WR 50/35, Remote ID 120m AGL, MultiPolygon holes, and livestock welfare gates', () => {
    const overtopped = evaluateFloodHydrology({
      catchmentHectares: 100,
      forecastRainfallMm24h: 80,
      soilGroup: 'D',
      antecedentMoisture: 'AMC_III_WET',
      riverGaugeCm: 520,
      leveeCrestCm: 500,
      riverRiseCmPerHour: 0,
      livestockPresentInFloodplain: true,
      polderPumpsOnline: 2,
      polderPumpsRequired: 2,
    })
    expect(overtopped.breachEtaHours).toBe(0)
    expect(overtopped.evacuateLivestock).toBe(true)

    const edgeBuffer = evaluateDriftBufferZones(
      [
        [12.0, 48.0],
        [12.01, 48.0],
        [12.01, 48.01],
        [12.0, 48.01],
        [12.0, 48.0],
      ],
      [
        // About 5.6 m south of the midpoint of the southern edge, so outside the parcel and
        // far from every vertex: only a point-to-edge distance catches it.
        { id: 'stream-mid-edge', label: 'Mid-edge stream', kind: 'waterway', coordinates: [12.005, 47.99995] },
      ],
    )
    expect(edgeBuffer.compliant).toBe(false)
    expect(edgeBuffer.minimumDistanceMeters).toBeGreaterThan(0)
    expect(edgeBuffer.minimumDistanceMeters).toBeLessThan(10)

    const wrNoise = evaluateDroneNoiseBudget({
      aircraftSourceLwaDb: 82,
      distanceToNearestDwellingM: 120,
      localHour24: 23,
      villageZone: 'pure_residential',
    })
    expect(wrNoise.taLaermLimitDbA).toBe(35)

    const highRemoteId = evaluateEasaRemoteId({
      operatorRegistrationId: 'DEU87awd3op2k1v',
      uasSerialNumber: '1234F67890ABCDEFGH12',
      latitude: 48.62,
      longitude: 12.18,
      altitudeAglM: 180,
      takeoffLatitude: 48.62,
      takeoffLongitude: 12.18,
      groundSpeedMs: 8,
      emergencyStatus: 'none',
      timestampIso: new Date().toISOString(),
    })
    expect(highRemoteId.compliant).toBe(false)

    const withHole = parseParcelBoundary(JSON.stringify({
      type: 'Polygon',
      coordinates: [
        [[12.0, 48.0], [12.01, 48.0], [12.01, 48.01], [12.0, 48.01], [12.0, 48.0]],
        [[12.003, 48.003], [12.007, 48.003], [12.007, 48.007], [12.003, 48.007], [12.003, 48.003]],
      ],
    }))
    const noHole = parseParcelBoundary(JSON.stringify({
      type: 'Polygon',
      coordinates: [
        [[12.0, 48.0], [12.01, 48.0], [12.01, 48.01], [12.0, 48.01], [12.0, 48.0]],
      ],
    }))
    expect(withHole.ok && noHole.ok).toBe(true)
    if (withHole.ok && noHole.ok)
      expect(withHole.parcels[0]!.hectares).toBeLessThan(noHole.parcels[0]!.hectares)

    const warmMilkCheckedAt = Date.now()
    const warmMilk = evaluateDairyTankPickup({
      farmId: 1,
      herdId: 1,
      tankId: 'tank-1',
      sampledAtIso: new Date(warmMilkCheckedAt - 10 * 60_000).toISOString(),
      checkedAtIso: new Date(warmMilkCheckedAt).toISOString(),
      volumeLiters: 4000,
      tankTempC: 32,
      minutesSinceMilkingEnd: 20,
      somaticCellCountPerMl: 180_000,
      totalBacterialCountPerMl: 18_000,
    })
    expect(warmMilk.clearedForDairyTanker).toBe(false)

    const badSwine = evaluateSwineWelfare({
      pigCount: 40,
      avgLiveWeightKg: 95,
      usablePenAreaM2: 60,
      nh3Ppm: 45,
      co2Ppm: 4500,
      h2sPpm: 2,
      organicEnrichmentProvided: false,
      strawOrRootingAccess: true,
      schwarzWeissLockVerified: false,
      visitorHoursSinceLastPigContact: 72,
    })
    expect(badSwine.haltungsformTier).toBeNull()

    const hpaiPoultry = evaluatePoultryWelfare({
      productionType: 'broiler',
      birdCount: 1000,
      avgLiveWeightKg: 1.8,
      usableFloorAreaM2: 80,
      nh3Ppm: 10,
      co2Ppm: 1800,
      litterMoisturePct: 22,
      cumulativeMortalityPct: 18,
      flockAgeDays: 28,
      automatedClimateControl: true,
      hpaiHousingOrderActive: false,
      popHolesOpen: false,
    })
    expect(hpaiPoultry.compliant).toBe(false)
  })
})

describe('Round 2 Audit Regressions: Jobs, CLI Backups, Migrations, Native Contract & Frontend', () => {
  beforeEach(() => {
    configureOperationalStorePath(':memory:')
  })

  afterEach(() => {
    configureOperationalStorePath(null)
  })

  it('actually purges expired KV entries in RunRetentionSweep and guards invalid createdAt', async () => {
    const decision = evaluateRetentionSweep([
      { id: 'bad-date', category: 'webhook_receipt', createdAt: 'not-a-date', legalHold: false },
      { id: 'old-ok', category: 'webhook_receipt', createdAt: '2020-01-01T00:00:00Z', legalHold: false },
      { id: 'old-held', category: 'webhook_receipt', createdAt: '2020-01-01T00:00:00Z', legalHold: true },
    ])
    expect(decision.activeIds).toContain('bad-date')
    expect(decision.purgeIds).toContain('old-ok')
    expect(decision.heldLegalIds).toContain('old-held')

    opsKvSet('webhooks:receipts', '999', [
      { id: 'expired-1', deliveredAt: '2020-01-01T00:00:00Z' },
      { id: 'fresh-1', deliveredAt: new Date().toISOString() },
    ], null)

    const res = await runJobHandler(RunRetentionSweep) as { purged: number }
    expect(res.purged).toBeGreaterThanOrEqual(1)
    const remaining = opsKvGet<Array<{ id: string }>>('webhooks:receipts', '999') ?? []
    expect(remaining.map(r => r.id)).toEqual(['fresh-1'])
  })

  it('supports lone-worker check-in, close, and scheduled overdue monitoring', async () => {
    const startMs = Date.now() - 40 * 60_000
    const started = startLoneWorkerSession({
      farmId: 777,
      workerId: 'worker@farm.test',
      taskType: 'forestry_chainsaw',
      locationLabel: 'South Timber',
      checkInIntervalMinutes: 20,
      ropsAndPtoChecked: true,
      nowMs: startMs,
    })
    expect(started.ok).toBe(true)
    if (!started.ok)
      return

    const watchdog = await runJobHandler(MonitorLoneWorkerCheckIns) as { newlyOverdueTotal: number }
    expect(watchdog.newlyOverdueTotal).toBe(1)

    const checked = checkInLoneWorkerSession(777, started.session.id, 'worker@farm.test')
    expect(checked.ok).toBe(true)
    if (checked.ok)
      expect(checked.session.status).toBe('active')

    const closed = closeLoneWorkerSession(777, started.session.id, 'worker@farm.test')
    expect(closed.ok).toBe(true)
    if (closed.ok)
      expect(closed.session.status).toBe('closed')
  })

  it('keeps an overdue lone-worker alarm owed until it reaches the holding', async () => {
    const farmId = 778
    const started = startLoneWorkerSession({
      farmId,
      workerId: 'solo@farm.test',
      taskType: 'forestry_chainsaw',
      locationLabel: 'North Timber',
      checkInIntervalMinutes: 20,
      ropsAndPtoChecked: true,
      nowMs: Date.now() - 40 * 60_000,
    })
    expect(started.ok).toBe(true)
    if (!started.ok)
      return
    const session = () => (opsKvGet<LoneWorkerSession[]>('holding_lone_worker_sessions', String(farmId)) ?? []).find(s => s.id === started.session.id)!

    // The holding's only webhook cannot be reached: the alarm stays owed.
    const hook = registerHoldingWebhook({ farmId, label: 'Control room', url: 'https://control-room.invalid/hook', events: ['lone_worker.overdue'] })
    expect(hook.ok).toBe(true)
    const first = await runJobHandler(MonitorLoneWorkerCheckIns) as { newlyOverdueTotal: number, undelivered: number }
    expect(first.newlyOverdueTotal).toBeGreaterThanOrEqual(1)
    expect(first.undelivered).toBeGreaterThanOrEqual(1)
    expect(session().escalationDeliveredAt).toBeNull()
    expect(session().escalationAttempts).toBe(1)

    // The next run retries it, though it is no longer newly overdue.
    await runJobHandler(MonitorLoneWorkerCheckIns)
    expect(session().escalationDeliveredAt).toBeNull()
    expect(session().escalationAttempts).toBe(2)

    // With no webhook left to call nobody has been told, so it stays owed.
    if (hook.ok)
      expect(deleteHoldingWebhook(farmId, hook.subscription.id)).toBe(true)
    await runJobHandler(MonitorLoneWorkerCheckIns)
    expect(session().escalationDeliveredAt).toBeNull()
    expect(session().escalationAttempts).toBe(3)
  })

  it('verifies the newest pre-deploy snapshot and ignores the framework\'s own dumps beside it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'of-backup-test-'))
    try {
      const goodFile = join(dir, 'pre-deploy-20261217T235959Z.sqlite')
      const db1 = new Database(goodFile)
      db1.run('CREATE TABLE t (id INTEGER PRIMARY KEY);')
      db1.close()
      const sha = createHash('sha256').update(readFileSync(goodFile)).digest('hex')
      writeFileSync(`${goodFile}.sha256`, `${sha}  pre-deploy-20261217T235959Z.sqlite\n`, 'utf8')

      // A newer `db:backup` dump, which carries a manifest rather than a sidecar.
      const dump = join(dir, '2026-12-18T02-00-00-000.sqlite.sqlite')
      const db2 = new Database(dump)
      db2.run('CREATE TABLE t (id INTEGER PRIMARY KEY);')
      db2.close()

      const receipt = verifyLatestPreDeployBackup(dir)
      expect(receipt.ok).toBe(true)
      expect(receipt.backupFile).toBe(goodFile)
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('enforces unique migration prefixes for all migrations > 0000000159', () => {
    const files = readdirSync(resolve(root, 'database/migrations')).filter(f => f.endsWith('.sql')).sort()
    const seen = new Map<string, string>()
    for (const file of files) {
      const match = /^(\d+)-/.exec(file)
      if (!match)
        continue
      if (Number(match[1]) <= 159)
        continue
      expect(seen.has(match[1]!)).toBe(false)
      seen.set(match[1]!, file)
    }
    expect(seen.size).toBeGreaterThan(0)
  })

  it('normalizes backend HerdingMove payloads to native HerdingMoveItem contract and types 4xx errors', () => {
    const move = normalizeHerdingMove({
      id: 42,
      herd: 'Highland Mob A',
      from: 'North Pasture',
      to: 'South Meadow',
      status: 'planned',
      stockmanshipScore: 98,
      summary: 'Clean rotation',
    })
    expect(move.herdName).toBe('Highland Mob A')
    expect(move.fromField).toBe('North Pasture')
    expect(move.toField).toBe('South Meadow')
    expect(move.welfareScore).toBe(98)
    expect(move.notes).toBe('Clean rotation')

    const err = new HttpRejectionError(422, 'Move already authorised')
    expect(err.status).toBe(422)
    expect(err instanceof HttpRejectionError).toBe(true)
  })

  it('preserves critical Round 2 frontend, CSP, SW, SEO, and zero em-dash invariants', () => {
    const pricing = readFileSync(resolve(root, 'resources/views/pricing.stx'), 'utf8')
    expect(pricing).toContain('action="/{t:og.localePrefix}pricing#roi-calculator"')

    const siteLayout = readFileSync(resolve(root, 'resources/views/layouts/site.stx'), 'utf8')
    expect(siteLayout).toContain('@if (!layoutPageNoIndex)')

    const chrome = readFileSync(resolve(root, 'public/site-chrome.js'), 'utf8')
    expect(chrome).toContain('CLEAR_AUTH_CACHE')

    // The service worker's background refresh and the views' ban on inline
    // handlers are tested by service-worker.test.ts and view-rules.test.ts.
    for (const locale of ['en', 'de', 'nl']) {
      const json = readFileSync(resolve(root, `resources/translations/${locale}.json`), 'utf8')
      expect(json).not.toContain('—')
      expect(json).toContain('15 ')
    }
  })
})
