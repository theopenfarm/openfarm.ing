import assert from 'node:assert/strict'
import process from 'node:process'
import { Auth, authCookieName, IMPERSONATION_HEADER } from '@stacksjs/auth'
import { assignRole } from '@stacksjs/auth/rbac'
import { database } from '@stacksjs/config'
import { db, verifyAuditChain } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import {
  addArableOrchardHolding,
  addLivestockHolding,
  configuredAdminEmails,
  DEMO_ADOPTER_EMAIL,
  DEMO_LIVESTOCK_OWNER_EMAIL,
  DEMO_LOGIN,
  enrichDemonstrationOperations,
  seedLocalAdminAccounts,
} from '../../app/Support/demo-holdings'
import { holdingSseSubscriberCount } from '../../app/Support/realtime/stream-hub'
import { listHoldingAudit } from '../../app/Support/security/holding-audit'
import { IMPERSONATION_COOKIE } from '../../app/Support/impersonation'
import { noteCredentialCheck } from '../../app/Support/step-up'
import { unbalancedTags } from '../support/html-balance'
import { renderPage } from '../support/render-page'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()

await injectGlobalAutoImports()

async function dispatchRequest(request: Request): Promise<Response> {
  const res = await serverResponse(request)
  assert(res instanceof Response)
  return res
}

// 1. Seed demo holdings + accounts + configured admins (with platform super-admin role).
assert.equal(await addLivestockHolding(), true)
assert.equal(await addArableOrchardHolding(), true)
await enrichDemonstrationOperations()
const expectedAdmins = configuredAdminEmails()
await seedLocalAdminAccounts('test-admin-password-123')

const admin = await db.selectFrom('users').selectAll().where('email', '=', expectedAdmins[0]!.email).executeTakeFirst() as any
const demoArableOwner = await db.selectFrom('users').selectAll().where('email', '=', DEMO_LOGIN).executeTakeFirst() as any
const demoLivestockOwner = await db.selectFrom('users').selectAll().where('email', '=', DEMO_LIVESTOCK_OWNER_EMAIL).executeTakeFirst() as any
const demoAdopter = await db.selectFrom('users').selectAll().where('email', '=', DEMO_ADOPTER_EMAIL).executeTakeFirst() as any
assert(admin?.id, 'seeded admin exists')
assert(demoArableOwner?.id, 'arable demo owner attached')
assert(demoLivestockOwner?.id, 'livestock demo owner attached')
assert(demoAdopter?.id, 'tree adopter demo account exists')

// Create an ordinary staff user (web `admin` ONLY, no `platform` `super-admin`) and a disabled user.
const nowIso = new Date().toISOString()
const plainAdminInsert = await db.insertInto('users').values({
  name: 'Plain Staff',
  email: 'plain-staff@openfarm.ing',
  password: await Bun.password.hash('plain-staff-pass-12345'),
  email_verified_at: nowIso,
  created_at: nowIso,
  updated_at: nowIso,
}).returning(['id']).executeTakeFirst() as any
await assignRole({ id: Number(plainAdminInsert.id) }, 'admin', 'web')

const disabledInsert = await db.insertInto('users').values({
  name: 'Disabled Farmer',
  email: 'disabled-farmer@example.com',
  password: await Bun.password.hash('disabled-pass-12345'),
  email_verified_at: nowIso,
  disabled_at: nowIso,
  created_at: nowIso,
  updated_at: nowIso,
}).returning(['id']).executeTakeFirst() as any

const adminSession = await Auth.loginUsingId(Number(admin.id))
const plainAdminSession = await Auth.loginUsingId(Number(plainAdminInsert.id))
const farmerSession = await Auth.loginUsingId(Number(demoArableOwner.id))
assert(adminSession?.token && plainAdminSession?.token && farmerSession?.token, 'sessions created')
const adminToken = String(adminSession.token)
const plainAdminToken = String(plainAdminSession.token)
const farmerToken = String(farmerSession.token)

const origin = 'http://localhost:3108'
const authHeaders = (token: string, extra: Record<string, string> = {}) => ({
  Origin: origin,
  Cookie: `${authCookieName()}=${encodeURIComponent(token)}`,
  Accept: 'application/json',
  ...extra,
})

// 2. Listing impersonatable accounts requires platform super-admin.
const farmerListRes = await dispatchRequest(new Request(`${origin}/api/admin/impersonation/users`, {
  method: 'GET',
  headers: authHeaders(farmerToken),
}))
assert.equal(farmerListRes.status, 403, 'regular farmer cannot list impersonatable users')

