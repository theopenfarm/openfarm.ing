import { randomBytes } from 'node:crypto'
import { Action } from '@stacksjs/actions'
import { log } from '@stacksjs/logging'
import { rateLimit } from '@stacksjs/router'
import Field from '../../Models/Field'
import Herd from '../../Models/Herd'
import { holdingId } from '../../Support/farmer-ownership'
import { everyMoveRowFor } from '../../Support/herding/moves'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { holdingForAction, holdingsForAction, reachCovers, refuseHolding } from '../../Support/holding-request'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { buildLivestockPastureRegisterCsv } from '../../Support/security/predator-dossier'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }
const ALLOWED_SPECIES = new Set(['cattle', 'sheep', 'goats', 'horses'])
const ALLOWED_PRESSURE_PROFILES = new Set(['calm', 'standard', 'shy'])

function buildHerdSlug(farmId: number, name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'herd'
  return `${base}-f${farmId}-${randomBytes(3).toString('hex')}`
}

export const HerdCreateAction = new Action({
  name: 'HerdCreateAction',
  description: 'Register a livestock herd or mob on a holding',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('herd-create', 60).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const access = await holdingForAction(request, farmer, 'herding:authorise')
    if (!access.ok)
      return refuseHolding(access, request, '/dashboard?e=noholding', PRIVATE_JSON)
    const { farm } = access

    const name = String(request.get('name') ?? '').trim().slice(0, 120)
    const species = String(request.get('species') ?? 'cattle').trim().toLowerCase()
    const headCount = Number(request.get('head_count') ?? 0)
    const fieldId = holdingId(request.get('field_id'))

    if (name.length < 2 || !Number.isFinite(headCount) || headCount <= 0 || headCount > 100_000)
      return wantsHtml(request) ? seeOther(`/dashboard/fields?farm=${farm.id}&e=herd`, request) : Response.json({ ok: false, message: 'Provide herd name and head count (1..100000).' }, { status: 422, headers: PRIVATE_JSON })

    if (fieldId) {
      const ownedField = await Field.where('id', fieldId).where('farm_id', farm.id).first()
      if (!ownedField)
        return wantsHtml(request) ? seeOther(`/dashboard/fields?farm=${farm.id}&e=field`, request) : Response.json({ ok: false, message: 'Field not on this holding.' }, { status: 404, headers: PRIVATE_JSON })
    }

    const safeSpecies = ALLOWED_SPECIES.has(species) ? species : 'cattle'
    const safeHeadCount = Math.round(headCount)
    const rawProfile = String(request.get('pressure_profile') ?? 'standard').trim().toLowerCase()
    const safeProfile = ALLOWED_PRESSURE_PROFILES.has(rawProfile) ? rawProfile : 'standard'
    const slug = buildHerdSlug(Number(farm.id), name)

    const parseOptionalBool = (raw: unknown): boolean | null | 'invalid' => {
      if (raw === undefined || raw === null || raw === '')
        return null
      if (raw === true || raw === 1)
        return true
      if (raw === false || raw === 0)
        return false
      const s = String(raw).trim().toLowerCase()
      if (['true', '1', 'on', 'yes'].includes(s))
        return true
      if (['false', '0', 'off', 'no'].includes(s))
        return false
      return 'invalid'
    }
    const birthingVal = parseOptionalBool(request.get('birthing_active'))
    const maleVal = parseOptionalBool(request.get('has_breeding_male'))
    if (birthingVal === 'invalid' || maleVal === 'invalid') {
      return wantsHtml(request)
        ? seeOther(`/dashboard/fields?farm=${farm.id}&e=herd`, request)
        : Response.json({ ok: false, message: 'birthing_active and has_breeding_male must be boolean values.' }, { status: 422, headers: PRIVATE_JSON })
    }

    const created = await Herd.create({
      farm_id: farm.id,
      ...(fieldId ? { field_id: fieldId } : {}),
      slug,
      name,
      species: safeSpecies,
      head_count: safeHeadCount,
      status: 'grazing',
      pressure_profile: safeProfile,
      birthing_active: birthingVal === true,
      has_breeding_male: maleVal === true,
    } as any) as any

    if (wantsHtml(request))
      return seeOther(`/dashboard/fields?farm=${farm.id}&ok=herd_created`, request)

    return Response.json(
      { ok: true, data: { id: Number(created?.id ?? 0), slug, name, species: safeSpecies, headCount: safeHeadCount, pressureProfile: safeProfile } },
      { status: 201, headers: PRIVATE_JSON },
    )
  },
})

