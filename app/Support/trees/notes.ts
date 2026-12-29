import { db } from '@stacksjs/database'
import { initials } from '../avatar'
import { cleanText } from '../farms/fields'
import { spamMessage } from '../form-spam'

/** Only the public thread and this visitor's own notes. Never send other notes to the view. */
export async function treeNotes(offeringId: number, viewerId: number | null) {
  const rows = await db.unsafe<{ id: number, user_id: number, name: string, body: string, visibility: string, created_at: string }>(`
    SELECT n.id, n.user_id, u.name, n.body, n.visibility, n.created_at
    FROM tree_notes n JOIN users u ON u.id = n.user_id
    WHERE n.tree_offering_id = ? AND (n.visibility = 'public' OR n.user_id = ?)
    ORDER BY n.id DESC LIMIT 100`, [offeringId, viewerId])
  return rows.map(row => ({
    id: Number(row.id),
    author: initials(row.name || '', ''),
    own: Number(row.user_id) === viewerId,
    personal: row.visibility === 'private',
    body: row.body,
    createdAt: row.created_at,
  }))
}

export async function addTreeNote(offeringId: number, userId: number, visibility: unknown, raw: unknown): Promise<boolean> {
  const body = typeof raw === 'string' ? cleanText(raw, 1001) : ''
  if (!body || body.length > 1000 || (visibility !== 'public' && visibility !== 'private')
    || /<\/?[a-z][^>]*>/i.test(body) || spamMessage(body))
    return false
  await db.insertInto('tree_notes').values({ tree_offering_id: offeringId, user_id: userId, visibility, body }).execute()
  return true
}

export async function removeTreeNote(offeringId: number, userId: number, id: number): Promise<boolean> {
  const deleted = await db.deleteFrom('tree_notes').where('tree_offering_id', '=', offeringId)
    .where('user_id', '=', userId).where('id', '=', id).returning(['id']).executeTakeFirst()
  return Boolean(deleted)
}
