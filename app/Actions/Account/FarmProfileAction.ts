import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import Farm from '../../Models/Farm'
import Mission from '../../Models/Mission'
import SecurityIncident from '../../Models/SecurityIncident'
import { evaluateFarmerGdprErasure } from '../../Support/account-gdpr'
import { farmFor, farmIdsFor } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml, withFarmQuery } from '../../Support/formResponse'
import { createFarmApiKey, listFarmApiKeys, revokeFarmApiKey, rotateFarmApiKey } from '../../Support/integrations/scoped-keys'
import { closeHoldingStreamsForApiKey } from '../../Support/realtime/stream-hub'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { recordHoldingAudit } from '../../Support/security/holding-audit'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

export const FarmProfileUpdateAction = new Action({
  name: 'FarmProfileUpdateAction',
  description: 'Update owned holding name, region, segment, or hectares',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('farm-profile-update', 30).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const farm = await farmFor(Number(farmer.id), holdingId(request.get('farm_id')))
    if (!farm?.id)
      return wantsHtml(request) ? seeOther('/account?e=noholding', request) : Response.json({ ok: false, message: 'No holding in scope.' }, { status: 403, headers: PRIVATE_JSON })

    const patch: Record<string, unknown> = {}
    const name = String(request.get('name') ?? '').trim()
    if (name.length >= 2)
      patch.name = name.slice(0, 160)
    const region = String(request.get('region') ?? '').trim()
    if (region)
      patch.region = region.slice(0, 120)
    const segment = String(request.get('segment') ?? '').trim()
    if (segment)
      patch.segment = segment.slice(0, 80)
    const haRaw = request.get('hectares')
    if (haRaw !== undefined && haRaw !== '' && Number.isFinite(Number(haRaw)) && Number(haRaw) >= 0)
      patch.hectares = Math.round(Number(haRaw) * 10) / 10

    if (Object.keys(patch).length > 0) {
      await Farm.where('id', farm.id).where('user_id', Number(farmer.id)).update(patch as any)
      recordHoldingAudit(farm.id, {
        actor: farmer.email || `user:${farmer.id}`,
        action: 'farm.profile_updated',
        target: `farm:${farm.id}`,
        outcome: 'allow',
        metadata: { updatedFields: Object.keys(patch) },
      })
    }

    if (wantsHtml(request))
      return seeOther(withFarmQuery('/account?ok=farm_saved', farm.id), request)

    return Response.json({ ok: true, farmId: farm.id, updated: patch }, { headers: PRIVATE_JSON })
  },
})

