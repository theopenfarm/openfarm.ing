import { Action } from '@stacksjs/actions'
import { allUseCases, findFeature } from '../../Support/catalog'

const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?$/
const CATALOG_CACHE = { 'Cache-Control': 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400' }

export default new Action({
  name: 'FeatureShowAction',
  description: 'Show one capability and the operations it carries weight for',
  method: 'GET',

  async handle(request: RequestInstance) {
    const slug = String(request?.getParam?.('slug') ?? request?.get?.('slug') ?? '').trim()
    if (!SLUG_PATTERN.test(slug))
      return Response.json({ success: false, message: 'No capability with that slug.' }, { status: 404 })

    const feature = await findFeature(slug)
    if (!feature)
      return Response.json({ success: false, message: 'No capability with that slug.' }, { status: 404 })

    const useCases = await allUseCases()

    return Response.json({
      data: {
        ...feature,
        useCases: useCases
          .filter(u => feature.useCases.includes(u.slug))
          .map(u => ({ slug: u.slug, name: u.name, tagline: u.tagline, summary: u.summary })),
      },
    }, { headers: CATALOG_CACHE })
  },
})
