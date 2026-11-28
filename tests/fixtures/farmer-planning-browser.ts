import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authCookieName } from '@stacksjs/auth'
import { launch, waitFor } from '@stacksjs/testing/browser'

interface BrowserTenant {
  farmId: number
  fieldId: number
  token: string
}

export async function verifyFarmerPlanningBrowser(apiUrl: URL, first: BrowserTenant, second: BrowserTenant, requestFor: (tenant: BrowserTenant) => string) {
  const reservation = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() })
  const base = new URL(`http://localhost:${reservation.port}`)
  await reservation.stop(true)
  const server = spawn(process.execPath, ['--no-install', '--no-env-file', 'node_modules/@stacksjs/buddy/dist/cli.js', 'dev', '--frontend', '--with-localhost'], {
    env: { ...process.env, PORT: base.port, PORT_API: apiUrl.port },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const finished = once(server, 'close')
  let logs = ''
  const append = (chunk: Buffer) => { logs = (logs + chunk.toString()).slice(-12800) }
  server.stdout.on('data', append)
  server.stderr.on('data', append)
  const page = new URL('/dashboard/planning', base).href

  try {
    await waitFor(async () => {
      if (server.exitCode !== null) throw new Error(logs)
      try {
        const response = await fetch(page, { signal: AbortSignal.timeout(2500) })
        return response.ok && (await response.text()).includes('Field planner')
      }
      catch { return false }
    }, 45000, { label: 'native frontend and planning view startup' })
    const { cdp, close } = await launch({ shared: false, viewport: { width: 375, height: 820, mobile: true } })
    try {
      const selector = 'select[name="field_scope"]'
      const text = (selector: string) => cdp.evaluate<string>(`document.querySelector(${JSON.stringify(selector)})?.textContent?.trim() ?? ''`)
      const openPlanner = async () => {
        const result = await cdp.send('Page.navigate', { url: page })
        assert(!result.errorText, result.errorText)
        await waitFor(async () => (await text('h1')) === 'Field planner', 10000, { label: 'planning page heading' })
      }
      const signIn = async (tenant: BrowserTenant) => {
        const cookie = await cdp.send('Network.setCookie', { name: authCookieName(), value: tenant.token, url: base.href, httpOnly: true, sameSite: 'Lax' })
        assert.equal(cookie.success, true)
        await openPlanner()
        await waitFor(() => text(selector), 10000, { label: 'owned field choices' })
      }
      const selectField = async (tenant: BrowserTenant) => {
        const value = `${tenant.farmId}:${tenant.fieldId}`
        await cdp.evaluate(`(() => { const select = document.querySelector(${JSON.stringify(selector)}); select.value = ${JSON.stringify(value)}; select.dispatchEvent(new Event('change', { bubbles: true })); if (select.value !== ${JSON.stringify(value)}) throw new Error('Field unavailable') })()`)
      }
      const attach = async (path: string) => {
        const { root } = await cdp.send('DOM.getDocument')
        const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[name="declaration"]' })
        assert(nodeId)
        await cdp.send('DOM.setFileInputFiles', { nodeId, files: [path] })
      }
      const submit = async () => {
        const point = await waitFor(() => cdp.evaluate<{ x: number, y: number } | null>(`(() => {
          const button = document.querySelector('#field-preview-submit')
          if (!button || button.disabled) return null
          const rect = button.getBoundingClientRect()
          const point = { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) }
          return button.contains(document.elementFromPoint(point.x, point.y)) ? point : null
        })()`), 10000, { label: 'visible, enabled Preview survey button' })
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      }
      const fileA = join(tmpdir(), 'planning-browser-owned.json')
      const fileB = join(tmpdir(), 'planning-browser-foreign.json')
      const raw = requestFor(first)
      await writeFile(fileA, raw, { mode: 0o600, flag: 'wx' })
      await writeFile(fileB, requestFor(second), { mode: 0o600, flag: 'wx' })

      await openPlanner()
      await waitFor(async () => (await text('#main')).includes('Sign in to preview'), 10000, { label: 'guest planning gate' })
      await signIn(first)
      assert.match(await text(selector), /Private field 1/)
      assert.doesNotMatch(await text(selector), /Private field 2|Archived field/)
      assert.equal(await cdp.evaluate('document.querySelector(\'meta[name="robots"]\')?.content'), 'noindex, nofollow')
      await selectField(first)
      await attach(fileB)
      await submit()
      await waitFor(async () => (await text('[role="alert"]')).includes('different farm or field'), 10000, { label: 'mismatched declaration refusal' })
      await attach(fileA)
      await submit()
      await waitFor(async () => (await text('#planning-result-title')) === 'Declared survey preview', 20000, { label: 'pinned Drone plan rendered in the console' })
      assert.match(await text('[data-planning-area]'), /2\.56 m²/)
      assert.equal(await cdp.evaluate('document.querySelectorAll("[data-planning-lanes] tr").length'), 5)
      assert.equal(await text('[data-planning-digest]'), createHash('sha256').update(raw).digest('hex'))
      assert.equal(await cdp.evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true)

      await attach(fileB)
      await waitFor(async () => !(await text('#planning-result-title')), 5000, { label: 'old result clears after the declaration changes' })
      await signIn(second)
      assert.match(await text(selector), /Private field 2/)
      assert.doesNotMatch(await text(selector), /Private field 1/)
      console.log(JSON.stringify({ oracle: 'farmer-planning-browser', nativeFrontend: true, genuineWorker: true, boundDeclaration: true, scopedTenantChoices: true, originalFileDigest: true }))
    }
    catch (error) {
      const controls = await cdp.evaluate(`[...document.querySelectorAll('button[type=submit], select[name=field_scope], input[name=declaration]')].map(element => {
        const { x, y, width, height } = element.getBoundingClientRect()
        const top = document.elementFromPoint(x + width / 2, y + height / 2)
        return { element: element.tagName, disabled: element.disabled, value: element.value, files: element.files?.length, text: element.textContent.trim().slice(0, 150), x, y, width, height, hit: top?.tagName, hitClass: top?.className }
      })`)
      throw new Error(`Browser state: ${JSON.stringify({ errors: cdp.errors, pending: [...cdp.foregroundInFlight.values()], controls }).slice(0, 1800)}`, { cause: error })
    }
    finally { await close() }
  }
  catch (error) {
    throw new Error(`Farmer planning browser qualification failed.\n${logs}`, { cause: error })
  }
  finally {
    server.kill('SIGTERM')
    const force = setTimeout(() => server.kill('SIGKILL'), 6000)
    try { await finished }
    finally { clearTimeout(force) }
  }
}
