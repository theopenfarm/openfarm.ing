import { expect, spyOn, test } from 'bun:test'
import { resolve } from 'node:path'
import { renderTemplate, renderTemplateString } from '@stacksjs/stx/render'

const layout = resolve('resources/views/layouts/site.stx')
const options = {
  partialsDir: resolve('resources/partials'),
  layoutsDir: resolve('resources/views/layouts'),
}

async function renderLayout(context: Record<string, unknown> = {}) {
  const warnings = spyOn(console, 'warn')
  try {
    const html = await renderTemplate(layout, { context, options, processClientScripts: false, templateOnly: true })
    expect(warnings.mock.calls.flat().filter(value => String(value).includes('[stx] server <script>'))).toEqual([])
    return html
  }
  finally { warnings.mockRestore() }
}

test('the warning observer sees a genuine native server-script failure', async () => {
  const warnings = spyOn(console, 'warn')
  try {
    await renderTemplateString('<script server>throw new Error("native layout warning positive control")</script><p>control</p>', resolve('resources/views/layout-warning-control.stx'), { options, processClientScripts: false, templateOnly: true })
    expect(warnings.mock.calls.flat().some(value => String(value).includes('native layout warning positive control'))).toBe(true)
  }
  finally { warnings.mockRestore() }
})

test('the actual site layout keeps page metadata and active navigation', async () => {
  const html = await renderLayout({ title: 'Test capability', description: 'Test description', pagePath: '/features/targeted-weed-control', activeNav: 'features' })
  expect(html).toContain('<title>Test capability</title>')
  expect(html).toContain('href="https://openfarm.ing/{t:og.localePrefix}features/targeted-weed-control"')
  expect(html).toContain('content="https://openfarm.ing/images/og/{t:og.localePrefix}features/targeted-weed-control.jpg"')
  expect(html).toContain('hreflang="de" href="https://openfarm.ing/de/features/targeted-weed-control"')
  expect(html).toMatch(/href="\/features"[^>]*aria-current="page"/)
})

test('the actual site layout supplies homepage defaults when a page has no metadata', async () => {
  const html = await renderLayout()
  expect(html).toContain('<title>Open Farming</title>')
  expect(html).toContain('href="https://openfarm.ing/{t:og.localePrefix}"')
  expect(html).toContain('content="https://openfarm.ing/images/og/{t:og.localePrefix}home.jpg"')
  expect(html).not.toContain('aria-current="page"')
})

test('the herding playground view renders with zero warnings, zero em-dashes, and all interactive shareholder sections', async () => {
  const warnings = spyOn(console, 'warn')
  try {
    const html = await renderTemplate(resolve('resources/views/playground/herding.stx'), {
      context: {},
      options,
      processClientScripts: false,
      templateOnly: true,
    })
    expect(warnings.mock.calls.flat().filter(value => String(value).includes('[stx] server <script>'))).toEqual([])
    expect(warnings.mock.calls.flat().filter(value => String(value).includes('stx warning:'))).toEqual([])
    expect(html).toContain('data-herd-deck="1"')
    expect(html).toContain('40 cattle moved onto fresh pasture')
    expect(html).toContain('{t:herdingPlayground.tourTitle}')
    expect(html).toContain('{t:herdingPlayground.labTitle}')
    expect(html).toContain('{t:herdingPlayground.complianceTitle}')
    expect(html).toContain('{t:herdingPlayground.explainerTitle}')
    expect(html).toContain('herd-instrument-trace')
    expect(html).toContain('herd-gauge')
    expect(html).toContain('data-herd-scrubber="1"')
    expect(html).toContain('data-herd-inspector="1"')
    expect(html).toContain('data-herd-print-cert="1"')
    expect(html).not.toContain('{t:herdingPlayground.notFoundTitle}')
    expect(html).not.toContain('@else')
    expect(html).not.toContain('—')
    expect(html).not.toContain('–')
  }
  finally { warnings.mockRestore() }
})

test('the account page tells a signed-out visitor how an email confirmation link went', async () => {
  const context = globalThis as { requestContext?: unknown }
  const previous = context.requestContext
  const warnings = spyOn(console, 'warn')
  try {
    for (const [query, token] of [['ok=email_verified', '{t:account.okEmailVerified}'], ['e=verify_link', '{t:account.errVerifyLinkSignedOut}']] as const) {
      context.requestContext = { url: () => `https://openfarm.ing/account?${query}`, cookie: () => null }
      const html = await renderTemplate(resolve('resources/views/account.stx'), { context: {}, options, processClientScripts: false, templateOnly: true })
      expect(html).toContain('{t:account.signedOutTitle}')
      expect(html).toContain(token)
    }
    expect(warnings.mock.calls.flat().filter(value => String(value).includes('[stx] server <script>'))).toEqual([])
  }
  finally {
    warnings.mockRestore()
    context.requestContext = previous
  }
})

test('signed-out top navigation shows pricing and adopt-a-tree while omitting signed-in workspace chrome', async () => {
  const html = await renderLayout({ pagePath: '/trees', activeNav: 'trees' })
  expect(html).not.toContain('data-signed-in="true"')
  expect(html).toContain('href="/pricing"')
  expect(html).toMatch(/href="\/trees"[^>]*aria-current="page"/)
  expect(html).toContain('href="/login"')
  expect(html).not.toContain('action="/api/auth/sign-out"')
})

test('tree directory and subscriber views render with zero warnings and zero em-dashes', async () => {
  const warnings = spyOn(console, 'warn')
  try {
    for (const view of ['resources/views/trees.stx', 'resources/views/my-trees.stx', 'resources/views/dashboard/trees.stx']) {
      const html = await renderTemplate(resolve(view), {
        context: {},
        options,
        processClientScripts: false,
        templateOnly: true,
      })
      expect(warnings.mock.calls.flat().filter(value => String(value).includes('[stx] server <script>'))).toEqual([])
      expect(html).not.toContain('—')
      expect(html).not.toContain('–')
    }
  }
  finally {
    warnings.mockRestore()
  }
})