export const HerdUpdateAction = new Action({
  name: 'HerdUpdateAction',
  description: 'Toggle calving/lambing protection, breeding male flag, head count, or pressure profile',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('herd-update', 60).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const access = await holdingsForAction(request, farmer, 'herding:authorise')
    if (!access.ok)
      return refuseHolding(access, request, '/dashboard?e=noholding', PRIVATE_JSON)
    const herdId = holdingId(request.getParam('id') ?? request.get('herd_id'))
    if (!herdId)
      return wantsHtml(request) ? seeOther('/dashboard/fields?e=notfound', request) : Response.json({ ok: false, message: 'Herd not found.' }, { status: 404, headers: PRIVATE_JSON })

    const existing = await Herd.where('id', herdId).whereIn('farm_id', access.reach.map(holding => holding.id)).first() as any
    if (!existing?.id || !reachCovers(access.reach, Number(existing.farm_id), existing.field_id === null ? null : Number(existing.field_id)))
      return wantsHtml(request) ? seeOther('/dashboard/fields?e=notfound', request) : Response.json({ ok: false, message: 'Herd not found.' }, { status: 404, headers: PRIVATE_JSON })

    const parseBoolField = (raw: unknown): boolean | 'invalid' => {
      if (raw === true || raw === 1)
        return true
      if (raw === false || raw === 0)
        return false
      const s = String(raw ?? '').trim().toLowerCase()
      if (['true', '1', 'on', 'yes'].includes(s))
        return true
      if (['false', '0', 'off', 'no'].includes(s))
        return false
      return 'invalid'
    }

    const patch: Record<string, unknown> = {}
    if (request.get('birthing_active') !== undefined) {
      const parsed = parseBoolField(request.get('birthing_active'))
      if (parsed === 'invalid') {
        return wantsHtml(request)
          ? seeOther(`/dashboard/fields?farm=${existing.farm_id}&e=herd`, request)
          : Response.json({ ok: false, message: 'birthing_active must be a boolean value.' }, { status: 422, headers: PRIVATE_JSON })
      }
      patch.birthing_active = parsed
    }
    if (request.get('has_breeding_male') !== undefined) {
      const parsed = parseBoolField(request.get('has_breeding_male'))
      if (parsed === 'invalid') {
        return wantsHtml(request)
          ? seeOther(`/dashboard/fields?farm=${existing.farm_id}&e=herd`, request)
          : Response.json({ ok: false, message: 'has_breeding_male must be a boolean value.' }, { status: 422, headers: PRIVATE_JSON })
      }
      patch.has_breeding_male = parsed
    }
    const headRaw = request.get('head_count')
    if (headRaw !== undefined && headRaw !== null && String(headRaw).trim() !== '') {
      const head = Number(headRaw)
      if (!Number.isSafeInteger(head) || head < 1) {
        return wantsHtml(request)
          ? seeOther(`/dashboard/fields?farm=${existing.farm_id}&e=herd`, request)
          : Response.json({ ok: false, message: 'head_count must be a whole number above 0.' }, { status: 422, headers: PRIVATE_JSON })
      }
      patch.head_count = head
    }
    const profileRaw = String(request.get('pressure_profile') ?? '').trim().toLowerCase()
    if (profileRaw) {
      if (!ALLOWED_PRESSURE_PROFILES.has(profileRaw)) {
        return wantsHtml(request)
          ? seeOther(`/dashboard/fields?farm=${existing.farm_id}&e=herd`, request)
          : Response.json({ ok: false, message: 'pressure_profile must be calm, standard, or shy.' }, { status: 422, headers: PRIVATE_JSON })
      }
      patch.pressure_profile = profileRaw
    }

    // While a drive is out, and until a broken-off one is recounted, the head
    // that set out is what the drive is closed against. The recount corrects it.
    if (patch.head_count !== undefined && existing.status === 'moving' && patch.head_count !== Number(existing.head_count)) {
      return wantsHtml(request)
        ? seeOther(`/dashboard/fields?farm=${existing.farm_id}&e=herd_moving`, request)
        : Response.json({ ok: false, message: 'This herd is on a drive. Finish or reconcile the drive to change its head count.' }, { status: 409, headers: PRIVATE_JSON })
    }

    if (Object.keys(patch).length > 0)
      await Herd.where('id', herdId).where('farm_id', Number(existing.farm_id)).update(patch as any)

    if (wantsHtml(request))
      return seeOther(`/dashboard/fields?farm=${existing.farm_id}&ok=herd_updated`, request)

    return Response.json({ ok: true, id: herdId, updated: patch }, { headers: PRIVATE_JSON })
  },
})

