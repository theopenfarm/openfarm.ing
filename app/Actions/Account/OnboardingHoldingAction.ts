import { randomBytes, randomUUID } from 'node:crypto'
import type { WriteOf } from '@stacksjs/database'
import { sqliteWriteOptions } from '@stacksjs/database'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import Farm from '../../Models/Farm'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { seedSecurityBaselineForFarm } from '../../Support/security/seed'
import { userFromNativeRequest } from '../../Support/session'
import { inTransaction } from '../../Support/transaction'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

function makeSlug(name: string): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 56) || 'holding'
  return `${base}-${randomBytes(4).toString('hex')}`
}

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

    if (name.length < 2 || !Number.isFinite(hectares) || hectares < 0 || hectares > 100_000)
      return wantsHtml(request) ? seeOther('/dashboard?e=onboarding', request) : Response.json({ ok: false, message: 'Provide a holding name and valid hectares (0..100000).' }, { status: 422, headers: PRIVATE_JSON })

    let existingFarms: unknown[] = []
    try {
      existingFarms = await Farm.where('user_id', Number(farmer.id)).get()
    }
    catch {}
    if (Array.isArray(existingFarms) && existingFarms.length >= 25) {
      return wantsHtml(request)
        ? seeOther('/dashboard?e=limit', request)
        : Response.json({ ok: false, message: 'Maximum of 25 holdings per account reached.' }, { status: 422, headers: PRIVATE_JSON })
    }

    const starterFieldName = String(request.get('first_field_name') ?? '').trim().slice(0, 140)
    const starterFieldCrop = String(request.get('first_field_crop') ?? 'Winter wheat').trim().slice(0, 80) || 'Winter wheat'

    // The holding and its first field are created together or not at all.
    const farmId = await inTransaction(async (trx): Promise<number> => {
      const nowIso = new Date().toISOString()
      const farmValues = {
        uuid: randomUUID(),
        user_id: Number(farmer.id),
        name,
        slug: makeSlug(name),
        region,
        segment,
        hectares: Math.round(hectares * 10) / 10,
      }
      const created = await trx.insertInto('farms').values({ ...farmValues, created_at: nowIso, updated_at: nowIso }).returning(['id']).executeTakeFirst()
      if (!created?.id)
        throw new Error('The holding insert returned no row')
      const id = Number(created.id)
      if (starterFieldName.length >= 2) {
        const fieldValues: WriteOf<'fields'> = {
          uuid: randomUUID(),
          farm_id: id,
          name: starterFieldName,
          slug: makeSlug(starterFieldName),
          crop: starterFieldCrop,
          hectares: Math.max(1, Math.round(hectares * 10) / 10),
          status: 'active',
          boundary: JSON.stringify([[0.05, 0.05], [0.95, 0.05], [0.95, 0.95], [0.05, 0.95]]),
          exclusions: '[]',
          gates: '[]',
        }
        await trx.insertInto('fields').values({ ...fieldValues, created_at: nowIso, updated_at: nowIso }).execute()
      }
      return id
    }, sqliteWriteOptions())

    if (farmId > 0 && (request.get('seed_security') === '1' || request.get('seed_security') === true)) {
      await seedSecurityBaselineForFarm(farmId).catch(() => {})
    }

    if (wantsHtml(request))
      return seeOther(`/dashboard?farm=${farmId}`, request)

    return Response.json({ ok: true, farmId, name }, { status: 201, headers: PRIVATE_JSON })
  },
})
