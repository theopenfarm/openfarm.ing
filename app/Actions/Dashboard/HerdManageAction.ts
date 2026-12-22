import { randomBytes } from 'node:crypto'
import { Action } from '@stacksjs/actions'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { rateLimit } from '@stacksjs/router'
import Field from '../../Models/Field'
import Herd from '../../Models/Herd'
import HerdMove from '../../Models/HerdMove'
import { holdingId } from '../../Support/farmer-ownership'
import { countHerd, recordHerdCount } from '../../Support/herding/herd-counts'
import { everyMoveRowFor } from '../../Support/herding/moves'
import { withHoldingLock } from '../../Support/herding/moves/scope'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { holdingForAction, holdingsForAction, reachCovers, refuseHolding } from '../../Support/holding-request'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { buildLivestockPastureRegisterCsv } from '../../Support/security/predator-dossier'
import { userFromNativeRequest } from '../../Support/session'
import { inTransaction } from '../../Support/transaction'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }
const ALLOWED_SPECIES = new Set(['cattle', 'sheep', 'goats', 'horses'])
const MAX_HEAD = 100_000
const ALLOWED_PRESSURE_PROFILES = new Set(['calm', 'standard', 'shy'])

const ALLOWED_STATUSES = new Set(['grazing', 'housed', 'archived'])

interface HerdValues {
  name?: string
  species?: string
  head_count?: number
  field_id?: number | null
  status?: string
  pressure_profile?: string
  birthing_active?: boolean
  has_breeding_male?: boolean
}

function readBoolean(raw: unknown): boolean | null {
  const text = String(raw).trim().toLowerCase()
  if (['true', '1', 'on', 'yes'].includes(text))
    return true
  return ['false', '0', 'off', 'no'].includes(text) ? false : null
}

/**
 * What a herd form or request says, each value checked. A value that is there
 * but cannot be read is refused by name, never swapped for a likely one. An
 * empty `field_id` means the herd stands on no field; the other empty values
 * were not filled in.
 */
function readHerdForm(request: RequestInstance): { ok: true, values: HerdValues } | { ok: false, message: string } {
  const values: HerdValues = {}
  const sent = (key: string) => {
    const raw = request.get(key)
    return raw === undefined || raw === null || String(raw).trim() === '' ? null : String(raw).trim()
  }
  const name = sent('name')
  if (name !== null) {
    if (name.length < 2 || name.length > 120)
      return { ok: false, message: 'A herd name has 2 to 120 characters.' }
    values.name = name
  }
  for (const [key, allowed] of [['species', ALLOWED_SPECIES], ['status', ALLOWED_STATUSES], ['pressure_profile', ALLOWED_PRESSURE_PROFILES]] as const) {
    const value = sent(key)?.toLowerCase()
    if (value === undefined)
      continue
    if (!allowed.has(value))
      return { ok: false, message: `${key} must be one of ${[...allowed].join(', ')}.` }
    values[key] = value
  }
  const head = sent('head_count')
  if (head !== null) {
    const count = Number(head)
    if (!Number.isSafeInteger(count) || count < 1 || count > MAX_HEAD)
      return { ok: false, message: `head_count must be a whole number from 1 to ${MAX_HEAD}.` }
    values.head_count = count
  }
  for (const key of ['birthing_active', 'has_breeding_male'] as const) {
    const raw = sent(key)
    if (raw === null)
      continue
    const value = readBoolean(raw)
    if (value === null)
      return { ok: false, message: `${key} must be a boolean value.` }
    values[key] = value
  }
  if (request.get('field_id') !== undefined) {
    const raw = sent('field_id')
    const id = raw === null ? null : holdingId(raw)
    if (raw !== null && id === null)
      return { ok: false, message: 'field_id must be the id of one field.' }
    values.field_id = id
  }
  return { ok: true, values }
}

