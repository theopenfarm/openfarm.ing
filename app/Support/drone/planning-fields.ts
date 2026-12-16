import { db } from '@stacksjs/database'
import { holdingId } from '../farmer-ownership'

function ownedPlanningFields(principal: number, database: Pick<typeof db, 'selectFrom'> = db) {
  return database.selectFrom('fields')
    .innerJoin('farms', 'farms.id', '=', 'fields.farm_id')
    .where('farms.user_id', '=', principal)
    .where('farms.deleted_at', 'is', null)
    .where('fields.deleted_at', 'is', null)
    .where((q: any) => q.where('fields.status', 'is', null).orWhere('fields.status', '!=', 'archived'))
}

export async function listPlanningFields(principal: number, database: Pick<typeof db, 'selectFrom'> = db) {
  const rows = await ownedPlanningFields(principal, database)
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
  if (!row)
    return null

  const normalized = (value: unknown): string | number | null => {
    if (value === null || value === undefined)
      return null
    if (value instanceof Date)
      return value.toISOString()
    if (typeof value === 'number')
      return Number.isFinite(value) ? value : null
    return String(value)
  }

  return JSON.stringify([
    normalized(row.farmUuid),
    normalized(row.uuid),
    normalized(row.updated_at),
    normalized(row.name),
    normalized(row.slug),
    normalized(row.crop),
    normalized(row.status),
    normalized(row.hectares),
    normalized(row.latitude),
    normalized(row.longitude),
    normalized(row.boundary),
  ])
}
