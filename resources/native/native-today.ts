/**
 * What the start page of the apps asks a farmer to do, most pressing first,
 * as the web console's start page does (`app/Support/today.ts`). Each entry is
 * one sentence and one button; what needs nobody is not in the list.
 */
import type { FarmDashboardData } from './openfarm-client'
import { i18n, plural } from './native-i18n'

export type NativeTodayId = 'alarms' | 'urgent' | 'moves' | 'field' | 'flight' | 'problems'

export interface NativeTodayItem {
  id: NativeTodayId
  text: string
  /** What the button says. */
  action: string
  symbol: string
  /** Shown in the warning colour: somebody should look before anything else. */
  urgent: boolean
}

export type TodayFacts = Pick<FarmDashboardData, 'mode' | 'farm' | 'fields' | 'flights' | 'detections' | 'herdingMoves'> & { openAlarms?: number | null }

const isUrgent = (severity: string): boolean => ['high', 'critical'].includes(severity.toLowerCase())

/** Roles that may add a field and book a flight, so nobody is sent to a page that refuses them. */
const MAY_SET_UP = ['owner', 'co_manager']

export function nativeToday(data: TodayFacts): NativeTodayItem[] {
  const open = data.detections.filter(item => item.status === 'open')
  const urgent = open.filter(item => isUrgent(item.severity)).length
  const mayAdd = data.mode === 'live' && MAY_SET_UP.includes(data.farm?.role ?? '')
  const texts = i18n.native.today.items
  const entry = (id: NativeTodayId, count: number, words: { one: string, other: string, do: string }, symbol: string, pressing: boolean) =>
    ({ id, count, text: plural(count, words.one, words.other), action: words.do, symbol, urgent: pressing })
  return [
    entry('alarms', data.openAlarms ?? 0, texts.alarms, 'shield.fill', true),
    entry('urgent', urgent, texts.urgent, 'exclamationmark.triangle.fill', true),
    entry('moves', data.herdingMoves.filter(move => move.status === 'planned').length, texts.moves, 'pawprint.fill', true),
    entry('field', Number(mayAdd && data.fields.length === 0), texts.field, 'map.fill', false),
    entry('flight', Number(mayAdd && data.fields.length > 0 && data.flights.length === 0), texts.flight, 'airplane', false),
    entry('problems', open.length - urgent, texts.problems, 'leaf.fill', false),
  ].filter(item => item.count > 0).map(({ count: _count, ...item }) => item)
}
