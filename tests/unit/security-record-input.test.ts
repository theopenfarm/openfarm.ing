import { describe, expect, it } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { LoneWorkerAction } from '../../app/Actions/Fleet/FarmPeopleActions'
import { AiActDecisionRecordAction, ConsentLedgerAction } from '../../app/Actions/Security/GovernanceActions'
import { CommitRevealAction } from '../../app/Actions/Security/AuditEvidenceActions'
import { EdgeEntitlementAction } from '../../app/Actions/Security/EdgeDeviceActions'
import { InsuranceActuarialAction } from '../../app/Actions/Security/GovernanceActions'
import { BloomRevocationAction, DpopVerifyAction } from '../../app/Actions/Security/EdgeDeviceActions'
import { SecretLeaseAction } from '../../app/Actions/Security/AccessControlActions'
import { CoopPrivacyBenchmarkAction } from '../../app/Actions/Security/GovernanceActions'
import { SlsaAttestAction } from '../../app/Actions/Security/PlatformTrustActions'
import { MacaroonCapabilityAction } from '../../app/Actions/Security/AccessControlActions'
import { ChaosDrillAction } from '../../app/Actions/Security/PlatformTrustActions'
import { DetachedJwsManifestAction, FpeAttestationAction } from '../../app/Actions/Security/AuditEvidenceActions'
import { EnvelopeKmsAction } from '../../app/Actions/Security/AccessControlActions'
import { SignedReceiptAction } from '../../app/Actions/Security/AuditEvidenceActions'
import { ClockCertGuardAction } from '../../app/Actions/Security/EdgeDeviceActions'
import { FeatureKillSwitchUpdateAction } from '../../app/Actions/Security/AccessControlActions'
import { EdgeBootstrapAction, EdgeEnrollAction, EdgeRotateKeyAction } from '../../app/Actions/Security/EdgeDeviceActions'
import { EvidenceSanitizeAction } from '../../app/Actions/Security/AuditEvidenceActions'
import { createFarmApiKey } from '../../app/Support/integrations/scoped-keys'
import { enrollEdgeDevice, issueEdgeBootstrapToken, revokeEdgeDevice, signEdgeEnrollmentChallenge } from '../../app/Support/security/edge-enrollment'
import { MAX_EVIDENCE_BYTES } from '../../app/Support/security/evidence-sanitizer'
import { isHoldingFeatureEnabled } from '../../app/Support/security/feature-killswitch'
import { setHoldingAttestationPolicy } from '../../app/Support/security/fpe-attestation'
import serverConfig from '../../config/server'
import { callAction } from '../support/call-action'

const key = createFarmApiKey({ farmId: 8810, userId: 1, label: 'Record input', scopes: ['security:read', 'security:write'] })
const send = (action: Parameters<typeof callAction>[0], body: Record<string, unknown>) =>
  callAction(action, body, { Authorization: `Bearer ${key.plaintext}` })

