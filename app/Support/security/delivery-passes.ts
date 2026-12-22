import { db } from '@stacksjs/database'
import AuthorizedPresence from '../../Models/AuthorizedPresence'

/**
 * How long a pass is kept once it has ended (expired or revoked): as long as
 * the longest incident window a zone can set (`retention_hours` at most 720),
 * so a pass that explains a logged arrival is there while the log is.
 */
export const ENDED_PRESENCE_RETENTION_MS = 720 * 3_600_000

export async function createDeliveryPass(
  farmId: number,
  input: {
    label: string
    kind?: 'staff_fob' | 'farm_vehicle' | 'guardian_dog' | 'delivery_pass' | 'contractor_pass'
    identifier: string
    gateScope?: string
    validHours?: number
  },
  now = new Date(),
) {
  const label = input.label.trim().slice(0, 160)
  const identifier = input.identifier.trim().slice(0, 120)
  if (label.length < 2 || identifier.length < 2)
    return { ok: false as const, status: 422, error: 'Label and identifier (plate, fob, or pass code) are required.' }

  const kind = input.kind && ['staff_fob', 'farm_vehicle', 'guardian_dog', 'delivery_pass', 'contractor_pass'].includes(input.kind)
    ? input.kind
    : 'delivery_pass'

  const hours = input.validHours != null && Number.isFinite(input.validHours)
    ? Math.min(24 * 365, Math.max(1, Math.round(input.validHours)))
    : (kind === 'delivery_pass' || kind === 'contractor_pass' ? 4 : null)

  const created = await AuthorizedPresence.create({
    farm_id: farmId,
    label,
    kind,
    identifier,
    gate_scope: String(input.gateScope ?? 'All gates').trim().slice(0, 120) || 'All gates',
    valid_from: now.toISOString(),
    valid_until: hours ? new Date(now.getTime() + hours * 3_600_000).toISOString() : null,
  } as any)

  return { ok: true as const, presence: created }
}

export async function revokeDeliveryPass(farmIds: number[], passId: number, now = new Date()) {
  if (farmIds.length === 0)
    return { ok: false as const, status: 403, error: 'No holding in scope.' }

  const row = await AuthorizedPresence.where('id', passId).whereIn('farm_id', farmIds).first() as any
  if (!row?.id)
    return { ok: false as const, status: 404, error: 'Authorized presence record not found.' }

  // Revoked twice, it ended the first time: that date stands.
  await db.updateTable('authorized_presences')
    .set({ revoked_at: now.toISOString() })
    .where('id', '=', Number(row.id))
    .where('farm_id', '=', Number(row.farm_id))
    .where('revoked_at', 'is', null)
    .execute()

  return { ok: true as const, id: Number(row.id), farmId: Number(row.farm_id), label: String(row.label ?? '') }
}

/**
 * Delete passes that ended (expired or revoked) longer ago than
 * `ENDED_PRESENCE_RETENTION_MS`. A pass names a person, a vehicle plate or a
 * fob, so it is not kept once nothing can need it.
 */
export async function purgeEndedPresences(now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - ENDED_PRESENCE_RETENTION_MS).toISOString()
  const revoked = await db.deleteFrom('authorized_presences')
    .where('revoked_at', 'is not', null).where('revoked_at', '<=', cutoff)
    .returning(['id']).execute()
  const expired = await db.deleteFrom('authorized_presences')
    .where('valid_until', 'is not', null).where('valid_until', '<=', cutoff)
    .returning(['id']).execute()
  return revoked.length + expired.length
}
