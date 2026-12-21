import { describe, expect, spyOn, test } from 'bun:test'
import { resolve } from 'node:path'
import { renderTemplate } from '@stacksjs/stx/render'

async function render(view: 'forgot-password' | 'reset-password' | 'login', query = ''): Promise<string> {
  const warnings = spyOn(console, 'warn')
  const previous = (globalThis as { requestContext?: unknown }).requestContext
  ;(globalThis as { requestContext?: unknown }).requestContext = { url: () => `https://openfarm.ing/${view}${query}` }
  try {
    const html = await renderTemplate(resolve(`resources/views/${view}.stx`), {
      options: { partialsDir: resolve('resources/partials'), layoutsDir: resolve('resources/views/layouts') },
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

describe('forgot password', () => {
  test('asks for the address and posts it to the reset endpoint', async () => {
    const html = await render('forgot-password')
    expect(html).toContain('action="/api/auth/password/forgot"')
    expect(html).toContain('autocomplete="email"')
    expect(html).not.toContain('role="alert"')
  })

  test('says the same thing after any request, without the form', async () => {
    const html = await render('forgot-password', '?sent=1')
    expect(html).toContain('{t:auth.forgotSent}')
    expect(html).not.toContain('action="/api/auth/password/forgot"')
  })

  test('marks the field when the address was missing', async () => {
    const html = await render('forgot-password', '?e=invalid')
    expect(html).toContain('{t:auth.forgotInvalid}')
    expect(html).toContain('aria-invalid="true"')
  })
})

describe('reset password', () => {
  test('carries the token back hidden, and the address as the account a password manager saves', async () => {
    const html = await render('reset-password', '?token=abc123&email=farmer%40example.test')
    expect(html).toContain('action="/api/auth/password/reset"')
    expect(html).toContain('name="token" value="abc123"')
    expect(html).toContain('name="email" type="email" value="farmer@example.test" readonly autocomplete="username"')
    expect(html).toContain('autocomplete="new-password"')
  })

  test('escapes a hostile token instead of rendering it as markup', async () => {
    const html = await render('reset-password', `?token=${encodeURIComponent('"><script>alert(1)</script>')}&email=a%40b.test`)
    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html).toContain('name="token"')
  })

  test('sends a visitor without a link to ask for one', async () => {
    const html = await render('reset-password')
    expect(html).toContain('{t:auth.resetErrLink}')
    expect(html).toContain('href="/forgot-password"')
    expect(html).not.toContain('action="/api/auth/password/reset"')
  })

  test('explains each refusal next to the fields', async () => {
    for (const [reason, key] of [['mismatch', 'resetErrMismatch'], ['length', 'resetErrLength'], ['policy', 'resetErrPolicy'], ['locked', 'resetErrLocked']] as const) {
      const html = await render('reset-password', `?token=t&email=a%40b.test&e=${reason}`)
      expect(html).toContain(`{t:auth.${key}}`)
      expect(html).toContain('action="/api/auth/password/reset"')
    }
  })
})

test('the sign-in page links to the reset flow and confirms a finished reset', async () => {
  expect(await render('login')).toContain('href="/forgot-password"')
  expect(await render('login', '?reset=1')).toContain('{t:auth.resetDone}')
})
