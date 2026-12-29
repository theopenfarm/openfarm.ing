import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import process from 'node:process'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { enrollEdgeDevice, issueEdgeBootstrapToken, listEdgeDevices, signEdgeEnrollmentChallenge } from '../../app/Support/security/edge-enrollment'
import { grantFarmTeamAccess } from '../../app/Support/team/access'
import { holding, submit, visitor } from '../support/console-visitor'
import { unbalancedTags } from '../support/html-balance'
import { renderPage } from '../support/render-page'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

const owner = await visitor('owner@example.test')
const farm = await holding(owner, 'Hillside', [{ name: 'Top', hectares: 12 }, { name: 'Resting', hectares: 3 }])
const show = (page: string, token = owner.token) => renderPage(`dashboard/${page}`, { token, query: `farm=${farm.id}` })

// A lost or stolen device can be shut out from the page that lists it.
const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const pem = { public: publicKey.export({ type: 'spki', format: 'pem' }).toString(), private: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() }
const { token } = issueEdgeBootstrapToken({ farmId: farm.id, deviceClass: 'dock_v2', label: 'Dock', issuedByUserId: owner.id })
const enrolled = enrollEdgeDevice({ bootstrapToken: token, deviceId: 'dock-yard-1', publicKeyPem: pem.public, challengeSignatureBase64Url: signEdgeEnrollmentChallenge(token, 'dock-yard-1', pem.private) })
assert(enrolled.ok, JSON.stringify(enrolled))
assert((await show('security')).includes('name="deviceId" value="dock-yard-1"'))
const watch = await visitor('watch@example.test')
assert(grantFarmTeamAccess({ farmId: farm.id, email: watch.email, displayName: 'Watch', role: 'night_watch', fieldIds: null, invitedByUserId: owner.id }).ok)
assert(!(await show('security', watch.token)).includes('name="deviceId"'), 'who may not revoke is not offered it')
const statusOf = () => listEdgeDevices(farm.id).find(device => device.deviceId === 'dock-yard-1')?.status
await submit('/api/security/devices/rotate', { farm_id: farm.id, deviceId: 'dock-yard-1' }, { token: watch.token })
assert.equal(statusOf(), 'active', 'and is refused')
const unknown = await submit('/api/security/devices/rotate', { farm_id: farm.id, deviceId: 'no-such-device' }, { token: owner.token })
assert.match(String(unknown.headers.get('Location')), /e=device/)
const revoked = await submit('/api/security/devices/rotate', { farm_id: farm.id, deviceId: 'dock-yard-1' }, { token: owner.token })
assert.match(String(revoked.headers.get('Location')), /ok=device_revoked/)
assert.equal(statusOf(), 'revoked')
assert(!(await show('security')).includes('name="deviceId"'), 'a revoked device has no button left')

// The number of fields waiting for a flight is the number a flight can be booked for.
await db.updateTable('fields').set({ status: 'fallow' } as any).where('id', '=', farm.fields[1]!).execute()
const flights = await show('flights')
assert(flights.includes('On 1 field') && !flights.includes('On 2 fields'))

// Changing a season is a row of its own under the season, and the table stays whole.
assert.equal((await submit('/api/dashboard/seasons', { farm_id: farm.id, field_id: farm.fields[0]!, year: 2026, crop: 'Rye' }, { token: owner.token })).status, 303)
const seasons = await show('seasons')
assert.deepEqual(unbalancedTags(seasons), [])
assert.match(seasons, /<tr class="console-table-edit">\s*<td colspan="7">/)
assert.match(seasons, /data-confirm="Delete the 2026 season for Top\?/)

// Every table that scrolls can be reached and named without a mouse, and the rules' country is said.
for (const page of ['seasons', 'security', 'herding', 'fleet', 'sustainability', 'weather', 'portfolio']) {
  const html = await show(page)
  for (const [tag] of html.matchAll(/<div class="console-table-wrap"[^>]*>/g))
    assert.match(tag, /role="region" tabindex="0" aria-label="[^"]+"/, page)
  assert.equal(html.includes('{t:dashboard.rulesBasis}'), ['herding', 'sustainability', 'weather'].includes(page), page)
}

console.log(JSON.stringify({ oracle: 'console-odds' }))