/** Whether animals can be put on this field: it is the holding's own and in use. */
async function herdField(farmId: number, fieldId: number): Promise<boolean> {
  return Boolean(await Field.where('id', fieldId).where('farm_id', farmId).where('status', 'active').first())
}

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

    const read = readHerdForm(request)
    if (!read.ok || read.values.name === undefined || read.values.head_count === undefined) {
      return wantsHtml(request)
        ? seeOther(`/dashboard/fields?farm=${farm.id}&e=herd`, request)
        : Response.json({ ok: false, message: read.ok ? 'Provide a herd name and head count.' : read.message }, { status: 422, headers: PRIVATE_JSON })
    }
    const values = read.values
    if (values.field_id && !await herdField(Number(farm.id), values.field_id)) {
      return wantsHtml(request)
        ? seeOther(`/dashboard/fields?farm=${farm.id}&e=field`, request)
        : Response.json({ ok: false, message: 'That field is not in use on this holding.' }, { status: 404, headers: PRIVATE_JSON })
    }

    const slug = buildHerdSlug(Number(farm.id), values.name!)
    const herd = {
      name: values.name!,
      species: values.species ?? 'cattle',
      head_count: values.head_count!,
      status: values.status ?? 'grazing',
      pressure_profile: values.pressure_profile ?? 'standard',
      birthing_active: values.birthing_active ?? false,
      has_breeding_male: values.has_breeding_male ?? false,
      expected_head: values.head_count!,
      ...(values.field_id ? { field_id: values.field_id } : {}),
    }
    const created = await inTransaction(async () => {
      const row = await Herd.create({ farm_id: farm.id, slug, ...herd } as any) as any
      await recordHerdCount({ farmId: Number(farm.id), herdId: Number(row.id), head: herd.head_count, expected: herd.head_count, source: 'size' })
      return row
    }, sqliteWriteOptions())

    if (wantsHtml(request))
      return seeOther(`/dashboard/fields?farm=${farm.id}&ok=herd_created`, request)

    return Response.json(
      { ok: true, data: { id: Number(created?.id ?? 0), slug, name: herd.name, species: herd.species, headCount: herd.head_count, status: herd.status, fieldId: values.field_id ?? null, pressureProfile: herd.pressure_profile } },
      { status: 201, headers: PRIVATE_JSON },
    )
  },
})

export const HerdUpdateAction = new Action({
  name: 'HerdUpdateAction',
  description: 'Rename, move, house or archive a herd, or change its head count, calving/lambing protection, breeding male flag or pressure profile',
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

    const farmId = Number(existing.farm_id)
    const refuse = (code: string, message: string, status: number) => wantsHtml(request)
      ? seeOther(`/dashboard/fields?farm=${farmId}&e=${code}`, request)
      : Response.json({ ok: false, message }, { status, headers: PRIVATE_JSON })

    const read = readHerdForm(request)
    if (!read.ok)
      return refuse('herd', read.message, 422)
    // Only what differs is a change, so a form that repeats the rest is not refused for it.
    const patch = Object.fromEntries(Object.entries(read.values).filter(([key, value]) =>
      typeof value === 'boolean' ? Boolean(existing[key]) !== value : (existing[key] ?? null) !== value)) as HerdValues

    if (patch.field_id && (!await herdField(farmId, patch.field_id) || !reachCovers(access.reach, farmId, patch.field_id)))
      return refuse('field', 'That field is not in use on this holding.', 404)
    if (patch.field_id === null && !reachCovers(access.reach, farmId, null))
      return refuse('field', 'Name one of the fields you look after.', 403)

    // Where a herd stands and how many it is are what a drive is planned,
    // judged and closed against, so they stay while one is waiting or out.
    // The recount after a broken-off drive settles all three.
    if (patch.field_id !== undefined || patch.status !== undefined || patch.head_count !== undefined) {
      const changed = await withHoldingLock(farmId, async () => {
        const drive = await HerdMove.where('herd_id', herdId).where('farm_id', farmId).whereIn('status', ['planned', 'authorised', 'flying']).first()
        const now = await Herd.where('id', herdId).where('farm_id', farmId).first() as any
        if (now?.status === 'moving' || drive)
          return { ok: false, status: 409, error: now?.status === 'moving' ? 'herd_moving' : 'herd_planned' }
        // Changing the number here says how many the herd has. A count that
        // comes up short is recorded with its own form, which keeps this one.
        const size = patch.head_count === undefined ? {} : { expected_head: patch.head_count }
        await Herd.where('id', herdId).where('farm_id', farmId).update({ ...patch, ...size } as any)
        if (patch.head_count !== undefined)
          await recordHerdCount({ farmId, herdId, head: patch.head_count, expected: patch.head_count, source: 'size' })
        return { ok: true }
      })
      if (!changed.ok) {
        return changed.error === 'herd_planned'
          ? refuse('herd_planned', 'A drive is planned for this herd. Decline, stop or finish it to change its field, status or head count.', 409)
          : refuse('herd_moving', 'This herd is on a drive. Finish or reconcile the drive to change its field, status or head count.', 409)
      }
    }
    else if (Object.keys(patch).length > 0) {
      await Herd.where('id', herdId).where('farm_id', farmId).update(patch as any)
    }

    if (wantsHtml(request))
      return seeOther(`/dashboard/fields?farm=${existing.farm_id}&ok=herd_updated`, request)

    return Response.json({ ok: true, id: herdId, updated: patch }, { headers: PRIVATE_JSON })
  },
})

