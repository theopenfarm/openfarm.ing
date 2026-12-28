import { randomUUID } from 'node:crypto'
import type { WriteOf } from '@stacksjs/database'
import { sqliteWriteOptions } from '@stacksjs/database'
import { Action } from '@stacksjs/actions'
import { log } from '@stacksjs/logging'
import { rateLimit } from '@stacksjs/router'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { HoldingLimitReached, holdingSlug, insertHolding, MAX_HOLDINGS_PER_ACCOUNT } from '../../Support/holding-create'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { seedSecurityBaselineForFarm } from '../../Support/security/seed'
import { userFromNativeRequest } from '../../Support/session'
import { inTransaction } from '../../Support/transaction'
import { MAX_HECTARES } from '../../Support/validation-guards'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

/**
 * `POST /api/account/onboarding`
 *
 * Self-service 30-second onboarding for newly registered farmers to create
 * their first holding (with optional starter field and security baseline).
 */
export default new Action({
  name: 'OnboardingHoldingAction',
  description: 'Create a farmer holding with optional starter parcel and security baseline',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('account-onboarding', 10).per('hour')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const name = String(request.get('name') ?? '').trim().slice(0, 160)
    const region = String(request.get('region') ?? '').trim().slice(0, 120) || 'Germany'
    const segment = String(request.get('segment') ?? 'arable').trim().slice(0, 80) || 'arable'
    // The holding's area is the farmer's to state; none is assumed for them.
    const hectaresRaw = request.get('hectares')
    const hectares = hectaresRaw === undefined || hectaresRaw === null || String(hectaresRaw).trim() === '' ? Number.NaN : Number(hectaresRaw)

    if (name.length < 2 || !Number.isFinite(hectares) || hectares < 0 || hectares > MAX_HECTARES)
      return wantsHtml(request) ? seeOther('/dashboard?e=onboarding', request) : Response.json({ ok: false, message: `Provide a holding name and hectares between 0 and ${MAX_HECTARES}.` }, { status: 422, headers: PRIVATE_JSON })

    const starterFieldName = String(request.get('first_field_name') ?? '').trim().slice(0, 140)
    const starterFieldCrop = String(request.get('first_field_crop') ?? '').trim().slice(0, 80)

    // The field's own area, never the holding's: a first field is rarely the whole farm.
    const starterFieldHectares = Number(String(request.get('first_field_hectares') ?? '').trim() || Number.NaN)
    if (starterFieldName && (starterFieldName.length < 2 || !starterFieldCrop || !(starterFieldHectares > 0) || starterFieldHectares > hectares)) {
      return wantsHtml(request)
        ? seeOther('/dashboard?e=onboarding', request)
        : Response.json({ ok: false, message: 'Give the first field a name of at least 2 characters, its crop and its own area in hectares, no larger than the holding.' }, { status: 422, headers: PRIVATE_JSON })
    }

    // The holding and its first field are created together or not at all.
    let farmId: number
    try {
      farmId = await inTransaction(async (trx): Promise<number> => {
        const nowIso = new Date().toISOString()
        const id = await insertHolding(trx, Number(farmer.id), { name, region, segment, hectares }, nowIso)
        if (starterFieldName) {
          const fieldValues: WriteOf<'fields'> = {
            uuid: randomUUID(),
            farm_id: id,
            name: starterFieldName,
            slug: holdingSlug(starterFieldName),
            crop: starterFieldCrop,
            hectares: Math.round(starterFieldHectares * 100) / 100,
            status: 'active',
            // Not drawn yet. An invented shape would look like a surveyed one.
            boundary: '[]',
            exclusions: '[]',
            gates: '[]',
          }
          await trx.insertInto('fields').values({ ...fieldValues, created_at: nowIso, updated_at: nowIso }).execute()
        }
        return id
      }, sqliteWriteOptions())
    }
    catch (error) {
      if (!(error instanceof HoldingLimitReached))
        throw error
      return wantsHtml(request)
        ? seeOther('/dashboard?e=limit', request)
        : Response.json({ ok: false, message: `Maximum of ${MAX_HOLDINGS_PER_ACCOUNT} holdings per account reached.` }, { status: 422, headers: PRIVATE_JSON })
    }

    // The holding stands without its sensor list, so a failure here is reported rather than undone.
    let securitySeeded: boolean | undefined
    if (request.get('seed_security') === '1' || request.get('seed_security') === true) {
      try {
        await seedSecurityBaselineForFarm(farmId)
        securitySeeded = true
      }
      catch (error) {
        securitySeeded = false
        log.error(`[onboarding] The security starter list for holding ${farmId} was not created: ${error instanceof Error ? error.message : String(error)}`)
      }
    }

    if (wantsHtml(request))
      return seeOther(`/dashboard?farm=${farmId}${securitySeeded === false ? '&e=security_seed' : ''}`, request)

    return Response.json({ ok: true, farmId, name, ...(securitySeeded === undefined ? {} : { securitySeeded }) }, { status: 201, headers: PRIVATE_JSON })
  },
})
