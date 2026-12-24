import assert from 'node:assert/strict'
import process from 'node:process'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { createFarmApiKey, ENDED_KEY_DAYS, listFarmApiKeys, pruneEndedApiKeys, revokeFarmApiKey } from '../../app/Support/integrations/scoped-keys'
import { pauseWebhooksOfFormerMembers } from '../../app/Support/integrations/webhook-creators'
import { listWebhooksForFarm, registerHoldingWebhook } from '../../app/Support/integrations/webhooks'
import { issueEdgeBootstrapToken } from '../../app/Support/security/edge-enrollment'
import { listHoldingAudit } from '../../app/Support/security/holding-audit'
import { opsKvGet } from '../../app/Support/sqlite-kv'
import { noteCredentialCheck } from '../../app/Support/step-up'
import { ENDED_GRANT_DAYS, grantFarmTeamAccess, listDelegatedGrantsForEmail, listTeamGrants, pruneEndedGrants, revokeFarmTeamAccess } from '../../app/Support/team/access'
import { holding, submit, visitor } from '../support/console-visitor'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

/** What somebody set up on a holding does not outlive their access to it. */
const owner = await visitor('owner@example.test')
const helper = await visitor('helper@example.test')
const farm = await holding(owner, 'Hillside', [{ name: 'Top', hectares: 5 }])
const url = 'https://hooks.example.com/farm'
const hook = (userId: number, label: string) => {
  const made = registerHoldingWebhook({ farmId: farm.id, label, url, events: ['incident.created'], userId })
  assert(made.ok)
  return made.subscription.id
}
const stateOf = (id: string) => {
  const found = listWebhooksForFarm(farm.id).find(sub => sub.id === id)!
  return [found.active, found.pausedReason ?? null]
}

const granted = grantFarmTeamAccess({ farmId: farm.id, email: helper.email, displayName: 'Helper', role: 'co_manager', invitedByUserId: owner.id })
assert(granted.ok)
const theirs = hook(helper.id, 'Theirs')
const mine = hook(owner.id, 'Mine')
assert.equal(await pauseWebhooksOfFormerMembers(farm.id), 0, 'nothing is paused while they work here')

// 1. Revoked over the page: their webhook stops, their unused device token ends, and the page says so.
const boot = issueEdgeBootstrapToken({ farmId: farm.id, deviceClass: 'dock_v2', label: 'Dock', issuedByUserId: helper.id })
const kept = issueEdgeBootstrapToken({ farmId: farm.id, deviceClass: 'dock_v2', label: 'Dock 2', issuedByUserId: owner.id })
const revoke = await submit(`/api/team/grants/${granted.grant.id}/revoke`, { farm_id: farm.id }, { token: owner.token })
assert.match(String(revoke.headers.get('location')), /ok=revoked_webhooks/)
assert.deepEqual(stateOf(theirs), [false, 'creator_left'])
assert.deepEqual(stateOf(mine), [true, null], 'the owner\'s own keeps running')
assert(listHoldingAudit(farm.id, 20).some(entry => entry.action === 'webhook.paused' && entry.target === theirs))
assert.equal(opsKvGet('edge_enroll_boot', boot.tokenHash), null, 'their token opens nothing')
assert(opsKvGet('edge_enroll_boot', kept.tokenHash), 'the owner\'s still does')

// 2. Whoever resumes it takes it over, so the daily check leaves it running.
const resumed = await submit(`/api/integrations/webhooks/${theirs}/action`, { farm_id: farm.id, op: 'resume' }, { token: owner.token, json: true })
assert.equal(resumed.status, 200)
assert.equal(await pauseWebhooksOfFormerMembers(farm.id), 0)
assert.deepEqual(stateOf(theirs), [true, null])

// 3. A grant that simply ran out is found by the daily check.
const second = hook(helper.id, 'Theirs again')
assert.equal(await pauseWebhooksOfFormerMembers(farm.id), 1)
assert.deepEqual(stateOf(second), [false, 'creator_left'])

// 4. Giving access and minting keys ask who is at the keyboard; a form goes there and back.
const invite = () => submit('/api/team/grants', { farm_id: farm.id, email: 'new@example.test', role: 'contractor' }, { token: owner.token })
assert.match(String((await invite()).headers.get('location')), /^(http:\/\/localhost)?\/account\/confirm\?next=%2Fdashboard%2Fteam/)
assert.equal(listTeamGrants(farm.id).filter(grant => grant.email === 'new@example.test').length, 0)
noteCredentialCheck(owner.token, owner.id)
assert.match(String((await invite()).headers.get('location')), /ok=invited/)

// 5. Ended grants and keys go a year later, with the address in them. What still runs stays.
const DAY = 86_400_000
const old = createFarmApiKey({ farmId: farm.id, userId: owner.id, label: 'Old', scopes: ['fmis:read'] })
const live = createFarmApiKey({ farmId: farm.id, userId: owner.id, label: 'Live', scopes: ['fmis:read'], expiresInDays: 365 })
assert(revokeFarmApiKey(farm.id, old.record.id))
assert.deepEqual([pruneEndedGrants(Date.now() + (ENDED_GRANT_DAYS - 1) * DAY), pruneEndedApiKeys(Date.now() + (ENDED_KEY_DAYS - 1) * DAY)], [0, 0])
assert.equal(pruneEndedGrants(Date.now() + (ENDED_GRANT_DAYS + 1) * DAY), 1)
assert.equal(pruneEndedApiKeys(Date.now() + (ENDED_KEY_DAYS + 1) * DAY), 1)
assert.deepEqual(listTeamGrants(farm.id).map(grant => grant.email), ['new@example.test'])
assert.deepEqual(listFarmApiKeys(farm.id).map(key => key.id), [live.record.id])
assert.equal(opsKvGet('team:email_index', helper.email), null, 'the address is gone from the index')

// 6. Looking up somebody without a grant is remembered, not searched for every time, and a later grant is still found.
assert.deepEqual(listDelegatedGrantsForEmail('nobody@example.test'), [])
assert.deepEqual(opsKvGet('team:email_index', 'nobody@example.test'), [])
const late = grantFarmTeamAccess({ farmId: farm.id, email: 'nobody@example.test', displayName: 'N', role: 'contractor', invitedByUserId: owner.id })
assert(late.ok)
assert.equal(listDelegatedGrantsForEmail('nobody@example.test').length, 1)
assert(revokeFarmTeamAccess(farm.id, late.grant.id))

assert.equal((await db.selectFrom('farms').select(['id']).execute()).length, 1)
console.log(JSON.stringify({ oracle: 'former-members' }))
