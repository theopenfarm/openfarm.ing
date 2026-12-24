import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildOpenApi31Spec } from '../../app/Support/interoperability'
import corsConfig from '../../config/cors'
import serverConfig from '../../config/server'

const ROOT = process.cwd()

describe('API Contract, OpenAPI 3.1 Parity & Security Header Regression Checks', () => {
  it('enforces bidirectional route/spec parity and accurate security schemes in buildOpenApi31Spec()', () => {
    const routesFile = readFileSync(join(ROOT, 'routes/api.ts'), 'utf8')
    const spec = buildOpenApi31Spec('https://openfarm.ing') as {
      components: { securitySchemes: Record<string, { name?: string, in?: string }> }
      paths: Record<string, Record<string, { security?: Array<Record<string, unknown>> }>>
    }

    // Verify cookieAuth matches actual Stacks Auth cookie name `auth-token` and HMAC edge scheme is declared.
    expect(spec.components.securitySchemes.cookieAuth?.name).toBe('auth-token')
    expect(spec.components.securitySchemes.hmacEdgeAuth?.name).toBe('X-OpenFarming-Signature')

    const matches = [...routesFile.matchAll(/route\.(get|post|put|patch|delete)\(\s*['"]([^'"]+)['"]/g)]
    expect(matches.length).toBeGreaterThan(40)

    const registeredOps = new Set<string>()
    for (const match of matches) {
      const method = match[1]!.toLowerCase()
      const apiPath = `/api${match[2]}`
      registeredOps.add(`${method.toUpperCase()} ${apiPath}`)
      expect(spec.paths[apiPath], `OpenAPI spec missing path ${apiPath}`).toBeDefined()
      expect(spec.paths[apiPath]?.[method], `OpenAPI spec missing ${method.toUpperCase()} ${apiPath}`).toBeDefined()
    }

    // Bidirectional parity: ensure no ghost paths/operations remain in the spec that are not registered in routes/api.ts.
    for (const [specPath, methods] of Object.entries(spec.paths)) {
      for (const method of Object.keys(methods)) {
        const key = `${method.toUpperCase()} ${specPath}`
        expect(registeredOps.has(key), `Ghost OpenAPI operation not found in routes/api.ts: ${key}`).toBe(true)
      }
    }

    // Verify auth scheme parity on representative public, session-only, scoped API-key, and HMAC endpoints.
    expect(spec.paths['/api/agronomy/soil-lab']?.post?.security).toEqual([])
    expect(spec.paths['/api/herding/plan']?.post?.security).toEqual([{ bearerAuth: [] }, { cookieAuth: [] }])
    expect(spec.paths['/api/security/macaroon']?.post?.security).toEqual([{ bearerAuth: [] }, { apiKeyAuth: [] }, { cookieAuth: [] }])
    expect(spec.paths['/api/security/triggers']?.post?.security).toEqual([{ hmacEdgeAuth: [] }, { bearerAuth: [] }, { cookieAuth: [] }])
    expect(spec.paths['/api/security/heartbeats']?.post?.security).toEqual([{ hmacEdgeAuth: [] }, { bearerAuth: [] }])
  })

  it('states the live operation and path counts wherever the docs quote them', () => {
    const spec = buildOpenApi31Spec('https://openfarm.ing') as { paths: Record<string, Record<string, unknown>> }
    const paths = Object.keys(spec.paths).length
    const operations = Object.values(spec.paths).reduce((total, methods) => total + Object.keys(methods).length, 0)
    for (const doc of ['docs/guide/api.md', 'docs/guide/dashboard.md']) {
      const text = readFileSync(join(ROOT, doc), 'utf8')
      const quoted = [...text.matchAll(/(\d+) documented (?:HTTP )?operations across (\d+) paths/g)]
      expect(quoted.length, `${doc} quotes the API size`).toBeGreaterThan(0)
      for (const [, ops, quotedPaths] of quoted)
        expect([Number(ops), Number(quotedPaths)], doc).toEqual([operations, paths])
    }
  })

  it('has every path in the API guide', () => {
    // The guide groups neighbours on one line: a full path, then `/enable`,
    // `.../confirm` or `{bootstrap,enroll}` for the ones that share its start.
    const plain = (path: string) => path.replace(/\{[^{},]+\}/g, '{}')
    const documented = new Set<string>()
    for (const line of readFileSync(join(ROOT, 'docs/guide/api.md'), 'utf8').split('\n')) {
      const written = [...line.matchAll(/`([^`]+)`/g)].flatMap(([, code]) => code!.split(/[\s,]+(?![^{]*\})/))
        .flatMap((part) => {
          const choice = part.match(/^(.*)\{([^{}]*,[^{}]*)\}(.*)$/)
          return choice ? choice[2]!.split(',').map(one => `${choice[1]}${one.trim()}${choice[3]}`) : [part]
        })
        .map(part => plain(part.replace(/\?.*$/, '').replace(/^\.\.\./, '')))
      const full = written.filter(part => part.startsWith('/api/'))
      for (const path of full) {
        documented.add(path)
        const pieces = path.split('/')
        for (let end = 3; end <= pieces.length; end++) {
          for (const tail of written.filter(part => part.startsWith('/') && !part.startsWith('/api/')))
            documented.add(pieces.slice(0, end).join('/') + tail)
        }
      }
    }
    expect(Object.keys(buildOpenApi31Spec().paths as Record<string, unknown>).filter(path => !documented.has(plain(path)))).toEqual([])
  })

  it('allows Idempotency-Key and Last-Event-ID headers in CORS config', () => {
    expect(corsConfig.allowedHeaders).toContain('Idempotency-Key')
    expect(corsConfig.allowedHeaders).toContain('X-Idempotency-Key')
    expect(corsConfig.allowedHeaders).toContain('Last-Event-ID')
    expect(corsConfig.origin).not.toContain('*')
  })

  it('keeps the reset-password link (token and address in its query) out of caches, other sites and indexes', () => {
    for (const prefix of ['', '/de', '/nl']) {
      const rule = (serverConfig.headers as Record<string, Record<string, string>>)[`${prefix}/reset-password`]
      expect(rule?.['Cache-Control']).toBe('private, no-store')
      expect(rule?.['Referrer-Policy']).toBe('same-origin')
      expect(rule?.['X-Robots-Tag']).toContain('noindex')
    }
  })

  it('hardens the capability pages (/rescue, /emergency) with no-store, Referrer-Policy: same-origin, and noindex', () => {
    for (const page of ['rescue', 'emergency']) {
      for (const prefix of ['', '/de', '/nl']) {
        const headers = (serverConfig.headers as Record<string, Record<string, string>>)[`${prefix}/${page}/*`]
        expect(headers, `${prefix}/${page}/*`).toBeDefined()
        expect(headers?.['Cache-Control']).toContain('no-store')
        expect(headers?.['Referrer-Policy']).toBe('same-origin')
        expect(headers?.['X-Robots-Tag']).toContain('noindex')
        expect(headers?.['Cross-Origin-Resource-Policy']).toBe('same-origin')
      }
    }
  })
})
