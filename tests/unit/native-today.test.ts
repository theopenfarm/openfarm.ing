import type { TodayFacts } from '../../resources/native/native-today'
import { describe, expect, it } from 'bun:test'
import { nativeToday } from '../../resources/native/native-today'

const problem = (id: number, severity: string, status = 'open') => ({ id, kind: 'weed', label: `Problem ${id}`, severity, status, field: 'Hill', foundOn: '' }) as unknown as TodayFacts['detections'][number]
const facts = (extra: Record<string, unknown> = {}): TodayFacts => ({
  mode: 'live',
  farm: { id: 1, name: 'Hill Farm', role: 'owner' },
  fields: [{ id: 1, name: 'Hill' }],
  flights: [{ id: 1, field: 'Hill', status: 'complete' }],
  detections: [],
  herdingMoves: [],
  openAlarms: 0,
  ...extra,
}) as unknown as TodayFacts

describe('what needs a farmer today, in the apps', () => {
  it('puts alarms first, then urgent problems, waiting herd moves and small problems', () => {
    const items = nativeToday(facts({
      openAlarms: 1,
      detections: [problem(1, 'low'), problem(2, 'high'), problem(3, 'critical'), problem(4, 'high', 'treated')],
      herdingMoves: [{ id: 7, status: 'planned' }, { id: 8, status: 'complete' }],
    }))
    expect(items.map(item => [item.id, item.text])).toEqual([
      ['alarms', '1 security alarm is still open'],
      ['urgent', '2 urgent problems in your fields'],
      ['moves', '1 herd move is waiting for your yes'],
      ['problems', '1 smaller problem, when you have time'],
    ])
    expect(items.map(item => item.urgent)).toEqual([true, true, true, false])
  })

  it('is empty when nothing needs anybody, also without the right to see alarms', () => {
    expect(nativeToday(facts())).toEqual([])
    expect(nativeToday(facts({ openAlarms: null }))).toEqual([])
  })

  it('asks for a first field, then a first flight, only of somebody who may add them', () => {
    const ids = (extra: Record<string, unknown>) => nativeToday(facts(extra)).map(item => item.id)
    expect(ids({ fields: [], flights: [] })).toEqual(['field'])
    expect(ids({ flights: [] })).toEqual(['flight'])
    expect(ids({ flights: [], farm: { id: 1, name: 'Hill Farm', role: 'co_manager' } })).toEqual(['flight'])
    expect(ids({ flights: [], farm: { id: 1, name: 'Hill Farm', role: 'advisor' } })).toEqual([])
    expect(ids({ fields: [], flights: [], mode: 'demo' })).toEqual([])
  })
})
