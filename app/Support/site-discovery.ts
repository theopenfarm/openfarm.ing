import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { generateRobotsTxt, generateSitemap, generateSitemapIndex } from '@stacksjs/stx/seo'
import site from '../../site.config'
import { features } from './content/features'
import { useCases } from './content/use-cases'
import { scenarios } from './herding/scenarios'
import { SECURITY_SCENARIOS } from './security/playground'

/** Only authored public pages. Auth, operations and form receipts are never advertised. */
export function publicDiscoveryPaths(): string[] {
  const { locales, defaultLocale } = site.i18n ?? { locales: ['en'], defaultLocale: 'en' }
  const pages = [
    '/', '/features', '/use-cases', '/how-it-works', '/pricing', '/contact', '/field-report', '/playground/herding', '/playground/herding/compare', '/playground/security', '/playground/agronomy', '/api-docs',
    ...features.map(feature => `/features/${feature.slug}`),
    ...useCases.map(useCase => `/use-cases/${useCase.slug}`),
    ...scenarios.map(scenario => `/playground/herding/${scenario.slug}`),
    ...SECURITY_SCENARIOS.map(scenario => `/playground/security/${scenario.slug}`),
  ]
  return [...new Set(locales.flatMap(locale => pages.map(path => locale === defaultLocale ? path : `/${locale}${path}`)))]
}

function priorityFor(basePath: string): number {
  if (basePath === '/')
    return 1.0
  if (basePath === '/features' || basePath === '/use-cases' || basePath === '/how-it-works' || basePath === '/field-report' || basePath === '/pricing')
    return 0.9
  if (basePath.startsWith('/features/') || basePath.startsWith('/use-cases/') || basePath === '/contact' || basePath === '/playground/herding' || basePath === '/playground/security' || basePath === '/playground/agronomy' || basePath === '/api-docs')
    return 0.8
  return 0.6
}

/** Native stx serialization and static delivery support this app's older production server. */
export function siteDiscoveryDocuments(): Record<string, string> {
  const { locales, defaultLocale } = site.i18n ?? { locales: ['en'], defaultLocale: 'en' }
  const nonDefaultLocales = locales.filter(locale => locale !== defaultLocale)
  const localePrefixPattern = nonDefaultLocales.length > 0
    ? new RegExp(`^/(?:${nonDefaultLocales.map(locale => locale.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?=/|$)`)
    : null
  const origin = site.url.replace(/\/$/, '')
  const entries = publicDiscoveryPaths().map((loc) => {
    const basePath = (localePrefixPattern ? loc.replace(localePrefixPattern, '') : loc) || '/'
    const alternates = [
      ...locales.map(locale => ({
        hreflang: locale,
        href: `${origin}${locale === defaultLocale ? basePath : `/${locale}${basePath}`}`,
      })),
      { hreflang: 'x-default', href: `${origin}${basePath}` },
    ]
    return {
      loc,
      priority: priorityFor(basePath),
      changefreq: 'weekly' as const,
      alternates,
    }
  })

  const privatePrefixes = ['/dashboard', '/account', '/login', '/register', '/booked', '/subscribed', '/rescue']
  const disallow = [
    '/api/',
    ...privatePrefixes,
    ...nonDefaultLocales.flatMap(locale => privatePrefixes.map(prefix => `/${locale}${prefix}`)),
  ]

  return {
    'sitemap-pages.xml': generateSitemap(entries, { baseUrl: site.url, includeLastmod: false }),
    'sitemap.xml': generateSitemapIndex(['/sitemap-pages.xml', '/docs/sitemap.xml'], site.url),
    'robots.txt': generateRobotsTxt({
      rules: [{
        userAgent: '*',
        allow: ['/'],
        disallow,
      }],
      sitemap: `${site.url}/sitemap.xml`,
    }),
  }
}

export async function writeSiteDiscovery(publicDirectory = join(process.cwd(), 'public')): Promise<void> {
  await mkdir(publicDirectory, { recursive: true })
  for (const [file, content] of Object.entries(siteDiscoveryDocuments()))
    await writeFile(join(publicDirectory, file), content)
}
