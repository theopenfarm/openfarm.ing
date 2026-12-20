import { expect, it } from 'bun:test'

function sim(...args: string[]) {
  const result = Bun.spawnSync([process.execPath, '--no-install', '--no-env-file', 'node_modules/@stacksjs/buddy/dist/cli.js', 'herding:sim', '--scenario', 'rotation', ...args], {
    env: { ...process.env, APP_ENV: 'test', NODE_ENV: 'test' },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  return { code: result.exitCode, out: result.stdout.toString() }
}

it('exits 0 from the table and --json when every run keeps to the welfare checks', () => {
  const table = sim()
  expect(table.code, table.out).toBe(0)
  const json = sim('--json')
  expect(json.code, json.out).toBe(0)
  expect(JSON.parse(json.out.slice(json.out.indexOf('[')))[0].tierSchGCompliant).toBe(true)
}, 120_000)

it('exits non-zero from the table and --json when a run breaches them', () => {
  // A 30 m/s westerly makes the aircraft ease off past its limit and push the
  // nearest animal over the received-noise ceiling.
  const table = sim('--wind', '30')
  expect(table.code).toBe(1)
  expect(table.out).toContain('breached the TierSchG checks')
  const json = sim('--wind', '30', '--json')
  expect(json.code).toBe(1)
  expect(JSON.parse(json.out.slice(json.out.indexOf('[')))[0].tierSchGCompliant).toBe(false)
}, 120_000)
