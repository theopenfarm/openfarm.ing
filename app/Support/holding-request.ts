import type { ScopeActor } from './dashboard'
import { accessibleFarmsFor, allowedFieldIdsForScope, farmIdsWithScope } from './dashboard'
import { holdingId } from './farmer-ownership'
import { seeOther, wantsHtml } from './formResponse'
import { recordHoldingAudit } from './security/holding-audit'
import { resolveTrustedClientIp } from './session'
import { noteStaffView, onlyReads } from './staff-access'

/**
 * Which holding a signed-in request may act on.
 *
 * Every session-scoped action asks here, so the same rules hold everywhere: a
 * holding named badly is refused (422) instead of standing for the first one,
 * and the role matrix in `team/access.ts` decides, not ownership alone.
 */

/** A permission: one scope, any of several, or all of several. */
export type HoldingPermission = string | { any: readonly string[] } | { all: readonly string[] }

/** A holding within reach. `fieldIds` is null for all of it, else the only fields the grant covers. */
export interface HoldingReach { id: number, name: string, fieldIds: number[] | null, staff: boolean }

export interface HoldingRefusal { ok: false, status: 403 | 422, message: string }

interface HoldingRequest { method?: string, url?: string, get?: (key: string) => unknown, jsonBody?: unknown }

const SELECTORS = ['farm_id', 'farm', 'farmId'] as const

/**
 * The holding a request names in its body or query, or null when it names
 * none. A name that is not a holding id, or two that disagree, is refused.
 */
export function requestedHolding(request: HoldingRequest): { ok: true, id: number | null } | HoldingRefusal {
  const body = request.jsonBody && typeof request.jsonBody === 'object' ? request.jsonBody as Record<string, unknown> : undefined
  const named: unknown[] = SELECTORS.map(key => request.get?.(key) ?? body?.[key])
  try {
    const query = new URL(request.url ?? '', 'https://openfarm.ing').searchParams
    for (const key of SELECTORS)
      named.push(...query.getAll(key))
  }
  catch {
    // No readable address: the body's own fields still count.
  }

  const ids = new Set<number>()
  for (const value of named) {
    if (value === undefined || value === null || (typeof value === 'string' && value.trim() === ''))
      continue
    const id = holdingId(value)
    if (id === null)
      return { ok: false, status: 422, message: 'farm_id must be the id of one holding.' }
    ids.add(id)
  }
  if (ids.size > 1)
    return { ok: false, status: 422, message: 'Name one holding, not several.' }
  return { ok: true, id: [...ids][0] ?? null }
}

/**
 * Every holding (narrowed to the one the request names) where this person
 * holds `permission`, including through a grant for some fields only. For
 * actions on a record: check the record's field with `reachCovers`.
 */
export async function holdingsForAction(
  request: HoldingRequest,
  actor: ScopeActor,
  permission: HoldingPermission,
): Promise<{ ok: true, requestedFarmId: number | null, reach: HoldingReach[] } | HoldingRefusal> {
  const requested = requestedHolding(request)
  if (!requested.ok)
    return requested

  const reach: HoldingReach[] = []
  for (const holding of await accessibleFarmsFor(Number(actor.id), actor.email, Boolean(actor.emailVerified))) {
    if (requested.id !== null && holding.id !== requested.id)
      continue
    // Staff look, and change nothing, even where a role that reads may.
    if (holding.accessVia === 'staff' && !onlyReads(request))
      continue
    const fieldIds = permittedFields(permission, scope => allowedFieldIdsForScope(holding, scope))
    if (fieldIds === null || fieldIds.length > 0) {
      reach.push({ id: holding.id, name: holding.name, fieldIds, staff: holding.accessVia === 'staff' })
      if (holding.accessVia === 'staff' && requested.id !== null)
        noteStaffView(holding.id, Number(actor.id))
    }
  }
  return reach.length > 0 ? { ok: true, requestedFarmId: requested.id, reach } : outOfScope()
}

/**
 * The one holding to act on as a whole: the one the request names, else the
 * first where this person holds `permission` for the entire holding.
 */
export async function holdingForAction(
  request: HoldingRequest,
  actor: ScopeActor,
  permission: HoldingPermission,
): Promise<{ ok: true, farm: { id: number, name: string } } | HoldingRefusal> {
  const found = await holdingsForAction(request, actor, permission)
  if (!found.ok)
    return found
  const whole = found.reach.find(holding => holding.fieldIds === null)
  return whole ? { ok: true, farm: { id: whole.id, name: whole.name } } : outOfScope()
}

