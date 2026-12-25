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
  const fetchOnce = (path: string, accept: string) => fetch(`${origin}${path}`, {
    headers: { Accept: accept, 'User-Agent': 'OpenFarming-Deploy-Smoke/1.0' },
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
  })
  const get = async (path: string, accept: string) => {
    const first = await fetchOnce(path, accept)
    if (first.status === 200)
      return first
    // Retry once after a brief pause in case a fresh static symlink or edge cache is settling.
    await new Promise(resolve => setTimeout(resolve, 2_500))
    return fetchOnce(path, accept)
  }
  const describeStatus = (response: Response): string => {
    const extras = [
      response.headers.get('server') ? `server=${response.headers.get('server')}` : '',
      response.headers.get('cf-mitigated') ? `cf-mitigated=${response.headers.get('cf-mitigated')}` : '',
      response.headers.get('cf-cache-status') ? `cf-cache=${response.headers.get('cf-cache-status')}` : '',
      response.headers.get('location') ? `location=${response.headers.get('location')}` : '',
    ].filter(Boolean)
    return extras.length > 0 ? `HTTP ${response.status} (${extras.join(', ')})` : `HTTP ${response.status}`
  }
  const checks: Array<[string, () => Promise<string | null>]> = [
    ['/', async () => {
      const response = await get('/', 'text/html')
      if (response.status !== 200)
        return describeStatus(response)
      const html = await response.text()
      return /<html[\s>]/i.test(html) && html.includes('Open Farming') ? null : 'no Open Farming page in the response'
    }],
    ['/api/features', async () => {
      const response = await get('/api/features', 'application/json')
      if (response.status !== 200)
        return describeStatus(response)
      const body = await response.json() as { data?: unknown[] }
      const count = Array.isArray(body?.data) ? body.data.length : -1
      return count === features.length ? null : `${count} capabilities published, expected ${features.length}`
    }],
    ['/api/health/ready', async () => {
      const response = await get('/api/health/ready', 'application/json')
      return response.status === 200 ? null : describeStatus(response)
    }],
  ]
  if (options.docs) {
    checks.push(['/docs/', async () => {
      const response = await get('/docs/', 'text/html')
      if (response.status !== 200)
        return describeStatus(response)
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
