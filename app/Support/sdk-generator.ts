import { buildOpenApi31Spec } from './interoperability'

/**
 * Zero-Dependency TypeScript Client SDK Generator derived directly from `buildOpenApi31Spec()`.
 *
 * Guarantees external FMIS, ERP, and tractor-terminal developers always receive
 * an up-to-date typed client matching every registered route in `routes/api.ts`.
 */

export function generateTypeScriptSdkSource(): string {
  const spec = buildOpenApi31Spec() as {
    openapi?: string
    info?: { version?: string }
    paths?: Record<string, unknown>
  }
  const paths = Object.keys(spec.paths ?? {}).sort()

  const pathUnion = paths.map(p => `  | '${p}'`).join('\n')

  return `// Auto-generated Open Farming TypeScript Client SDK (OpenAPI ${spec.openapi ?? '3.1.0'} / API ${spec.info?.version ?? '1.0.0'})
// Generated directly from buildOpenApi31Spec() - ${paths.length} documented paths.

export type OpenFarmApiPath =
${pathUnion}

export interface OpenFarmClientOptions {
  baseUrl?: string
  apiKey?: string
}

export class OpenFarmClient {
  private readonly baseUrl: string
  private readonly apiKey?: string

  constructor(options: OpenFarmClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? 'https://openfarm.ing').replace(/\\/+$/, '')
    this.apiKey = options.apiKey
  }

  async request<T = unknown>(
    method: 'GET' | 'POST',
    path: OpenFarmApiPath | string,
    body?: Record<string, unknown>,
    idempotencyKey?: string,
  ): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (this.apiKey)
      headers.Authorization = \`Bearer \${this.apiKey}\`
    if (idempotencyKey)
      headers['Idempotency-Key'] = idempotencyKey
    if (body && method === 'POST')
      headers['Content-Type'] = 'application/json'

    const res = await fetch(\`\${this.baseUrl}\${path}\`, {
      method,
      headers,
      body: body && method === 'POST' ? JSON.stringify(body) : undefined,
    })
    if (!res.ok)
      throw new Error(\`Open Farming API \${res.status}: \${await res.text()}\`)
    return (await res.json()) as T
  }
}
`
}
