import { afterAll, beforeAll, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listWaterPermits, registerWaterPermit } from '../../app/Support/agronomy/water-permit'
import { configureOperationalStorePath, keyPrefixUpperBound, opsKvList, opsKvSet } from '../../app/Support/sqlite-kv'

const dir = mkdtempSync(join(tmpdir(), 'openfarm-kv-prefix-'))
const path = join(dir, 'ops.sqlite')

beforeAll(() => configureOperationalStorePath(path))
afterAll(() => {
  configureOperationalStorePath(null)
  rmSync(dir, { recursive: true, force: true })
})

test('the upper bound is the prefix with its last character raised', () => {
  expect(keyPrefixUpperBound('1:')).toBe('1;')
  expect(keyPrefixUpperBound('farm:12:')).toBe('farm:12;')
  expect(() => keyPrefixUpperBound('')).toThrow()
})

test('a key prefix reads one holding\'s rows through the primary key', () => {
  for (const key of ['1:a', '1:c', '11:b', '10:x', '1', '2:a', '1:\u00E9'])
    opsKvSet('prefix-test', key, { key })
  opsKvSet('other-namespace', '1:z', { key: '1:z' })
  expect(opsKvList<{ key: string }>('prefix-test', Date.now(), true, '1:').map(row => row.key).sort()).toEqual(['1:a', '1:c', '1:\u00E9'])
  expect(opsKvList('prefix-test', Date.now(), true, '11:').map(row => row.key)).toEqual(['11:b'])
  expect(opsKvList('prefix-test', Date.now(), true).length).toBe(7)

  const plan = new Database(path, { readonly: true })
    .query(`EXPLAIN QUERY PLAN SELECT item_key FROM operational_kv_store WHERE namespace = ? AND item_key >= ? AND item_key < ?`)
    .all('prefix-test', '1:', keyPrefixUpperBound('1:')) as Array<{ detail: string }>
  expect(plan.map(row => row.detail).join(' ')).toContain('item_key>? AND item_key<?')
})

test('a holding lists only its own water permits, not those of a holding whose id starts the same', () => {
  const seasonYear = new Date().getUTCFullYear()
  registerWaterPermit({ farmId: 1, seasonYear, sourceName: 'Well', permitId: 'WP-ONE', annualLimitM3: 100 })
  registerWaterPermit({ farmId: 11, seasonYear, sourceName: 'River', permitId: 'WP-ELEVEN', annualLimitM3: 100 })
  expect(listWaterPermits(1).map(permit => permit.permitId)).toEqual(['WP-ONE'])
  expect(listWaterPermits(11).map(permit => permit.permitId)).toEqual(['WP-ELEVEN'])
})
