import { Action } from '@stacksjs/actions'
import { allFeatures, featureCategories } from '../../Support/catalog'
import { jsonWithEtag } from '../../Support/notifications/dispatcher'

// Browser-cacheable only: `public` suppresses router CSRF cookie seeding on GET /api/features.
const CATALOG_CACHE_CONTROL = 'private, max-age=300, stale-while-revalidate=60'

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

    return jsonWithEtag(
      request as unknown as { headers?: Headers | null },
      {
        categories: Object.entries(featureCategories).map(([key, meta]) => ({ key, ...meta })),
        count: filtered.length,
        data: filtered,
      },
      CATALOG_CACHE_CONTROL,
    )
  },
})
