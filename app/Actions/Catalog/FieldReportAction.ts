import { Action } from '@stacksjs/actions'
import { fieldReport } from '../../Support/catalog'

const PUBLIC_CACHE = { 'Cache-Control': 'public, max-age=300, stale-while-revalidate=60' }

export default new Action({
  name: 'FieldReportAction',
  description: 'The full flight record for the demonstration field',
  method: 'GET',

  async handle() {
    const report = await fieldReport()

    if (!report)
      return Response.json({ success: false, message: 'No flight record has been seeded on this instance.' }, { status: 404 })

    return Response.json({ data: report }, { headers: PUBLIC_CACHE })
  },
})
