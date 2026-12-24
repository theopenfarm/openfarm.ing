import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { createHash } from 'node:crypto'
import { generateTypeScriptSdkSource } from '../../Support/sdk-generator'

export const TypeScriptSdkAction = new Action({
  name: 'TypeScriptSdkAction',
  description: 'Download auto-generated zero-dependency TypeScript client SDK derived from OpenAPI 3.1',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('sdk-typescript', 60).per('minute')
    const rawUrl = (request as unknown as { url?: string }).url
    let baseUrl = 'https://openfarm.ing'
    if (rawUrl) {
      try {
        const u = new URL(rawUrl, 'https://openfarm.ing')
        if (u.origin && u.origin !== 'null')
          baseUrl = u.origin
      }
      catch {
        // The public address stays in the generated client.
      }
    }
    const source = generateTypeScriptSdkSource(baseUrl)
    const etag = `W/"${createHash('sha256').update(source).digest('hex').slice(0, 20)}"`
    const ifNoneMatch = (request as unknown as { headers?: Headers }).headers?.get?.('if-none-match')
    const normTag = etag.replace(/^W\//, '')
    const matchesEtag = Boolean(
      ifNoneMatch && (
        ifNoneMatch.trim() === '*'
        || ifNoneMatch.split(',').some(tag => tag.trim().replace(/^W\//, '') === normTag)
      ),
    )
    if (matchesEtag)
      return new Response(null, { status: 304, headers: { 'ETag': etag, 'Cache-Control': 'public, max-age=300' } })

    return new Response(source, {
      status: 200,
      headers: {
        'Content-Type': 'text/typescript; charset=utf-8',
        'Content-Disposition': 'inline; filename="openfarming-sdk.ts"',
        'Cache-Control': 'public, max-age=300',
        'ETag': etag,
      },
    })
  },
})
