import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { generateRobotsTxt, generateSitemap, generateSitemapIndex } from '@stacksjs/stx/seo'
import site from '../../site.config'
import { features } from './content/features'
import { useCases } from './content/use-cases'
import { scenarios } from './herding/scenarios'
import { buildOpenApi31Spec } from './interoperability'
import { SECURITY_SCENARIOS } from './security/playground'
import type { SiteLocale } from './translations'
import { translationsFor } from './translations'

/** The page and splash colours, light and dark, as the site's `theme-color` meta tags give them. */
const LIGHT_SURFACE = '#f3f5ef'
const DARK_SURFACE = '#0c0f0b'

/**
 * The installed app's manifest in one language. Every shortcut opens a page a
 * new install can use before signing in: the farm overview offers sign-in and
 * sign-up itself, and the rest are public.
 */
export function webManifest(locale: SiteLocale): Record<string, unknown> {
  const copy = translationsFor(locale).pwa
  const prefix = locale === 'en' ? '' : `/${locale}`
  const shortcut = (name: string, description: string, path: string) => ({ name, short_name: name, description, url: `${prefix}${path}` })
  return {
    id: '/',
    name: 'Open Farming',
    short_name: 'Open Farming',
    description: copy.description,
    lang: locale,
    dir: 'ltr',
    start_url: `${prefix}/`,
    scope: '/',
    display: 'standalone',
    background_color: LIGHT_SURFACE,
    theme_color: LIGHT_SURFACE,
    // Chromium's colour-scheme override; browsers without it keep the light pair.
    user_preferences: { color_scheme_dark: { background_color: DARK_SURFACE, theme_color: DARK_SURFACE } },
    icons: [
      { src: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png', purpose: 'any' },
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      shortcut(copy.farmName, copy.farmDescription, '/dashboard'),
      shortcut(copy.reportName, copy.reportDescription, '/field-report'),
      shortcut(copy.herdingName, copy.herdingDescription, '/playground/herding'),
      shortcut(copy.securityName, copy.securityDescription, '/playground/security'),
    ],
  }
}

/** Each language's manifest by file name; `manifest.webmanifest` stays English for links made before. */
export function webManifestDocuments(): Record<string, string> {
  const serialise = (locale: SiteLocale) => `${JSON.stringify(webManifest(locale), null, 2)}\n`
  return {
    'manifest.webmanifest': serialise('en'),
    'manifest-en.webmanifest': serialise('en'),
    'manifest-de.webmanifest': serialise('de'),
    'manifest-nl.webmanifest': serialise('nl'),
  }
}

/** Only authored public pages. Auth, operations and form receipts are never advertised. */
export function publicDiscoveryPaths(): string[] {
  const { locales, defaultLocale } = site.i18n ?? { locales: ['en'], defaultLocale: 'en' }
  const pages = [
    '/', '/features', '/use-cases', '/how-it-works', '/pricing', '/contact', '/field-report', '/trees', '/farms', '/playground/herding', '/playground/herding/compare', '/playground/security', '/playground/agronomy', '/api-docs', '/impressum', '/privacy',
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

  const privatePrefixes = ['/dashboard', '/account', '/my-trees', '/following', '/farms/claim', '/login', '/register', '/forgot-password', '/reset-password', '/password/change', '/booked', '/subscribed', '/subscribe/confirm', '/unsubscribe', '/rescue', '/emergency']
  const disallow = [
    '/api/',
    ...privatePrefixes,
    ...nonDefaultLocales.flatMap(locale => privatePrefixes.map(prefix => `/${locale}${prefix}`)),
  ]

  const openApi = buildOpenApi31Spec(origin)
  const apiEntries = Object.entries(openApi.paths || {}).flatMap(([path, methods]) =>
    Object.entries(methods || {}).map(([method, meta]) => ({
      method: method.toUpperCase(),
      path,
      summary: String((meta as { summary?: string } | null)?.summary ?? ''),
    })),
  )

  const agronomyEndpointCount = apiEntries.filter(ep => ep.path.startsWith('/api/agronomy/')).length

  const llmsTxt = [
    '# Open Farming',
    '',
    '> Autonomous drone scouting, precision agronomy, non-lethal farm security, and TierSchG-compliant autonomous livestock herding for working farms (EN / DE / NL).',
    '',
    '## Core Pages',
    `- [Home](${origin}/): Autonomous farm operations overview`,
    `- [Field Report](${origin}/field-report): Live demonstration field record and flight log`,
    `- [How It Works](${origin}/how-it-works): Docked aerial + OFR-1 ground rover architecture`,
    `- [Pricing](${origin}/pricing): Per-hectare seasonal service and dock pricing`,
    `- [Adopt a Tree](${origin}/trees): Subscribe to rent an orange, olive, lemon, or orchard tree directly from a farm and receive seasonal harvest shipments`,
    `- [Farm Directory](${origin}/farms): Public farm pages with products, opening hours, news and reviews, searchable by place, offer and way of farming`,
    `- [Features](${origin}/features): ${features.length} platform capabilities`,
    `- [Use Cases](${origin}/use-cases): ${useCases.length} guides to a season with the platform, by crop, livestock or kind of business`,
    '',
    '## Interactive Deterministic Simulators',
    `- [Herding Playground](${origin}/playground/herding): ${scenarios.length} deterministic TierSchG sec. 3 herding scenarios with 100-point Stockmanship scoring, MAVLink .plan / GPX / CSV export, and 6-seed Monte Carlo robustness proof`,
    `- [Herding Scenario Comparator](${origin}/playground/herding/compare): Synchronized side-by-side SMIL playback and welfare delta table`,
    `- [Security Playground](${origin}/playground/security): ${SECURITY_SCENARIOS.length} multi-sensor perimeter fusion, GDPR privacy-mask, and GewO sec. 34a standoff scenarios`,
    `- [Precision Agronomy Lab](${origin}/playground/agronomy): Live 18-endpoint interactive simulator (${agronomyEndpointCount} total agronomy API endpoints) for Delta-T spray drift, BienSchV bee protection, VDLUFA soil lab, FAO-56 water balance, THI welfare, and Agri-PV dispatch`,
    '',
    '## Machine-Readable APIs',
    `- [OpenAPI 3.1 Spec](${origin}/api/openapi.json): ${apiEntries.length} documented HTTP operations`,
    `- [Interactive API Explorer](${origin}/api-docs): Searchable tag-grouped HTTP endpoint explorer`,
    `- [Herding Robustness Proof API](${origin}/api/herding/playground/robustness?scenario=rotation): Cached 6-seed Monte Carlo safety summary`,
    `- [Full Index](${origin}/llms-full.txt): Complete scenario and API reference`,
    '',
  ].join('\n')

  const llmsFullTxt = [
    llmsTxt.trimEnd(),
    '',
    `## Herding Scenarios (${scenarios.length})`,
    ...scenarios.map(s => `- [${s.name}](${origin}/playground/herding/${s.slug}): ${s.brief}`),
    '',
    `## Security Scenarios (${SECURITY_SCENARIOS.length})`,
    ...SECURITY_SCENARIOS.map(s => `- [${s.name}](${origin}/playground/security/${s.slug}): ${s.brief}`),
    '',
    `## HTTP API Operations (${apiEntries.length})`,
    ...apiEntries.map(ep => `- \`${ep.method} ${ep.path}\`: ${ep.summary}`),
    '',
  ].join('\n')

  return {
    // No <lastmod>: the files are generated on the server, from a release with
    // no git history, so the only date to hand is today's, and a sitemap that
    // dates every page to its build tells a crawler nothing true.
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
    'llms.txt': llmsTxt,
    'llms-full.txt': llmsFullTxt,
    ...webManifestDocuments(),
  }
}

export async function writeSiteDiscovery(publicDirectory = join(process.cwd(), 'public')): Promise<void> {
  await mkdir(publicDirectory, { recursive: true })
  for (const [file, content] of Object.entries(siteDiscoveryDocuments()))
    await writeFile(join(publicDirectory, file), content)
}
