import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { Auth, authCookieName } from '@stacksjs/auth'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { getAlertRoutingRule, saveAlertRoutingRule } from '../../app/Support/notifications/alert-routing'
import { listHoldingAudit } from '../../app/Support/security/holding-audit'
import { getHoldingDuressPins } from '../../app/Support/security/resilience'
import { noteCredentialCheck } from '../../app/Support/step-up'
import { grantFarmTeamAccess } from '../../app/Support/team/access'
import { renderPage } from '../support/render-page'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
await injectGlobalAutoImports()

const seed = new Database(privateDatabase, { readwrite: true })
seed.exec(`
  INSERT INTO users(id, name, email, password, email_verified_at) VALUES (1, 'Owner', 'owner@farm.test', 'x', '2026-01-01 00:00:00'), (2, 'Helper', 'helper@farm.test', 'x', '2026-01-01 00:00:00');
  INSERT INTO farms(id, user_id, name, slug) VALUES (1, 1, 'Home farm', 'home');
`)
assert(grantFarmTeamAccess({ farmId: 1, email: 'helper@farm.test', displayName: 'Helper', role: 'co_manager', invitedByUserId: 1 }).ok)
const tokens = await Promise.all([1, 2].map(async id => String((await Auth.loginUsingId(id))!.token)))
const confirmed = (user: 1 | 2) => noteCredentialCheck(tokens[user - 1]!, user)