export const ApiKeyManageAction = new Action({
  name: 'ApiKeyManageAction',
  description: 'List, create, rotate, or revoke scoped holding API keys',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('api-key-manage', 30).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const farm = await farmFor(Number(farmer.id), holdingId(request.get('farm_id')))
    if (!farm?.id)
      return wantsHtml(request) ? seeOther('/dashboard/integrations?e=noholding', request) : Response.json({ ok: false, message: 'No holding in scope.' }, { status: 403, headers: PRIVATE_JSON })

    const op = String(request.get('op') ?? 'create').trim().toLowerCase()

    if (op === 'revoke') {
      const keyId = String(request.get('key_id') ?? '').trim()
      const ok = revokeFarmApiKey(farm.id, keyId)
      if (ok) {
        closeHoldingStreamsForApiKey(keyId, farm.id)
        recordHoldingAudit(farm.id, {
          actor: farmer.email || `user:${farmer.id}`,
          action: 'api_key.revoked',
          target: keyId,
          outcome: 'allow',
        })
      }
      if (wantsHtml(request))
        return seeOther(`/dashboard/integrations?farm=${farm.id}&${ok ? 'ok=key_revoked' : 'e=key'}`, request)
      return Response.json({ ok }, { status: ok ? 200 : 404, headers: PRIVATE_JSON })
    }

    if (op === 'rotate') {
      const keyId = String(request.get('key_id') ?? '').trim()
      const rotated = rotateFarmApiKey(farm.id, keyId)
      if (!rotated.ok)
        return wantsHtml(request) ? seeOther(`/dashboard/integrations?farm=${farm.id}&e=key`, request) : Response.json(rotated, { status: 404, headers: PRIVATE_JSON })
      recordHoldingAudit(farm.id, {
        actor: farmer.email || `user:${farmer.id}`,
        action: 'api_key.rotated',
        target: keyId,
        outcome: 'allow',
        metadata: { prefix: rotated.prefix },
      })
      if (wantsHtml(request))
        return seeOther(`/dashboard/integrations?farm=${farm.id}&ok=key_rotated`, request)
      return Response.json({ ok: true, plaintext: rotated.plaintext, prefix: rotated.prefix }, { headers: PRIVATE_JSON })
    }

    if (op !== 'create') {
      if (wantsHtml(request))
        return seeOther(`/dashboard/integrations?farm=${farm.id}&e=key`, request)
      return Response.json({ ok: false, message: 'Unsupported API key operation; expected create, rotate, or revoke.' }, { status: 422, headers: PRIVATE_JSON })
    }

    const rawScopes = request.get('scopes')
    const scopes = Array.isArray(rawScopes)
      ? rawScopes.map(String)
      : String(rawScopes ?? 'fmis:read,security:read').split(',').map(s => s.trim()).filter(Boolean)

    const rawExpires = request.get('expires_days')
    const parsedExpires = rawExpires !== undefined && rawExpires !== null && String(rawExpires).trim() !== ''
      ? Number(rawExpires)
      : 180
    if (!Number.isFinite(parsedExpires) || parsedExpires <= 0 || parsedExpires > 365) {
      if (wantsHtml(request))
        return seeOther(`/dashboard/integrations?farm=${farm.id}&e=key`, request)
      return Response.json({ ok: false, message: 'expires_days must be between 1 and 365.' }, { status: 422, headers: PRIVATE_JSON })
    }

    let created: ReturnType<typeof createFarmApiKey>
    try {
      created = createFarmApiKey({
        farmId: farm.id,
        userId: Number(farmer.id),
        label: String(request.get('label') ?? 'Edge / FMIS Key'),
        scopes,
        expiresInDays: parsedExpires,
      })
    }
    catch (err) {
      if (wantsHtml(request))
        return seeOther(`/dashboard/integrations?farm=${farm.id}&e=key`, request)
      return Response.json({ ok: false, message: err instanceof Error ? err.message : 'Unable to create API key.' }, { status: 422, headers: PRIVATE_JSON })
    }
    recordHoldingAudit(farm.id, {
      actor: farmer.email || `user:${farmer.id}`,
      action: 'api_key.created',
      target: created.record.id,
      outcome: 'allow',
      metadata: { label: created.record.label, scopes: created.record.scopes },
    })

    if (wantsHtml(request))
      return seeOther(`/dashboard/integrations?farm=${farm.id}&ok=key_created`, request)

    return Response.json({
      ok: true,
      plaintext: created.plaintext,
      key: { ...created.record, tokenHash: undefined },
      allKeys: listFarmApiKeys(farm.id),
    }, { status: 201, headers: PRIVATE_JSON })
  },
})

export const GdprErasureAction = new Action({
  name: 'GdprErasureAction',
  description: 'Evaluate GDPR Art. 17 Right-to-Erasure plan with Legal Hold and PflSchG §11 statutory locks',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('gdpr-erasure', 10).per('hour')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const ownedFarmIds = await farmIdsFor(Number(farmer.id))
    let legalHoldCount = 0
    let sprayRecordsCount = 0
    if (ownedFarmIds.length > 0) {
      try {
        const [{ db }, holdRows, missionRows] = await Promise.all([
          import('@stacksjs/database'),
          SecurityIncident.whereIn('farm_id', ownedFarmIds).where('legal_hold', true).count(),
          Mission.whereIn('farm_id', ownedFarmIds).where('status', 'complete').count(),
        ])
        void db
        legalHoldCount = Number(holdRows ?? 0)
        sprayRecordsCount = Number(missionRows ?? 0)
      }
      catch {
        // Fail closed: never claim an account can be immediately erased if statutory holds cannot be verified.
        return wantsHtml(request)
          ? seeOther('/account?e=erasure_unavailable', request)
          : Response.json({ ok: false, message: 'Unable to verify statutory retention and legal holds. Please retry.' }, { status: 503, headers: PRIVATE_JSON })
      }
    }

    const threeYearsAhead = new Date(Date.now() + 3 * 365 * 86_400_000).toISOString()
    const receipt = evaluateFarmerGdprErasure(Number(farmer.id), [
      { category: 'account_profile', recordCount: 1 },
      { category: 'flight_and_detection_preferences', recordCount: 1 },
      ...(sprayRecordsCount > 0
        ? [{ category: 'pflschg_spray_journal', recordCount: sprayRecordsCount, statutoryRetainUntil: threeYearsAhead, legalBasis: 'PflSchG §11 / EU 1107/2009 3-year statutory plant-protection record retention' }]
        : []),
      ...(legalHoldCount > 0
        ? [{ category: 'security_evidence_legal_hold', recordCount: legalHoldCount, legalHoldActive: true, legalBasis: 'GDPR Art. 17(3)(e) active Legal Hold for police or insurance claim' }]
        : []),
    ])

    if (wantsHtml(request))
      return seeOther(`/account?ok=${receipt.canDeleteImmediately ? 'erasure_ready' : 'erasure_held'}`, request)

    return Response.json({ ok: true, data: receipt }, { headers: PRIVATE_JSON })
  },
})

export default FarmProfileUpdateAction
