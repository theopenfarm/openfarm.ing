import { Action } from '@stacksjs/actions'
import { allFeatures, featureCategories } from '../../Support/catalog'

const PUBLIC_CACHE = { 'Cache-Control': 'public, max-age=300, stale-while-revalidate=60' }

export default new Action({
  name: 'FeatureIndexAction',
  description: 'List every capability in the catalog',
  method: 'GET',

  async handle(request: RequestInstance) {
    const category = String(request?.get?.('category') || '').trim()
    const features = await allFeatures()

    const filtered = category
      ? features.filter(f => f.category === category)
      : features

    return Response.json({
      categories: Object.entries(featureCategories).map(([key, meta]) => ({ key, ...meta })),
      count: filtered.length,
      data: filtered,
    }, { headers: PUBLIC_CACHE })
  },
})
