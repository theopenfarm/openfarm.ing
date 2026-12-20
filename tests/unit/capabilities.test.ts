import { describe, expect, it } from 'bun:test'
import { features } from '../../app/Support/content/features'
import { activeCount, capabilityCadence, capabilityStatus, NEEDS_A_VISIT, nextDue, offeredCount, requiresVisit } from '../../app/Support/capabilities'

/**
 * The promise this file exists to keep: everything the marketing pages sell is
 * something a farmer can manage from the dashboard.
 *
 * It is easy to add a twentieth capability to the catalog and forget the
 * console, and the failure is silent — the site advertises work the customer
 * cannot switch on, and nobody notices until one of them asks where it is.
 */
describe('every marketed capability is manageable', () => {
  // That the dashboard lists the whole catalog for a real holding is checked
  // against managedCapabilities in tests/fixtures/capability-scopes.ts. This
  // is what the "x of y" count does with what it is given.
  it('counts a capability once, however many field scopes it is listed with', () => {
    const listed = (slug: string, status: string) => ({ slug, status })
    const groups = [
      { key: 'detect', capabilities: [listed('a', 'active'), listed('a', 'active'), listed('b', 'off')] },
      { key: 'act', capabilities: [listed('c', 'paused'), listed('c', 'active')] },
    ] as any

    expect(offeredCount(groups)).toBe(3)
    expect(activeCount(groups)).toBe(2)
  })

  it('puts every capability in a category the dashboard renders', () => {
    const rendered = new Set(['detect', 'act', 'operate'])

    for (const feature of features)
      expect(rendered.has(feature.category)).toBe(true)
  })

  it('only asks for a visit where equipment or a licence is genuinely needed', () => {
    // Turning one of these on records a request instead of scheduling a
    // flight. The list must stay small and deliberate: every entry is a
    // capability the farmer cannot self-serve.
    const needsVisit = features.filter(feature => requiresVisit(feature.slug))

    expect(needsVisit.length).toBeGreaterThan(0)
    expect(needsVisit.length).toBeLessThan(features.length / 2)

    // Every listed slug is a real capability, so a typo or a rename cannot
    // quietly let a capability that needs a visit be scheduled as a flight.
    const catalog = new Set(features.map(f => f.slug))
    expect([...NEEDS_A_VISIT].filter(slug => !catalog.has(slug))).toEqual([])
    expect(needsVisit.length).toBe(NEEDS_A_VISIT.size)
  })
})

describe('nextDue', () => {
  const base = {
    slug: 'x', name: 'X', category: 'detect', tagline: '',
    fieldIds: [], fieldNames: [], notes: '', flights: 3, id: 1,
  }

  it('is the last flight plus the cadence', () => {
    const due = nextDue({ ...base, status: 'active', cadenceDays: 10, lastFlown: '2026-07-01' } as any)

    expect(due).toBe('2026-07-11')
  })

  it('says nothing for a capability that is not running', () => {
    expect(nextDue({ ...base, status: 'paused', cadenceDays: 10, lastFlown: '2026-07-01' } as any)).toBe('')
  })

  it('says nothing before the first flight', () => {
    // The first flight comes from the visit, not the cadence, so promising a
    // date here would be inventing one.
    expect(nextDue({ ...base, status: 'active', cadenceDays: 10, lastFlown: '' } as any)).toBe('')
  })
})

describe('capabilityStatus', () => {
  const gated = 'intruder-detection'
  const open = 'field-mapping'

  it('switches a capability without a visit straight on', () => {
    expect(requiresVisit(open)).toBe(false)
    expect(capabilityStatus(open, 'enable', null, null)).toBe('active')
  })

  it('asks for a visit before a gated capability first flies', () => {
    expect(capabilityStatus(gated, 'enable', null, null)).toBe('requested')
    expect(capabilityStatus(gated, 'enable', { status: 'requested' }, null)).toBe('requested')
  })

  it('keeps an approval through pause and resume', () => {
    expect(capabilityStatus(gated, 'pause', { status: 'active' }, null)).toBe('paused')
    expect(capabilityStatus(gated, 'enable', { status: 'paused' }, null)).toBe('active')
  })

  it('lets a field override inherit the approval of its holding-wide row', () => {
    expect(capabilityStatus(gated, 'enable', null, { status: 'active' })).toBe('active')
    expect(capabilityStatus(gated, 'enable', null, { status: 'paused' })).toBe('active')
    expect(capabilityStatus(gated, 'enable', null, { status: 'requested' })).toBe('requested')
  })
})

describe('capabilityCadence', () => {
  it('keeps the chosen cadence through a pause or an update that sends none', () => {
    expect(capabilityCadence(undefined, 'pause', { cadence_days: 10 })).toBe(10)
    expect(capabilityCadence(30, 'pause', { cadence_days: 10 })).toBe(10)
    expect(capabilityCadence(undefined, 'enable', { cadence_days: 10 })).toBe(10)
    expect(capabilityCadence('', 'enable', { cadence_days: 10 })).toBe(10)
  })

  it('takes a sent cadence, clamped to what the dashboard offers', () => {
    expect(capabilityCadence('21', 'enable', { cadence_days: 10 })).toBe(21)
    expect(capabilityCadence(1, 'enable', null)).toBe(3)
    expect(capabilityCadence(900, 'enable', null)).toBe(180)
  })

  it('starts a new scope fortnightly', () => {
    expect(capabilityCadence(undefined, 'enable', null)).toBe(14)
    expect(capabilityCadence('soon', 'enable', null)).toBe(14)
  })
})
