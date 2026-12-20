/**
 * bun .github/scripts/smoke.ts <base-url> [--docs]
 *
 * The few things that, if broken, mean the site is down for everyone: the
 * home page renders, the capability catalog is published in full, and the
 * readiness probe passes. `--docs` adds the documentation site, which the
 * edge serves on its own and so only exists after a real deploy.
 */
import process from 'node:process'
import { features } from '../../app/Support/content/features'

export interface SmokeResult { path: string, ok: boolean, detail: string }

export async function smoke(base: string, options: { docs?: boolean, timeoutMs?: number } = {}): Promise<SmokeResult[]> {
  const origin = base.replace(/\/+$/, '')
  const timeoutMs = options.timeoutMs ?? 20_000
  const get = (path: string, accept: string) => fetch(`${origin}${path}`, { headers: { Accept: accept }, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) })
  const checks: Array<[string, () => Promise<string | null>]> = [
    ['/', async () => {
      const response = await get('/', 'text/html')
      if (response.status !== 200)
        return `HTTP ${response.status}`
      const html = await response.text()
      return /<html[\s>]/i.test(html) && html.includes('Open Farming') ? null : 'no Open Farming page in the response'
    }],
    ['/api/features', async () => {
      const response = await get('/api/features', 'application/json')
      if (response.status !== 200)
        return `HTTP ${response.status}`
      const body = await response.json() as { data?: unknown[] }
      const count = Array.isArray(body?.data) ? body.data.length : -1
      return count === features.length ? null : `${count} capabilities published, expected ${features.length}`
    }],
    ['/api/health/ready', async () => {
      const response = await get('/api/health/ready', 'application/json')
      return response.status === 200 ? null : `HTTP ${response.status}`
    }],
  ]
  if (options.docs) {
    checks.push(['/docs/', async () => {
      const response = await get('/docs/', 'text/html')
      if (response.status !== 200)
        return `HTTP ${response.status}`
      return /<html[\s>]/i.test(await response.text()) ? null : 'no HTML in the response'
    }])
  }

  const results: SmokeResult[] = []
  for (const [path, check] of checks) {
    try {
      const problem = await check()
      results.push({ path, ok: problem === null, detail: problem ?? 'ok' })
    }
    catch (error) {
      results.push({ path, ok: false, detail: error instanceof Error ? error.message : String(error) })
    }
  }
  return results
}

if (import.meta.main) {
  const base = process.argv[2]
  if (!base || !/^https?:\/\//.test(base)) {
    console.error('Usage: bun .github/scripts/smoke.ts <base-url> [--docs]')
    process.exit(2)
  }
  const results = await smoke(base, { docs: process.argv.includes('--docs') })
  for (const result of results)
    console.log(`${result.ok ? 'ok  ' : 'FAIL'} ${result.path}: ${result.detail}`)
  process.exit(results.every(result => result.ok) ? 0 : 1)
}
