import assert from 'node:assert/strict'
import process from 'node:process'
import { Auth } from '@stacksjs/auth'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { runComplianceAuditReport } from '../../app/Commands/ComplianceAudit'
import { auditAllSecurityChains } from '../../app/Commands/SecurityVerifyChain'
import { DEMO_ARABLE_FARM } from '../../app/Support/content/demo-arable'
import { DEMO_FARM } from '../../app/Support/content/demo-field'
import { DEMO_LIVESTOCK_FARM } from '../../app/Support/content/demo-livestock'
import { accessibleFarmFor, accessibleFarmsFor } from '../../app/Support/dashboard'
import {
  addArableOrchardHolding,
  addLivestockHolding,
  addSampleRecordings,
  configuredAdminEmails,
  enrichDemonstrationOperations,
  layOutDemonstrationFields,
  seedLocalAdminAccounts,
} from '../../app/Support/demo-holdings'
import { tidyDemonstrationRecords } from '../../app/Support/demo-records'
import { isStaff } from '../../app/Support/staff-access'
import { unbalancedTags } from '../support/html-balance'
import { renderPage, visibleText } from '../support/render-page'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()

const sync = Bun.spawnSync([process.execPath, '--no-install', '--no-env-file', 'node_modules/@stacksjs/buddy/dist/cli.js', 'catalog:sync'], { env: process.env, stdout: 'pipe', stderr: 'pipe' })
assert.equal(sync.exitCode, 0, `catalog:sync failed: ${sync.stderr.toString().slice(-600)}`)
await injectGlobalAutoImports()

// 1. First fill creates both demonstration holdings and enriches operational datasets.
assert.equal(await addLivestockHolding(), true)
assert.equal(await addArableOrchardHolding(), true)
await layOutDemonstrationFields()
await tidyDemonstrationRecords()
const firstEnriched = await enrichDemonstrationOperations()
const firstRecordings = await addSampleRecordings()
assert(firstEnriched > 10, `expected rich operational seeding, got ${firstEnriched}`)
assert(firstRecordings >= 15, `expected sample recordings across both holdings, got ${firstRecordings}`)

// 2. Second fill is strictly idempotent.
assert.equal(await addLivestockHolding(), false)
assert.equal(await addArableOrchardHolding(), false)
assert.equal(await enrichDemonstrationOperations(), 0)
assert.equal(await addSampleRecordings(), 0)

// 3. Cryptographic security chains and 4-pillar EU compliance audits pass cleanly.
const chain = await auditAllSecurityChains()
assert.equal(chain.brokenLinks, 0, `broken security chains: ${JSON.stringify(chain.broken)}`)
assert(chain.incidentsChecked >= 3, `expected at least 3 chained demo incidents, got ${chain.incidentsChecked}`)

const compliance = await runComplianceAuditReport()
assert.equal(compliance.holdingsAudited, 3)
assert.equal(compliance.nonCompliantCount, 0)
assert.equal(compliance.brokenAuditChains, 0)

// 4. Every configured admin gets verified staff access and lands on a rich operational holding by default.
const expectedAdmins = configuredAdminEmails()
assert(expectedAdmins.length >= 3, 'at least the core team admins are configured')
const seeded = await seedLocalAdminAccounts('test-admin-password-123')
assert.equal(seeded.created, expectedAdmins.length)
assert.equal((await seedLocalAdminAccounts('test-admin-password-123')).created, 0, 'admin seeding is idempotent')

const firstAdmin = await db.selectFrom('users').selectAll().where('email', '=', expectedAdmins[0]!.email).executeTakeFirst() as any
assert(firstAdmin?.id && firstAdmin.email_verified_at)
assert.equal(await isStaff(firstAdmin.id), true)

const allHoldings = await accessibleFarmsFor(Number(firstAdmin.id), String(firstAdmin.email), true)
assert.equal(allHoldings.length, 3)
assert(allHoldings.some(h => h.name === DEMO_LIVESTOCK_FARM.name))
assert(allHoldings.some(h => h.name === DEMO_ARABLE_FARM.name))

const defaultHolding = await accessibleFarmFor(Number(firstAdmin.id), String(firstAdmin.email), true, null)
assert(defaultHolding && defaultHolding.name !== DEMO_FARM.name, 'staff default landing skips single-field marketing demo')

// 5. Key admin console pages render cleanly with populated dummy data.
const session = await Auth.loginUsingId(Number(firstAdmin.id))
assert(session?.token)
const germanTrees = await renderPage('trees', { locale: 'de', query: 'q=Kirschbaum' })
assert(germanTrees.includes('Mecklenburger Süßkirsche Nr. 07') && germanTrees.includes('Juni und Juli'))
assert(!germanTrees.includes('Walnussbaum Nr. 11') && !germanTrees.includes('Deep-rooted'))
const germanCherry = await renderPage('trees/[slug]', { locale: 'de', path: 'trees/weidenhof-sweet-cherry-07', params: { slug: 'weidenhof-sweet-cherry-07' } })
assert(germanCherry.includes('Winterschnitt für eine luftigere Krone') && germanCherry.includes('zwei Gläser Kirschkonfitüre'))

const arable = allHoldings.find(h => h.name === DEMO_ARABLE_FARM.name)!
const livestock = allHoldings.find(h => h.name === DEMO_LIVESTOCK_FARM.name)!

const checks: Array<[string, string, string[]]> = [
  ['dashboard', `farm=${arable.id}`, ['Landgut Weidenhof', 'Oberer Acker', '{t:dashboard.orchardTrees}', '{t:staffView.title}']],
  ['dashboard/portfolio', '', ['Hofgut Lindenbach', 'Weidehof Sonnenau', 'Landgut Weidenhof', '{t:portfolioConsole.kpiHoldings}']],
  ['dashboard/trees', `farm=${arable.id}`, ['Boskoop Heritage Apple #04', '{t:treesConsole.adoptersHidden}']],
  ['dashboard/fleet', `farm=${arable.id}`, ['OFRMA2026000201', 'Agrarservice Vorpommern eG']],
  ['dashboard/sustainability', `farm=${arable.id}`, ['WW-2026-OA01', 'Atlantis Flex (Spot)']],
  ['dashboard/security', `farm=${arable.id}`, ['Diesel tank bay', 'Molkerei tanker']],
  ['dashboard/herding', `farm=${livestock.id}`, ['Jungrinder', 'Metacam 20 mg/ml']],
]

for (const [page, query, needles] of checks) {
  const html = await renderPage(page, { token: String(session.token), query })
  assert.deepEqual(unbalancedTags(html), [], `${page}: balanced HTML tags`)
  const text = visibleText(html)
  for (const needle of needles) {
    assert(html.includes(needle) || text.includes(needle), `${page}: expected "${needle}"`)
  }
}

// Who adopted a tree and where the boxes go is for whoever ships them, not for staff looking in.
const treesPage = async (userId: number) => renderPage('dashboard/trees', { token: String((await Auth.loginUsingId(userId))!.token), query: `farm=${arable.id}` })
assert(!(await treesPage(Number(firstAdmin.id))).includes('Hannah Weber'))
const arableOwner = await db.selectFrom('farms').select(['user_id']).where('id', '=', arable.id).executeTakeFirst()
const ownersTrees = await treesPage(Number(arableOwner!.user_id))
assert(ownersTrees.includes('Hannah Weber') && ownersTrees.includes('DHL GoGreen'), 'the owner sees subscribers and shipments')

console.log(JSON.stringify({ oracle: 'demo-fill-and-admins', admins: expectedAdmins.length, holdings: allHoldings.length }))
