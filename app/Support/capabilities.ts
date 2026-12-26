import { db } from '@stacksjs/database'
import { fieldSchedule, SURVEY_STATUS_SQL, NON_SCHEDULED_CAPABILITIES } from './flight-cadence'
import FarmCapability from '../Models/FarmCapability'
import Field from '../Models/Field'
import { features } from './content/features'
import { queryFallback } from './query-fallback'

const safely = queryFallback('capabilities')

/**
 * The bridge between what the site sells and what a farmer can switch on.
 *
 * `app/Support/content/features.ts` is the catalog: twenty-one capabilities, each
 * described for someone deciding whether to buy. This module answers the other
 * question — for *this* holding, which of them are running, how often, over
 * which fields, and when they were last flown. Every capability on the
 * marketing pages appears here, whether or not the farm has turned it on, so
 * the dashboard can never quietly offer less than the site advertises.
 */

export type CapabilityStatus = 'active' | 'paused' | 'requested' | 'off'

export interface ManagedCapability {
  slug: string
  name: string
  category: string
  tagline: string
  /** What the farm has chosen. `off` means there is no record yet. */
  status: CapabilityStatus
  cadenceDays: number
  /** Empty means the whole holding. */
  fieldIds: number[]
  dueByField: Array<{ name: string, due: string, pending: boolean }>
  fieldNames: string[]
  notes: string
  lastFlown: string
  flights: number
  /** The row id, when one exists — the dashboard form posts against it. */
  id: number | null
}

export interface CapabilityGroup {
  key: string
  capabilities: ManagedCapability[]
}

/** The categories, in the order the marketing pages present them. */
const GROUP_ORDER = ['detect', 'act', 'operate'] as const

/**
 * Capabilities that cannot simply be switched on.
 *
 * Seeding and frost protection need equipment on site; the livestock and
 * wildlife work needs a licence check before a first flight, and herding needs
 * the gates and the hazards walked as well. Turning one of these on records a
 * request rather than promising a flight the schedule cannot keep.
 */
export const NEEDS_A_VISIT: ReadonlySet<string> = new Set([
  'drone-seeding',
  'frost-protection',
  'pollination-support',
  'wildlife-rescue',
  'livestock-and-fences',
  // Herding needs both halves of that sentence: a route survey, because the
  // gates and the ground to keep stock off have to be walked before anything
  // is drawn, and an authorisation, because a drive over grazing is beyond
  // visual line of sight almost everywhere it is worth doing.
  'automated-herding',
  // Non-lethal protection needs a site survey, local wildlife and nature
  // protection clearance, and Specific-category authorisation for automated
  // or night-time launch.
  'non-lethal-protection',
  // Perimeter and intruder detection needs a property-line boundary and GDPR
  // privacy-masking survey, mandatory signage verification, and
  // Specific-category clearance for unattended night-time launch.
  'intruder-detection',
])

export function requiresVisit(slug: string): boolean {
  return NEEDS_A_VISIT.has(slug)
}

export type CapabilityIntent = 'enable' | 'pause'

interface CapabilityRow { status?: unknown, field_id?: unknown, approved_at?: unknown }

/**
 * Whether a scope carries its on-site approval: an active or paused scope
 * by its status, a switched-off one by the approval it kept.
 */
function approved(row: CapabilityRow | null | undefined): boolean {
  return row?.status === 'active' || row?.status === 'paused'
    || (row?.status === 'disabled' && typeof row.approved_at === 'string' && row.approved_at !== '')
}

/**
 * The fields to write when the farmer switches a scope off.
 *
 * The row stays, as `disabled`, so its cadence and last scheduled flight
 * survive; an approved scope also keeps when it was approved, so switching it
 * back on resumes flying instead of waiting for another visit.
 */
export function disabledScope(existing: CapabilityRow | null | undefined, now: Date): { status: 'disabled', approved_at: string | null } {
  const kept = typeof existing?.approved_at === 'string' && existing.approved_at !== '' ? existing.approved_at : null
  return { status: 'disabled', approved_at: kept ?? (approved(existing) ? now.toISOString() : null) }
}

/**
 * The scopes that are switched on in some form, for resolving which scope
 * governs a field: a disabled field override hands its field back to the
 * holding-wide scope, exactly as if it had never been set.
 */
export function liveScopes<T extends CapabilityRow>(rows: T[]): T[] {
  return rows.filter(row => row.status !== 'disabled')
}

/**
 * The status a capability scope takes when the farmer enables or pauses it.
 *
 * Pausing keeps the row and its approval. Enabling a visit-gated capability
 * needs the on-site approval first, and that approval is already given when
 * either the scope itself was approved, or the scope is one field of a holding
 * whose holding-wide row was approved: the visit covered the whole holding, so
 * giving one field its own cadence must not stop that field's flights.
 */
export function capabilityStatus(slug: string, intent: CapabilityIntent, scopeRow: CapabilityRow | null | undefined, holdingRow: CapabilityRow | null | undefined): 'active' | 'paused' | 'requested' {
  if (intent === 'pause')
    return 'paused'
  if (!requiresVisit(slug))
    return 'active'
  return approved(scopeRow) || approved(holdingRow) ? 'active' : 'requested'
}

/**
 * How often a capability scope flies after an enable or pause, in days.
 *
 * Pausing, or an update that sends no cadence, keeps what the farmer chose
 * before; a new scope with no cadence gets the fortnightly default. A sent
 * value is clamped to the 3 to 180 days the dashboard offers.
 */
