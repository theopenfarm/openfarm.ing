import { describe, expect, it } from 'bun:test'
import { fieldScope, scopedFieldIds } from '../../app/Support/dashboard'

const owner = { accessVia: 'owner' as const, role: 'owner', allowedFieldIds: null, grants: [{ role: 'owner', fieldIds: null }] }
const nightWatch = { accessVia: 'delegated' as const, role: 'night_watch', allowedFieldIds: [], grants: [{ role: 'night_watch', fieldIds: null }] }
const fieldAgronomist = { accessVia: 'delegated' as const, role: 'agronomist', allowedFieldIds: [7], grants: [{ role: 'agronomist', fieldIds: [7] }] }

describe('field scope', () => {
  it('reads an empty allowlist as no field, never as the whole holding', () => {
    expect(fieldScope([])).toEqual([])
    expect(fieldScope(null)).toBeNull()
    expect(fieldScope(undefined)).toBeNull()
    expect(fieldScope([3, -1, 2.5, 4])).toEqual([3, 4])
  })

  it('gives each viewer the fields their role covers for one permission', () => {
    expect(scopedFieldIds(owner, 'fields:read')).toBeNull()
    expect(scopedFieldIds(nightWatch, 'fields:read')).toEqual([])
    expect(scopedFieldIds(nightWatch, 'detections:read')).toEqual([])
    expect(scopedFieldIds(fieldAgronomist, 'fields:read')).toEqual([7])
    expect(scopedFieldIds(fieldAgronomist, 'flights:read')).toEqual([])
    expect(scopedFieldIds(null, 'fields:read')).toEqual([])
  })
})
