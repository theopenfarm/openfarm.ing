import { Action } from '@stacksjs/actions'
import { Auth, IMPERSONATION_HEADER, recordPrivilegedAccess } from '@stacksjs/auth'
import { createCsrfCookie, rateLimit } from '@stacksjs/router'
import { accessibleFarmsFor } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { localizedLocation, seeOther, wantsHtml } from '../../Support/formResponse'
import {
  canImpersonateUsers,
  clearImpersonationCookie,
  endSupportViewForToken,
  impersonationCookie,
  listImpersonatableUsers,
  readImpersonationCredential,
} from '../../Support/impersonation'
import { closeHoldingStreamsForSession, sessionHashOf } from '../../Support/realtime/stream-hub'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { recordHoldingAudit } from '../../Support/security/holding-audit'
import { requestSessionToken, resolveRawParentUser } from '../../Support/session'
import { isStaff } from '../../Support/staff-access'
import { requireRecentConfirmation } from '../../Support/step-up'
import { countActiveAdoptionsForUser } from '../../Support/trees/catalog'

const PRIVATE_HEADERS: Record<string, string> = {
  'Cache-Control': 'private, no-store',
  'Vary': 'Cookie, Authorization',
}

function rejectPlatformImpersonation(request: RequestInstance): Response | null {
  const req = request as unknown as { headers?: Headers }
  if (req.headers?.has?.(IMPERSONATION_HEADER) || readImpersonationCredential(req)) {
    return Response.json(
      { ok: false, code: 'impersonation_nested_forbidden', message: 'Platform administration routes reject active support-view credentials.' },
      { status: 403, headers: PRIVATE_HEADERS },
    )
  }
  return null
}

/**
 * `GET /api/admin/impersonation/users`
 *
 * Lists eligible non-admin accounts (demo farm accounts, tree adopters, and
 * customer accounts) that a platform super-admin can open in read-only support view.
 */
export const AdminImpersonationListAction = new Action({
  name: 'AdminImpersonationListAction',
  description: 'List accounts eligible for audited support viewing',
  method: 'GET',

  async handle(request: RequestInstance) {
    const nested = rejectPlatformImpersonation(request)
    if (nested)
      return nested

    const req = request as unknown as { headers?: Headers }
    const actor = await resolveRawParentUser(req)
    if (!actor?.id)
      return Response.json({ ok: false, code: 'unauthorized', message: 'Sign in required.' }, { status: 401, headers: PRIVATE_HEADERS })
    if (!actor.emailVerified || !await canImpersonateUsers(actor.id))
      return Response.json({ ok: false, code: 'forbidden', message: 'Platform super-admin role required.' }, { status: 403, headers: PRIVATE_HEADERS })

    await recordPrivilegedAccess(actor.id, 'admin.impersonation.list')
    const users = await listImpersonatableUsers(actor.id)
    return Response.json({ ok: true, users }, { status: 200, headers: PRIVATE_HEADERS })
  },
})

const DEFAULT_SUPPORT_RETURN = '/dashboard/portfolio#support-view'

function supportReturnTarget(request: RequestInstance): string {
  const raw = String(request.get('return_to') ?? '').trim()
  if (raw === '/dashboard/people')
    return '/dashboard/people'
  return DEFAULT_SUPPORT_RETURN
}

function supportErrorRedirect(target: string, code: string): string {
  const [pathPart, hashPart] = target.split('#')
  const suffix = hashPart ? `#${hashPart}` : ''
  return `${pathPart}?e=${encodeURIComponent(code)}${suffix}`
}

/**
 * `POST /api/admin/impersonation/start`
 *
 * Starts a 15-minute, strictly read-only, hash-chained audited support-view
 * session using Stacks' native `Auth.startImpersonation(subjectId, reason)`.
 * Preserves the administrator's real `auth-token` cookie and stores the
 * separate revocable support credential in an `HttpOnly` cookie.
 */
