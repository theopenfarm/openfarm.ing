import { afterAll, describe, expect, it } from 'bun:test'
import { smoke } from '../../.github/scripts/smoke'
import { features } from '../../app/Support/content/features'

/** A stand-in site whose answers each test can break one at a time. */
const state = { featureCount: features.length, ready: 200, home: '<html><title>Open Farming</title></html>', docs: 200 }
const server = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  fetch(request) {
    const path = new URL(request.url).pathname
    if (path === '/')
      return new Response(state.home, { headers: { 'Content-Type': 'text/html' } })
    if (path === '/api/features')
      return Response.json({ data: Array.from({ length: state.featureCount }, (_, i) => ({ slug: `f${i}` })) })
    if (path === '/api/health/ready')
      return new Response(null, { status: state.ready })
    if (path === '/docs/')
      return new Response('<html></html>', { status: state.docs, headers: { 'Content-Type': 'text/html' } })
    return new Response('not found', { status: 404 })
  },
})
const base = `http://127.0.0.1:${server.port}`
afterAll(() => server.stop(true))

function failures(results: Awaited<ReturnType<typeof smoke>>) {
  return results.filter(r => !r.ok).map(r => `${r.path}: ${r.detail}`)
}

describe('smoke gate', () => {
  it('passes a healthy site', async () => {
    expect(failures(await smoke(base, { docs: true }))).toEqual([])
  })

  it('fails when the catalog is not published in full', async () => {
    state.featureCount = 0
    expect(failures(await smoke(base))).toEqual([`/api/features: 0 capabilities published, expected ${features.length}`])
    state.featureCount = features.length
  })

  it('fails when readiness fails', async () => {
    state.ready = 503
    expect(failures(await smoke(base))).toEqual(['/api/health/ready: HTTP 503'])
    state.ready = 200
  })

  it('fails when the home page is not the site', async () => {
    state.home = '<html>Bad Gateway</html>'
    expect(failures(await smoke(base))).toEqual(['/: no Open Farming page in the response'])
    state.home = '<html><title>Open Farming</title></html>'
  })

  it('checks the docs only when asked', async () => {
    state.docs = 404
    expect(failures(await smoke(base))).toEqual([])
    expect(failures(await smoke(base, { docs: true }))).toEqual(['/docs/: HTTP 404'])
    state.docs = 200
  })

  it('reports a site that does not answer', async () => {
    const results = await smoke('http://127.0.0.1:9', { timeoutMs: 2_000 })
    expect(results.every(r => !r.ok)).toBe(true)
  })
})
