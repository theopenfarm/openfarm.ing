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
  csrfToken?: string
}

export interface OpenFarmRequestOptions {
  idempotencyKey?: string
  signal?: AbortSignal
  headers?: Record<string, string>
}

export class OpenFarmClient {
  private readonly baseUrl: string
  private readonly apiKey?: string
  private readonly csrfToken?: string

  constructor(options: OpenFarmClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? 'https://openfarm.ing').replace(/\\/+$/, '')
    this.apiKey = options.apiKey
    this.csrfToken = options.csrfToken
  }

  private buildInit(
    method: 'GET' | 'POST',
    body?: Record<string, unknown>,
    idempotencyKeyOrOpts?: string | OpenFarmRequestOptions,
    accept = 'application/json',
  ): RequestInit {
    const opts: OpenFarmRequestOptions = typeof idempotencyKeyOrOpts === 'string'
      ? { idempotencyKey: idempotencyKeyOrOpts }
      : (idempotencyKeyOrOpts ?? {})
    const headers: Record<string, string> = { Accept: accept, ...(opts.headers ?? {}) }
    if (this.apiKey)
      headers.Authorization = \`Bearer \${this.apiKey}\`
    if (this.csrfToken && method !== 'GET')
      headers['X-CSRF-Token'] = this.csrfToken
    if (opts.idempotencyKey)
      headers['Idempotency-Key'] = opts.idempotencyKey
    if (body && method === 'POST')
      headers['Content-Type'] = 'application/json'

    return {
      method,
      headers,
      signal: opts.signal,
      body: body && method === 'POST' ? JSON.stringify(body) : undefined,
    }
  }

  async request<T = unknown>(
    method: 'GET' | 'POST',
    path: OpenFarmApiPath | string,
    body?: Record<string, unknown>,
    idempotencyKeyOrOpts?: string | OpenFarmRequestOptions,
  ): Promise<T> {
    const res = await fetch(\`\${this.baseUrl}\${path}\`, this.buildInit(method, body, idempotencyKeyOrOpts, 'application/json'))
    if (!res.ok)
      throw new Error(\`Open Farming API \${res.status}: \${await res.text()}\`)
    const ct = (res.headers.get('content-type') ?? '').toLowerCase()
    if (ct.includes('application/json') || ct.includes('+json'))
      return (await res.json()) as T
    return (await res.text()) as unknown as T
  }

  async requestText(
    method: 'GET' | 'POST',
    path: OpenFarmApiPath | string,
    body?: Record<string, unknown>,
    idempotencyKeyOrOpts?: string | OpenFarmRequestOptions,
  ): Promise<string> {
    const res = await fetch(\`\${this.baseUrl}\${path}\`, this.buildInit(method, body, idempotencyKeyOrOpts, '*/*'))
    if (!res.ok)
      throw new Error(\`Open Farming API \${res.status}: \${await res.text()}\`)
    return await res.text()
  }
}
`
}
