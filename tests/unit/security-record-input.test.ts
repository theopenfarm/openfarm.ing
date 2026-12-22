import { describe, expect, it } from 'bun:test'
import { AiActDecisionRecordAction, ConsentLedgerAction, LoneWorkerAction } from '../../app/Actions/Fleet/Wave13SecurityOpsAction'
import { createFarmApiKey } from '../../app/Support/integrations/scoped-keys'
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
})