export const HerdRegisterExportAction = new Action({
  name: 'HerdRegisterExportAction',
  description: 'Export HI-Tier / VVVO livestock pasture movement register (CSV or JSON)',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('herd-register-export', 60).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const access = await holdingForAction(request, farmer, 'herding:read')
    if (!access.ok)
      return Response.json({ ok: false, message: access.message }, { status: access.status, headers: PRIVATE_JSON })
    const { farm } = access

    let herds: any[] = []
    let fields: any[] = []
    let moves: any[] = []
    try {
      const [h, f, m] = await Promise.all([
        Herd.where('farm_id', farm.id).get(),
        Field.where('farm_id', farm.id).get(),
        everyMoveRowFor(Number(farm.id)),
      ])
      herds = h as any[]
      fields = f as any[]
      moves = m as any[]
    }
    catch (err) {
      log.error(`[herd-register-export] query failed for farm ${farm.id}: ${err instanceof Error ? err.message : String(err)}`)
      return Response.json(
        { ok: false, message: 'Unable to export pasture movement register right now.' },
        { status: 503, headers: PRIVATE_JSON },
      )
    }

    const herdById = new Map(herds.map(h => [Number(h.id), h]))
    const fieldById = new Map(fields.map(f => [Number(f.id), String(f.name ?? `Field ${f.id}`)]))

    const rows = moves.map((m) => {
      const h = herdById.get(Number(m.herd_id))
      return {
        moveId: Number(m.id ?? 0),
        herdName: String(h?.name ?? `Herd ${m.herd_id}`),
        species: String(h?.species ?? 'cattle'),
        headCount: Number(h?.head_count ?? 0),
        fromField: fieldById.get(Number(m.from_field_id)) ?? String(m.from_field_id ?? ''),
        toField: fieldById.get(Number(m.to_field_id)) ?? String(m.to_field_id ?? ''),
        status: String(m.status ?? ''),
        reason: String(m.reason ?? 'rotation'),
        movedAt: String(m.completed_at ?? m.updated_at ?? m.created_at ?? ''),
      }
    })

    if (String(request.get('format') ?? 'csv').toLowerCase() === 'json')
      return Response.json({ ok: true, standard: 'HI-Tier / VVVO Pasture Register', farm: farm.name, rows }, { headers: PRIVATE_JSON })

    const csv = buildLivestockPastureRegisterCsv(farm.name, rows)
    return new Response(csv, {
      status: 200,
      headers: {
        ...PRIVATE_JSON,
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="openfarming-pasture-register-farm-${farm.id}.csv"`,
      },
    })
  },
})

export default HerdCreateAction
