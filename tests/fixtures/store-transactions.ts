import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import process from 'node:process'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import { inBackground } from '../../app/Support/background'
import { configureOperationalStorePath, opsKvGet, opsKvSet, opsKvSetIfAbsent, opsKvTransaction, opsKvUpdate } from '../../app/Support/sqlite-kv'

const path = process.env.DB_DATABASE_PATH
assert(path, 'Private database path is required')
assert.equal(process.env.OPENFARM_OPS_DB_PATH, path, 'the store and the database share one file, as in production')
const NS = 'store-transactions'
const other = new Database(path)
other.run('PRAGMA busy_timeout = 0')
const committed = (key: string) => other.query('SELECT value_json FROM operational_kv_store WHERE namespace = ? AND item_key = ?').get(NS, key) !== null
const name = () => (other.query('SELECT name FROM users WHERE id = 1').get() as { name: string }).name
const rename = (to: string) => db.updateTable('users').set({ name: to }).where('id', '=', 1).execute()
other.run("INSERT INTO users(id, name, email, password) VALUES (1, 'first', 'first@example.test', 'x')")

/** A store write that waited for a lock took the whole busy timeout, five seconds. */
async function promptly<T>(work: () => Promise<T>): Promise<T> {
  const started = performance.now()
  const result = await work()
  assert(performance.now() - started < 1000, 'nothing waited for a lock')
  return result
}

// The very first use of the store may be inside a transaction.
await promptly(() => db.transaction(async () => {
  await rename('second')
  opsKvSet(NS, 'first-use', 1)
}, sqliteWriteOptions()))
assert(committed('first-use') && name() === 'second')

// Every kind of write joins, is read back inside, and is invisible outside until the commit.
await promptly(() => db.transaction(async () => {
  await rename('third')
  opsKvSet(NS, 'joined', { n: 1 })
  assert.equal(opsKvSetIfAbsent(NS, 'joined', { n: 9 }), false)
  opsKvUpdate<{ n: number }, null>(NS, 'joined', current => ({ value: { n: (current?.n ?? 0) + 1 }, result: null }))
  opsKvTransaction(() => opsKvSet(NS, 'nested', 1))
  assert.deepEqual(opsKvGet(NS, 'joined'), { n: 2 })
  assert(!committed('joined'))
}, sqliteWriteOptions()))
assert.deepEqual(opsKvGet(NS, 'joined'), { n: 2 })
assert(committed('nested') && name() === 'third')

// It rolls back with the rows it belongs to.
await assert.rejects(promptly(() => db.transaction(async () => {
  await rename('never')
  opsKvSet(NS, 'undone', 1)
  throw new Error('changed its mind')
}, sqliteWriteOptions())), /changed its mind/)
assert(!committed('undone') && name() === 'third')

// A failed store transaction takes back its own writes and leaves the rest.
await promptly(() => db.transaction(async () => {
  opsKvSet(NS, 'kept', 1)
  assert.throws(() => opsKvTransaction(() => {
    opsKvSet(NS, 'half', 1)
    throw new Error('half way')
  }), /half way/)
  await rename('fourth')
}, sqliteWriteOptions()))
assert(committed('kept') && !committed('half') && name() === 'fourth')

// Work a transaction started and did not wait for writes on its own once it has ended.
let late: Promise<void> | undefined
await db.transaction(async () => {
  late = Bun.sleep(20).then(() => opsKvSet(NS, 'late', 1))
  await rename('fifth')
}, sqliteWriteOptions())
await promptly(() => late!)
assert(committed('late'))

// A transaction refused because the store wrote after its first read runs once more.
let attempts = 0
await promptly(() => db.transaction(async () => {
  attempts++
  await db.selectFrom('users').selectAll().execute()
  if (attempts === 1)
    other.query('UPDATE operational_kv_store SET value_json = ? WHERE namespace = ? AND item_key = ?').run('2', NS, 'kept')
  await rename('sixth')
}))
assert.equal(attempts, 2)
assert.equal(name(), 'sixth')

// Background work starts after whatever is going on, and its failure is not thrown at anyone.
const order: string[] = []
await new Promise<void>((done) => {
  inBackground('test', () => {
    order.push('background')
    throw new Error('reported')
  })
  inBackground('test', () => done())
  void Promise.resolve().then(() => order.push('microtask'))
  order.push('now')
})
assert.deepEqual(order, ['now', 'microtask', 'background'])

// A store in another file keeps to its own connection.
configureOperationalStorePath(':memory:')
await assert.rejects(db.transaction(async () => {
  opsKvSet(NS, 'elsewhere', 1)
  throw new Error('undo')
}, sqliteWriteOptions()), /undo/)
assert.equal(opsKvGet<number>(NS, 'elsewhere'), 1)
assert(!committed('elsewhere'))

console.log(JSON.stringify({ oracle: 'store-transactions', joined: true, retried: true }))
process.exit(0)