/** `POST /api/dashboard/herds/{id}/count`: how many were there when somebody counted. */
export const HerdCountAction = new Action({
  name: 'HerdCountAction',
  description: 'Record a head count of a herd and alert the holding to missing animals',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('herd-count', 60).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })
    const access = await holdingsForAction(request, farmer, 'herding:authorise')
    if (!access.ok)
      return refuseHolding(access, request, '/dashboard?e=noholding', PRIVATE_JSON)

    const herdId = holdingId(request.getParam('id'))
    const herd = herdId === null ? null : await Herd.where('id', herdId).whereIn('farm_id', access.reach.map(holding => holding.id)).first() as any
    if (!herd?.id || !reachCovers(access.reach, Number(herd.farm_id), herd.field_id === null ? null : Number(herd.field_id)))
      return wantsHtml(request) ? seeOther('/dashboard/fields?e=notfound', request) : Response.json({ ok: false, message: 'Herd not found.' }, { status: 404, headers: PRIVATE_JSON })
    const farmId = Number(herd.farm_id)
    const refuse = (code: string, message: string, status: number) => wantsHtml(request)
      ? seeOther(`/dashboard/fields?farm=${farmId}&e=${code}`, request)
      : Response.json({ ok: false, message }, { status, headers: PRIVATE_JSON })

    const raw = String(request.get('head') ?? '').trim()
    const head = Number(raw)
    const settled = request.get('settled') === undefined || request.get('settled') === null || request.get('settled') === '' ? false : readBoolean(String(request.get('settled')))
    if (!/^\d+$/.test(raw) || head > MAX_HEAD || settled === null)
      return refuse('herd_count', `head must be a whole number from 0 to ${MAX_HEAD}, and settled a boolean value.`, 422)

    const owner = await db.selectFrom('farms').select(['user_id']).where('id', '=', farmId).executeTakeFirst()
    const counted = await countHerd({ farmId, herdId: Number(herd.id) }, { head, settled, byOwner: Number(owner?.user_id) === Number(farmer.id) })
    if (!counted.ok) {
      return counted.reason === 'herd_moving'
        ? refuse('herd_moving', 'This herd is on a drive. Finish or reconcile the drive to count it.', 409)
        : refuse('herd', 'This herd is not in use.', 409)
    }
    return wantsHtml(request)
      ? seeOther(`/dashboard/fields?farm=${farmId}&ok=${counted.missing > 0 ? 'herd_missing' : 'herd_counted'}`, request)
      : Response.json({ ...counted, id: Number(herd.id) }, { headers: PRIVATE_JSON })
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

    // A register lists what happened: a proposal that was declined or lapsed
    // moved nobody, and each drive carries the head counted for it, not today's.
    const rows = moves.filter(m => m.started_at && (m.status === 'complete' || m.status === 'aborted')).map((m) => {
      const h = herdById.get(Number(m.herd_id))
      return {
        moveId: Number(m.id ?? 0),
        herdName: String(h?.name ?? `Herd ${m.herd_id}`),
        species: String(h?.species ?? 'cattle'),
        headCount: Number(m.head_after ?? m.head_before ?? 0),
        missing: m.head_after === null || m.head_before === null ? null : Number(m.head_before) - Number(m.head_after),
        fromField: fieldById.get(Number(m.from_field_id)) ?? String(m.from_field_id ?? ''),
        toField: fieldById.get(Number(m.to_field_id)) ?? String(m.to_field_id ?? ''),
        status: String(m.status ?? ''),
        reason: String(m.reason ?? 'rotation'),
        movedAt: String(m.completed_at ?? m.started_at),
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