async function send(user: 1 | 2, path: string, body: Record<string, unknown> | null = null, as: 'json' | 'form' = 'json') {
  const response = await serverResponse(new Request(`http://localhost${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Accept': as === 'json' ? 'application/json' : 'text/html',
      'Content-Type': as === 'json' ? 'application/json' : 'application/x-www-form-urlencoded',
      'Origin': 'http://localhost',
      'Sec-Fetch-Site': 'same-origin',
      'X-Forwarded-For': '203.0.113.77',
      'Cookie': `${authCookieName()}=${tokens[user - 1]}`,
    },
    body: body ? (as === 'json' ? JSON.stringify(body) : new URLSearchParams(body as Record<string, string>).toString()) : undefined,
  }))
  assert(response instanceof Response)
  return { status: response.status, text: await response.text(), location: response.headers.get('location') }
}
const audit = () => listHoldingAudit(1, 200).toSorted((a, b) => a.seq - b.seq)
const PINS = '/api/security/pins'
const KEYPAD = '/api/security/duress-check'
const disarmPin = '246810'
const duressPin = '975310'

// 1. Only the owner sets them, after confirming, and only sound ones.
assert.equal((await send(1, KEYPAD, { pin: disarmPin })).status, 412, 'no PIN yet')
assert.equal((await send(1, PINS, { disarm_pin: disarmPin })).status, 403, 'the owner has to confirm first')
confirmed(1)
confirmed(2)
assert.equal((await send(2, PINS, { disarm_pin: disarmPin })).status, 403, 'a co-manager cannot, confirmed or not')
for (const body of [{}, { disarm_pin: '12345' }, { disarm_pin: 'abcdef' }, { disarm_pin: disarmPin, duress_pin: disarmPin }, { disarm_pin: disarmPin, duress_pin: '12' }])
  assert.equal((await send(1, PINS, body)).status, 422, JSON.stringify(body))
assert.equal(getHoldingDuressPins(1), null, 'nothing was saved')

// 2. With and without a duress PIN, saving looks the same everywhere.
const withoutDuress = await send(1, PINS, { disarm_pin: disarmPin })
const plainEntry = audit().at(-1)!
const withDuress = await send(1, PINS, { disarm_pin: disarmPin, duress_pin: duressPin })
const pairEntry = audit().at(-1)!
assert.deepEqual([withoutDuress.status, withoutDuress.text], [withDuress.status, withDuress.text])
assert.equal(plainEntry.action, 'security.disarm_pin_changed')
assert.deepEqual([pairEntry.action, pairEntry.target, pairEntry.metadata, pairEntry.actor], [plainEntry.action, plainEntry.target, plainEntry.metadata, plainEntry.actor])
const stored = JSON.stringify(getHoldingDuressPins(1))
assert(!stored.includes(disarmPin) && !stored.includes(duressPin), 'only hashes are kept')

// 3. Either PIN disarms, with the same answer and the same audit entry.
async function disarm(pin: string, as: 'json' | 'form') {
  assert.equal((await send(1, '/api/security/mode', { mode: 'away_holiday' })).status, 200)
  const startedAt = performance.now()
  const answer = await send(2, KEYPAD, { pin }, as)
  const ms = performance.now() - startedAt
  const entry = audit().findLast(item => item.metadata.via === 'pin')!
  const mode = (await db.selectFrom('perimeter_zones').select(['security_mode']).where('farm_id', '=', 1).where('superseded_by_id', 'is', null).executeTakeFirst())?.security_mode
  return { answer, ms, mode, entry: { actor: entry.actor, action: entry.action, target: entry.target, metadata: entry.metadata, ip: entry.ipMasked } }
}
const normal = await disarm(disarmPin, 'json')
const forced = await disarm(duressPin, 'json')
assert.deepEqual([normal.answer.status, normal.mode], [200, 'working_day'])
assert.deepEqual({ ...forced, ms: 0 }, { ...normal, ms: 0 })
assert(normal.ms >= 250 && forced.ms >= 250, 'both take the same fixed time')
assert.deepEqual(normal.entry.metadata, { from: 'away_holiday', to: 'working_day', via: 'pin' })
assert.equal(normal.entry.actor, 'helper@farm.test')
const page = await disarm(disarmPin, 'form')
assert.equal(page.answer.location, '/dashboard/security?ok=mode&farm=1')
assert.deepEqual((await disarm(duressPin, 'form')).answer, page.answer)
assert.equal((await send(2, KEYPAD, { pin: '000000' }, 'form')).location, '/dashboard/security?e=pin&farm=1')

// 4. The alarm is raised and held, and no action on site admits that it exists.
let alarm: { id: number, legal_hold: unknown } | undefined
for (const deadline = Date.now() + 5_000; !Number(alarm?.legal_hold) && Date.now() < deadline;) {
  alarm = await db.selectFrom('security_incidents').select(['id', 'legal_hold']).where('threat_kind', '=', 'duress_coercion').executeTakeFirst() as typeof alarm
  await new Promise(resolve => setTimeout(resolve, 25))
}
assert(alarm && Number(alarm.legal_hold) === 1, 'the duress PIN raises an incident under legal hold')
const missing = 999_999
const probes: [string, (id: number) => Promise<{ status: number, text: string }>][] = [
  ['evidence', id => send(1, `/api/security/incidents/${id}/evidence`)],
  ['release', id => send(1, `/api/security/incidents/${id}/legal-hold`, { legal_hold: false })],
  ['lock', id => send(1, `/api/security/incidents/${id}/legal-hold`, { legal_hold: true, case_ref: 'POL-1' })],
  ['respond', id => send(1, `/api/security/incidents/${id}/respond`, { action: 'dismiss' })],
  ['dossier', id => send(1, `/api/security/predator-dossier/${id}`)],
]
// Every refusal carries its own request ID; the rest must not differ.
const answered = async (reply: Promise<{ status: number, text: string }>) => {
  const { text, ...rest } = await reply
  return { ...rest, text: text.replace(/,"request_id":"[^"]*"/, '') }
}
for (const [name, probe] of probes)
  assert.deepEqual(await answered(probe(alarm.id)), await answered(probe(missing)), `${name}: a hidden alarm answers like one that does not exist`)
const exported = await send(1, '/api/account/gdpr-export')
assert.equal(exported.status, 200)
assert(!/duress/i.test(exported.text), 'the account export does not mention it')
assert(!exported.text.includes(`"incident:${alarm.id}"`), 'nor by its number')

// 5. Three days later the owner can put it in evidence.
await db.updateTable('security_incidents').set({ created_at: new Date(Date.now() - 73 * 3_600_000).toISOString().slice(0, 19).replace('T', ' ') }).where('threat_kind', '=', 'duress_coercion').execute()
confirmed(1)
assert.equal((await send(1, `/api/security/incidents/${alarm.id}/evidence`)).status, 200)
assert.match((await send(1, '/api/account/gdpr-export')).text, /duress_coercion/, 'and the export is complete again')

// 6. The owner reads on the form whether the second PIN would reach anybody.
const ownerPage = () => renderPage('dashboard/security', { token: tokens[0]!, query: 'farm=1' })
assert((await ownerPage()).includes('{t:securityConsole.duressReachesNobody}'))
saveAlertRoutingRule({ ...getAlertRoutingRule(1), deputyEmail: 'deputy@farm.test' })
assert((await ownerPage()).includes('{t:securityConsole.duressReaches}'))

console.log(JSON.stringify({ oracle: 'disarm-pins' }))
