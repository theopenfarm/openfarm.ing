import assert from 'node:assert/strict'
import { config, database } from '@stacksjs/config'
import { mail, onMailSent } from '@stacksjs/email'
import { log } from '@stacksjs/logging'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()

// The contact form offers the catalog's use cases as segments, and the action
// refuses any other value, so the catalog is synced first.
const synced = Bun.spawnSync([process.execPath, '--no-install', '--no-env-file', 'node_modules/@stacksjs/buddy/dist/cli.js', 'catalog:sync'], { env: process.env, stdout: 'pipe', stderr: 'pipe' })
assert.equal(synced.exitCode, 0, (synced.stdout.toString() + synced.stderr.toString()).slice(-2000))
await injectGlobalAutoImports()

const sent: { to: string[], replyTo: unknown, subject: string, text: string, html: string }[] = []
onMailSent(({ message }) => {
  const to = (Array.isArray(message.to) ? message.to : [message.to]).map(r => typeof r === 'string' ? r : String(r?.address ?? ''))
  sent.push({ to, replyTo: message.replyTo, subject: String(message.subject ?? ''), text: String(message.text ?? ''), html: String(message.html ?? '') })
})

async function book(body: Record<string, string>): Promise<Response> {
  const response = await serverResponse(new Request('http://localhost/api/demo-requests', {
    method: 'POST',
    headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'Origin': 'http://localhost' },
    body: JSON.stringify(body),
  }))
  assert(response instanceof Response)
  return response
}

const booked = await book({ name: 'Anna Bauer', email: 'Anna.Bauer@Example.de', farm_name: 'Hof <Bauer>', segment: 'winter-wheat', hectares: '120', message: 'Rapeseed, 3 blocks.' })
assert.equal(booked.status, 201)
for (let i = 0; i < 50 && sent.length === 0; i++)
  await Bun.sleep(20)

const team = String(config.email.from?.address)
assert.equal(sent.length, 1, 'exactly one team notice per booking')
const notice = sent[0]!
assert.deepEqual(notice.to, [team])
assert.equal(JSON.stringify(notice.replyTo).includes('anna.bauer@example.de'), true, 'replying reaches the farmer')
assert.equal(notice.subject, 'Visit booked: Anna Bauer (Hof <Bauer>)')
assert.match(notice.text, /Hectares: 120/)
assert.match(notice.text, /Segment: winter-wheat/)
assert.match(notice.html, /Hof &lt;Bauer&gt;/, 'visitor input is escaped in the HTML part')
assert.doesNotMatch(notice.html, /<Bauer>/)

// The honeypot path stores nothing, so it announces nothing.
const bot = await book({ name: 'Bot', email: 'bot@example.test', website: 'http://spam.example' })
assert.equal(bot.status, 201)
await Bun.sleep(100)
assert.equal(sent.length, 1, 'a honeypot hit sends no notice')

console.log(JSON.stringify({ oracle: 'visit-booking-notice', teamNotified: true, replyToFarmer: true, escaped: true, honeypotSilent: true }))
await log.flush()
