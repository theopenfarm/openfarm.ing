/**
 * schema.org JSON-LD for the capability detail pages.
 *
 * Names and summaries arrive as `{t:...}` placeholders that are filled in per
 * language after rendering, so the JSON is built around them. That is only
 * safe while the translated text needs no JSON escaping; the structured-data
 * test holds every translation that can land here to that.
 */

const SITE = 'https://openfarm.ing'

export interface CapabilitySchemaInput {
  slug: string
  name: string
  summary: string
}

/** Escape a JSON string so it can sit inside a `<script>` element. */
function scriptSafe(json: string): string {
  return json.replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
}

/** A Service for the capability itself, plus its breadcrumb trail. */
export function capabilityStructuredData(feature: CapabilitySchemaInput, categoryLabel: string): string {
  const pageUrl = `${SITE}/{t:og.localePrefix}features/${feature.slug}`
  return scriptSafe(JSON.stringify([
    {
      '@context': 'https://schema.org',
      '@type': 'Service',
      'name': feature.name,
      'description': feature.summary,
      'serviceType': categoryLabel,
      'url': pageUrl,
      'provider': { '@type': 'Organization', 'name': 'Open Farming', 'url': SITE },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      'itemListElement': [
        { '@type': 'ListItem', 'position': 1, 'name': 'Open Farming', 'item': `${SITE}/{t:og.localePrefix}` },
        { '@type': 'ListItem', 'position': 2, 'name': '{t:nav.capabilities}', 'item': `${SITE}/{t:og.localePrefix}features` },
        { '@type': 'ListItem', 'position': 3, 'name': feature.name, 'item': pageUrl },
      ],
    },
  ]))
}

export interface TreeOfferingSchemaInput {
  slug: string
  name: string
  species: string
  farmName: string
  boxContents: string
  annualPriceCents: number
  currency: string
  remainingSpots: number
}

/** Schema.org Product + Offer and BreadcrumbList nodes for an adoptable tree profile. */
export function treeOfferingStructuredDataNodes(tree: TreeOfferingSchemaInput): Record<string, unknown>[] {
  const pageUrl = `${SITE}/{t:og.localePrefix}trees/${encodeURIComponent(tree.slug)}`
  return [
    {
      '@context': 'https://schema.org',
      '@type': 'Product',
      'name': tree.name,
      'description': tree.boxContents || `${tree.name} at ${tree.farmName}`,
      'sku': `tree-${tree.slug}`,
      'category': `Orchard tree adoption (${tree.species})`,
      'brand': { '@type': 'Organization', 'name': tree.farmName },
      'url': pageUrl,
      'offers': {
        '@type': 'Offer',
        'price': (Math.max(0, tree.annualPriceCents) / 100).toFixed(2),
        'priceCurrency': tree.currency.toUpperCase(),
        'availability': tree.remainingSpots > 0 ? 'https://schema.org/InStock' : 'https://schema.org/SoldOut',
        'url': pageUrl,
      },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      'itemListElement': [
        { '@type': 'ListItem', 'position': 1, 'name': 'Open Farming', 'item': `${SITE}/{t:og.localePrefix}` },
        { '@type': 'ListItem', 'position': 2, 'name': '{t:nav.trees}', 'item': `${SITE}/{t:og.localePrefix}trees` },
        { '@type': 'ListItem', 'position': 3, 'name': tree.name, 'item': pageUrl },
      ],
    },
  ]
}

/** Schema.org Product + Offer and BreadcrumbList JSON-LD for an adoptable tree profile. */
export function treeOfferingStructuredData(tree: TreeOfferingSchemaInput): string {
  return scriptSafe(JSON.stringify(treeOfferingStructuredDataNodes(tree)))
}
