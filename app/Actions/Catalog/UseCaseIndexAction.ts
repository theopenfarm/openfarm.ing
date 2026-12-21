import { Action } from '@stacksjs/actions'
import { allUseCases, useCaseSegments } from '../../Support/catalog'

const CATALOG_CACHE = { 'Cache-Control': 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400' }

export default new Action({
  name: 'UseCaseIndexAction',
  description: 'List every operation the platform is set up for',
  method: 'GET',

  async handle(request: RequestInstance) {
    const segment = String(request?.get?.('segment') || '').trim()
    const useCases = await allUseCases()

    const filtered = segment
      ? useCases.filter(u => u.segment === segment)
      : useCases

    return Response.json({
      segments: Object.entries(useCaseSegments).map(([key, meta]) => ({ key, ...meta })),
      count: filtered.length,
      data: filtered,
    }, { headers: CATALOG_CACHE })
  },
})
