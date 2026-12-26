import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import Farm from '../../Models/Farm'
import { planAccountErasure, summarizeKept } from '../../Support/account-erasure/plan'
import { USE_CASE_SEGMENTS } from '../../Support/content/use-cases'
import { evaluateFarmerGdprErasure } from '../../Support/account-gdpr'
import { seeOther, wantsHtml, withFarmQuery } from '../../Support/formResponse'
import { auditHoldingAction, ownedHoldingForAction, refuseHolding } from '../../Support/holding-request'
import { createFarmApiKey, listFarmApiKeys, revokeFarmApiKey, rotateFarmApiKey } from '../../Support/integrations/scoped-keys'
import { stashSecretForReveal } from '../../Support/integrations/secret-reveal'
import { closeHoldingStreamsForApiKey } from '../../Support/realtime/stream-hub'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromNativeRequest } from '../../Support/session'
import { requireRecentConfirmation } from '../../Support/step-up'
import { MAX_HECTARES, parseStrictFiniteNumber } from '../../Support/validation-guards'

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

    const access = await ownedHoldingForAction(request, farmer)
    if (!access.ok)
      return refuseHolding(access, request, '/account?e=noholding', PRIVATE_JSON)
    const { farm } = access

    const refuse = (code: string, message: string) => wantsHtml(request)
      ? seeOther(withFarmQuery(`/account?e=${code}`, farm.id), request)
      : Response.json({ ok: false, message }, { status: 422, headers: PRIVATE_JSON })
    const patch: Record<string, unknown> = {}
    const rawName = request.get('name')
    if (rawName !== undefined && rawName !== null) {
      const name = String(rawName).trim()
      if (name.length < 2 || name.length > 160)
        return refuse('farm_name', 'name must be 2 to 160 characters.')
      patch.name = name
    }
    // Left empty, the region is not recorded.
    const rawRegion = request.get('region')
    if (rawRegion !== undefined && rawRegion !== null)
      patch.region = String(rawRegion).trim().slice(0, 120)
    // One of the catalog's segments. A holding still recorded under an older
    // value keeps it until the farmer picks one.
    const segment = String(request.get('segment') ?? '').trim()
    if (segment && (USE_CASE_SEGMENTS as readonly string[]).includes(segment))
      patch.segment = segment
    else if (segment && segment !== String((await Farm.where('id', farm.id).first() as { segment?: unknown } | undefined)?.segment ?? ''))
      return wantsHtml(request) ? seeOther(withFarmQuery('/account?e=segment', farm.id), request) : Response.json({ ok: false, message: `segment must be one of ${USE_CASE_SEGMENTS.join(', ')}.` }, { status: 422, headers: PRIVATE_JSON })
    const haRaw = request.get('hectares')
    if (haRaw !== undefined && haRaw !== null) {
      // Left empty, the holding's area is not recorded.
      const hectares = String(haRaw).trim() === '' ? null : parseStrictFiniteNumber(haRaw, { min: 0, max: MAX_HECTARES })
      if (hectares === null && String(haRaw).trim() !== '')
        return refuse('farm_hectares', `hectares must be a number between 0 and ${MAX_HECTARES}.`)
      patch.hectares = hectares === null ? null : Math.round(hectares * 10) / 10
    }

    if (Object.keys(patch).length > 0) {
      await Farm.where('id', farm.id).where('user_id', Number(farmer.id)).update(patch as any)
      auditHoldingAction(request, farmer, farm.id, {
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

    const access = await ownedHoldingForAction(request, farmer)
    if (!access.ok)
      return refuseHolding(access, request, '/dashboard/integrations?e=noholding', PRIVATE_JSON)
    const { farm } = access

    const op = String(request.get('op') ?? 'create').trim().toLowerCase()

    if (op === 'revoke') {
      const keyId = String(request.get('key_id') ?? '').trim()
      const ok = revokeFarmApiKey(farm.id, keyId)
      if (ok) {
        closeHoldingStreamsForApiKey(keyId, farm.id)
        auditHoldingAction(request, farmer, farm.id, {
          action: 'api_key.revoked',
          target: keyId,
          outcome: 'allow',
        })
      }
      if (wantsHtml(request))
        return seeOther(`/dashboard/integrations?farm=${farm.id}&${ok ? 'ok=key_revoked' : 'e=key'}`, request)
      return Response.json({ ok }, { status: ok ? 200 : 404, headers: PRIVATE_JSON })
    }

    // A key acts for the holding until somebody ends it, so minting one asks who is at the keyboard.
    if (op === 'create' || op === 'rotate') {
      const confirm = requireRecentConfirmation(request, Number(farmer.id), `/dashboard/integrations?farm=${farm.id}`, PRIVATE_JSON)
      if (confirm)
        return confirm
    }

    if (op === 'rotate') {
      const keyId = String(request.get('key_id') ?? '').trim()
      const rotated = rotateFarmApiKey(farm.id, keyId)
      if (!rotated.ok)
        return wantsHtml(request) ? seeOther(`/dashboard/integrations?farm=${farm.id}&e=${rotated.reason === 'expired' ? 'key_expired' : 'key'}`, request) : Response.json(rotated, { status: rotated.reason === 'expired' ? 409 : 404, headers: PRIVATE_JSON })
      auditHoldingAction(request, farmer, farm.id, {
        action: 'api_key.rotated',
        target: keyId,
        outcome: 'allow',
        metadata: { prefix: rotated.prefix },
      })
      if (wantsHtml(request))
        return seeOther(`/dashboard/integrations?farm=${farm.id}&ok=key_rotated&reveal=${stashSecretForReveal(farm.id, Number(farmer.id), 'key_rotated', rotated.plaintext)}`, request)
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
      // A key opens only what was named: with nothing named, creation is refused below.
      : String(rawScopes ?? '').split(',').map(s => s.trim()).filter(Boolean)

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
    auditHoldingAction(request, farmer, farm.id, {
      action: 'api_key.created',
      target: created.record.id,
      outcome: 'allow',
      metadata: { label: created.record.label, scopes: created.record.scopes },
    })

    if (wantsHtml(request))
      return seeOther(`/dashboard/integrations?farm=${farm.id}&ok=key_created&reveal=${stashSecretForReveal(farm.id, Number(farmer.id), 'key_created', created.plaintext)}`, request)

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

    // The same plan account deletion runs, so this preview says exactly what
    // deleting the account would keep.
    let kept: ReturnType<typeof summarizeKept>
    try {
      kept = summarizeKept(await planAccountErasure(Number(farmer.id)))
    }
    catch {
      // Fail closed: never claim an account can be immediately erased if statutory holds cannot be verified.
      return wantsHtml(request)
        ? seeOther('/account?e=erasure_unavailable', request)
        : Response.json({ ok: false, message: 'Unable to verify statutory retention and legal holds. Please retry.' }, { status: 503, headers: PRIVATE_JSON })
    }

    const basis: Record<typeof kept[number]['category'], string> = {
      plant_protection_records: 'PflSchG sec. 11 / EU 1107/2009 Art. 67: plant protection records are kept for 3 years',
      fertiliser_records: 'DüV sec. 10(4): fertiliser records are kept for 7 years after the fertilising year',
      legal_hold_incidents: 'GDPR Art. 17(3)(e): evidence under an active legal hold for a police or insurance claim',
    }
    const receipt = evaluateFarmerGdprErasure(Number(farmer.id), [
      { category: 'account_profile', recordCount: 1 },
      { category: 'flight_and_detection_preferences', recordCount: 1 },
      ...kept.map(k => k.category === 'legal_hold_incidents'
        ? { category: k.category, recordCount: k.count, legalHoldActive: true, statutoryRetainUntil: k.retainUntil, legalBasis: basis[k.category] }
        : { category: k.category, recordCount: k.count, statutoryRetainUntil: k.retainUntil, legalBasis: basis[k.category] }),
    ])

    if (wantsHtml(request))
      return seeOther(`/account?ok=${receipt.canDeleteImmediately ? 'erasure_ready' : 'erasure_held'}`, request)

    return Response.json({ ok: true, data: receipt }, { headers: PRIVATE_JSON })
  },
})

export default FarmProfileUpdateAction
