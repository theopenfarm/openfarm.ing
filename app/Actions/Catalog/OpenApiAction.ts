import { Action } from '@stacksjs/actions'
import { env } from '@stacksjs/env'
import { normalizedAppUrl } from '../../Support/formResponse'
import { buildOpenApi31Spec } from '../../Support/interoperability'
import { jsonWithEtag } from '../../Support/notifications/dispatcher'

/**
 * `GET /api/openapi.json`
 * Live OpenAPI 3.1 specification for FMIS & Agrirouter integrations.
 */
export default new Action({
  name: 'OpenApiAction',
  description: 'Serve OpenAPI 3.1 specification for Open Farming HTTP endpoints',
  method: 'GET',

  async handle(request: RequestInstance) {
    const baseUrl = normalizedAppUrl(env.APP_URL)
    return jsonWithEtag(
      request as unknown as { headers?: Headers | null },
      buildOpenApi31Spec(baseUrl),
      'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400',
    )
  },
})
