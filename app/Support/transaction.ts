import { db } from '@stacksjs/database'

/** The handle a transaction callback works with: the same schema-typed builder as `db`. */
export type TransactionDb = typeof db

/** What `db.transaction` accepts after its callback, such as `sqliteWriteOptions()`. */
export type TransactionOptions = Parameters<typeof db.transaction>[1]

/**
 * Run `fn` inside one database transaction, rolling back if it throws.
 *
 * `@stacksjs/database` declares `db.transaction` as a passthrough of the raw
 * query builder, so its callback is typed with the schema-less builder even
 * though at runtime it receives the same fluent builder as `db` (with
 * `limit`, `where(column, 'in', values)` and the typed table names). This
 * restores the real type in one place rather than at every call site.
 */
export async function inTransaction<T>(fn: (trx: TransactionDb) => Promise<T>, options?: TransactionOptions): Promise<T> {
  return await db.transaction(tx => fn(tx as unknown as TransactionDb), options)
}
