import type { SecurityOverview } from '../../app/Support/security/incidents'
import { generateKeyPairSync, sign } from 'node:crypto'
import { describe, expect, it } from 'bun:test'
import { enrollEdgeDevice, issueEdgeBootstrapToken, revokeEdgeDevice } from '../../app/Support/security/edge-enrollment'
import { recordHoldingAudit } from '../../app/Support/security/holding-audit'
import { ASSUMED_ANNUAL_PREMIUM_EUR, evaluateInsuranceActuarialPosture, holdingActuarialInput } from '../../app/Support/security/insurance-actuarial'
import { startLoneWorkerSession } from '../../app/Support/security/lone-worker-safety'

/**
 * The one reading of a holding the dashboard, the security console and
 * `buddy ops:resilience` all grade it on.
 */
type Sensor = SecurityOverview['sensors'][number]
const sensor = (kind: string, status = 'online', batteryPercent = 100) => ({ kind, status, batteryPercent }) as unknown as Sensor
const overview = (sensors: Sensor[], mode = 'working_day') => ({
  sensors,
  mode,
  zone: { zoneDigestSha256: 'a'.repeat(64) },
}) as unknown as SecurityOverview

describe('holdingActuarialInput', () => {
  it('counts a dedicated fire camera as fire watch, and only while it is online', () => {
    const farmId = 9301
    for (const kind of ['fire_thermal', 'silo_thermal', 'thermal_camera'])
      expect(holdingActuarialInput(farmId, overview([sensor(kind)])).wildfireMonitoringActive).toBe(true)
    expect(holdingActuarialInput(farmId, overview([sensor('fire_thermal', 'offline')])).wildfireMonitoringActive).toBe(false)
    expect(holdingActuarialInput(farmId, overview([sensor('gate_contact')])).wildfireMonitoringActive).toBe(false)
  })

  it('credits only what something on the holding measures', () => {
    const farmId = 9302
    expect(holdingActuarialInput(farmId, overview([sensor('gate_contact')]))).toMatchObject({
      farmId,
      annualPremiumEur: ASSUMED_ANNUAL_PREMIUM_EUR,
      // One kind of sensor has nothing to confirm it, and an empty trail proves nothing.
      perimeterFusionActive: false,
      hashChainedAuditVerified: false,
      canBusReadOnlyDiode: null,
      biosecurityLockActive: null,
      floodPumpsRedundant: null,
      offlineIslandBackupReady: null,
    })
    // A battery behind the dock says nothing about a cold store.
    expect(holdingActuarialInput(farmId, overview([sensor('ups_power')])).coldStorageTelemetryActive).toBe(false)
    expect(holdingActuarialInput(farmId, overview([sensor('silo_thermal')])).coldStorageTelemetryActive).toBe(true)
    const two = [sensor('gate_contact'), sensor('thermal_camera')]
    expect(holdingActuarialInput(farmId, overview(two)).perimeterFusionActive).toBe(true)
    expect(holdingActuarialInput(farmId, overview([two[0]!, sensor('thermal_camera', 'offline')])).perimeterFusionActive).toBe(false)
    recordHoldingAudit(farmId, { actor: 'owner@farm.test', action: 'mode_change', target: 'holding:9302' })
    expect(holdingActuarialInput(farmId, overview([])).hashChainedAuditVerified).toBe(true)
  })

  it('leaves what nothing measures out of the score', () => {
    const report = evaluateInsuranceActuarialPosture(holdingActuarialInput(9305, overview([])))
    expect(report).toMatchObject({ resilienceScore: 0, grade: 'C', controlsEnabled: 0, controlsTotal: 6 })
    expect(report.unmeasuredControls).toHaveLength(4)
  })

  it('counts a pinned dock until it is revoked', () => {
    const farmId = 9303
    expect(holdingActuarialInput(farmId, overview([])).mtlsDockPinningEnabled).toBe(false)
    const deviceId = `dock-actuarial-${farmId}`
    const keys = generateKeyPairSync('ed25519')
    const boot = issueEdgeBootstrapToken({ farmId, deviceClass: 'dock_v2', label: 'Main dock' })
    const enrolled = enrollEdgeDevice({
      bootstrapToken: boot.token,
      deviceId,
      publicKeyPem: keys.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      challengeSignatureBase64Url: sign(null, Buffer.from(`openfarming-edge-enroll:v1:${boot.token}:${deviceId}`), keys.privateKey).toString('base64url'),
    })
    expect(enrolled.ok).toBe(true)
    expect(holdingActuarialInput(farmId, overview([])).mtlsDockPinningEnabled).toBe(true)
    expect(revokeEdgeDevice(farmId, deviceId)).toBe(true)
    expect(holdingActuarialInput(farmId, overview([])).mtlsDockPinningEnabled).toBe(false)
  })

  it('counts the dead-man switch once the holding runs lone-worker sessions', () => {
    const farmId = 9304
    expect(holdingActuarialInput(farmId, overview([])).loneWorkerDeadManEnabled).toBe(false)
    const started = startLoneWorkerSession({ farmId, workerId: 'worker@farm.test', taskType: 'forestry_chainsaw', locationLabel: 'South timber', checkInIntervalMinutes: 20, ropsAndPtoChecked: true })
    expect(started.ok).toBe(true)
    expect(holdingActuarialInput(farmId, overview([])).loneWorkerDeadManEnabled).toBe(true)
  })
})