const plainAdminListRes = await dispatchRequest(new Request(`${origin}/api/admin/impersonation/users`, {
  method: 'GET',
  headers: authHeaders(plainAdminToken),
}))
assert.equal(plainAdminListRes.status, 403, 'web admin without platform super-admin cannot impersonate')

const adminListRes = await dispatchRequest(new Request(`${origin}/api/admin/impersonation/users`, {
  method: 'GET',
  headers: authHeaders(adminToken),
}))
assert.equal(adminListRes.status, 200, 'platform super-admin can list impersonatable users')
const adminListJson = await adminListRes.json() as { ok: boolean, users: Array<{ id: number, email: string, isDemo: boolean }> }
assert.equal(adminListJson.ok, true)
assert(adminListJson.users.some(u => u.email === DEMO_LOGIN && u.isDemo), 'lists arable demo owner')
assert(adminListJson.users.some(u => u.email === DEMO_LIVESTOCK_OWNER_EMAIL && u.isDemo), 'lists livestock demo owner')
assert(adminListJson.users.some(u => u.email === DEMO_ADOPTER_EMAIL && u.isDemo), 'lists tree adopter demo account')
assert(!adminListJson.users.some(u => u.id === Number(admin.id)), 'excludes actor themselves')
assert(!adminListJson.users.some(u => u.id === Number(disabledInsert.id)), 'excludes disabled accounts')

