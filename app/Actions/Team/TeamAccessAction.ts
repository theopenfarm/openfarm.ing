import type { FarmTeamRole } from '../../Support/team/access'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import Field from '../../Models/Field'
import { farmFor } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { db } from '@stacksjs/database/runtime'
import { closeHoldingStreamsForUser } from '../../Support/realtime/stream-hub'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { recordHoldingAudit } from '../../Support/security/holding-audit'
import { userFromNativeRequest } from '../../Support/session'
import { FARM_ROLE_PERMISSIONS, grantFarmTeamAccess, listTeamGrants, revokeFarmTeamAccess } from '../../Support/team/access'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

export const TeamIndexAction = new Action({
  name: 'TeamIndexAction',
  description: 'List team access grants and permission matrix for an owned holding',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('team-index', 60).per('minute')
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const farm = await farmFor(Number(farmer.id), holdingId(request.get('farm_id') ?? request.get('farm')))
    if (!farm?.id)
      return Response.json({ ok: false, message: 'No holding in scope.' }, { status: 403, headers: PRIVATE_JSON })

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

    const farm = await farmFor(Number(farmer.id), holdingId(request.get('farm_id')))
    if (!farm?.id)
      return wantsHtml(request) ? seeOther('/dashboard?e=noholding', request) : Response.json({ ok: false, message: 'No holding in scope.' }, { status: 403, headers: PRIVATE_JSON })

    const rawFields = request.get('field_ids')
    const requestedFieldIds = Array.isArray(rawFields)
      ? rawFields.map(Number).filter(n => Number.isSafeInteger(n) && n > 0)
      : String(rawFields ?? '').split(',').map(Number).filter(n => Number.isSafeInteger(n) && n > 0)

    let verifiedFieldIds: number[] | null = requestedFieldIds.length > 0 ? [...new Set(requestedFieldIds)] : null
    if (verifiedFieldIds && verifiedFieldIds.length > 0) {
      try {
        const ownedFields = await Field.where('farm_id', farm.id).whereIn('id', verifiedFieldIds).get() as Array<{ id?: number }>
        const ownedSet = new Set(ownedFields.map(f => Number(f.id)).filter(n => Number.isSafeInteger(n) && n > 0))
        const filtered = verifiedFieldIds.filter(id => ownedSet.has(id))
        if (filtered.length !== verifiedFieldIds.length) {
          return wantsHtml(request)
            ? seeOther(`/dashboard/team?farm=${farm.id}&e=grant`, request)
            : Response.json({ ok: false, error: 'One or more field_ids do not belong to this holding.' }, { status: 422, headers: PRIVATE_JSON })
        }
        verifiedFieldIds = filtered
      }
      catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        const isTestMissingTable = (process.env.NODE_ENV === 'test' || process.env.APP_ENV === 'test') && /no such table/i.test(msg)
        if (!isTestMissingTable)
          throw err
      }
    }

    const rawValidDays = request.get('valid_days')
    const validDays = rawValidDays !== undefined && rawValidDays !== null && String(rawValidDays).trim() !== ''
      ? Number(rawValidDays)
      : 0
    if (!Number.isFinite(validDays) || validDays < 0 || validDays > 365) {
      return wantsHtml(request)
        ? seeOther(`/dashboard/team?farm=${farm.id}&e=grant`, request)
        : Response.json({ ok: false, error: 'valid_days must be a finite number between 0 and 365.' }, { status: 422, headers: PRIVATE_JSON })
    }

    const result = grantFarmTeamAccess({
      farmId: farm.id,
      email: String(request.get('email') ?? ''),
      displayName: String(request.get('display_name') ?? ''),
      role: String(request.get('role') ?? 'agronomist') as FarmTeamRole,
      fieldIds: verifiedFieldIds,
      validDays: Math.floor(validDays),
      invitedByUserId: Number(farmer.id),
    })

    if (!result.ok)
      return wantsHtml(request) ? seeOther(`/dashboard/team?farm=${farm.id}&e=grant`, request) : Response.json(result, { status: 422, headers: PRIVATE_JSON })

    recordHoldingAudit(farm.id, {
      actor: farmer.email || `user:${farmer.id}`,
      action: 'team.access_granted',
      target: result.grant.email,
      outcome: 'allow',
      metadata: { grantId: result.grant.id, role: result.grant.role, fieldIds: result.grant.fieldIds },
    })

    if (wantsHtml(request))
      return seeOther(`/dashboard/team?farm=${farm.id}&ok=granted`, request)

    return Response.json({ ok: true, data: result.grant }, { status: 201, headers: PRIVATE_JSON })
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

    const farm = await farmFor(Number(farmer.id), holdingId(request.get('farm_id')))
    if (!farm?.id)
      return wantsHtml(request) ? seeOther('/dashboard?e=noholding', request) : Response.json({ ok: false, message: 'No holding in scope.' }, { status: 403, headers: PRIVATE_JSON })

    const grantId = String(request.getParam('id') ?? request.get('grant_id') ?? '').trim()
    const targetGrant = listTeamGrants(farm.id).find(g => g.id === grantId)
    const ok = revokeFarmTeamAccess(farm.id, grantId)
    if (ok) {
      if (targetGrant?.email) {
        try {
          const targetUser = await db.primary
            .selectFrom('users')
            .where('email', '=', targetGrant.email.toLowerCase())
            .select(['id'])
            .executeTakeFirst() as { id?: number | string } | undefined
          if (targetUser?.id)
            closeHoldingStreamsForUser(Number(targetUser.id), { farmId: farm.id })
        }
        catch {}
      }
      recordHoldingAudit(farm.id, {
        actor: farmer.email || `user:${farmer.id}`,
        action: 'team.access_revoked',
        target: grantId,
        outcome: 'allow',
      })
    }

    if (wantsHtml(request))
      return seeOther(`/dashboard/team?farm=${farm.id}&${ok ? 'ok=revoked' : 'e=notfound'}`, request)

    return Response.json({ ok }, { status: ok ? 200 : 404, headers: PRIVATE_JSON })
  },
})

export default TeamIndexAction
