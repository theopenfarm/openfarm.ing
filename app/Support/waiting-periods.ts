import type { CalendarEventItem } from './interoperability'
import type { SiteLocale } from './translations'
import { listFieldSprayLockouts } from './agronomy/phi-rei-lockout'
import { listVeterinaryTreatments } from './herding/veterinary-withdrawal'
import { fillPlaceholders, translationsFor } from './translations'

/**
 * When a field may be entered, grazed or harvested again and when a herd's
 * milk or meat may leave the farm, as calendar entries for the days ahead.
 *
 * Several treatments of one field or herd overlap, and only the last to end
 * frees it, so each gets one entry per kind: an earlier one would read as an
 * all-clear. Products are left out, because a calendar is often shared.
 */
export function waitingPeriodEvents(farmId: number, nowMs = Date.now(), locale: SiteLocale = 'en'): CalendarEventItem[] {
  const copy = translationsFor(locale).calendarFeed
  const last = new Map<string, CalendarEventItem>()
  const add = (uid: string, text: string, name: string, endsAt: string) => {
    const at = Date.parse(endsAt)
    if (!(at > nowMs))
      return
    const held = last.get(uid)
    if (held && Date.parse(held.startsAt) >= at)
      return
    last.set(uid, {
      uid,
      summary: fillPlaceholders(text, { name }, locale),
      description: copy.waitingNote,
      startsAt: new Date(at).toISOString(),
    })
  }
  for (const lockout of listFieldSprayLockouts(farmId)) {
    const field = lockout.fieldName || `#${lockout.fieldId}`
    add(`entry-${farmId}-${lockout.fieldId}`, copy.entry, field, lockout.reiExpiresAt)
    add(`grazing-${farmId}-${lockout.fieldId}`, copy.grazing, field, lockout.grazingExpiresAt)
    add(`harvest-${farmId}-${lockout.fieldId}`, copy.harvest, field, lockout.phiExpiresAt)
  }
  for (const treatment of listVeterinaryTreatments(farmId)) {
    // Overlap with a course that has not started yet counts too, so it is not skipped here.
    const herd = treatment.herdName || `#${treatment.herdId}`
    add(`milk-${farmId}-${treatment.herdId}`, copy.milk, herd, treatment.milkClearedAt)
    add(`meat-${farmId}-${treatment.herdId}`, copy.meat, herd, treatment.meatClearedAt)
  }
  return [...last.values()].sort((a, b) => a.startsAt.localeCompare(b.startsAt))
}
