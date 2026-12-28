import { randomBytes, randomUUID } from 'node:crypto'
import type { TransactionDb } from './transaction'

/** How many holdings one account can run. */
export const MAX_HOLDINGS_PER_ACCOUNT = 25

export class HoldingLimitReached extends Error {}

export function holdingSlug(name: string): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 56) || 'holding'
  return `${base}-${randomBytes(4).toString('hex')}`
}

/**
 * Create a holding for an account, inside the caller's write transaction. The
 * limit is counted there too, so two requests at once cannot both see room for
 * one more. Throws `HoldingLimitReached` when there is none.
 */
export async function insertHolding(trx: TransactionDb, userId: number, holding: { name: string, region: string, segment: string, hectares: number }, at = new Date().toISOString()): Promise<number> {
  const held = await trx.selectFrom('farms').select(['id']).where('user_id', '=', userId).where('deleted_at', 'is', null).execute()
  if (held.length >= MAX_HOLDINGS_PER_ACCOUNT)
    throw new HoldingLimitReached()
  const created = await trx.insertInto('farms').values({
    uuid: randomUUID(),
    user_id: userId,
    name: holding.name,
    slug: holdingSlug(holding.name),
    region: holding.region,
    segment: holding.segment,
    hectares: Math.round(holding.hectares * 10) / 10,
    created_at: at,
    updated_at: at,
  }).returning(['id']).executeTakeFirst()
  if (!created?.id)
    throw new Error('The holding insert returned no row')
  return Number(created.id)
}
