import { buildOpenApi31Spec } from './interoperability'

/**
 * Zero-Dependency TypeScript Client SDK Generator derived directly from `buildOpenApi31Spec()`.
 *
 * Guarantees external FMIS, ERP, and tractor-terminal developers always receive
 * an up-to-date typed client matching every registered route in `routes/api.ts`.
 */

const LOOPBACK_SDK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

function resolveSafeSdkOrigin(rawBaseUrl: string): string {
  const fallback = 'https://openfarm.ing'
  try {
    const parsed = new URL(String(rawBaseUrl ?? '').trim())
    if (parsed.username || parsed.password)
      return fallback
    const isHttps = parsed.protocol === 'https:'
    const isLoopbackHttp = parsed.protocol === 'http:' && LOOPBACK_SDK_HOSTS.has(parsed.hostname.toLowerCase())
    if (!isHttps && !isLoopbackHttp)
      return fallback
    return parsed.origin
  }
  catch {
    return fallback
  }
}

export function generateTypeScriptSdkSource(baseUrl = 'https://openfarm.ing'): string {
  const safeBaseUrl = resolveSafeSdkOrigin(baseUrl)
  const spec = buildOpenApi31Spec(safeBaseUrl) as {
    openapi?: string
    info?: { version?: string }
    paths?: Record<string, unknown>
  }
  const paths = Object.keys(spec.paths ?? {}).sort()

  const pathUnion = paths.map(p => `  | ${JSON.stringify(p)}`).join('\n')

  return `// Auto-generated Open Farming TypeScript Client SDK (OpenAPI ${spec.openapi ?? '3.1.0'} / API ${spec.info?.version ?? '1.0.0'})
// Generated directly from buildOpenApi31Spec() - ${paths.length} documented paths.

export type OpenFarmApiPath =
${pathUnion}

export class OpenFarmApiError extends Error {
  readonly status: number
  readonly body: string
  readonly problem?: Record<string, unknown>

  constructor(status: number, body: string) {
    let problem: Record<string, unknown> | undefined
    try {
      const parsed = JSON.parse(body)
      if (parsed && typeof parsed === 'object')
        problem = parsed as Record<string, unknown>
    }
    catch {
      // Not JSON: the message below quotes the body as it came.
    }
    super(\`Open Farming API \${status}: \${String(problem?.detail ?? problem?.message ?? body.slice(0, 240))}\`)
    this.name = 'OpenFarmApiError'
    this.status = status
    this.body = body
    this.problem = problem
  }
}

export interface OpenFarmClientOptions {
  baseUrl?: string
  apiKey?: string
  authMode?: 'bearer' | 'api-key'
  csrfToken?: string
}

export interface OpenFarmRequestOptions {
  idempotencyKey?: string
  params?: Record<string, string | number>
  query?: Record<string, string | number | boolean | null | undefined>
  signal?: AbortSignal
  headers?: Record<string, string>
}

export class OpenFarmClient {
  private readonly baseUrl: string
  private readonly apiKey?: string
  private readonly authMode: 'bearer' | 'api-key'
  private readonly csrfToken?: string

  constructor(options: OpenFarmClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? ${JSON.stringify(safeBaseUrl)}).replace(/\\/+$/, '')
    this.apiKey = options.apiKey
    this.authMode = options.authMode ?? 'bearer'
    this.csrfToken = options.csrfToken
  }

  private resolveUrl(path: string, opts: OpenFarmRequestOptions): string {
    const interpolated = path.replace(/\\{([a-zA-Z0-9_]+)\\}/g, (_, key: string) => {
      const value = opts.params?.[key]
      if (value === undefined || value === null || String(value).length === 0)
        throw new Error(\`Missing required path parameter "\${key}" for \${path}\`)
      return encodeURIComponent(String(value))
    })
    if (!opts.query)
      return \`\${this.baseUrl}\${interpolated}\`
    const search = new URLSearchParams()
    for (const [k, v] of Object.entries(opts.query)) {
      if (v !== undefined && v !== null)
        search.set(k, String(v))
    }
    const qs = search.toString()
    return qs ? \`\${this.baseUrl}\${interpolated}\${interpolated.includes('?') ? '&' : '?'}\${qs}\` : \`\${this.baseUrl}\${interpolated}\`
  }

  private normalizeOptions(idempotencyKeyOrOpts?: string | OpenFarmRequestOptions): OpenFarmRequestOptions {
    return typeof idempotencyKeyOrOpts === 'string'
      ? { idempotencyKey: idempotencyKeyOrOpts }
      : (idempotencyKeyOrOpts ?? {})
  }

  private buildInit(
    method: 'GET' | 'POST',
    body?: Record<string, unknown>,
    opts: OpenFarmRequestOptions = {},
    accept = 'application/json',
  ): RequestInit {
    const headers: Record<string, string> = { Accept: accept, ...(opts.headers ?? {}) }
    if (this.apiKey) {
      if (this.authMode === 'api-key')
        headers['X-API-Key'] = this.apiKey
      else
        headers.Authorization = \`Bearer \${this.apiKey}\`
    }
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
    const opts = this.normalizeOptions(idempotencyKeyOrOpts)
    const res = await fetch(this.resolveUrl(path, opts), this.buildInit(method, body, opts, 'application/json'))
    if (!res.ok)
      throw new OpenFarmApiError(res.status, await res.text())
    if (res.status === 204 || res.status === 304)
      return undefined as unknown as T
    const ct = (res.headers.get('content-type') ?? '').toLowerCase()
    if (ct.includes('application/json') || ct.includes('+json'))
      return (await res.json()) as T
    if (ct.includes('octet-stream') || ct.startsWith('image/') || ct.includes('pdf'))
      return (await res.arrayBuffer()) as unknown as T
    return (await res.text()) as unknown as T
  }

  async requestText(
    method: 'GET' | 'POST',
    path: OpenFarmApiPath | string,
    body?: Record<string, unknown>,
    idempotencyKeyOrOpts?: string | OpenFarmRequestOptions,
  ): Promise<string> {
    const opts = this.normalizeOptions(idempotencyKeyOrOpts)
    const res = await fetch(this.resolveUrl(path, opts), this.buildInit(method, body, opts, '*/*'))
    if (!res.ok)
      throw new OpenFarmApiError(res.status, await res.text())
    if (res.status === 204 || res.status === 304)
      return ''
    return await res.text()
  }

  async requestBytes(
    method: 'GET' | 'POST',
    path: OpenFarmApiPath | string,
    body?: Record<string, unknown>,
    idempotencyKeyOrOpts?: string | OpenFarmRequestOptions,
  ): Promise<ArrayBuffer> {
    const opts = this.normalizeOptions(idempotencyKeyOrOpts)
    const res = await fetch(this.resolveUrl(path, opts), this.buildInit(method, body, opts, '*/*'))
    if (!res.ok)
      throw new OpenFarmApiError(res.status, await res.text())
    return await res.arrayBuffer()
  }
}
`
}
