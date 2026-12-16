import { db } from '@stacksjs/database'
import { holdingId } from '../farmer-ownership'

function ownedPlanningFields(principal: number, database: Pick<typeof db, 'selectFrom'> = db) {
  return database.selectFrom('fields')
    .innerJoin('farms', 'farms.id', '=', 'fields.farm_id')
    .where('farms.user_id', '=', principal)
    .where('farms.deleted_at', 'is', null)
    .where('fields.deleted_at', 'is', null)
    .where(eb => eb.or([eb('fields.status', 'is', null), eb('fields.status', '!=', 'archived')]))
}

export async function listPlanningFields(principal: number) {
  const rows = await ownedPlanningFields(principal)
    .select(['farms.id as farmId', 'farms.name as farmName', 'fields.id as fieldId', 'fields.name as fieldName'])
    .orderBy('farms.name', 'asc')
    .orderBy('fields.name', 'asc')
    .execute()
  return rows.flatMap((row) => {
    const farmId = holdingId(row.farmId), fieldId = holdingId(row.fieldId)
    return farmId && fieldId ? [{ farmId, fieldId, farmName: String(row.farmName ?? ''), fieldName: String(row.fieldName ?? '') }] : []
  })
}

export async function planningFieldRevision(principal: number, farmId: number, fieldId: number, database: Pick<typeof db, 'selectFrom'> = db) {
  const row = await ownedPlanningFields(principal, database)
    .select([
      'farms.uuid as farmUuid', 'fields.uuid',
      'fields.updated_at', 'fields.name', 'fields.slug', 'fields.crop', 'fields.status',
      'fields.hectares', 'fields.latitude', 'fields.longitude', 'fields.boundary',
    ])
    .where('farms.id', '=', farmId)
    .where('fields.id', '=', fieldId)
    .executeTakeFirst()
  return row ? JSON.stringify(row) : null
}
