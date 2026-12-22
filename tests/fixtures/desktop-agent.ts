/**
 * The macOS app's own agent, started as the launcher starts it, with a home
 * folder of its own. `native-desktop.test.ts` runs this file in a process
 * whose HOME is a temporary folder: the home folder is read once, at start.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { startDesktopAgent } from '@stacksjs/desktop-build'
import { createNativeDesktopAgentHandler } from '../../app/Desktop/local-discovery'

const home = homedir()
const data = process.env.STACKS_DESKTOP_DATA_DIR
if (!data?.startsWith(home) || !home.includes('openfarm-agent-'))
  throw new Error('Run this with a temporary HOME.')

mkdirSync(join(home, 'Code', 'farm'), { recursive: true })
mkdirSync(data, { recursive: true })
writeFileSync(join(home, 'Code', 'farm', '.env'), 'OPENFARM_URL=https://farm.example\nOPENFARM_API_TOKEN=test-token\n')
// What earlier versions stored for everybody, without asking.
writeFileSync(join(data, 'desktop-settings.json'), JSON.stringify({ autoScan: true }))

const agent = await startDesktopAgent({
  handler: createNativeDesktopAgentHandler({
    service: 'openfarming',
    defaultUrl: 'https://openfarm.ing',
    defaultName: 'Open Farming',
    urlKeys: ['OPENFARM_URL'],
    tokenKeys: ['OPENFARM_API_TOKEN'],
  }),
  cookieName: 'stacks_desktop',
})

async function call(path: string, cookie: string, body?: unknown): Promise<{ status: number, body: any }> {
  const res = await fetch(`${agent.url}/__desktop${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  return { status: res.status, body: res.ok ? await res.json() : null }
}

function found(snapshot: any): string[] {
  return snapshot.profiles.filter((p: any) => p.source === 'env').map((p: any) => p.url)
}

const own = `stacks_desktop=${agent.token}`
const withoutCookie = (await call('/local-projects', '')).status
const wrongCookie = (await call('/local-projects', 'stacks_desktop=guess')).status
const first = await call('/local-projects', own)
const otherSetting = await call('/settings', own, { refreshIntervalSec: 30 })
const turnedOn = await call('/settings', own, { autoScan: true })
const turnedOff = await call('/settings', own, { autoScan: false })

console.log(`RESULT ${JSON.stringify({
  withoutCookie,
  wrongCookie,
  own: first.status,
  autoScan: first.body.autoScan,
  atFirst: found(first.body),
  afterOtherSetting: found(otherSetting.body.snapshot),
  turnedOn: found(turnedOn.body.snapshot),
  turnedOff: found(turnedOff.body.snapshot),
})}`)
agent.stop()
process.exit(0)