export const AdminImpersonationStartAction = new Action({
  name: 'AdminImpersonationStartAction',
  description: 'Start an audited read-only support-view session as another user',
  method: 'POST',

  async handle(request: RequestInstance) {
    const req = request as unknown as { headers?: Headers, url?: string }
    if (!isSameOriginRequest(req))
      return sameOriginRejection()

    const returnTo = supportReturnTarget(request)

    const nested = rejectPlatformImpersonation(request)
    if (nested)
      return wantsHtml(request) ? seeOther(supportErrorRedirect(returnTo, 'impersonation_nested'), request) : nested

    await rateLimit('admin-impersonation-start', 15).per('minute')

    const actor = await resolveRawParentUser(req)
    if (!actor?.id)
      return wantsHtml(request) ? seeOther(`/login?next=${encodeURIComponent(returnTo.split('#')[0] || '/dashboard/portfolio')}`, request) : Response.json({ ok: false, code: 'unauthorized', message: 'Sign in required.' }, { status: 401, headers: PRIVATE_HEADERS })
    if (!actor.emailVerified || !await canImpersonateUsers(actor.id))
      return wantsHtml(request) ? seeOther(supportErrorRedirect(returnTo, 'impersonation_denied'), request) : Response.json({ ok: false, code: 'forbidden', message: 'Platform super-admin role required.' }, { status: 403, headers: PRIVATE_HEADERS })

    const stepUp = requireRecentConfirmation(request, actor.id, returnTo, PRIVATE_HEADERS)
    if (stepUp)
      return stepUp

    const subjectId = holdingId(request.get('subject_id') ?? request.get('user_id'))
    const reason = String(request.get('reason') ?? '').trim()
    if (!subjectId || subjectId === actor.id) {
      return wantsHtml(request)
        ? seeOther(supportErrorRedirect(returnTo, 'impersonation_user'), request)
        : Response.json({ ok: false, code: 'invalid_subject', message: 'Select another eligible account to view.' }, { status: 422, headers: PRIVATE_HEADERS })
    }
    // An administrator is looked at by asking them: their account opens every holding.
    if (await isStaff(subjectId)) {
      return wantsHtml(request)
        ? seeOther(supportErrorRedirect(returnTo, 'impersonation_user'), request)
        : Response.json({ ok: false, code: 'invalid_subject', message: 'Accounts of administrators cannot be opened in a support view.' }, { status: 422, headers: PRIVATE_HEADERS })
    }
    if (reason.length < 10 || reason.length > 500) {
      return wantsHtml(request)
        ? seeOther(supportErrorRedirect(returnTo, 'impersonation_reason'), request)
        : Response.json({ ok: false, code: 'invalid_reason', message: 'Provide a reason between 10 and 500 characters.' }, { status: 422, headers: PRIVATE_HEADERS })
    }

    try {
      const grant = await Auth.startImpersonation(subjectId, reason)
      const headers = new Headers(PRIVATE_HEADERS)
      const subjectHoldings = await accessibleFarmsFor(subjectId)
      // The owner reads in the holding's own trail that somebody from here looked, and why.
      for (const holding of subjectHoldings)
        recordHoldingAudit(holding.id, { actor: `staff:${actor.id}`, action: 'support_view', target: `user:${subjectId}`, metadata: { reason } })

      if (wantsHtml(request)) {
        headers.append('Set-Cookie', impersonationCookie(grant.credential, grant.session.expiresAt))
        headers.append('Set-Cookie', createCsrfCookie(request as unknown as Request))

        // Land directly on the viewed user's primary workspace: dashboard if
        // they have a holding, my-trees if they hold orchard tree adoptions, else account.
        const target = subjectHoldings.length > 0
          ? '/dashboard'
          : (await countActiveAdoptionsForUser(subjectId)) > 0
              ? '/my-trees'
              : '/account'
        headers.set('Location', localizedLocation(target, request))
        return new Response(null, { status: 303, headers })
      }

      return Response.json({
        ok: true,
        credential: grant.credential,
        session: {
          id: grant.session.id,
          actorId: grant.session.actorId,
          subjectId: grant.session.subjectId,
          reason: grant.session.reason,
          expiresAt: new Date(grant.session.expiresAt).toISOString(),
        },
      }, { status: 201, headers })
    }
    catch (error) {
      const msg = error instanceof Error ? error.message : 'Unable to start support view.'
      return wantsHtml(request)
        ? seeOther(supportErrorRedirect(returnTo, 'impersonation_denied'), request)
        : Response.json({ ok: false, code: 'impersonation_refused', message: msg }, { status: 403, headers: PRIVATE_HEADERS })
    }
  },
})

/**
 * `POST /api/admin/impersonation/stop`
 *
 * Ends the active support-view session using Stacks' native
 * `Auth.endImpersonation(credential)`, revoking it atomically with an audit
 * trail entry and clearing the `of_impersonation` browser cookie.
 */
export const AdminImpersonationStopAction = new Action({
  name: 'AdminImpersonationStopAction',
  description: 'End an active audited support-view session and return to the administrator account',
  method: 'POST',

  async handle(request: RequestInstance) {
    const req = request as unknown as { headers?: Headers, url?: string }
    if (!isSameOriginRequest(req))
      return sameOriginRejection()

    if (req.headers?.has?.(IMPERSONATION_HEADER)) {
      return Response.json(
        { ok: false, code: 'impersonation_header_forbidden', message: 'Use the original administrator session without the support header to exit.' },
        { status: 403, headers: PRIVATE_HEADERS },
      )
    }

    const parentToken = requestSessionToken(req)
    const credential = readImpersonationCredential(req) || String(request.get('credential') ?? '').trim()
    if (parentToken && credential) {
      try {
        await Auth.endImpersonation(credential)
      }
      catch {
        // Fallback through token-scoped native service if router context lacks auth state.
        await endSupportViewForToken(parentToken, credential)
      }
    }

    if (parentToken)
      closeHoldingStreamsForSession(sessionHashOf(parentToken))

    const headers = new Headers(PRIVATE_HEADERS)
    headers.append('Set-Cookie', clearImpersonationCookie())
    headers.append('Set-Cookie', createCsrfCookie(request as unknown as Request))

    if (wantsHtml(request)) {
      headers.set('Location', localizedLocation('/dashboard/portfolio?ok=impersonation_ended', request))
      return new Response(null, { status: 303, headers })
    }

    return Response.json({ ok: true }, { status: 200, headers })
  },
})