describe('security records are written only from what was sent', () => {
  it('judges working hours on given hours and heat', async () => {
    const empty = await send(LoneWorkerAction, { operation: 'evaluate_labor' })
    expect(empty.status).toBe(422)
    expect(empty.body.missingFields).toEqual(['hoursWorkedToday', 'hoursRestSinceLastShift', 'wbgtTempC'])
    expect((await send(LoneWorkerAction, { operation: 'evaluate_labor', hoursWorkedToday: 8, hoursRestSinceLastShift: 12, wbgtTempC: 20 })).body.data.compliant).toBe(true)
  })

  it('knows the end of a shift by both names, and no operation it was not taught', async () => {
    // Only a person may end one, so a key is refused with 403 rather than told to name a task.
    for (const operation of ['close', 'end'])
      expect((await send(LoneWorkerAction, { operation, sessionId: 'lw_1' })).status, operation).toBe(403)
    expect((await send(LoneWorkerAction, { operation: 'chekc_in' })).body.code).toBe('lone_worker_request_unreadable')
    expect((await send(LoneWorkerAction, { taskType: 'silo_maintenance', locationLabel: 'Silo 1', ropsAndPtoChecked: 'yes' })).status).toBe(422)
  })

  it('never records a consent nobody gave', async () => {
    const consent = { subjectId: 'neighbour-7', purpose: 'camera_perimeter', policyVersion: '2026.1', policyTextHash: 'sha256:abc' }
    expect((await send(ConsentLedgerAction, {})).body.missingFields).toEqual(['subjectId', 'purpose', 'policyVersion', 'policyTextHash', 'granted'])
    expect((await send(ConsentLedgerAction, consent)).body.missingFields).toEqual(['granted'])
    // The word "false" is a no.
    expect((await send(ConsentLedgerAction, { ...consent, granted: 'false' })).body.data.granted).toBe(false)
    expect((await send(ConsentLedgerAction, { operation: 'verify', subjectId: 'neighbour-7' })).body.missingFields).toEqual(['purpose'])
    expect((await send(ConsentLedgerAction, { operation: 'verify', subjectId: 'neighbour-7', purpose: 'camera_perimeter' })).body.data.consented).toBe(false)
  })

  it('leaves an AI decision without a confidence to a person', async () => {
    const decision = { domain: 'spray_prescription', riskTier: 'limited', modelId: 'm', modelVersion: '1', recommendation: 'spray', inputFeatures: { ndvi: 0.4 } }
    expect((await send(AiActDecisionRecordAction, {})).status).toBe(422)
    expect((await send(AiActDecisionRecordAction, { ...decision, inputFeatures: {} })).status).toBe(422)
    expect((await send(AiActDecisionRecordAction, { ...decision, confidence: 'high', sensorAgeMinutes: 1 })).body.data).toMatchObject({ status: 'fallback_manual', confidence: null })
    expect((await send(AiActDecisionRecordAction, { ...decision, confidence: 0.9, sensorAgeMinutes: 1 })).body.data.status).toBe('auto_logged')
  })

  it('commits to a named document, and does not burn an attempt on an incomplete reveal', async () => {
    expect((await send(CommitRevealAction, {})).body.missingFields).toEqual(['label', 'category', 'payload'])
    expect((await send(CommitRevealAction, { label: 'L', category: 'gossip', payload: 'x' })).status).toBe(422)
    const locked = (await send(CommitRevealAction, { label: 'Tender', category: 'sealed_tender', payload: { bid: 100 } })).body.data
    const reveal = { operation: 'reveal', commitmentId: locked.record.id, saltHex: locked.saltHex }
    for (let i = 0; i < 6; i++)
      expect((await send(CommitRevealAction, reveal)).body.missingFields).toEqual(['payload'])
    expect((await send(CommitRevealAction, { ...reveal, payload: { bid: 100 } })).body.data.valid).toBe(true)
  })

  it('counts a control as in place only when told so, and needs the premium', async () => {
    expect((await send(InsuranceActuarialAction, {})).body.missingFields).toEqual(['annualPremiumEur'])
    const report = (await send(InsuranceActuarialAction, { annualPremiumEur: 9000, floodPumpsRedundant: 'false', canBusReadOnlyDiode: true })).body.data
    expect(report.missingControls).toContain('Floodplain polder pump redundancy')
    expect(report.missingControls).not.toContain('ISOBUS/CAN read-only hardware diode')
  })

  it('builds a revocation filter from the whole list or not at all', async () => {
    expect((await send(BloomRevocationAction, {})).body.missingFields).toEqual(['revokedIds'])
    const ids = Array.from({ length: 501 }, (_, i) => `key-${i}`)
    expect((await send(BloomRevocationAction, { revokedIds: ids })).body.error).toContain('0 to 500')
    expect((await send(BloomRevocationAction, { revokedIds: ids.slice(0, 500) })).body.data.revokedCount).toBe(500)
  })

  it('compares a proof only with the request it was told about', async () => {
    expect((await send(DpopVerifyAction, { proofJwt: 'a.b.c' })).body.missingFields).toEqual(['expectedHtm', 'expectedHtu'])
    expect((await send(DpopVerifyAction, { proofJwt: 'a.b.c', expectedHtm: 'POST', expectedHtu: 'https://openfarm.ing/api/x' })).status).toBe(401)
  })

  it('signs the artifact it was sent, to the last byte', async () => {
    expect((await send(SlsaAttestAction, {})).body.missingFields).toEqual(['artifactName', 'artifactContent', 'gitCommitSha'])
    const attested = (await send(SlsaAttestAction, { artifactName: 'pack.json', artifactContent: '{}\n', gitCommitSha: 'abc1234' })).body.data
    const check = async (rest: Record<string, unknown>) =>
      (await send(SlsaAttestAction, { operation: 'verify', payloadBase64: attested.payloadBase64, signatureBase64: attested.signatureBase64, ...rest })).body.data
    expect(await check({ expectedContent: '{}\n' })).toMatchObject({ valid: true, contentChecked: true })
    expect(await check({ expectedContent: '{}' })).toMatchObject({ valid: false, reason: 'artifact_digest_mismatch' })
    expect(await check({ expectedContent: '' })).toMatchObject({ valid: false, reason: 'artifact_digest_mismatch' })
    expect(await check({})).toMatchObject({ valid: true, contentChecked: false })
  })

  it('publishes no sample benchmark and issues no lease to a stand-in', async () => {
    expect((await send(CoopPrivacyBenchmarkAction, {})).body.missingFields).toEqual(['buckets'])
    const bucket = { regionGeohash5: 'u0x8q', metric: 'wheat_t_ha', distinctHoldings: 8, rawAverage: 8.4 }
    expect((await send(CoopPrivacyBenchmarkAction, { buckets: [bucket], minK: 2 })).status).toBe(422)
    expect((await send(CoopPrivacyBenchmarkAction, { buckets: Array.from({ length: 101 }, () => bucket) })).status).toBe(422)
    expect((await send(CoopPrivacyBenchmarkAction, { buckets: [bucket] })).body.data.publishedCount).toBe(1)

    expect((await send(SecretLeaseAction, {})).body.missingFields).toEqual(['prefix', 'subjectId', 'scope'])
    expect((await send(SecretLeaseAction, { prefix: 'x', subjectId: 'c1', scope: 'telemetry:write' })).status).toBe(422)
    expect((await send(SecretLeaseAction, { prefix: 'contractor', subjectId: 'c1', scope: 'telemetry:write' })).status).toBe(201)
  })

  it('passes no drill without knowing what the holding falls back on', async () => {
    const drill = async (body: Record<string, unknown>) => (await send(ChaosDrillAction, { optInConfirmed: true, ...body })).body.data
    expect((await send(ChaosDrillAction, { scenario: 'gnss_spoofing_failover', dryRun: true })).status).toBe(422)
    for (const scenario of ['gnss_spoof_spike', 'c2_latency_800ms', 'weather_api_503', 'ups_brownout'])
      expect(await drill({ scenario }), scenario).toMatchObject({ executed: true, status: 'not_assessed', recoverySeconds: null })
    expect((await drill({ scenario: 'gnss_spoof_spike', hasSecondaryImu: true })).status).toBe('passed')
    expect((await drill({ scenario: 'gnss_spoof_spike', hasSecondaryImu: 'false' })).status).toBe('degraded')
    expect((await drill({ scenario: 'c2_latency_800ms', hasHeartbeatDeadMan: false })).status).toBe('degraded')
  })

  it('mints a token only with the limits it was given', async () => {
    const mint = (caveats: unknown, subject: unknown = 'vet-1') => send(MacaroonCapabilityAction, { subject, caveats })
    expect((await send(MacaroonCapabilityAction, {})).body.missingFields).toEqual(['subject', 'caveats'])
    expect((await mint(['action=read'])).status).toBe(201)
    expect((await mint(['action=read'], '???')).status).toBe(422)
    // A limit that cannot be read must not be left off the token.
    expect((await mint(['action=read', { parcel: 'North' }])).status).toBe(422)
    expect((await mint(['action=read', 'expires_before=friday'])).status).toBe(422)
    expect((await mint([...Array.from({ length: 30 }, () => 'action=read'), 'parcel=North'])).status).toBe(422)
  })

  it('signs, seals and masks nothing it was not given', async () => {
    expect((await send(DetachedJwsManifestAction, {})).body.missingFields).toEqual(['filename', 'data'])
    expect((await send(DetachedJwsManifestAction, { operation: 'sign' })).body.missingFields).toEqual(['payload'])
    const signed = (await send(DetachedJwsManifestAction, { operation: 'sign', payload: ' a ' })).body.data
    expect((await send(DetachedJwsManifestAction, { operation: 'verify', payload: ' a ', detachedJws: signed.detachedJws })).body.data.valid).toBe(true)
    expect((await send(DetachedJwsManifestAction, { operation: 'verify', payload: 'a', detachedJws: signed.detachedJws })).body.data.valid).toBe(false)

    expect((await send(EnvelopeKmsAction, {})).body.missingFields).toEqual(['plaintext'])
    const envelope = (await send(EnvelopeKmsAction, { plaintext: 'Zeile\n' })).body.data
    expect((await send(EnvelopeKmsAction, { operation: 'open', envelope })).body.data.plaintext).toBe('Zeile\n')

    expect((await send(FpeAttestationAction, {})).body.missingFields).toEqual(['identifier'])
    expect((await send(FpeAttestationAction, { operation: 'attest', deviceId: 'dock-1' })).body.missingFields).toContain('signatureBase64')
    expect(() => setHoldingAttestationPolicy(8810, { minFirmwareVersion: '2.4.0', allowedMeasurementsSha256: ['abc'] })).toThrow('is not a SHA-256')
  })

  it('issues a receipt for a named action, over the exact text', async () => {
    expect((await send(SignedReceiptAction, {})).body.missingFields).toEqual(['action', 'target'])
    // An object used to be signed as the words "[object Object]".
    expect((await send(SignedReceiptAction, { action: 'a', target: 't', payload: { bid: 1 } })).status).toBe(422)
    const receipt = (await send(SignedReceiptAction, { action: 'a', target: 't', payload: 'text' })).body.data
    const verify = async (rest = {}) => (await send(SignedReceiptAction, { operation: 'verify', receipt, ...rest })).body.data
    expect(await verify({ expectedPayload: 'text' })).toEqual({ valid: true, payloadChecked: true })
    expect(await verify()).toEqual({ valid: true, payloadChecked: false })
    expect((await verify({ expectedPayload: 'other' })).valid).toBe(false)
    // What the security console sends.
    expect((await send(SignedReceiptAction, { operation: 'issue', action: 'security.console_attestation', target: 'farm:8810' })).status).toBe(201)
  })

  it('accepts no device clock it was not told', async () => {
    expect((await send(ClockCertGuardAction, {})).body.missingFields).toEqual(['deviceId', 'deviceTimestampMs'])
    expect((await send(ClockCertGuardAction, { deviceId: 'dock-1', deviceTimestampMs: Date.now() })).body.data.accepted).toBe(true)
    expect((await send(ClockCertGuardAction, { deviceId: 'dock-1', deviceTimestampMs: Date.now() - 60_000 })).body.data.direction).toBe('too_old')
  })

  it('moves a kill-switch only on a readable on or off', async () => {
    const switchTo = (rest: Record<string, unknown>) => send(FeatureKillSwitchUpdateAction, { featureKey: 'autonomous_herding', ...rest })
    const running = () => isHoldingFeatureEnabled('autonomous_herding', 8810).enabled
    expect((await switchTo({ enabled: 'false' })).status).toBe(200)
    expect(running()).toBe(false)
    // Neither of these says on, and both used to answer 200.
    expect((await switchTo({ enabled: 'maybe' })).status).toBe(422)
    expect((await switchTo({})).status).toBe(422)
    expect(running()).toBe(false)
    expect((await switchTo({ enabled: true })).status).toBe(200)
    expect(running()).toBe(true)
  })

  it('onboards only a kind of edge device it knows', async () => {
    const unknown = await send(EdgeBootstrapAction, { deviceClass: 'toaster', label: 'Dock' })
    expect(unknown.status).toBe(422)
    expect(unknown.body.message).toContain('ofr1_rover')
    expect((await send(EdgeBootstrapAction, { label: 'Dock' })).body.missingFields).toEqual(['deviceClass'])
    expect((await send(EdgeBootstrapAction, { deviceClass: 'silo_sensor' })).status).toBe(201)
    expect((await send(EdgeEnrollAction, {})).status).toBe(422)
    expect((await send(EdgeRotateKeyAction, { deviceId: 'dock-1' })).body.missingFields).toEqual(['newPublicKeyPem'])
    expect((await send(EdgeRotateKeyAction, { deviceId: 'dock-1', revoke: 'yes' })).status).toBe(422)
  })

  it('counts only devices in use towards the holding\'s limit', () => {
    const farmId = 8811
    const enroll = (deviceId: string) => {
      const { publicKey, privateKey } = generateKeyPairSync('ed25519')
      const { token } = issueEdgeBootstrapToken({ farmId, deviceClass: 'silo_sensor', label: deviceId })
      return enrollEdgeDevice({
        bootstrapToken: token,
        deviceId,
        publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
        challengeSignatureBase64Url: signEdgeEnrollmentChallenge(token, deviceId, privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()),
      })
    }
    for (let i = 0; i < 100; i++)
      expect(enroll(`silo-${i}`).ok).toBe(true)
    expect(enroll('silo-new')).toEqual({ ok: false, reason: 'farm_device_limit_reached' })
    expect(revokeEdgeDevice(farmId, 'silo-7')).toBe(true)
    expect(enroll('silo-new').ok).toBe(true)
    expect(enroll('silo-newer').ok).toBe(false)
  })

  it('takes evidence up to the size it states, which the server lets through', async () => {
    const photo = (bytes: number) => {
      const file = Buffer.alloc(bytes, 0x20)
      file.set([0xFF, 0xD8, 0xFF, 0xDA])
      return file.toString('base64')
    }
    const largest = photo(MAX_EVIDENCE_BYTES)
    expect(JSON.stringify({ base64: largest, stripExif: true, includeBase64: false }).length).toBeLessThan(serverConfig.maxRequestBodySize)
    expect((await send(EvidenceSanitizeAction, { base64: largest })).body.data.originalBytes).toBe(MAX_EVIDENCE_BYTES)
    const tooLarge = await send(EvidenceSanitizeAction, { base64: photo(MAX_EVIDENCE_BYTES + 1) })
    expect(tooLarge.status).toBe(413)
    expect(tooLarge.body.detail).toContain('750 kB')
    expect((await send(EvidenceSanitizeAction, { base64: `data:image/jpeg;base64,${photo(99)}` })).body.code).toBe('invalid_base64')
    expect((await send(EvidenceSanitizeAction, { base64: photo(99), includeBase64: 'false' })).body.data.sanitizedBase64).toBeUndefined()
  })

  it('checks a licence only when it is given one', async () => {
    expect((await send(EdgeEntitlementAction, { operation: 'verify' })).body.missingFields).toEqual(['token'])
    expect((await send(EdgeEntitlementAction, { operation: 'verfy', token: 'a.b.c' })).status).toBe(422)
  })
})
