import { log } from '@stacksjs/logging'
import type { FarmTeamRole } from '../../Support/team/access'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import SendTeamInvitationJob from '../../Jobs/SendTeamInvitation'
import Field from '../../Models/Field'
import { requestLocale, savedAccountLocale } from '../../Support/account-preferences'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { holdingId } from '../../Support/farmer-ownership'
import { auditHoldingAction, ownedHoldingForAction, refuseHolding } from '../../Support/holding-request'
import { db } from '@stacksjs/database/runtime'
import { pauseWebhooksOfFormerMembers } from '../../Support/integrations/webhook-creators'
import { createInboxNotification, getNotificationSnoozeUntil, isChannelEnabledForUser } from '../../Support/notifications/inbox'
import { sendPushToUser } from '../../Support/notifications/push'
import { closeHoldingStreamsForUser } from '../../Support/realtime/stream-hub'
import { revokeEdgeBootstrapTokens } from '../../Support/security/edge-enrollment'
import { requireRecentConfirmation } from '../../Support/step-up'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromNativeRequest } from '../../Support/session'
import { fillPlaceholders, translationsFor } from '../../Support/translations'
import { announcesGrant, FARM_ROLE_PERMISSIONS, grantFarmTeamAccess, listTeamGrants, revokeFarmTeamAccess } from '../../Support/team/access'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

function isBlank(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === 'string' && value.trim() === '')
}

/** The fields a grant names: null when it names none, `invalid` when any of them is not an id. */
function requestedFieldIds(raw: unknown): number[] | null | 'invalid' {
  if (isBlank(raw))
    return null
  const items = Array.isArray(raw) ? raw : String(raw).split(',').map(item => item.trim())
  const ids = items.map(holdingId)
  return ids.length > 0 && ids.every(id => id !== null) ? [...new Set(ids as number[])] : 'invalid'
}

export const TeamIndexAction = new Action({
  name: 'TeamIndexAction',
  description: 'List team access grants and permission matrix for an owned holding',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('team-index', 60).per('minute')
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const access = await ownedHoldingForAction(request, farmer)
    if (!access.ok)
      return Response.json({ ok: false, message: access.message }, { status: access.status, headers: PRIVATE_JSON })
    const { farm } = access

    return Response.json({
      ok: true,
      farmId: farm.id,
      roles: FARM_ROLE_PERMISSIONS,
      grants: listTeamGrants(farm.id),
    }, { headers: PRIVATE_JSON })
  },
})

