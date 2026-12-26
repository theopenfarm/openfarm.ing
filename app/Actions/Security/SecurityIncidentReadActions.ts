import { Action } from '@stacksjs/actions'
import { Auth } from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import SecurityIncident from '../../Models/SecurityIncident'
import { holdingId, ownedFarmIds } from '../../Support/farmer-ownership'
import { visibleIncidentId } from '../../Support/security/duress'
import { DURESS_THREAT } from '../../Support/security/incident-record'

/**
 * The read API of security incidents, in the shape the framework generates for
 * every other model. It is written out here because the generated one cannot
 * leave rows out, and a silent coercion alarm must show nowhere on site.
 */
const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }
const COLUMNS = new Set(['id', 'uuid', 'created_at', 'updated_at', ...Object.keys(SecurityIncident.getDefinition().attributes)])

const whole = (value: string | null, fallback: number, max: number) => {
  const number = Number.parseInt(value ?? '', 10)
  return Number.isFinite(number) ? Math.min(Math.max(1, number), max) : fallback
}

export const SecurityIncidentIndexAction = new Action({
  name: 'SecurityIncidentIndexAction',
  description: 'List the security incidents of the holdings of the signed-in farmer',
  method: 'GET',

  async handle(request: RequestInstance) {
    const url = new URL(request.url, 'https://openfarm.ing')
    const query = url.searchParams
    const perPage = whole(query.get('per_page'), 15, 100)
    const page = whole(query.get('page'), 1, 1_000_000)
    const filters = [...query].filter(([key, value]) => COLUMNS.has(key) && value !== '')
    const farmIds = await ownedFarmIds(await Auth.user())

    const rows = () => {
      let found = db.selectFrom('security_incidents').where('farm_id', 'in', farmIds).where('threat_kind', '!=', DURESS_THREAT)
      for (const [key, value] of filters)
        found = found.where(key as 'id', '=', value as never)
      return found
    }
    const sort = query.get('sort') ?? ''
    const sortBy = COLUMNS.has(sort.replace(/^-/, '')) ? sort.replace(/^-/, '') : 'id'
    const direction = sortBy === 'id' && !sort ? 'desc' : sort.startsWith('-') ? 'desc' : 'asc'
    const offset = (page - 1) * perPage
    const found = farmIds.length === 0 ? [] : await rows().selectAll().orderBy(sortBy as 'id', direction).limit(perPage + 1).offset(offset).execute() as Array<Record<string, unknown>>
    const fields = (query.get('fields') ?? '').split(',').map(field => field.trim()).filter(field => COLUMNS.has(field))
    const data = found.slice(0, perPage).map(row => fields.length > 0 ? Object.fromEntries(fields.map(field => [field, row[field]])) : row)

    const pageUrl = (number: number) => {
      const target = new URL(url)
      target.searchParams.set('page', String(number))
      return `${target.pathname}${target.search}`
    }
    const hasMore = found.length > perPage
    const total = query.get('with_count') === 'true' ? farmIds.length === 0 ? 0 : Number(await rows().count()) : null
    const lastPage = Math.max(1, Math.ceil((total ?? 0) / perPage))
    return Response.json({
      data,
      current_page: page,
      per_page: perPage,
      from: data.length > 0 ? offset + 1 : null,
      to: data.length > 0 ? offset + data.length : null,
      has_more_pages: hasMore,
      prev_page_url: page > 1 ? pageUrl(page - 1) : null,
      next_page_url: hasMore ? pageUrl(page + 1) : null,
      ...(total === null ? {} : { total, last_page: lastPage, first_page_url: pageUrl(1), last_page_url: pageUrl(lastPage) }),
    }, { headers: PRIVATE_JSON })
  },
})

export const SecurityIncidentShowAction = new Action({
  name: 'SecurityIncidentShowAction',
  description: 'Read one security incident of a holding of the signed-in farmer',
  method: 'GET',

  async handle(request: RequestInstance) {
    const id = holdingId(request.getParam('id'))
    const farmIds = await ownedFarmIds(await Auth.user())
    const row = id && farmIds.length > 0
      ? await db.selectFrom('security_incidents').selectAll().where('id', '=', await visibleIncidentId(id)).where('farm_id', 'in', farmIds).executeTakeFirst()
      : undefined
    return row
      ? Response.json({ data: row }, { headers: PRIVATE_JSON })
      : Response.json({ error: 'SecurityIncident not found' }, { status: 404, headers: PRIVATE_JSON })
  },
})

export default SecurityIncidentIndexAction
