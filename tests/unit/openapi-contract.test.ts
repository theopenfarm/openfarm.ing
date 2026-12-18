import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildOpenApi31Spec } from '../../app/Support/interoperability'
import corsConfig from '../../config/cors'
import serverConfig from '../../config/server'

const ROOT = process.cwd()

describe('API Contract, OpenAPI 3.1 Parity & Security Header Regression Checks', () => {
  it('documents every registered route in routes/api.ts inside buildOpenApi31Spec()', () => {
    const routesFile = readFileSync(join(ROOT, 'routes/api.ts'), 'utf8')
    const spec = buildOpenApi31Spec('https://openfarm.ing') as { paths: Record<string, Record<string, unknown>> }

    const matches = [...routesFile.matchAll(/route\.(get|post|put|patch|delete)\(\s*['"]([^'"]+)['"]/g)]
    expect(matches.length).toBeGreaterThan(40)

    for (const match of matches) {
      const method = match[1]!.toLowerCase()
      const apiPath = `/api${match[2]}`
      expect(spec.paths[apiPath], `OpenAPI spec missing path ${apiPath}`).toBeDefined()
      expect(spec.paths[apiPath]?.[method], `OpenAPI spec missing ${method.toUpperCase()} ${apiPath}`).toBeDefined()
    }
  })

  it('allows Idempotency-Key and Last-Event-ID headers in CORS config', () => {
    expect(corsConfig.allowedHeaders).toContain('Idempotency-Key')
    expect(corsConfig.allowedHeaders).toContain('X-Idempotency-Key')
    expect(corsConfig.allowedHeaders).toContain('Last-Event-ID')
    expect(corsConfig.origin).not.toContain('*')
  })

  it('hardens /rescue/** capability URLs with no-store, Referrer-Policy: no-referrer, and noindex', () => {
    const rescueHeaders = (serverConfig.headers as Record<string, Record<string, string>>)['/rescue/**']
    expect(rescueHeaders).toBeDefined()
    expect(rescueHeaders?.['Cache-Control']).toContain('no-store')
    expect(rescueHeaders?.['Referrer-Policy']).toBe('no-referrer')
    expect(rescueHeaders?.['X-Robots-Tag']).toContain('noindex')
    expect(rescueHeaders?.['Cross-Origin-Resource-Policy']).toBe('same-origin')
  })
})