export const TeamGrantAction = new Action({
  name: 'TeamGrantAction',
  description: 'Grant scoped role access to a co-manager, agronomist, contractor, or night watchman',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('team-grant', 30).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const access = await ownedHoldingForAction(request, farmer)
    if (!access.ok)
      return refuseHolding(access, request, '/dashboard?e=noholding', PRIVATE_JSON)
    const { farm } = access

    const confirm = requireRecentConfirmation(request, Number(farmer.id), `/dashboard/team?farm=${farm.id}`, PRIVATE_JSON)
    if (confirm)
      return confirm

    const refuse = (error: string) => wantsHtml(request)
      ? seeOther(`/dashboard/team?farm=${farm.id}&e=grant`, request)
      : Response.json({ ok: false, error }, { status: 422, headers: PRIVATE_JSON })

    const fieldIds = requestedFieldIds(request.get('field_ids'))
    if (fieldIds === 'invalid')
      return refuse('field_ids must be a list of field ids. Leave it out for the whole holding.')
    if (fieldIds) {
      const owned = await Field.where('farm_id', farm.id).whereIn('id', fieldIds).get()
      if (owned.length !== fieldIds.length)
        return refuse('One or more field_ids do not belong to this holding.')
    }

    const rawValidDays = request.get('valid_days')
    const validDays = isBlank(rawValidDays) ? 0 : typeof rawValidDays === 'number' || typeof rawValidDays === 'string' ? Number(rawValidDays) : Number.NaN

    const result = grantFarmTeamAccess({
      farmId: farm.id,
      email: String(request.get('email') ?? ''),
      displayName: String(request.get('display_name') ?? ''),
      role: String(request.get('role') ?? 'agronomist') as FarmTeamRole,
      fieldIds,
      validDays,
      invitedByUserId: Number(farmer.id),
    })

    if (!result.ok)
      return refuse(result.error)

    auditHoldingAction(request, farmer, farm.id, {
      action: 'team.access_granted',
      target: result.grant.email,
      outcome: 'allow',
      metadata: { grantId: result.grant.id, role: result.grant.role, fieldIds: result.grant.fieldIds, expiresAt: result.grant.expiresAt, renewed: result.renewed },
    })

    // Mail goes out in the name of a confirmed address only, so nobody can use
    // a throwaway account to write to strangers.
    const invited = !result.renewed && farmer.emailVerified && announcesGrant(farm.id, result.grant)
    if (invited)
      await SendTeamInvitationJob.dispatch({ farmId: farm.id, grantId: result.grant.id, inviter: farmer.email, locale: requestLocale(request) })

    // Also notify the recipient inside the app and over push when they already
    // have a verified Open Farming account.
    try {
      const targetUser = await db.primary
        .selectFrom('users')
        .where('email', '=', result.grant.email.toLowerCase())
        .where('disabled_at', 'is', null)
        .select(['id', 'email_verified_at'])
        .executeTakeFirst() as { id?: number | string, email_verified_at?: unknown } | undefined
      const targetUid = Number(targetUser?.id ?? 0)
      if (targetUid > 0 && targetUid !== Number(farmer.id) && targetUser?.email_verified_at) {
        // In the language the recipient chose, not the one the owner works in.
        const words = translationsFor(await savedAccountLocale(targetUid) ?? requestLocale(request))
        const title = fillPlaceholders(words.teamConsole.grantedTitle, { farm: farm.name })
        const body = fillPlaceholders(words.teamConsole.grantedBody, { role: words.enums.teamRole[result.grant.role], person: farmer.email })
        const href = `/dashboard?farm=${farm.id}`
        if (await isChannelEnabledForUser(targetUid, 'in_app', 'operations')) {
          await createInboxNotification(targetUid, {
            type: 'team.access_granted',
            category: 'operations',
            severity: 'info',
            title,
            body,
            farmId: farm.id,
            farmName: farm.name,
            href,
            sourceKey: `team.grant:${result.grant.id}`,
          })
        }
        if (!getNotificationSnoozeUntil(targetUid) && await isChannelEnabledForUser(targetUid, 'push', 'operations')) {
          await sendPushToUser(targetUid, {
            title,
            body,
            url: href,
            tag: `team.grant:${result.grant.id}`,
            severity: 'info',
            category: 'operations',
          })
        }
      }
    }
    catch {}

    if (wantsHtml(request))
      return seeOther(`/dashboard/team?farm=${farm.id}&ok=${invited ? 'invited' : 'granted'}`, request)

    return Response.json({ ok: true, data: result.grant, renewed: result.renewed, invited }, { status: result.renewed ? 200 : 201, headers: PRIVATE_JSON })
  },
})

export const TeamRevokeAction = new Action({
  name: 'TeamRevokeAction',
  description: 'Revoke a team member access grant on an owned holding',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('team-revoke', 30).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const access = await ownedHoldingForAction(request, farmer)
    if (!access.ok)
      return refuseHolding(access, request, '/dashboard?e=noholding', PRIVATE_JSON)
    const { farm } = access

    const grantId = String(request.getParam('id') ?? request.get('grant_id') ?? '').trim()
    const targetGrant = listTeamGrants(farm.id).find(g => g.id === grantId)
    // `all` ends every grant this person holds here, not just this one.
    const everything = ['1', 'true', 'on'].includes(String(request.get('all') ?? '').toLowerCase())
    const ok = revokeFarmTeamAccess(farm.id, grantId, { everything })
    let paused = 0
    if (ok) {
      if (targetGrant?.email) {
        try {
          const targetUser = await db.primary
            .selectFrom('users')
            .where('email', '=', targetGrant.email.toLowerCase())
            .select(['id'])
            .executeTakeFirst() as { id?: number | string } | undefined
          if (targetUser?.id) {
            closeHoldingStreamsForUser(Number(targetUser.id), { farmId: farm.id })
            revokeEdgeBootstrapTokens(farm.id, Number(targetUser.id))
          }
          paused = await pauseWebhooksOfFormerMembers(farm.id)
        }
        catch (error) {
          log.error(`[team] what a removed member had open on farm ${farm.id} could not all be ended: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      auditHoldingAction(request, farmer, farm.id, {
        action: 'team.access_revoked',
        target: grantId,
        outcome: 'allow',
        metadata: { email: targetGrant?.email, role: targetGrant?.role, everything, webhooksPaused: paused },
      })
    }

    if (wantsHtml(request))
      return seeOther(`/dashboard/team?farm=${farm.id}&${ok ? paused > 0 ? 'ok=revoked_webhooks' : 'ok=revoked' : 'e=notfound'}`, request)

    return Response.json({ ok, webhooksPaused: paused }, { status: ok ? 200 : 404, headers: PRIVATE_JSON })
  },
})

export default TeamIndexAction