export function capabilityCadence(raw: unknown, intent: CapabilityIntent, existing: { cadence_days?: unknown } | null | undefined): number {
  const kept = Number(existing?.cadence_days)
  const omitted = raw === undefined || raw === null || String(raw).trim() === ''
  if (existing && (intent === 'pause' || omitted) && Number.isFinite(kept))
    return kept
  const days = omitted ? Number.NaN : Number(raw)
  return Number.isFinite(days) ? Math.min(180, Math.max(3, Math.round(days))) : 14
}

/**
 * Every marketed capability, annotated with what this farm has done about it.
 *
 * The catalog leads: the list is built from `features`, and a farm's rows are
 * folded in. A capability with no row is `off` - offered, not yet taken.
 */
/** `fieldIds` narrows it to what concerns those fields; null is the whole holding. */
export async function managedCapabilities(farmId: number, fieldIds: number[] | null = null): Promise<CapabilityGroup[]> {
  const [allRows, allFields, flights] = await Promise.all([
    safely(() => FarmCapability.where('farm_id', farmId).get(), []),
    safely(() => Field.where('farm_id', farmId).get(), []),
    safely(() => db.unsafe(
      `SELECT field_id, purpose, ${SURVEY_STATUS_SQL} AS status, MAX(flown_at) AS flown_at, MAX(created_at) AS created_at, MAX(updated_at) AS updated_at, COUNT(*) AS total
       FROM missions
       WHERE farm_id = ?
       GROUP BY field_id, purpose, ${SURVEY_STATUS_SQL}`,
      [farmId],
    ), [] as Record<string, unknown>[]),
  ])

  const concerns = (id: unknown) => fieldIds === null || fieldIds.includes(Number(id))
  const rows = allRows.filter(row => row.field_id == null || concerns(row.field_id))
  const fields = allFields.filter(field => concerns(field.id))
  const fieldNames = new Map<number, string>()
  for (const field of fields)
    fieldNames.set(Number(field.id), String(field.name ?? ''))

  // A switched-off holding-wide scope is listed as off, with the cadence it
  // remembers; a switched-off field override is not listed at all, because
  // its field is governed by the holding-wide scope again.
  const listed = rows.filter(row => row.status !== 'disabled' || row.field_id == null)
  const bySlug = new Map<string, (typeof rows)[number][]>()
  for (const row of listed) {
    const slug = String(row.feature_slug ?? '')
    bySlug.set(slug, [...(bySlug.get(slug) ?? []), row])
  }

  const managed: ManagedCapability[] = features.flatMap((feature) => {
    const own = bySlug.get(feature.slug) ?? []
    return (own.length ? own : [null]).map((row) => {
      const fieldId = row?.field_id == null ? null : Number(row.field_id)
      const scoped = fieldId == null ? [] : [fieldId]
      const applies = fieldId == null ? fields.filter(f => f.status === 'active'
        && !own.some(c => Number(c.field_id) === Number(f.id))).map(f => Number(f.id)) : scoped
      const cadenceDays = Number(row?.cadence_days ?? 14)
      const schedule = applies.map(id => ({
        name: fieldNames.get(id) ?? String(id),
        ...fieldSchedule(feature.slug, id, cadenceDays, flights as any[]),
      }))
      return {
        slug: feature.slug,
        name: feature.name,
        category: feature.category,
        tagline: feature.tagline,
        status: row == null || row.status === 'disabled' ? 'off' : row.status as CapabilityStatus,
        cadenceDays,
        fieldIds: scoped,
        fieldNames: scoped.map(id => fieldNames.get(id) ?? String(id)),
        notes: String(row?.notes ?? ''),
        lastFlown: schedule.map(f => f.lastFlown).sort().at(-1) ?? '',
        dueByField: row?.status === 'active' && !NON_SCHEDULED_CAPABILITIES.has(feature.slug) ? schedule : [],
        flights: schedule.reduce((n, f) => n + f.flights, 0),
        id: row?.id != null ? Number(row.id) : null,
      }
    })
  })

  return GROUP_ORDER.map(key => ({
    key,
    capabilities: managed.filter(capability => capability.category === key),
  })).filter(group => group.capabilities.length > 0)
}

/** How many of the marketed capabilities this holding is actually running. */
export function activeCount(groups: CapabilityGroup[]): number {
  return new Set(groups.flatMap(group => group.capabilities).filter(c => c.status === 'active').map(c => c.slug)).size
}

/** The whole catalog's size, so the dashboard can say "6 of 21". */
export function offeredCount(groups: CapabilityGroup[]): number {
  return new Set(groups.flatMap(group => group.capabilities).map(c => c.slug)).size
}

/**
 * When the next flight for a capability is due.
 *
 * Empty when it is not running, or when nothing has been flown yet — the first
 * flight is scheduled by the visit, not by the cadence.
 */
export function nextDue(capability: ManagedCapability): string {
  if (capability.dueByField?.length)
    return capability.dueByField.filter(f => !f.pending).map(f => f.due).sort()[0] ?? ''
  if (capability.status !== 'active' || !capability.lastFlown)
    return ''

  const last = new Date(capability.lastFlown)
  if (Number.isNaN(last.getTime()))
    return ''

  const cadence = Number(capability.cadenceDays)
  if (!Number.isFinite(cadence) || cadence <= 0)
    return ''

  last.setUTCDate(last.getUTCDate() + Math.round(cadence))
  return last.toISOString().slice(0, 10)
}
