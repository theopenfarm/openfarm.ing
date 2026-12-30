/**
 * What the start page asks a farmer to do, most pressing first. Each entry is
 * one sentence and one button; what needs nobody is not in the list, so an
 * empty list means there is nothing to do.
 */
export interface TodayFacts {
  farmId: number
  /** Open security incidents. */
  alarms: number
  urgentProblems: number
  otherProblems: number
  /** Herd moves planned by the software, waiting for a person to say yes. */
  movesToApprove: number
  frostExpected: boolean
  /** Harvest boxes that people who adopted a tree still wait for. */
  boxesToSend: number
  /** Whether this person may add a field, and the farm has none. */
  needsField: boolean
  /** Whether this person may book a flight, there are fields, and none was ever booked. */
  needsFlight: boolean
}

export type TodayId = 'alarms' | 'urgent' | 'moves' | 'frost' | 'problems' | 'boxes' | 'field' | 'flight'

export interface TodayItem {
  id: TodayId
  icon: string
  href: string
  count: number
  /** Shown in the warning colour: somebody should look before anything else. */
  urgent: boolean
}

export function todayList(facts: TodayFacts): TodayItem[] {
  const farm = `farm=${facts.farmId}`
  const items: TodayItem[] = [
    { id: 'alarms', icon: 'i-hugeicons-shield-01', href: `/dashboard/security?${farm}`, count: facts.alarms, urgent: true },
    { id: 'urgent', icon: 'i-hugeicons-search-area', href: `/dashboard/detections?${farm}&severity=high#open`, count: facts.urgentProblems, urgent: true },
    { id: 'moves', icon: 'i-hugeicons-route-01', href: `/dashboard/herding?${farm}`, count: facts.movesToApprove, urgent: true },
    { id: 'frost', icon: 'i-hugeicons-sun-cloud-02', href: `/dashboard/weather?${farm}`, count: Number(facts.frostExpected), urgent: true },
    { id: 'field', icon: 'i-hugeicons-location-01', href: `/dashboard/fields?${farm}#add`, count: Number(facts.needsField), urgent: false },
    { id: 'flight', icon: 'i-hugeicons-calendar-03', href: `/dashboard/flights?${farm}#book`, count: Number(facts.needsFlight), urgent: false },
    { id: 'problems', icon: 'i-hugeicons-search-area', href: `/dashboard/detections?${farm}#open`, count: facts.otherProblems, urgent: false },
    { id: 'boxes', icon: 'i-hugeicons-tree-01', href: `/dashboard/trees?${farm}#boxes`, count: facts.boxesToSend, urgent: false },
  ]
  return items.filter(item => item.count > 0)
}
