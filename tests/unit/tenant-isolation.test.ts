import { describe, expect, it } from 'bun:test'
import { SprayJournalAction } from '../../app/Actions/Agronomy/SprayComplianceAction'
import { HerdRegisterExportAction } from '../../app/Actions/Dashboard/HerdManageAction'
import { HoldingStreamAction, WebhookIndexAction } from '../../app/Actions/Integrations/WebhookManageAction'
import PredatorDossierAction from '../../app/Actions/Security/PredatorDossierAction'
import { TeamIndexAction } from '../../app/Actions/Team/TeamAccessAction'
import { createFarmApiKey, revokeFarmApiKey, rotateFarmApiKey } from '../../app/Support/integrations/scoped-keys'
import { deleteHoldingWebhook, listWebhooksForFarm, registerHoldingWebhook, rotateHoldingWebhookSecret } from '../../app/Support/integrations/webhooks'
import { publishHoldingEvent, recentHoldingEvents } from '../../app/Support/realtime/stream-hub'
import { grantFarmTeamAccess, listTeamGrants, revokeFarmTeamAccess } from '../../app/Support/team/access'

function anonRequest() {
  return {
    url: 'https://openfarm.ing/api/test',
    headers: new Headers(),
    get() {
      return undefined
    },
    getParam() {
      return '1'
    },
  } as unknown as RequestInstance
}

describe('Multi-Tenant Holding Isolation Matrix (Wave 5)', () => {
  it('isolates SSE buffers strictly per holding ID', () => {
    publishHoldingEvent(7001, 'incident.created', { secret: 'farm-7001-only' })
    const farm2Events = recentHoldingEvents(7002)
    expect(farm2Events.some(e => JSON.stringify(e.data).includes('farm-7001-only'))).toBe(false)
  })

  it('prevents cross-holding mutation or deletion of webhooks, API keys, and team grants', () => {
    const hook = registerHoldingWebhook({ farmId: 7101, label: 'F1 Hook', url: 'https://f1.example.de/hook', events: ['*'] })
    expect(hook.ok).toBe(true)
    if (hook.ok) {
      expect(listWebhooksForFarm(7102).some(h => h.id === hook.subscription.id)).toBe(false)
      expect(rotateHoldingWebhookSecret(7102, hook.subscription.id).ok).toBe(false)
      expect(deleteHoldingWebhook(7102, hook.subscription.id)).toBe(false)
    }

    const key = createFarmApiKey({ farmId: 7101, userId: 1, label: 'F1 Key', scopes: ['fmis:read'] })
    expect(rotateFarmApiKey(7102, key.record.id).ok).toBe(false)
    expect(revokeFarmApiKey(7102, key.record.id)).toBe(false)

    const grant = grantFarmTeamAccess({
      farmId: 7101,
      email: 'advisor@example.de',
      displayName: 'Advisor',
      role: 'agronomist',
      invitedByUserId: 1,
    })
    expect(grant.ok).toBe(true)
    if (grant.ok) {
      expect(listTeamGrants(7102).some(g => g.id === grant.grant.id)).toBe(false)
      expect(revokeFarmTeamAccess(7102, grant.grant.id)).toBe(false)
    }
  })

  it('rejects unauthenticated requests with HTTP 401 across all Wave 5 private endpoints', async () => {
    const actions = [
      TeamIndexAction,
      WebhookIndexAction,
      HoldingStreamAction,
      SprayJournalAction,
      PredatorDossierAction,
      HerdRegisterExportAction,
    ]
    for (const action of actions) {
      const res = await action.handle(anonRequest())
      expect(res.status, `${action.name} must require authentication`).toBe(401)
    }
  })
})
