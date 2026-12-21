import { expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { configureOperationalStorePath } from '../../app/Support/sqlite-kv'
import { listWaterPermits, recordWaterAbstraction, registerWaterPermit } from '../../app/Support/agronomy/water-permit'
import { RECEIPT_MIGRATIONS } from '../support/receipt-migrations'

test('two process claims, rollback on worker death, replay after restart and last available meter draw', async () => {
  const dir = mkdtempSync('/tmp/openfarm-audit.')
  const path = dir + '/db'
  const db = new Database(path, { create: true })
  const worker = async (key: string, mode: string) => {
    const run = Bun.spawn([process.execPath, '--no-env-file', 'tests/fixtures/claim-worker.ts', key, mode], {
      env: { ...process.env, NODE_ENV: 'test', APP_ENV: 'test', OPENFARM_OPS_DB_PATH: path, DB_CONNECTION: 'sqlite', DB_DATABASE_PATH: path },
      stderr: 'pipe',
    })
    const status = await run.exited
    expect(status, await new Response(run.stderr).text()).toBe(mode === 'crash' ? 79 : 0)
    return (await new Response(run.stdout).text()).trim().split('\n').at(-1)
  }
  try {
    configureOperationalStorePath(path)
    for (const migration of RECEIPT_MIGRATIONS)
      db.exec(await Bun.file(`database/migrations/${migration}`).text())
    db.exec('CREATE TABLE effects(n INTEGER); INSERT INTO effects VALUES(0)')
    const scope = { farmId: 44, seasonYear: 2026, permitId: 'W' }
    registerWaterPermit({ ...scope, annualLimitM3: 100, sourceName: 'Well' })
    recordWaterAbstraction({ ...scope, eventId: 'opening', addVolumeM3: 90 })
    const claims = await Promise.all([worker('same-key', 'run'), worker('same-key', 'run')])
    expect(claims.sort()).toEqual(['committed', 'replay'])
    expect(await worker('dead-worker', 'failed')).toBe('failed')
    await worker('dead-worker', 'crash')
    expect(db.query('SELECT * FROM effects').get()).toEqual({ n: 1 })
    expect(await worker('dead-worker', 'run')).toBe('committed')
    expect(await worker('dead-worker', 'run')).toBe('replay')
    expect(db.query('SELECT * FROM effects').get()).toEqual({ n: 2 })
    const draws = await Promise.all([worker('a', 'draw'), worker('b', 'draw')])
    expect(draws.sort()).toEqual(['accepted', 'refused'])
    expect(listWaterPermits(44)[0]?.usedM3).toBe(98)
  }
  finally {
    db.close()
    configureOperationalStorePath(null)
    rmSync(dir, { recursive: true, force: true })
  }
}, 30000)

test('tests that build the receipts table apply every migration of it, in order', () => {
  const touching = readdirSync('database/migrations').filter(name => name.endsWith('.sql')).sort()
    .filter(name => /\boperation_receipts\b/.test(readFileSync(`database/migrations/${name}`, 'utf8').replace(/--[^\n]*/g, '')))
  expect<string[]>([...RECEIPT_MIGRATIONS]).toEqual(touching)
})
