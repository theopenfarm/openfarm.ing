import type { CalendarEventItem } from './interoperability'
import type { StoredCapability } from './security/capability-links'
import type { SiteLocale } from './translations'
import { db } from '@stacksjs/database'
import Field from '../Models/Field'
import Herd from '../Models/Herd'
import HerdMove from '../Models/HerdMove'
import { accessibleFarmsFor, allowedFieldIdsForScope, flightsFor } from './dashboard'
import { buildHoldingCalendarIcs } from './interoperability'
import { createStoredCapability, listStoredCapabilities, resolveStoredCapability, revokeStoredCapability } from './security/capability-links'
import { securityOverviewFor } from './security/incidents'
import { fillPlaceholders, translationsFor } from './translations'
import { waitingPeriodEvents } from './waiting-periods'

/**
 * A holding's calendar: booked flights, herd moves waiting to be approved or
 * flown, the end of waiting periods and the night permit's renewal.
 *
 * A phone's calendar cannot sign in, so it subscribes with a private link.
 * The link stands for the person who made it: it is read with that person's
 * access of today, and stops working when they lose it.
 */

export const NS_CALENDAR_LINKS = 'holding_calendar_links'
export const CALENDAR_LINK_DAYS = 365
/** The calendar itself says so this long before its link ends. */
const RENEWAL_NOTICE_DAYS = 14

export interface CalendarLink { userId: number, locale: SiteLocale }

async function herdMoveEvents(farmId: number, locale: SiteLocale, now: Date): Promise<CalendarEventItem[]> {
  const copy = translationsFor(locale).calendarFeed
  const moves = (await HerdMove.where('farm_id', farmId).whereIn('status', ['planned', 'authorised']).get() as any[])
    .filter(move => Date.parse(String(move.expires_at ?? '')) > now.getTime())
  if (moves.length === 0)
    return []
  const names = async (model: typeof Field | typeof Herd, ids: number[]) =>
    new Map((await (model as typeof Field).where('farm_id', farmId).whereIn('id', [...new Set(ids)]).get() as any[]).map(row => [Number(row.id), String(row.name ?? '')]))
  const [herds, fields] = await Promise.all([
    names(Herd, moves.map(move => Number(move.herd_id))),
    names(Field, moves.flatMap(move => [Number(move.from_field_id), Number(move.to_field_id)])),
  ])
  return moves.map((move) => {
    const values = {
      herd: herds.get(Number(move.herd_id)) ?? '',
      from: fields.get(Number(move.from_field_id)) ?? '',
      to: fields.get(Number(move.to_field_id)) ?? '',
    }
    const approved = move.status === 'authorised'
    // A move has no hour of its own, only a time by which it must be answered or started.
    const endsAt = String(move.expires_at)
    return {
      uid: `herd-move-${move.id}`,
      summary: fillPlaceholders(approved ? copy.moveApproved : copy.movePlanned, values, locale),
      description: approved ? copy.moveApprovedNote : copy.movePlannedNote,
      startsAt: new Date(Date.parse(endsAt) - 3_600_000).toISOString(),
      endsAt,
    }
  })
}

/** The holding's calendar as RFC 5545 text, in `locale`. */
export async function holdingCalendarIcs(farm: { id: number, name: string }, locale: SiteLocale, options: { linkExpiresAt?: string, now?: Date } = {}): Promise<string> {
  const now = options.now ?? new Date()
  const strings = translationsFor(locale)
  const copy = strings.calendarFeed
  const [flights, security, moves] = await Promise.all([
    flightsFor(farm.id, undefined, null, { status: 'scheduled' }),
    securityOverviewFor(farm.id),
    herdMoveEvents(farm.id, locale, now),
  ])

  const purposes = strings.features as Record<string, { name?: string } | undefined>
  // A calendar cannot say "date not set", so a flight nobody has given a day
  // is left to the flights page rather than put on today.
  const events: CalendarEventItem[] = flights
    .filter(flight => flight.status === 'scheduled' && flight.plannedFrom)
    .map(flight => ({
      uid: `flight-${flight.id}`,
      summary: fillPlaceholders(copy.flight, { field: flight.field, purpose: purposes[flight.purpose]?.name ?? strings.flights.retiredCapability }, locale),
      description: fillPlaceholders(copy.flightNote, { hectares: Number(flight.hectares) }, locale),
      startsAt: flight.plannedFrom,
      ...(flight.plannedUntil ? { endsAt: flight.plannedUntil } : {}),
      allDay: true,
    }))

  if (security.permit.soraExpiresAt) {
    events.push({
      uid: `sora-${farm.id}`,
      summary: security.permit.soraPermitRef ? fillPlaceholders(copy.permitNamed, { ref: security.permit.soraPermitRef }, locale) : copy.permit,
      description: copy.permitNote,
      startsAt: security.permit.soraExpiresAt,
    })
  }
  if (options.linkExpiresAt) {
    events.push({
      uid: `calendar-link-${farm.id}`,
      summary: copy.linkEnds,
      description: copy.linkEndsNote,
      startsAt: new Date(Date.parse(options.linkExpiresAt) - RENEWAL_NOTICE_DAYS * 86_400_000).toISOString(),
      allDay: true,
    })
  }
  return buildHoldingCalendarIcs(farm.name, [...events, ...moves, ...waitingPeriodEvents(farm.id, now.getTime(), locale)])
}

/** This person's live calendar link on a holding, if they made one. */
export function calendarLinkOf(farmId: number, userId: number, now = new Date()): StoredCapability<CalendarLink> | null {
  return listStoredCapabilities<CalendarLink>(NS_CALENDAR_LINKS, farmId, now).find(link => link.payload.userId === userId) ?? null
}

/** End this person's links on a holding. Answers whether there was one. */
export function endCalendarLinks(farmId: number, userId: number): boolean {
  return listStoredCapabilities<CalendarLink>(NS_CALENDAR_LINKS, farmId)
    .filter(link => link.payload.userId === userId)
    .map(link => revokeStoredCapability(NS_CALENDAR_LINKS, farmId, link.id))
    .some(Boolean)
}

/** Make this person's calendar link. One they made before stops working. */
export function createCalendarLink(farmId: number, userId: number, locale: SiteLocale, now = new Date()): { token: string, expiresAt: string } {
  endCalendarLinks(farmId, userId)
  const { token, capability } = createStoredCapability<CalendarLink>(NS_CALENDAR_LINKS, farmId, { userId, locale }, CALENDAR_LINK_DAYS * 86_400, now)
  return { token, expiresAt: capability.expiresAt }
}

/** The holding a calendar link reads, or null when it ended or its owner may no longer read the calendar. */
export async function resolveCalendarLink(token: string, now = new Date()): Promise<{ farm: { id: number, name: string }, locale: SiteLocale, expiresAt: string } | null> {
  const resolved = resolveStoredCapability<CalendarLink>(NS_CALENDAR_LINKS, token, now)
  if (!resolved.valid)
    return null
  const { farmId, payload, expiresAt } = resolved.capability
  const user = await db.selectFrom('users').select(['id', 'email', 'email_verified_at']).where('id', '=', payload.userId).executeTakeFirst() as { id: number, email: string, email_verified_at?: unknown } | undefined
  if (!user)
    return null
  const farm = (await accessibleFarmsFor(Number(user.id), user.email, Boolean(user.email_verified_at))).find(holding => holding.id === farmId)
  if (!farm || allowedFieldIdsForScope(farm, 'calendar:read') !== null)
    return null
  return { farm: { id: farm.id, name: farm.name }, locale: payload.locale, expiresAt }
}
