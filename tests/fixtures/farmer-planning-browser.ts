import type { Cdp } from '@stacksjs/testing/browser'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { authCookieName } from '@stacksjs/auth'
import { launch, waitFor } from '@stacksjs/testing/browser'
import { translationsFor } from '../../app/Support/translations'

// The pages' own wording, so rewording one does not fail the browser run.
const { planningConsole: planningCopy, surveysConsole: surveysCopy } = translationsFor('en')

interface BrowserTenant {
  farmId: number
  fieldId: number
  token: string
}

export interface BrowserSurveyFixture {
  attemptSha256: string
  receiptId: number
  partialReceiptId: number
  fileId: number
  filePath: string
  fileSha256: string
}

async function tap(cdp: Cdp, selector: string) {
  const point = await waitFor(() => cdp.evaluate<{ x: number, y: number } | null>(`(() => {
    const control = document.querySelector(${JSON.stringify(selector)})
    if (!control || control.disabled) return null
    control.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
    const rect = control.getBoundingClientRect()
    const point = { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) }
    return control.contains(document.elementFromPoint(point.x, point.y)) ? point : null
  })()`), 10000, { label: selector })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

/** In every field a tenant owns. Before the page's script has run, a list holds its unfilled template instead. */
const FIELD_NAME = 'Private field'

async function verifySurveyReview(cdp: Cdp, base: URL, first: BrowserTenant, second: BrowserTenant, sample: BrowserSurveyFixture) {
  const page = new URL('/dashboard/surveys', base).href
  const selector = 'select[name="survey_field"]'
  const text = (selector: string) => cdp.evaluate<string>(`document.querySelector(${JSON.stringify(selector)})?.textContent?.trim() ?? ''`)
  const open = async () => {
    const navigation = await cdp.send('Page.navigate', { url: page }) as { errorText?: string }
    assert(!navigation.errorText, navigation.errorText ?? 'Navigation failed')
    await waitFor(async () => (await text('h1')) === surveysCopy.title, 10000, { label: 'saved surveys heading' })
  }
  const signIn = async (tenant: BrowserTenant) => {
    const cookie = await cdp.send('Network.setCookie', { name: authCookieName(), value: tenant.token, url: base.href, httpOnly: true, sameSite: 'Lax' })
    assert.equal(cookie.success, true)
    await open()
    await waitFor(async () => (await text(selector)).includes(FIELD_NAME), 10000, { label: 'saved survey field choices' })
  }
  const choose = (value: string) => cdp.evaluate(`(() => {
    const select = document.querySelector(${JSON.stringify(selector)})
    select.value = ${JSON.stringify(value)}
    select.dispatchEvent(new Event('change', { bubbles: true }))
    if (select.value !== ${JSON.stringify(value)}) throw new Error('Field unavailable')
  })()`)

  await cdp.send('Network.deleteCookies', { name: authCookieName(), url: base.href })
  await open()
  await waitFor(async () => (await text('#main')).includes(surveysCopy.signInBody), 10000, { label: 'guest survey denial' })
  assert.equal(await cdp.evaluate(`document.querySelector('meta[name="robots"]')?.content`), 'noindex, nofollow')
  assert.equal(await cdp.evaluate(`Boolean(document.querySelector('.console-rail a[href="/dashboard/surveys"][aria-current="page"]'))`), true)
  await signIn(first)
  assert.match(await text(selector), /Private field 1/)
  assert.doesNotMatch(await text(selector), /Private field 2|Archived field/)
  await choose(`${first.farmId}:${first.fieldId}`)
  // The button's name carries the import date, in the page's language.
  await waitFor(async () => /\d{4}/.test(await cdp.evaluate<string>(`document.querySelector('[data-survey-open="${sample.receiptId}"]')?.getAttribute('aria-label') ?? ''`)), 10000, { label: 'review button named after its import date' })
  await tap(cdp, `[data-survey-open="${sample.receiptId}"]`)
  await waitFor(() => text('#survey-review-title'), 10000, { label: 'owned survey evidence' })
  assert.equal(await text('#survey-review-title'), 'Simulated survey')
  assert.match(await text('[data-survey-observed]'), /2\.56 m²/)
  assert.equal(await text('[data-survey-digest]'), sample.attemptSha256)

  const downloadPath = `/api/agriculture/survey-evidence/${sample.receiptId}/files/${sample.fileId}`
  const link = `a[download][href="${downloadPath}"]`
  const input = '[name="survey_file_filter"]'
  await cdp.evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(input)})
    input.value = ${JSON.stringify(sample.filePath)}
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  await waitFor(async () => (await text(link)) === sample.filePath && await cdp.evaluate('document.querySelectorAll("a[download]").length === 1'), 10000, { label: 'filtered original file' })
  assert.equal(await cdp.evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true)

  if (process.env.FARM_SURVEY_REVIEW_CAPTURE === '1') {
    const screenshot = await cdp.send('Page.captureScreenshot', { format: 'png' })
    await writeFile(join(tmpdir(), 'survey-review-mobile.png'), Buffer.from(screenshot.data, 'base64'))
  }
  const directory = await mkdtemp(join(tmpdir(), 'survey-browser-downloads-'))
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory })
  await tap(cdp, link)
  const downloaded = await waitFor(async () => {
    try { return await readFile(join(directory, basename(sample.filePath))) }
    catch { return null }
  }, 15000, { label: 'native browser download' })
  assert.equal(createHash('sha256').update(downloaded).digest('hex'), sample.fileSha256)

  await tap(cdp, `[data-survey-open="${sample.partialReceiptId}"]`)
  await waitFor(async () => (await text('[data-survey-unobserved]')).includes('1.6 m²'), 10000, { label: 'stopped survey preserves unobserved area' })
  assert.match(await text('[data-survey-observed]'), /0\.96 m²/)
  assert.match(await text('[aria-labelledby="survey-review-title"]'), /Aborted/)
  assert.equal(await text(link), '')

  await choose('')
  await waitFor(async () => !(await text('#survey-review-title')), 5000, { label: 'prior survey cleared on field change' })
  await signIn(second)
  assert.match(await text(selector), /Private field 2/)
  assert.doesNotMatch(await text(selector), /Private field 1/)
  await choose(`${second.farmId}:${second.fieldId}`)
  await waitFor(async () => (await text('#main')).includes(surveysCopy.emptyList), 10000, { label: 'second grower empty result' })
  assert.equal(await text(link), '')
  const foreign = await cdp.evaluate<number>(`fetch(${JSON.stringify(downloadPath)}, { cache: 'no-store' }).then(response => response.status)`)
  assert.equal(foreign, 404)
  console.log(JSON.stringify({ oracle: 'farmer-survey-review-browser', twoTenants: true, coverage: true, partialCoverage: true, fileFilter: true, originalDownloadDigest: true }))
}

