import { db, sqliteWriteOptions } from '@stacksjs/database'
import Mission from '../Models/Mission'
import { liveScopes, requiresVisit } from './capabilities'
import { fieldSchedule } from './flight-cadence'

/** Serialize field archival and flight creation on the same holding row. */
export async function scheduleFlight(farmId: number, fieldId: number, purpose: string, summary: string, capabilityId?: number, now: Date = new Date()) {
  return db.transaction(async () => {
    const holding = await db.updateTable('farms').set({ id: farmId }).where('id', '=', farmId)
      .where('deleted_at', 'is', null).returning(['id']).executeTakeFirst()
    if (!holding)
      return null
    const field = await db.selectFrom('fields').select(['id', 'hectares']).where('id', '=', fieldId)
      .where('farm_id', '=', farmId).where('status', '=', 'active').where('deleted_at', 'is', null).executeTakeFirst()
    if (!field)
      return null
    // A switched-off field override hands its field back to the holding scope.
    const scopes = liveScopes(await db.selectFrom('farm_capabilities').selectAll().where('farm_id', '=', farmId).where('feature_slug', '=', purpose).execute() as any[])
    const scope = scopes.find(r => r.field_id === fieldId) ?? scopes.find(r => r.field_id == null)
    if ((requiresVisit(purpose) || capabilityId != null) && scope?.status !== 'active')
      return null
    const history = await db.selectFrom('missions').select(['field_id', 'purpose', 'status', 'flown_at', 'updated_at'])
      .where('farm_id', '=', farmId).where('field_id', '=', fieldId).where('purpose', '=', purpose).execute()
    const schedule = fieldSchedule(purpose, fieldId, Number(scope?.cadence_days ?? 14), history as any[], now)
    if (schedule.pending || (capabilityId != null && (scope.id !== capabilityId || !schedule.dueNow)))
      return null
    return Mission.create({
      farm_id: farmId, field_id: fieldId, purpose, status: 'scheduled',
      planned_hectares: Number(field.hectares), hectares_covered: 0, summary,
    } as any)
  }, sqliteWriteOptions())
}
