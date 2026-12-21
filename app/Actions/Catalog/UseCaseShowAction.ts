import { Action } from '@stacksjs/actions'
import { allFeatures, findUseCase } from '../../Support/catalog'

const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?$/
const CATALOG_CACHE = { 'Cache-Control': 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400' }

export default new Action({
  name: 'UseCaseShowAction',
  description: 'Show one operation and the capabilities it leans on',
  method: 'GET',

  async handle(request: RequestInstance) {
    const slug = String(request?.getParam?.('slug') ?? request?.get?.('slug') ?? '').trim()
    if (!SLUG_PATTERN.test(slug))
      return Response.json({ success: false, message: 'No use case with that slug.' }, { status: 404 })

    const useCase = await findUseCase(slug)
    if (!useCase)
      return Response.json({ success: false, message: 'No use case with that slug.' }, { status: 404 })

    const features = await allFeatures()

    return Response.json({
      data: {
        ...useCase,
        features: useCase.features
          .flatMap((s) => {
            const f = features.find(feature => feature.slug === s)
            return f ? [{ slug: f.slug, name: f.name, category: f.category, tagline: f.tagline, summary: f.summary }] : []
          }),
      },
    }, { headers: CATALOG_CACHE })
  },
})
