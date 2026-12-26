import { describe, expect, it } from 'bun:test'
import { generateKeyPairSync, sign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { evaluateGreenhouseClimate } from '../../app/Support/agronomy/greenhouse-vpd'
import { recordHarvestLotEvent, verifyHarvestLot } from '../../app/Support/agronomy/lot-traceability'
import { recordFieldSprayLockout } from '../../app/Support/agronomy/phi-rei-lockout'
import { evaluateSlurrySpreadingGate } from '../../app/Support/agronomy/slurry-spreading'
import { analyzeStripTrial } from '../../app/Support/agronomy/strip-trial'
import { listWaterPermits, recordWaterAbstraction, registerWaterPermit } from '../../app/Support/agronomy/water-permit'
import { evaluateBatteryPackSoH } from '../../app/Support/fleet/battery-lifecycle'
import { completeContractorTicket, createContractorTicket } from '../../app/Support/fleet/contractor-tickets'
import { optimizeFarmEnergySchedule } from '../../app/Support/fleet/energy-optimizer'
import { evaluateObstacleClearance } from '../../app/Support/fleet/obstacle-clearance'
import { createFarmApiKey } from '../../app/Support/integrations/scoped-keys'
import { validateOutboundWebhookUrl } from '../../app/Support/integrations/webhooks'
import { buildHoldingCalendarIcs, buildOpenApi31Spec, sanitizeCsvCell } from '../../app/Support/interoperability'
import { generateTypeScriptSdkSource } from '../../app/Support/sdk-generator'
import { enrollEdgeDevice, getEnrolledDevice, issueEdgeBootstrapToken, verifyEdgeDeviceSignature } from '../../app/Support/security/edge-enrollment'
import { sanitizeFieldEvidenceBinary } from '../../app/Support/security/evidence-sanitizer'
import {
  evaluateOpenFarmProdPosture,
  listHoldingFeaturePoliciesForFarm,
  setHoldingFeaturePolicy,
} from '../../app/Support/security/feature-killswitch'
import { getHoldingDuressPins, hashSecurityPin, setHoldingDuressPins, verifyArmingCodeAsync } from '../../app/Support/security/resilience'
import { requireScopedHolding } from '../../app/Support/session'
import { opsKvGet, opsKvPing, opsKvPurgeExpired, opsKvSet, resolveSqliteDbPath } from '../../app/Support/sqlite-kv'
import { grantFarmTeamAccess, hasFarmPermission } from '../../app/Support/team/access'
import {
  enqueueOfflineMutation,
  fetchFarmFleetSummary,
  flushOfflineMutations,
  pendingOfflineMutationCount,
} from '../../resources/native/openfarm-client'

const ROOT = process.cwd()

describe('Audit Regression Suite: Tenant Isolation, RBAC, and Auth', () => {
  it('enforces scoped write permissions and never falls back to farm 1', async () => {
    const farmId = 9101
    const { plaintext } = createFarmApiKey({
      farmId,
      userId: 4001,
      label: 'Read-Only FMIS Key',
      scopes: ['fmis:read'],
    })

    const unauth = await requireScopedHolding({ headers: new Headers() }, 'fmis:write')
    expect(unauth.ok).toBe(false)
    if (!unauth.ok)
      expect(unauth.response.status).toBe(401)

    const wrongScope = await requireScopedHolding(
      { headers: new Headers({ Authorization: `Bearer ${plaintext}` }) },
      'fmis:write',
    )
    expect(wrongScope.ok).toBe(false)
    if (!wrongScope.ok)
      expect(wrongScope.response.status).toBe(403)

    const okRead = await requireScopedHolding(
      { headers: new Headers({ Authorization: `Bearer ${plaintext}` }) },
      'fmis:read',
    )
    expect(okRead.ok).toBe(true)
    if (okRead.ok)
      expect(okRead.farmId).toBe(farmId)
  })

  it('keys edge devices by holding, so another holding cannot hijack or squat a device id', () => {
    const deviceId = `dock-hijack-${Date.now()}`
    const kp1 = generateKeyPairSync('ed25519')
    const kp2 = generateKeyPairSync('ed25519')
    const pub1 = kp1.publicKey.export({ type: 'spki', format: 'pem' }).toString()
    const pub2 = kp2.publicKey.export({ type: 'spki', format: 'pem' }).toString()

    const boot1 = issueEdgeBootstrapToken({ farmId: 9110, deviceClass: 'dock_v2', label: 'Tenant A Dock' })
    const sig1 = sign(null, Buffer.from(`openfarming-edge-enroll:v1:${boot1.token}:${deviceId}`), kp1.privateKey).toString('base64url')
    const enroll1 = enrollEdgeDevice({
      bootstrapToken: boot1.token,
      deviceId,
      publicKeyPem: pub1,
      challengeSignatureBase64Url: sig1,
    })
    expect(enroll1.ok).toBe(true)

    const boot2 = issueEdgeBootstrapToken({ farmId: 9111, deviceClass: 'dock_v2', label: 'Tenant B Attacker' })
    const sig2 = sign(null, Buffer.from(`openfarming-edge-enroll:v1:${boot2.token}:${deviceId}`), kp2.privateKey).toString('base64url')
    const enroll2 = enrollEdgeDevice({
      bootstrapToken: boot2.token,
      deviceId,
      publicKeyPem: pub2,
      challengeSignatureBase64Url: sig2,
    })
    // Tenant B gets its own device of that name; tenant A's is untouched and still its own.
    expect(enroll2.ok).toBe(true)
    if (enroll2.ok)
      expect(enroll2.device.farmId).toBe(9111)
    const payload = 'hb:9110'
    const signedByA = sign(null, Buffer.from(payload), kp1.privateKey).toString('base64url')
    expect(verifyEdgeDeviceSignature(9110, deviceId, payload, signedByA).valid).toBe(true)
    expect(verifyEdgeDeviceSignature(9111, deviceId, payload, signedByA).valid).toBe(false)
    expect(getEnrolledDevice(9110, deviceId)?.publicKeyPem).toBe(pub1)

    // Within one holding the id stays taken.
    const kp3 = generateKeyPairSync('ed25519')
    const boot3 = issueEdgeBootstrapToken({ farmId: 9110, deviceClass: 'dock_v2', label: 'Tenant A again' })
    const sig3 = sign(null, Buffer.from(`openfarming-edge-enroll:v1:${boot3.token}:${deviceId}`), kp3.privateKey).toString('base64url')
    const enroll3 = enrollEdgeDevice({ bootstrapToken: boot3.token, deviceId, publicKeyPem: kp3.publicKey.export({ type: 'spki', format: 'pem' }).toString(), challengeSignatureBase64Url: sig3 })
    expect(enroll3.ok ? 'enrolled' : enroll3.reason).toBe('device_id_already_enrolled')

    // A device's key sits in one holding at a time: tenant B's key cannot also be enrolled by tenant A.
    const boot4 = issueEdgeBootstrapToken({ farmId: 9110, deviceClass: 'dock_v2', label: 'Copied key' })
    const sig4 = sign(null, Buffer.from(`openfarming-edge-enroll:v1:${boot4.token}:dock-copy`), kp2.privateKey).toString('base64url')
    const enroll4 = enrollEdgeDevice({ bootstrapToken: boot4.token, deviceId: 'dock-copy', publicKeyPem: pub2, challengeSignatureBase64Url: sig4 })
    expect(enroll4.ok ? 'enrolled' : enroll4.reason).toBe('device_key_enrolled_elsewhere')
  })

  it('enforces field-scoped team permissions when fieldId is omitted and scopes kill-switch listings per farm', () => {
    const farmId = 9120
    const email = `contractor-${Date.now()}@example.test`
    const granted = grantFarmTeamAccess({
      farmId,
      email,
      displayName: 'Scoped Contractor',
      role: 'contractor',
      fieldIds: [42],
      invitedByUserId: 4001,
    })
    expect(granted.ok).toBe(true)
    if (granted.ok) {
      expect(hasFarmPermission(granted.grant, 'prescriptions:read', 42)).toBe(true)
      expect(hasFarmPermission(granted.grant, 'prescriptions:read', 99)).toBe(false)
      expect(hasFarmPermission(granted.grant, 'prescriptions:read')).toBe(false)
    }

    const key = 'automated_flight_dispatch'
    setHoldingFeaturePolicy(key, { holdingId: 9120, enabled: false })
    setHoldingFeaturePolicy(key, { holdingId: 9121, enabled: true })
    const scoped = listHoldingFeaturePoliciesForFarm(9120).find(p => p.featureKey === key)
    expect(scoped).toBeDefined()
    expect(scoped?.enabled).toBe(false)
    expect(listHoldingFeaturePoliciesForFarm(9121).find(p => p.featureKey === key)?.enabled).toBe(true)
    expect('holdingOverrides' in (scoped as unknown as Record<string, unknown>)).toBe(false)
  })

  it('flags DEBUG, APP_DEBUG, and short APP_KEY as critical in production posture checks', () => {
    const posture1 = evaluateOpenFarmProdPosture({ APP_ENV: 'production', DEBUG: 'true', APP_KEY: 'short' })
    expect(posture1.passed).toBe(false)
    expect(posture1.findings.some(f => f.code === 'debug_enabled_in_prod' && f.severity === 'critical')).toBe(true)
    expect(posture1.findings.some(f => f.code === 'short_app_key' && f.severity === 'critical')).toBe(true)

    const posture2 = evaluateOpenFarmProdPosture({ APP_ENV: 'production', APP_DEBUG: 'true', APP_KEY: 'a'.repeat(40) })
    expect(posture2.passed).toBe(false)
    expect(posture2.findings.some(f => f.code === 'debug_enabled_in_prod')).toBe(true)
  })

  it('warns while production backups stay on one disk, and stops an offsite copy that could not be encrypted', () => {
    const base = { APP_ENV: 'production', APP_KEY: 'a'.repeat(40) }
    const onDisk = evaluateOpenFarmProdPosture(base)
    expect(onDisk.findings.find(f => f.code === 'no_offsite_backup')?.severity).toBe('warning')

    const unkeyed = evaluateOpenFarmProdPosture({ ...base, DB_BACKUP_DESTINATION: 's3://farm-backups/db' })
    expect(unkeyed.findings.some(f => f.code === 'no_offsite_backup')).toBe(false)
    expect(unkeyed.findings.find(f => f.code === 'missing_backup_key')?.severity).toBe('critical')
    expect(unkeyed.passed).toBe(false)

    const keyed = evaluateOpenFarmProdPosture({ ...base, DB_BACKUP_DESTINATION: 's3://farm-backups/db', DB_BACKUP_KEY: 'k'.repeat(44) })
    expect(keyed.findings.some(f => f.code === 'missing_backup_key' || f.code === 'no_offsite_backup')).toBe(false)
  })

  it('schedules the nightly backup and restore test, keeping production dumps outside the release folders', async () => {
    const { default: database } = await import('../../config/database')
    expect(database.backups?.schedule).toBe(true)
    expect(database.backups?.restoreTest).toBe(true)
    const { tsCloud } = await import('../../config/cloud')
    const mainEnv = (tsCloud.sites as Record<string, { env?: Record<string, string> }>).main?.env ?? {}
    expect(mainEnv.DB_BACKUP_DIR).toBe('/var/lib/openfarming/backups/nightly')
    expect(mainEnv.DB_DATABASE_PATH?.startsWith('/var/lib/openfarming/')).toBe(true)
  })
})

describe('Audit Regression Suite: Crypto, Duress, SSRF & Evidence Sanitizers', () => {
  it('verifies duress PINs against server-stored holding hashes without client-supplied overrides', async () => {
    const farmId = 9130
    expect(getHoldingDuressPins(999999)).toBeNull()

    const primaryHash = hashSecurityPin('4829')
    const duressHash = hashSecurityPin('9911')
    setHoldingDuressPins(farmId, { primaryHash, duressHash })

    const stored = getHoldingDuressPins(farmId)!
    expect(stored).not.toBeNull()

    const normal = await verifyArmingCodeAsync('4829', stored)
    expect(normal.matched).toBe('primary')

    const duress = await verifyArmingCodeAsync('9911', stored)
    expect(duress.matched).toBe('duress')

    const wrong = await verifyArmingCodeAsync('0000', stored)
    expect(wrong.matched).toBe('none')
  })

  it('rejects non-443 ports, private networks, IPv6 loopback, and .internal hosts in webhook URLs', () => {
    expect(validateOutboundWebhookUrl('https://hooks.example.de/openfarming').safe).toBe(true)
    expect(validateOutboundWebhookUrl('https://hooks.example.de:8443/openfarming').safe).toBe(false)
    expect(validateOutboundWebhookUrl('https://127.0.0.1/hook').safe).toBe(false)
    expect(validateOutboundWebhookUrl('https://[::1]/hook').safe).toBe(false)
    expect(validateOutboundWebhookUrl('https://169.254.169.254/latest/meta-data').safe).toBe(false)
    expect(validateOutboundWebhookUrl('https://metadata.internal/hook').safe).toBe(false)
  })

  it('sanitizes ICS control characters, leading-space CSV formulas, PDF active content, and large polyglots', () => {
    const ics = buildHoldingCalendarIcs('Hof\r\nX-INJECTED:1', [{
      uid: 'ev-1',
      summary: 'Spray\r\nATTACH:http://evil.test',
      description: 'Line1\nLine2\u0007',
      startsAt: '2026-05-01T08:00:00Z',
    }])
    expect(ics).not.toContain('\r\nX-INJECTED:1')
    expect(ics).not.toContain('\r\nATTACH:')

    expect(sanitizeCsvCell(' =HYPERLINK("http://evil")')).toMatch(/^"?'/)
    expect(sanitizeCsvCell('\t+1+1')).toMatch(/^"?'/)
    // A number keeps its sign; anything more than a number after the sign is guarded.
    expect(sanitizeCsvCell(-3.5)).toBe('-3.5')
    expect(sanitizeCsvCell('-12')).toBe('-12')
    expect(sanitizeCsvCell(-1e-7)).toBe('-1e-7')
    expect(sanitizeCsvCell('-1+1')).toBe("'-1+1")
    expect(sanitizeCsvCell('-2-cmd|calc')).toBe("'-2-cmd|calc")

    const pdfWithJs = new TextEncoder().encode('%PDF-1.7\n1 0 obj << /JavaScript (app.alert(1)) >> endobj\n')
    const pdfRes = sanitizeFieldEvidenceBinary(pdfWithJs)
    expect(pdfRes.allowed).toBe(false)
    expect(pdfRes.polyglotDetected).toBe(true)

    // Too much to look through: refused where scripts are packed, not for a picture.
    const packed = (dictionary: string) => sanitizeFieldEvidenceBinary(new Uint8Array(Buffer.concat([
      Buffer.from(`%PDF-1.7\n1 0 obj << ${dictionary} /Filter /FlateDecode >>\nstream\n`),
      deflateSync(Buffer.alloc(400_000, 0x20)),
      Buffer.from('\nendstream\nendobj\n%%EOF\n'),
    ])))
    expect(packed('/Type /ObjStm /N 3').allowed).toBe(false)
    expect(packed('/Type /#4fbjStm /N 3').allowed).toBe(false)
    expect(packed('/Subtype /Image').allowed).toBe(true)

    // Hide a polyglot <script> past 64 KiB (at ~100 KiB) inside a fake JPEG.
    const polyglot = new Uint8Array(110_000)
    polyglot.set([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00], 0)
    polyglot.set(new TextEncoder().encode('<script>alert(1)</script>'), 100_000)
    const polyRes = sanitizeFieldEvidenceBinary(polyglot)
    expect(polyRes.allowed).toBe(false)
    expect(polyRes.polyglotDetected).toBe(true)
  })
})

describe('Audit Regression Suite: SQLite Ops & Domain Safety', () => {
  it('honors DB_DATABASE_PATH in non-test mode and purges expired operational KV rows', () => {
    const prevDb = process.env.DB_DATABASE_PATH
    const prevNode = process.env.NODE_ENV
    const prevBun = process.env.BUN_ENV
    try {
      process.env.NODE_ENV = 'production'
      delete process.env.BUN_ENV
      process.env.DB_DATABASE_PATH = '/tmp/custom-openfarm-test.sqlite'
      expect(resolveSqliteDbPath()).toBe('/tmp/custom-openfarm-test.sqlite')
    }
    finally {
      if (prevDb === undefined)
        delete process.env.DB_DATABASE_PATH
      else
        process.env.DB_DATABASE_PATH = prevDb
      if (prevNode === undefined)
        delete process.env.NODE_ENV
      else
        process.env.NODE_ENV = prevNode
      if (prevBun === undefined)
        delete process.env.BUN_ENV
      else
        process.env.BUN_ENV = prevBun
    }

    expect(opsKvPing()).toBeGreaterThanOrEqual(0)
    const k = `exp-${Date.now()}`
    opsKvSet('audit_regression_ttl', k, { ok: true }, 1, Date.now() - 5000)
    const purged = opsKvPurgeExpired()
    expect(purged).toBeGreaterThanOrEqual(1)
    expect(opsKvGet('audit_regression_ttl', k)).toBeNull()
  })

  it('keeps EU 178/2002 PHI quarantine sticky across subsequent silo and buyer delivery events', () => {
    const farmId = 9140
    const start = new Date(Date.now() - 40 * 86400000).toISOString()
    const fieldId = 777
    const lotCode = `LOT-STICKY-${Date.now()}`

    recordFieldSprayLockout({
      farmId,
      fieldId,
      fieldName: 'North Wheat 777',
      productName: 'Azoxystrobin SC',
      reiHours: 24,
      grazingBanDays: 14,
      phiDays: 35,
      sprayedAt: start,
    })

    const harvest = recordHarvestLotEvent({
      farmId,
      lotCode,
      fieldId,
      stage: 'harvest',
      crop: 'Winter Wheat',
      tonnes: 42,
      timestampIso: start,
    })
    expect(harvest.phiCleared).toBe(false)
    expect(harvest.saleStatus).toBe('quarantined_phi_active')

    // Subsequent events even 40 days later must NEVER clear the lot quarantine!
    const later = new Date().toISOString()
    recordHarvestLotEvent({ farmId, lotCode, fieldId, stage: 'silo_intake', crop: 'Winter Wheat', siloId: 'SILO-2', timestampIso: later })
    expect(() => recordHarvestLotEvent({ farmId, lotCode, fieldId, stage: 'buyer_delivery', crop: 'Winter Wheat', tonnes: 42, buyerRef: 'MILL-9', timestampIso: later })).toThrow(/quarantine/)

    const summary = verifyHarvestLot(farmId, lotCode)
    expect(summary.saleStatus).toBe('quarantined_phi_active')
  })

  it('enforces VDE 0105 boom-tip geometry, negative strip-trial t-stat, Berlin slurry Sperrfrist, UPS shed, NaN guards, and double-completion protection', () => {
    // 24m boom (12m half-span) at 8.4m height, 6m horizontal offset from 9.5m 20kV line -> boom tip directly underneath with 1.1m clearance (< 3.0m)
    const vde = evaluateObstacleClearance({
      assetKind: 'sprayer_boom',
      operatingHeightM: 8.4,
      boomOrSpanWidthM: 24,
      lineVoltageKv: 20,
      lineHeightM: 9.5,
      horizontalDistanceToLineM: 6,
      headlandWidthM: 26,
    })
    expect(vde.cleared).toBe(false)
    expect(vde.measuredClearanceM).toBeCloseTo(1.1, 1)

    // Negative treatment yield delta must produce negative tStatistic
    const strip = analyzeStripTrial({
      trialName: 'Negative Control',
      cropPriceEurPerDt: 22,
      extraTreatmentCostEurHa: 40,
      pairs: [
        { stripLabel: 'S1', controlYieldDtHa: 85, treatmentYieldDtHa: 80 },
        { stripLabel: 'S2', controlYieldDtHa: 86, treatmentYieldDtHa: 81 },
        { stripLabel: 'S3', controlYieldDtHa: 84, treatmentYieldDtHa: 79 },
      ],
    })
    expect(strip.tStatistic).toBeLessThan(-1)
    expect(strip.meanDeltaDtHa).toBeLessThan(0)

    // 2026-10-31T23:30:00Z is 2026-11-01 00:30 in Germany, where the closed period on grassland has started.
    const slurry = evaluateSlurrySpreadingGate({
      dateIso: '2026-10-31T23:30:00Z',
      landCover: 'permanent_grassland',
      applicationMethod: 'direct_injection',
    })
    expect(slurry.inBlockingPeriod).toBe(true)
    expect(slurry.permitted).toBe(false)

    // Energy optimizer sheds non-critical loads when UPS < 40%
    const energy = optimizeFarmEnergySchedule({
      upsBatterySocPct: 28,
      slots: Array.from({ length: 24 }, (_, hour) => ({ hour, epexEurMwh: 45, pvSurplusKw: 10 })),
      loads: [
        { loadId: 'crit', name: 'Security Dock', powerKw: 2, durationHours: 2, priority: 'critical' },
        { loadId: 'flex', name: 'Grain Dryer', powerKw: 15, durationHours: 3, priority: 'flexible' },
      ],
    })
    expect(energy.upsProtected).toBe(false)
    expect(energy.schedule.find(s => s.loadId === 'flex')?.scheduledHours).toEqual([])
    expect(energy.schedule.find(s => s.loadId === 'flex')?.unscheduledReason).toBe('ups_reserve')
    expect(energy.schedule.find(s => s.loadId === 'crit')?.scheduledHours.length).toBe(2)

    // NaN fail-closed checks
    const badBattery = evaluateBatteryPackSoH({
      packSerial: 'BAT-NAN',
      carriage: 'alone',
      nominalWh: Number.NaN,
      nominalCapacityAh: 10,
      measuredCapacityAh: 9,
      cycleCount: 10,
      maxRatedCycles: 300,
      cellInternalResistanceMOhm: 5,
      baselineResistanceMOhm: 4.5,
      highTempStorageHours: 0,
      swollenOrDamaged: false,
    })
    expect(badBattery.roadTransportAllowed).toBe(false)
    expect(badBattery.status).toBe('retire_quarantine')

    const badGh = evaluateGreenhouseClimate({
      houseName: 'GH-1',
      crop: 'tomato',
      airTempC: Number.NaN,
      leafTempC: 20,
      relativeHumidityPct: 75,
      co2Ppm: 800,
      roofVentOpenPct: 10,
    })
    expect(badGh.botrytisRisk).toBe('not_assessed')

    // Contractor double-completion blocked
    const ticket = createContractorTicket({
      farmId: 9150,
      contractorName: 'MR Test',
      taskKind: 'spot_spraying',
      fieldName: 'South Field',
      plannedHectares: 15,
      rateEurPerHa: 25,
    })
    expect(completeContractorTicket({ farmId: 9150, ticketId: ticket.ticketId, actualHectares: 15, geofenceDeclared: true, windDeclared: true, declaredBy: 'owner@farm.test' })).not.toBeNull()
    expect(completeContractorTicket({ farmId: 9150, ticketId: ticket.ticketId, actualHectares: 15, geofenceDeclared: true, windDeclared: true, declaredBy: 'owner@farm.test' })).toBeNull()

    // Water permit season-year isolation
    const wpFarm = 9151
    for (const seasonYear of [2025, 2026])
      registerWaterPermit({ farmId: wpFarm, seasonYear, sourceName: 'A', permitId: 'WP-ISO', annualLimitM3: 10000 })
    recordWaterAbstraction({ farmId: wpFarm, permitId: 'WP-ISO', seasonYear: 2025, eventId: 'start', addVolumeM3: 4000 })
    recordWaterAbstraction({ farmId: wpFarm, permitId: 'WP-ISO', seasonYear: 2026, eventId: 'start', addVolumeM3: 1200 })
    const permits = listWaterPermits(wpFarm).filter(p => p.permitId === 'WP-ISO')
    expect(permits.find(p => p.seasonYear === 2025)?.usedM3).toBe(4000)
    expect(permits.find(p => p.seasonYear === 2026)?.usedM3).toBe(1200)
  })
})

describe('Audit Regression Suite: Native Client, OpenAPI 3.1, SDK & Frontend Guards', () => {
  it('normalizes nested and flat Fleet payloads and retains offline queue entries on 401/403', async () => {
    const profile = { id: 'p1', name: 'Hof A', url: 'https://openfarm.ing', token: 'tok', origin: 'manual' as const }
    const origFetch = globalThis.fetch
    try {
      globalThis.fetch = (async () => Response.json({
        ok: true,
        data: {
          farm: 'Hof A',
          assets: [
            {
              serial: 'DR-1',
              name: 'Drone 1',
              airworthiness: { status: 'airworthy', dispatchPermitted: true, blockingReasons: [], warnings: [] },
            },
            {
              serial: 'RV-1',
              name: 'OFR-1 Rover',
              status: 'grounded',
              dispatchPermitted: false,
              blockingReasons: ['E-stop check overdue'],
            },
          ],
        },
      })) as unknown as typeof fetch

      const fleet = await fetchFarmFleetSummary(profile)
      expect(fleet).not.toBeNull()
      expect(fleet!.assets.length).toBe(2)
      expect(fleet!.airworthyCount).toBe(1)
      expect(fleet!.groundedCount).toBe(1)
      expect(fleet!.assets[0]?.dispatchPermitted).toBe(true)
      expect(fleet!.assets[1]?.blockingReasons).toContain('E-stop check overdue')

      const memStore = new Map<string, string>()
      const origStorage = (globalThis as Record<string, unknown>).localStorage
      ;(globalThis as Record<string, unknown>).localStorage = {
        getItem: (k: string) => memStore.get(k) ?? null,
        setItem: (k: string, v: string) => memStore.set(k, v),
        removeItem: (k: string) => memStore.delete(k),
      }
      try {
        const beforeCount = pendingOfflineMutationCount(profile)
        enqueueOfflineMutation('/api/native/flights', { fieldId: 1 }, profile)
        expect(pendingOfflineMutationCount(profile)).toBe(beforeCount + 1)
        expect(pendingOfflineMutationCount({ ...profile, id: 'other-holding', farmId: 999 })).toBe(0)
        globalThis.fetch = (async () => new Response('Unauthorized', { status: 401 })) as unknown as typeof fetch
        const flushed = await flushOfflineMutations({ ...profile, token: 'expired' })
        expect(flushed.remaining).toBe(beforeCount + 1)
        expect(pendingOfflineMutationCount(profile)).toBe(beforeCount + 1)
        globalThis.fetch = (async () => Response.json({ ok: true })) as unknown as typeof fetch
        await flushOfflineMutations(profile)
      }
      finally {
        ;(globalThis as Record<string, unknown>).localStorage = origStorage
      }
    }
    finally {
      globalThis.fetch = origFetch
    }
  })

  it('produces valid OpenAPI 3.1 responses, path parameters, securitySchemes, and resilient TypeScript SDK', () => {
    const spec = buildOpenApi31Spec('https://openfarm.ing') as {
      components?: { securitySchemes?: Record<string, unknown> }
      paths: Record<string, Record<string, { responses?: Record<string, unknown>, parameters?: Array<{ name: string, in: string }> }>>
    }
    expect(spec.components?.securitySchemes?.bearerAuth).toBeDefined()
    expect(spec.components?.securitySchemes?.apiKeyAuth).toBeDefined()
    expect(spec.components?.securitySchemes?.cookieAuth).toBeDefined()

    for (const [pathKey, methods] of Object.entries(spec.paths)) {
      const expectedParams = [...pathKey.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map(m => m[1]!)
      for (const op of Object.values(methods)) {
        expect(op.responses?.['200']).toBeDefined()
        if (expectedParams.length > 0) {
          const names = (op.parameters ?? []).filter(p => p.in === 'path').map(p => p.name)
          for (const p of expectedParams)
            expect(names).toContain(p)
        }
      }
    }

    const sdk = generateTypeScriptSdkSource()
    expect(sdk).toContain('csrfToken')
    expect(sdk).toContain('AbortSignal')
    expect(sdk).toContain('requestText')
    expect(sdk).toContain('content-type')
  })

  // The service worker (tests/unit/service-worker.test.ts), the view-wide
  // template rules (view-rules.test.ts) and the import route reached ahead of
  // /dashboard/fields/{id} (holding-transactions.ts posts to it) are tested by
  // what they do. What is left here is markup the pages must carry.
  it('keeps the site chrome, the legal-hold control and the not-found answers in their views', () => {
    const layout = readFileSync(join(ROOT, 'resources/views/layouts/site.stx'), 'utf8')
    expect(layout).toContain('/site-chrome.js')

    const secView = readFileSync(join(ROOT, 'resources/views/dashboard/security.stx'), 'utf8')
    expect(secView).toContain('name="legal_hold"')

    const featSlug = readFileSync(join(ROOT, 'resources/views/features/[slug].stx'), 'utf8')
    const ucSlug = readFileSync(join(ROOT, 'resources/views/use-cases/[slug].stx'), 'utf8')
    expect(featSlug).toContain('notFound()')
    expect(ucSlug).toContain('notFound()')
  })
})
