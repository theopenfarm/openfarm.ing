import { resolve } from 'node:path'
import { authCookieName } from '@stacksjs/auth'
import { renderTemplate } from '@stacksjs/stx/render'

export type PageLocale = 'en' | 'de' | 'nl'

const ORIGIN = 'http://localhost'

/**
 * A page's HTML as the site renders it for one visitor: `token` signs them in,
 * `query` is the address's query string. Translation markers (`{t:key}`) stay
 * as written, so a test can name the string it expects. A dynamic page
 * gets its route's values as `params`, next to the address (`path`).
 * `onHeader` hears each header the page sets.
 */
export async function renderPage(page: string, options: { locale?: PageLocale, token?: string | null, query?: string, path?: string, params?: Record<string, string>, cookies?: Record<string, string>, onHeader?: (name: string, value: string) => void } = {}): Promise<string> {
  const locale = options.locale ?? 'en'
  const prefix = locale === 'en' ? '' : `/${locale}`
  const path = options.path ?? page
  const scope = globalThis as { requestContext?: unknown, __stxServeContext?: unknown }
  scope.requestContext = {
    url: () => `${ORIGIN}${prefix}/${path}${options.query ? `?${options.query}` : ''}`,
    cookie: (name: string) => name === authCookieName() ? (options.token ?? null) : (options.cookies?.[name] ?? null),
  }
  scope.__stxServeContext = { locale }
  return await renderTemplate(resolve(`resources/views/${page}.stx`), {
    context: {
      params: options.params ?? {},
      query: Object.fromEntries(new URLSearchParams(options.query)),
      ...(options.onHeader ? { setResponseHeader: options.onHeader } : {}),
    },
    options: { partialsDir: resolve('resources/partials'), layoutsDir: resolve('resources/views/layouts') },
    processClientScripts: false,
    templateOnly: true,
  })
}

/** The page's text as a visitor sees it: markup, scripts and styles removed. */
export function visibleText(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/g, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/g, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
}
