import { Action } from '@stacksjs/actions'
import { fieldReport } from '../../Support/catalog'
import { jsonWithEtag } from '../../Support/notifications/dispatcher'

const PUBLIC_CACHE_CONTROL = 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400'

export default new Action({
  name: 'FieldReportAction',
  description: 'The full flight record for the demonstration field',
  method: 'GET',

  async handle(request: RequestInstance) {
    const report = await fieldReport()

    if (!report)
      return Response.json({ success: false, message: 'No flight record has been seeded on this instance.' }, { status: 404 })

    return jsonWithEtag(request as unknown as { headers?: Headers | null }, { data: report }, PUBLIC_CACHE_CONTROL)
  },
})
