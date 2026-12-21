import { expect, it } from 'bun:test'
import { BUDDY, runProjectProcess } from '../support/processes'

async function sim(...args: string[]) {
  const result = await runProjectProcess(`herding:sim ${args.join(' ')}`, [BUDDY, 'herding:sim', '--scenario', 'rotation', ...args], {
    env: { ...process.env, APP_ENV: 'test', NODE_ENV: 'test' },
    expectExit: null,
    timeoutMs: 120_000,
  })
  return { code: result.exitCode, out: result.stdout }
}

it('exits 0 from the table and --json when every run keeps to the welfare checks', async () => {
  const table = await sim()
  expect(table.code, table.out).toBe(0)
  const json = await sim('--json')
  expect(json.code, json.out).toBe(0)
  expect(JSON.parse(json.out.slice(json.out.indexOf('[')))[0].tierSchGCompliant).toBe(true)
}, 120_000)

it('exits non-zero from the table and --json when a run breaches them', async () => {
  // A 30 m/s westerly makes the aircraft ease off past its limit and push the
  // nearest animal over the received-noise ceiling.
  const table = await sim('--wind', '30')
  expect(table.code).toBe(1)
  expect(table.out).toContain('breached the TierSchG checks')
  const json = await sim('--wind', '30', '--json')
  expect(json.code).toBe(1)
  expect(JSON.parse(json.out.slice(json.out.indexOf('[')))[0].tierSchGCompliant).toBe(false)
}, 120_000)
