import { describe, expect, it } from 'bun:test'
import FanOutSecurityIncident from '../../app/Actions/FanOutSecurityIncident'
import FanOutSecurityIncidentUpdated from '../../app/Actions/FanOutSecurityIncidentUpdated'
import { listWebhookReceiptsForFarm, registerHoldingWebhook } from '../../app/Support/integrations/webhooks'
import { recentHoldingEvents } from '../../app/Support/realtime/stream-hub'

// The control room's address is on `.invalid`, which never resolves, so a
// delivery is attempted and recorded as failed without leaving the machine.
function holdingWithControlRoom(farmId: number): void {
  const registered = registerHoldingWebhook({ farmId, label: 'Control room', url: 'https://control-room.invalid/hook', events: ['incident.created', 'incident.escalated'] })
  expect(registered.ok).toBe(true)
}

const run = (action: { handle: unknown }, payload: Record<string, unknown>) => (action.handle as (p: Record<string, unknown>) => Promise<unknown>)(payload)
const streamed = (farmId: number) => recentHoldingEvents(farmId).map(e => e.event)
const delivered = (farmId: number) => listWebhookReceiptsForFarm(farmId).filter(r => r.subscriptionId.startsWith('wh_')).map(r => r.event).reverse()

describe('security incident fan-out', () => {
  it('streams every new incident and calls the control room only for a serious one', async () => {
    const farmId = 97_301
    holdingWithControlRoom(farmId)
    await run(FanOutSecurityIncident, { farm_id: farmId, id: 1, severity: 'low', status: 'open' })
    await run(FanOutSecurityIncident, { farm_id: farmId, id: 2, severity: 'critical', status: 'open' })
    expect(streamed(farmId)).toEqual(['incident.created', 'incident.created'])
    expect(delivered(farmId)).toEqual(['incident.created'])
  })

  it('names each status change and escalates to the control room', async () => {
    const farmId = 97_302
    holdingWithControlRoom(farmId)
    const changes = [['open', 'verifying'], ['verifying', 'escalated'], ['escalated', 'resolved'], ['open', 'dismissed']]
    for (const [previous_status, status] of changes)
      await run(FanOutSecurityIncidentUpdated, { farm_id: farmId, id: 1, severity: 'medium', status, previous_status })
    expect(streamed(farmId)).toEqual(['incident.updated', 'incident.escalated', 'incident.resolved', 'incident.dismissed'])
    expect(delivered(farmId)).toEqual(['incident.escalated'])
  })

  it('does not announce an old status again when something else about the incident changes', async () => {
    const farmId = 97_303
    await run(FanOutSecurityIncidentUpdated, { farm_id: farmId, id: 1, severity: 'high', status: 'escalated', previous_status: 'escalated', summary: 'Two people at the barn' })
    await run(FanOutSecurityIncidentUpdated, { farm_id: farmId, id: 2, status: 'resolved' })
    expect(streamed(farmId)).toEqual(['incident.updated', 'incident.updated'])
    expect(JSON.stringify(recentHoldingEvents(farmId))).not.toContain('Two people')
  })

  it('sends nothing for a payload with no holding', async () => {
    await run(FanOutSecurityIncident, { farm_id: 0, severity: 'critical' })
    await run(FanOutSecurityIncident, { severity: 'critical' })
    expect(streamed(0)).toEqual([])
  })
})