/**
 * The holdings where this person has one of `scopes` for all of it, narrowed
 * to the one the request names. A record of another holding is then not found,
 * instead of acted on.
 */
export async function farmIdsForAction(
  request: HoldingRequest,
  actor: ScopeActor,
  ...scopes: string[]
): Promise<{ ok: true, farmIds: number[] } | HoldingRefusal> {
  const requested = requestedHolding(request)
  if (!requested.ok)
    return requested
  const farmIds = (await farmIdsWithScope(actor, ...scopes)).filter(id => requested.id === null || id === requested.id)
  return farmIds.length > 0 ? { ok: true, farmIds } : outOfScope()
}

/** The holdings of `reach` a permission covers whole. */
export function wholeHoldings(reach: readonly HoldingReach[]): number[] {
  return reach.filter(holding => holding.fieldIds === null).map(holding => holding.id)
}

/** Staff opened a record by its number, naming no holding: its holding is told all the same. */
export function noteRecordView(reach: readonly HoldingReach[], farmId: number, actor: ScopeActor): void {
  if (reach.some(holding => holding.id === farmId && holding.staff))
    noteStaffView(farmId, Number(actor.id))
}

/** The holding to act on where only its owner may: team, API keys, PINs, the holding itself. */
export async function ownedHoldingForAction(
  request: HoldingRequest,
  actor: ScopeActor,
): Promise<{ ok: true, farm: { id: number, name: string } } | HoldingRefusal> {
  const requested = requestedHolding(request)
  if (!requested.ok)
    return requested
  const owned = (await accessibleFarmsFor(Number(actor.id)))
    .find(holding => requested.id === null || holding.id === requested.id)
  return owned ? { ok: true, farm: { id: owned.id, name: owned.name } } : outOfScope()
}

/** Whether `reach` covers a record of `farmId` on `fieldId`. A record on no field needs the whole holding. */
export function reachCovers(reach: readonly Pick<HoldingReach, 'id' | 'fieldIds'>[], farmId: number, fieldId: number | null | undefined): boolean {
  const holding = reach.find(item => item.id === farmId)
  if (!holding)
    return false
  return holding.fieldIds === null || (typeof fieldId === 'number' && holding.fieldIds.includes(fieldId))
}

/** Answer a refusal: a form goes back to `page`, anything else gets the status and why. */
export function refuseHolding(refusal: HoldingRefusal, request: unknown, page: string, headers: HeadersInit): Response {
  return wantsHtml(request)
    ? seeOther(page, request)
    : Response.json({ ok: false, message: refusal.message }, { status: refusal.status, headers })
}

function outOfScope(): HoldingRefusal {
  return { ok: false, status: 403, message: 'No holding in scope for this account.' }
}

/** Null for the whole holding, else the fields where the permission holds; an empty list means nowhere. */
function permittedFields(permission: HoldingPermission, fieldsFor: (scope: string) => number[] | null): number[] | null {
  if (typeof permission === 'string')
    return fieldsFor(permission)
  if ('any' in permission) {
    const lists = permission.any.map(fieldsFor)
    return lists.includes(null) ? null : [...new Set(lists.flatMap(list => list ?? []))]
  }
  return permission.all.map(fieldsFor).reduce<number[] | null>(
    (held, list) => held === null ? list : list === null ? held : held.filter(id => list.includes(id)),
    null,
  )
}

/** The holdings within reach as a whole: records that belong to no field need all of the holding. */
export function wholeHoldingIds(reach: readonly HoldingReach[]): number[] {
  return reach.filter(holding => holding.fieldIds === null).map(holding => holding.id)
}

/** Write one entry in a holding's audit trail for what this person just did, with where they did it from. */
export function auditHoldingAction(
  request: Parameters<typeof resolveTrustedClientIp>[0],
  actor: Pick<ScopeActor, 'id' | 'email'>,
  farmId: number,
  entry: Omit<Parameters<typeof recordHoldingAudit>[1], 'actor' | 'ip'>,
): void {
  recordHoldingAudit(farmId, { ...entry, actor: actor.email || `user:${actor.id}`, ip: resolveTrustedClientIp(request) })
}