// 3. Starting impersonation enforces step-up confirmation, valid subject, reason length, and eligibility.
const startJson = (token: string, body: Record<string, unknown>, extraHeaders: Record<string, string> = {}) =>
  dispatchRequest(new Request(`${origin}/api/admin/impersonation/start`, {
    method: 'POST',
    headers: { ...authHeaders(token, extraHeaders), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }))

const noStepUpRes = await startJson(adminToken, {
  subject_id: Number(demoArableOwner.id),
  reason: 'Inspecting demo arable dashboard layout',
})
assert.equal(noStepUpRes.status, 403, 'requires recent step-up confirmation')
assert.equal((await noStepUpRes.json() as any).code, 'step_up_required')

// Confirm step-up on this admin session.
noteCredentialCheck(adminToken, Number(admin.id))

const selfRes = await startJson(adminToken, {
  subject_id: Number(admin.id),
  reason: 'Attempting self impersonation must fail',
})
assert.equal(selfRes.status, 422, 'self-impersonation rejected')

const shortReasonRes = await startJson(adminToken, {
  subject_id: Number(demoArableOwner.id),
  reason: 'too short',
})
assert.equal(shortReasonRes.status, 422, 'short audit reason rejected')

const disabledRes = await startJson(adminToken, {
  subject_id: Number(disabledInsert.id),
  reason: 'Attempting disabled user support view',
})
assert.equal(disabledRes.status, 403, 'disabled subject rejected by policy callback')

const adminSubjectRes = await startJson(adminToken, { subject_id: Number(plainAdminInsert.id), reason: 'Attempting to view another administrator' })
assert.equal(adminSubjectRes.status, 422, 'an administrator, who sees every holding, is no subject')

// 4. Valid start issues a 15-minute revocable credential and writes started audit row.
const startedRes = await startJson(adminToken, {
  subject_id: Number(demoArableOwner.id),
  reason: 'Inspecting Landgut Weidenhof dashboard as demo farmer',
})
assert.equal(startedRes.status, 201, 'valid start returns 201')
const startedJson = await startedRes.json() as { ok: boolean, credential: string, session: { id: string, actorId: number, subjectId: number } }
assert.equal(startedJson.ok, true)
assert(startedJson.credential.startsWith('stacks_imp_'), 'credential uses Stacks native prefix')
assert.equal(startedJson.session.actorId, Number(admin.id))
assert.equal(startedJson.session.subjectId, Number(demoArableOwner.id))

const impCredential = startedJson.credential
const impCookieHeader = `${authCookieName()}=${encodeURIComponent(adminToken)}; ${IMPERSONATION_COOKIE}=${encodeURIComponent(impCredential)}`

// 5. Nested impersonation is rejected both via cookie and via header.
const nestedCookieRes = await startJson(adminToken, {
  subject_id: Number(demoLivestockOwner.id),
  reason: 'Nested impersonation via cookie must fail',
}, { Cookie: impCookieHeader })
assert.equal(nestedCookieRes.status, 403, 'nested impersonation via cookie rejected')

const nestedHeaderRes = await startJson(adminToken, {
  subject_id: Number(demoLivestockOwner.id),
  reason: 'Nested impersonation via header must fail',
}, { [IMPERSONATION_HEADER]: impCredential })
assert.equal(nestedHeaderRes.status, 403, 'nested impersonation via header rejected')

// 6. SSR dashboard renders as the viewed farmer with the persistent disclosure banner and NO staff bar.
const portfolioHtml = await renderPage('dashboard/portfolio', { token: adminToken })
assert(portfolioHtml.includes('id="support-view"'), 'portfolio shows support-view panel to platform super-admin')
assert(portfolioHtml.includes(DEMO_LOGIN), 'portfolio lists arable demo owner')

const plainPortfolioHtml = await renderPage('dashboard/portfolio', { token: plainAdminToken })
assert(!plainPortfolioHtml.includes('id="support-view"'), 'web-only admin does not see support-view panel')

const viewedDashboardHtml = await renderPage('dashboard', {
  token: adminToken,
  cookies: { [IMPERSONATION_COOKIE]: impCredential },
})
assert.deepEqual(unbalancedTags(viewedDashboardHtml), [], 'impersonated dashboard has balanced HTML tags')
assert(viewedDashboardHtml.includes('impersonation-banner'), 'disclosure banner rendered')
assert(viewedDashboardHtml.includes('{t:impersonation.badge}'), 'read-only badge rendered')
assert(viewedDashboardHtml.includes('/api/admin/impersonation/stop'), 'exit form rendered')
assert(viewedDashboardHtml.includes('Landgut Weidenhof'), 'shows viewed farmer holding')
assert(!viewedDashboardHtml.includes('class="console-staff"'), 'hides staff bar while viewing as farmer')

// 7. Native JSON GET resolves as the viewed farmer; mutating requests are strictly blocked.
const nativeDashRes = await dispatchRequest(new Request(`${origin}/api/native/dashboard`, {
  method: 'GET',
  headers: { Cookie: impCookieHeader, Accept: 'application/json' },
}))
assert.equal(nativeDashRes.status, 200, 'read-only GET succeeds under support view')
const nativeDashJson = await nativeDashRes.json() as any
assert.equal(nativeDashJson.farm?.name, 'Landgut Weidenhof')

const blockedPostRes = await dispatchRequest(new Request(`${origin}/api/dashboard/flight`, {
  method: 'POST',
  headers: { Origin: origin, Cookie: impCookieHeader, Accept: 'application/json', 'Content-Type': 'application/json' },
  body: JSON.stringify({ field_id: 1, purpose: 'weed-mapping' }),
}))
assert.equal(blockedPostRes.status, 403, 'POST mutation blocked during support view')
assert.equal((await blockedPostRes.json() as any).code, 'impersonation_read_only')

const blockedHtmlPostRes = await dispatchRequest(new Request(`${origin}/api/dashboard/flight`, {
  method: 'POST',
  headers: { Origin: origin, Cookie: impCookieHeader, Accept: 'text/html', 'Content-Type': 'application/x-www-form-urlencoded' },
  body: 'field_id=1&purpose=weed-mapping',
}))
assert.equal(blockedHtmlPostRes.status, 303, 'HTML POST redirects with read-only notice')
assert(blockedHtmlPostRes.headers.get('location')?.includes('impersonation_read_only'))

// 7b. The owner can tell who looked and why; nothing is exported, no key shown, and a live stream ends with the view.
const viewedFarm = Number(nativeDashJson.farm.id)
const visit = listHoldingAudit(viewedFarm).find(entry => entry.action === 'support_view')
assert.deepEqual([visit?.actor, visit?.metadata.reason], [`staff:${Number(admin.id)}`, 'Inspecting Landgut Weidenhof dashboard as demo farmer'])
const viewGet = (path: string) => dispatchRequest(new Request(`${origin}${path}`, { headers: { Cookie: impCookieHeader, Accept: 'application/json' } }))
const exported = await viewGet('/api/account/gdpr-export')
assert.deepEqual([exported.status, (await exported.json() as any).code], [403, 'impersonation_read_only'])
const setupHtml = await renderPage('two-factor/setup', { token: adminToken, cookies: { [IMPERSONATION_COOKIE]: impCredential } })
assert(!setupHtml.includes('/api/auth/two-factor/enable') && !setupHtml.includes('data:image'), 'no setup key in a support view')
assert.equal((await db.selectFrom('two_factor_pending_secrets').select(['user_id']).where('user_id', '=', Number(demoArableOwner.id)).execute()).length, 0, 'and none was made')
const streamsBefore = holdingSseSubscriberCount(viewedFarm)
const viewStream = await viewGet(`/api/stream/holding?farm=${viewedFarm}`)
assert.equal(viewStream.status, 200)
assert.equal(holdingSseSubscriberCount(viewedFarm), streamsBefore + 1)

// 8. Ending support view revokes the credential, clears the cookie, and logs ended audit entry.
const stopRes = await dispatchRequest(new Request(`${origin}/api/admin/impersonation/stop`, {
  method: 'POST',
  headers: { Origin: origin, Cookie: impCookieHeader, Accept: 'application/json' },
}))
assert.equal(stopRes.status, 200, 'stop support view succeeds')
assert.equal(holdingSseSubscriberCount(viewedFarm), streamsBefore, 'the stream ended with it')
assert(stopRes.headers.get('set-cookie')?.includes(`${IMPERSONATION_COOKIE}=;`), 'clears impersonation cookie')

// Using the revoked credential on SSR redirects cleanly to portfolio?e=impersonation_expired and clears cookie.
const expiredHeaders: Array<[string, string]> = []
await renderPage('dashboard', {
  token: adminToken,
  cookies: { [IMPERSONATION_COOKIE]: impCredential },
  onHeader: (name, value) => expiredHeaders.push([name.toLowerCase(), value]),
})
assert(expiredHeaders.some(([k, v]) => k === 'set-cookie' && v.includes(`${IMPERSONATION_COOKIE}=;`)), 'clears stale cookie on expired SSR')
assert(expiredHeaders.some(([k, v]) => k === 'location' && v.includes('/dashboard/portfolio?e=impersonation_expired')), 'redirects cleanly on expired SSR')

// 9. HTML form start for tree adopter redirects straight to /my-trees.
const adopterFormRes = await dispatchRequest(new Request(`${origin}/api/admin/impersonation/start`, {
  method: 'POST',
  headers: {
    Origin: origin,
    Cookie: `${authCookieName()}=${encodeURIComponent(adminToken)}`,
    Accept: 'text/html',
    'Content-Type': 'application/x-www-form-urlencoded',
  },
  body: new URLSearchParams({
    subject_id: String(demoAdopter.id),
    reason: 'Checking tree adopter subscriptions and shipment view',
  }).toString(),
}))
assert.equal(adopterFormRes.status, 303, 'HTML start redirects')
assert.equal(adopterFormRes.headers.get('location'), '/my-trees', 'tree adopter lands on /my-trees')

// 10. Cryptographic hash chain on auth_privileged_audits verifies intact with started, accessed, and ended events.
const auditRows = await db.selectFrom('auth_privileged_audits').selectAll().orderBy('id', 'asc').execute() as any[]
const events = new Set(auditRows.map(r => String(r.event)))
assert(events.has('started'), 'audit ledger recorded started')
assert(events.has('accessed'), 'audit ledger recorded accessed')
assert(events.has('ended'), 'audit ledger recorded ended')
const chainCheck = await verifyAuditChain('auth_privileged_audits')
assert.equal(chainCheck.status, 'ok', `auth_privileged_audits chain failed: ${JSON.stringify(chainCheck)}`)

// 11. Portfolio audit trail preview and command palette search include support view for platform super-admin.
const portfolioAfterHtml = await renderPage('dashboard/portfolio', { token: adminToken })
assert(portfolioAfterHtml.includes('id="support-view-search"'), 'portfolio renders support-view instant search')
assert(portfolioAfterHtml.includes('id="audit-trail"'), 'portfolio renders privileged audit trail preview')
assert(portfolioAfterHtml.includes('{t:impersonation.auditChainOk}'), 'portfolio shows verified hash chain badge')

const adminSearchRes = await dispatchRequest(new Request(`${origin}/api/workspace/search?q=support`, {
  method: 'GET',
  headers: authHeaders(adminToken),
}))
assert.equal(adminSearchRes.status, 200)
const adminSearch = await adminSearchRes.json() as { items: Array<{ id: string }> }
assert(adminSearch.items.some(i => i.id === 'page:support-view'), 'platform super-admin sees support-view shortcut in command palette')

console.log(JSON.stringify({ oracle: 'admin-impersonation', auditRows: auditRows.length, chainStatus: chainCheck.status }))
