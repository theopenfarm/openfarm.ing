import { expect, spyOn, test } from 'bun:test'
import { resolve } from 'node:path'
import { renderTemplate } from '@stacksjs/stx/render'

async function renderSubscribe(query: string, subscribeSource = 'footer') {
  const warnings = spyOn(console, 'warn')
  const previous = (globalThis as { requestContext?: unknown }).requestContext
  ;(globalThis as { requestContext?: unknown }).requestContext = { url: () => `https://openfarm.ing/contact${query}` }
  try {
    const html = await renderTemplate(resolve('resources/partials/subscribe.stx'), {
      context: { subscribeSource },
      options: { partialsDir: resolve('resources/partials') },
      processClientScripts: false,
      templateOnly: true,
    })
    expect(warnings.mock.calls.flat().filter(value => String(value).includes('[stx] server <script>'))).toEqual([])
    return html
  }
  finally {
    ;(globalThis as { requestContext?: unknown }).requestContext = previous
    warnings.mockRestore()
  }
}

test('the signup form answers its own refusals', async () => {
  expect(await renderSubscribe('?e=invalid&s=footer')).toContain('{t:subscribe.invalidError}')
  expect(await renderSubscribe('?e=error&s=footer')).toContain('{t:subscribe.saveError}')
})

test('the signup form ignores a refusal meant for another signup form on the page', async () => {
  expect(await renderSubscribe('?e=invalid&s=hero')).not.toContain('role="alert"')
})

test('the signup form ignores the same codes from other forms, which carry no source', async () => {
  for (const query of ['?e=error', '?e=invalid', '?e=error#book'])
    expect(await renderSubscribe(query)).not.toContain('role="alert"')
})

test('the signup form posts the page it is on and ties its refusal to the field', async () => {
  const html = await renderSubscribe('?e=invalid&s=footer')
  expect(html).toContain('name="return" value="/contact"')
  expect(html).toContain('id="subscribe-error-footer"')
  expect(html).toContain('aria-describedby="subscribe-error-footer"')
  expect(html).toContain('aria-invalid="true"')
  expect(await renderSubscribe('')).not.toContain('aria-invalid')
})
