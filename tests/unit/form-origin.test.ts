import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { isSameOriginRequest } from '../../app/Support/sameOrigin'
import serverConfig from '../../config/server'
import { browser, findChrome } from '../e2e/besting'

const ROOT = process.cwd()

/** Every Referrer-Policy a page can be served with, and where it is set. */
function pagePolicies(): Map<string, string[]> {
  const found = new Map<string, string[]>()
  const add = (policy: string, where: string) => found.set(policy, [...(found.get(policy) ?? []), where])

  for (const [pattern, headers] of Object.entries(serverConfig.headers as Record<string, Record<string, string>>)) {
    for (const [name, value] of Object.entries(headers)) {
      if (name.toLowerCase() === 'referrer-policy')
        add(value, `config/server.ts ${pattern}`)
    }
  }
  for (const file of new Bun.Glob('**/*.stx').scanSync(join(ROOT, 'resources'))) {
    const source = readFileSync(join(ROOT, 'resources', file), 'utf8')
    for (const match of source.matchAll(/setResponseHeader\(\s*['"]referrer-policy['"]\s*,\s*['"]([^'"]+)['"]/gi))
      add(match[1]!, `resources/${file}`)
    for (const match of source.matchAll(/<meta[^>]*name=["']referrer["'][^>]*content=["']([^"']+)["']/gi))
      add(match[1]!, `resources/${file}`)
  }
  return found
}

describe('forms on pages with a referrer policy', () => {
  const chrome = findChrome()
  let server: ReturnType<typeof Bun.serve>

  beforeAll(() => {
    server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch(request) {
        const policy = new URL(request.url).searchParams.get('policy') ?? ''
        const body = request.method === 'POST'
          ? `<p id="answer">${isSameOriginRequest(request) ? 'accepted' : 'refused'}</p>`
          : `<form method="post" action="/?policy=${policy}"><button>Send</button></form>`
        return new Response(body, { headers: { 'Content-Type': 'text/html', 'Referrer-Policy': policy } })
      },
    })
  })

  afterAll(() => server.stop(true))

  it('finds the policies the private pages set', () => {
    const places = [...pagePolicies().values()].flat()
    expect(places).toContain('config/server.ts /reset-password')
    expect(places).toContain('resources/views/layouts/site.stx')
    expect(places).toContain('resources/views/rescue/[token].stx')
  })

  it('has a browser to check with in CI', () => {
    if (process.env.CI)
      expect(chrome).not.toBeNull()
  })

  // `no-referrer` makes a browser post the form with `Origin: null`, which the
  // same-origin check refuses: sign-in, sign-up and every console form failed.
  it.skipIf(!chrome)('are accepted by the same-origin check when a browser submits them', async () => {
    const session = browser({ headless: true })
    try {
      await session.launch()
      const page = await session.newPage()
      const submit = async (policy: string): Promise<string> => {
        await page.goto(`${server.url.origin}/?policy=${policy}`)
        // Reading the page while the browser is still replacing it fails.
        await Promise.all([page.waitForNavigation(), page.click('button')])
        return page.locator('#answer').text()
      }

      expect(await submit('no-referrer')).toBe('refused')
      for (const [policy, places] of pagePolicies())
        expect(await submit(policy), `${policy}, set by ${places.join(', ')}`).toBe('accepted')
    }
    finally {
      await session.close()
    }
  }, 30_000)
})
