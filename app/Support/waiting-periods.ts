import type { CalendarEventItem } from './interoperability'
import { listFieldSprayLockouts } from './agronomy/phi-rei-lockout'
import { listVeterinaryTreatments } from './herding/veterinary-withdrawal'

/**
 * When a field may be entered, grazed or harvested again and when a herd's
 * milk or meat may leave the farm, as calendar entries for the days ahead.
 *
 * Several treatments of one field or herd overlap, and only the last to end
 * frees it, so each gets one entry per kind: an earlier one would read as an
 * all-clear. Products are left out, because a calendar is often shared.
 */
export function waitingPeriodEvents(farmId: number, nowMs = Date.now()): CalendarEventItem[] {
  const last = new Map<string, CalendarEventItem>()
  const add = (uid: string, summary: string, endsAt: string) => {
    const at = Date.parse(endsAt)
    if (!(at > nowMs))
      return
    const held = last.get(uid)
    if (held && Date.parse(held.startsAt) >= at)
      return
    last.set(uid, {
      uid,
      summary,
      description: 'The last waiting period on record ends now. Check Open Farming before you go ahead: a later treatment may have been added since.',
      startsAt: new Date(at).toISOString(),
    })
  }
  for (const lockout of listFieldSprayLockouts(farmId)) {
    const field = lockout.fieldName || `field ${lockout.fieldId}`
    add(`entry-${farmId}-${lockout.fieldId}`, `Entry allowed again: ${field}`, lockout.reiExpiresAt)
    add(`grazing-${farmId}-${lockout.fieldId}`, `Grazing allowed again: ${field}`, lockout.grazingExpiresAt)
    add(`harvest-${farmId}-${lockout.fieldId}`, `Harvest allowed again: ${field}`, lockout.phiExpiresAt)
  }
  for (const treatment of listVeterinaryTreatments(farmId)) {
    // Overlap with a course that has not started yet counts too, so it is not skipped here.
    const herd = treatment.herdName || `herd ${treatment.herdId}`
    add(`milk-${farmId}-${treatment.herdId}`, `Milk waiting period ends: ${herd}`, treatment.milkClearedAt)
    add(`meat-${farmId}-${treatment.herdId}`, `Meat waiting period ends: ${herd}`, treatment.meatClearedAt)
  }
  return [...last.values()].sort((a, b) => a.startsAt.localeCompare(b.startsAt))
}