export async function verifyFarmerPlanningBrowser(apiUrl: URL, first: BrowserTenant, second: BrowserTenant, requestFor: (tenant: BrowserTenant) => string, survey?: BrowserSurveyFixture) {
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
        return response.ok && (await response.text()).includes(planningCopy.title)
      }
      catch { return false }
    }, 45000, { label: 'native frontend and planning view startup' })
    const { cdp, close } = await launch({ shared: false, viewport: { width: 375, height: 820, mobile: true } })
    try {
      const selector = 'select[name="field_scope"]'
      const text = (selector: string) => cdp.evaluate<string>(`document.querySelector(${JSON.stringify(selector)})?.textContent?.trim() ?? ''`)
      const openPlanner = async () => {
        const result = await cdp.send('Page.navigate', { url: page }) as { errorText?: string }
        assert(!result.errorText, result.errorText ?? 'Navigation failed')
        await waitFor(async () => (await text('h1')) === planningCopy.title, 10000, { label: 'planning page heading' })
      }
      const signIn = async (tenant: BrowserTenant) => {
        const cookie = await cdp.send('Network.setCookie', { name: authCookieName(), value: tenant.token, url: base.href, httpOnly: true, sameSite: 'Lax' })
        assert.equal(cookie.success, true)
        await openPlanner()
        await waitFor(async () => (await text(selector)).includes(FIELD_NAME), 10000, { label: 'owned field choices' })
      }
      const selectField = async (tenant: BrowserTenant) => {
        const value = `${tenant.farmId}:${tenant.fieldId}`
        await cdp.evaluate(`(() => { const select = document.querySelector(${JSON.stringify(selector)}); select.value = ${JSON.stringify(value)}; select.dispatchEvent(new Event('change', { bubbles: true })); if (select.value !== ${JSON.stringify(value)}) throw new Error('Field unavailable') })()`)
      }
      const attach = async (path: string) => {
        const { root } = await cdp.send('DOM.getDocument') as { root: { nodeId: number } }
        const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[name="declaration"]' }) as { nodeId: number }
        assert(nodeId)
        await cdp.send('DOM.setFileInputFiles', { nodeId, files: [path] })
      }
      const submit = () => tap(cdp, '#field-preview-submit')
      const scratch = await mkdtemp(join(tmpdir(), 'planning-browser-decl-'))
      const fileA = join(scratch, 'owned.json')
      const fileB = join(scratch, 'foreign.json')
      const raw = requestFor(first)
      await writeFile(fileA, raw, { mode: 0o600, flag: 'wx' })
      await writeFile(fileB, requestFor(second), { mode: 0o600, flag: 'wx' })
      try {

      await openPlanner()
      await waitFor(async () => (await text('#main')).includes(planningCopy.signInBody), 10000, { label: 'guest planning gate' })
      await signIn(first)
      assert.match(await text(selector), /Private field 1/)
      assert.doesNotMatch(await text(selector), /Private field 2|Archived field/)
      assert.equal(await text('header a[href="/dashboard/surveys"]'), 'Saved surveys')
      assert.equal(await cdp.evaluate('document.querySelector(\'meta[name="robots"]\')?.content'), 'noindex, nofollow')
      await selectField(first)
      await attach(fileB)
      await submit()
      await waitFor(async () => (await text('[role="alert"]')).includes(planningCopy.errDeclarationMismatch), 10000, { label: 'mismatched declaration refusal' })
      await attach(fileA)
      await submit()
      await waitFor(async () => (await text('#planning-result-title')) === planningCopy.resultTitle, 20000, { label: 'pinned Drone plan rendered in the console' })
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
      if (survey) await verifySurveyReview(cdp, base, first, second, survey)
      }
      finally {
        await rm(scratch, { recursive: true, force: true }).catch(() => {})
      }
    }
    catch (error) {
      const controls = await cdp.evaluate(`[...document.querySelectorAll('button[type=submit], select[name=field_scope], input[name=declaration], select[name=survey_field], button[data-survey-open], a[download]')].map(element => {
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
