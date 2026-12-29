import type { SignedInFarmer } from '../session'
import type { FarmProfileRecord } from './profiles'
import { rateLimit } from '@stacksjs/router'
import { accessibleFarmsFor, hasHoldingScopePermission } from '../dashboard'
import { seeOther, wantsHtml } from '../formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../sameOrigin'
import { userFromNativeRequest } from '../session'
import { isStaff, isVerifiedStaff } from '../staff-access'
import { cleanSlug, publicProfile, unpublishedProfile } from './profiles'

/** What the actions around farm pages share: who is asking, and how they are answered. */

export const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

export type Limit = [name: string, count: number, per: 'minute' | 'hour' | 'day']

/** Answer a form with its page and a code, and anything else with the status and a sentence. */
export function answer(request: RequestInstance, page: string, outcome: { ok: string, status?: number, body?: Record<string, unknown> } | { e: string, status: number, message: string }): Response {
  if ('ok' in outcome) {
    return wantsHtml(request)
      ? seeOther(withCode(page, 'ok', outcome.ok), request)
      : Response.json({ ok: true, ...outcome.body }, { status: outcome.status ?? 200, headers: PRIVATE_JSON })
  }
  return wantsHtml(request)
    ? seeOther(withCode(page, 'e', outcome.e), request)
    : Response.json({ ok: false, reason: outcome.e, message: outcome.message }, { status: outcome.status, headers: PRIVATE_JSON })
}

function withCode(page: string, key: 'ok' | 'e', code: string): string {
  const [path, hash] = page.split('#')
  return `${path}${path!.includes('?') ? '&' : '?'}${key}=${code}${hash ? `#${hash}` : ''}`
}

/** A post from this site, within the limit; a response when it is refused. */
export async function guardPost(request: RequestInstance, [name, count, per]: Limit): Promise<Response | null> {
  if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
    return sameOriginRejection()
  await rateLimit(name, count).per(per)
  return null
}

export async function visitorOf(request: RequestInstance): Promise<SignedInFarmer | null> {
  return userFromNativeRequest(request as unknown as { headers: Headers })
}

/**
 * Who is posting. Somebody signed out goes to the sign-in page and back to
 * `page`; what others will read needs a confirmed address too.
 */
export async function personPosting(request: RequestInstance, limit: Limit, page: string, options: { verified?: boolean } = {}): Promise<SignedInFarmer | Response> {
  const refused = await guardPost(request, limit)
  if (refused)
    return refused
  const person = await visitorOf(request)
  if (!person?.id)
    return wantsHtml(request) ? seeOther(`/login?next=${encodeURIComponent(page)}`, request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })
  if (options.verified && !person.emailVerified)
    return answer(request, page, { e: 'verify', status: 403, message: 'Confirm your email address first.' })
  return person
}

/** The person's own holdings, and the ones they run or work on. Holdings seen as staff are nobody's here. */
export async function holdingsOf(person: Pick<SignedInFarmer, 'id' | 'email' | 'emailVerified'>): Promise<{ owned: { id: number, name: string }[], runs: number[], team: number[] }> {
  const holdings = (await accessibleFarmsFor(Number(person.id), person.email, person.emailVerified)).filter(holding => holding.accessVia !== 'staff')
  return {
    owned: holdings.filter(holding => holding.accessVia === 'owner').map(({ id, name }) => ({ id, name })),
    runs: holdings.filter(holding => hasHoldingScopePermission(holding, 'profile:write')).map(holding => holding.id),
    team: holdings.map(holding => holding.id),
  }
}

export function slugParam(request: RequestInstance): string {
  return cleanSlug(request.getParam('slug'))
}

/** The farm a request names, if whoever asks may see its page: everybody a published one, its own people and staff any. */
export async function visibleFarm(request: RequestInstance): Promise<{ farm: FarmProfileRecord, published: boolean } | null> {
  const slug = slugParam(request)
  const farm = await publicProfile(slug)
  if (farm)
    return { farm, published: true }
  const person = await visitorOf(request)
  if (!person?.id)
    return null
  const own = await unpublishedProfile(slug, await isStaff(person.id) ? null : (await holdingsOf(person)).runs)
  return own ? { farm: own, published: false } : null
}

/** An administrator posting, or the refusal. Nobody else learns that the page exists. */
export async function staffPosting(request: RequestInstance): Promise<SignedInFarmer | Response> {
  const person = await personPosting(request, ['farm-moderation', 120, 'minute'], '/dashboard/community')
  if (person instanceof Response)
    return person
  if (!await isVerifiedStaff(person))
    return wantsHtml(request) ? seeOther('/dashboard', request) : Response.json({ ok: false, message: 'Not found.' }, { status: 404, headers: PRIVATE_JSON })
  return person
}
