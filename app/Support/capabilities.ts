import { log } from '@stacksjs/logging'
import FarmCapability from '../Models/FarmCapability'
import Field from '../Models/Field'
import Mission from '../Models/Mission'
import { features } from './content/features'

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
const NEEDS_A_VISIT = new Set([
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

function day(value: unknown): string {
  if (!value)
    return ''

  const date = new Date(String(value))
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10)
}

async function safely<T, F>(run: () => T, fallback: F): Promise<Awaited<T> | F> {
  try {
    return await run()
  }
  catch (error) {
    // One unmigrated table must not take the whole page down.
    log.warn(`[capabilities] query fallback: ${error instanceof Error ? error.message : String(error)}`)
    return fallback
  }
}

/**
 * Every marketed capability, annotated with what this farm has done about it.
 *
 * The catalog leads: the list is built from `features`, and a farm's rows are
 * folded in. A capability with no row is `off` — offered, not yet taken.
 */
export async function managedCapabilities(farmId: number): Promise<CapabilityGroup[]> {
  const [rows, fields, flights] = await Promise.all([
    safely(() => FarmCapability.where('farm_id', farmId).get(), []),
    safely(() => Field.where('farm_id', farmId).get(), []),
    safely(
      async () => {
        const { db } = await import('@stacksjs/database')
        if (typeof (db as any).unsafe === 'function') {
          const res = await (db as any).unsafe(
            `SELECT purpose, COUNT(*) AS total, MAX(flown_at) AS last_flown
             FROM missions
             WHERE farm_id = ? AND status = 'complete'
             GROUP BY purpose`,
            [farmId],
          ).execute()
          return (Array.isArray(res) ? res : (res?.rows ?? [])) as Array<{ purpose?: unknown, total?: unknown, last_flown?: unknown, flown_at?: unknown }>
        }
        if (typeof (db as any).selectFrom === 'function') {
          return await (db as any).selectFrom('missions')
            .select(['purpose', 'flown_at'])
            .where('farm_id', '=', farmId)
            .where('status', '=', 'complete')
            .execute() as Array<{ purpose?: unknown, total?: unknown, last_flown?: unknown, flown_at?: unknown }>
        }
        return await Mission.where('farm_id', farmId).where('status', 'complete').get() as any[]
      },
      [] as Array<{ purpose?: unknown, total?: unknown, last_flown?: unknown, flown_at?: unknown }>,
    ),
  ])

  const fieldNames = new Map<number, string>()
  for (const field of fields)
    fieldNames.set(Number(field.id), String(field.name ?? ''))

  const bySlug = new Map<string, (typeof rows)[number][]>()
  for (const row of rows) {
    const slug = String(row.feature_slug ?? '')
    bySlug.set(slug, [...(bySlug.get(slug) ?? []), row])
  }

  // Flights carry the capability slug in `purpose`, which is what links a
  // capability to the work that actually happened over a field.
  const flownBySlug = new Map<string, { count: number, last: string }>()
  for (const flight of flights) {
    const slug = String(flight.purpose ?? '')
    const seen = flownBySlug.get(slug) ?? { count: 0, last: '' }
    const flown = day(flight.last_flown ?? flight.flown_at)
    const inc = flight.total !== undefined ? Number(flight.total) : 1
    flownBySlug.set(slug, {
      count: seen.count + (Number.isFinite(inc) && inc > 0 ? inc : 1),
      last: flown && flown > seen.last ? flown : seen.last,
    })
  }

  const managed: ManagedCapability[] = features.map((feature) => {
    const own = bySlug.get(feature.slug) ?? []
    const primary = own[0]
    const scoped = own.filter(row => row.field_id != null).map(row => Number(row.field_id))
    const flown = flownBySlug.get(feature.slug)

    return {
      slug: feature.slug,
      name: feature.name,
      category: feature.category,
      tagline: feature.tagline,
      status: (primary?.status as CapabilityStatus) ?? 'off',
      cadenceDays: Number(primary?.cadence_days ?? 14),
      fieldIds: scoped,
      fieldNames: scoped.map(id => fieldNames.get(id) ?? '').filter(Boolean),
      notes: String(primary?.notes ?? ''),
      lastFlown: flown?.last ?? '',
      flights: flown?.count ?? 0,
      id: primary?.id != null ? Number(primary.id) : null,
    }
  })

  return GROUP_ORDER.map(key => ({
    key,
    capabilities: managed.filter(capability => capability.category === key),
  })).filter(group => group.capabilities.length > 0)
}

/** How many of the marketed capabilities this holding is actually running. */
export function activeCount(groups: CapabilityGroup[]): number {
  return groups.flatMap(group => group.capabilities).filter(capability => capability.status === 'active').length
}

/** The whole catalog's size, so the dashboard can say "6 of 21". */
export function offeredCount(groups: CapabilityGroup[]): number {
  return groups.flatMap(group => group.capabilities).length
}

/**
 * When the next flight for a capability is due.
 *
 * Empty when it is not running, or when nothing has been flown yet — the first
 * flight is scheduled by the visit, not by the cadence.
 */
export function nextDue(capability: ManagedCapability): string {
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
