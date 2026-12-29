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
  checkoutPaused?: boolean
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
        'availability': tree.checkoutPaused ? 'https://schema.org/OutOfStock' : tree.remainingSpots > 0 ? 'https://schema.org/InStock' : 'https://schema.org/SoldOut',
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

export interface FarmSchemaInput {
  slug: string
  name: string
  tagline: string
  about: string
  foundedYear: number | null
  region: string
  town: string
  postalCode: string
  street: string
  phone: string
  website: string
  instagram: string
  facebook: string
  youtube: string
  hours: readonly (readonly (readonly [string, string])[])[] | null
  cover: { id: number } | null
  logo: { id: number } | null
  rating: number | null
  reviewCount: number
  location?: { latitude: number, longitude: number, precision: string } | null
  catalog?: readonly { name: string, description: string, priceCents: number | null, availability: string, hidden: boolean, photo: { id: number } | null, rating: number | null, reviewCount: number }[]
  specialDays?: readonly { from: string, until: string, hours: readonly (readonly [string, string])[] }[]
}

const WEEK = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const

/** Schema.org LocalBusiness and BreadcrumbList nodes for a farm's public page. Only what the page says itself. */
export function farmStructuredDataNodes(farm: FarmSchemaInput): Record<string, unknown>[] {
  const pageUrl = `${SITE}/{t:og.localePrefix}farms/${encodeURIComponent(farm.slug)}`
  const photo = (ref: { id: number }) => `${SITE}/api/farm-profiles/${farm.slug}/photos/${ref.id}`
  const links = [farm.website, farm.instagram, farm.facebook, farm.youtube].filter(Boolean)
  const address = Object.fromEntries(Object.entries({
    streetAddress: farm.street,
    postalCode: farm.postalCode,
    addressLocality: farm.town,
    addressRegion: farm.region,
  }).filter(([, value]) => value))
  return [
    {
      '@context': 'https://schema.org',
      '@type': 'LocalBusiness',
      '@id': `${SITE}/farms/${farm.slug}`,
      'name': farm.name,
      'url': pageUrl,
      ...(farm.tagline || farm.about ? { description: farm.tagline || farm.about.slice(0, 300) } : {}),
      ...(farm.foundedYear ? { foundingDate: String(farm.foundedYear) } : {}),
      ...(farm.phone ? { telephone: farm.phone } : {}),
      ...(links.length > 0 ? { sameAs: links } : {}),
      ...(farm.cover ? { image: photo(farm.cover) } : {}),
      ...(farm.logo ? { logo: photo(farm.logo) } : {}),
      ...(Object.keys(address).length > 0 ? { address: { '@type': 'PostalAddress', ...address } } : {}),
      // Only when the farm shows everybody the spot: the middle of an area is not where it is.
      ...(farm.location?.precision === 'exact' ? { geo: { '@type': 'GeoCoordinates', 'latitude': farm.location.latitude, 'longitude': farm.location.longitude } } : {}),
      ...((farm.catalog ?? []).length > 0
        ? {
            makesOffer: farm.catalog!.filter(product => !product.hidden).map(product => ({
              '@type': 'Offer',
              ...(product.priceCents === null ? {} : { price: (product.priceCents / 100).toFixed(2), priceCurrency: 'EUR' }),
              'availability': `https://schema.org/${product.availability === 'available' ? 'InStock' : product.availability === 'soon' ? 'PreOrder' : 'OutOfStock'}`,
              'itemOffered': {
                '@type': 'Product',
                'name': product.name,
                ...(product.description ? { description: product.description } : {}),
                ...(product.photo ? { image: photo(product.photo) } : {}),
                ...(product.rating !== null ? { aggregateRating: { '@type': 'AggregateRating', 'ratingValue': product.rating, 'reviewCount': product.reviewCount, 'bestRating': 5, 'worstRating': 1 } } : {}),
              },
            })),
          }
        : {}),
      ...(farm.hours
        ? {
            openingHoursSpecification: farm.hours.flatMap((day, index) => day.map(([opens, closes]) => ({
              '@type': 'OpeningHoursSpecification',
              'dayOfWeek': `https://schema.org/${WEEK[index]}`,
              opens,
              closes,
            }))),
          }
        : {}),
      ...((farm.specialDays ?? []).length > 0
        ? {
            // Opening and closing at midnight is how a closed day is written.
            specialOpeningHoursSpecification: farm.specialDays!.flatMap(day => (day.hours.length > 0 ? day.hours : [['00:00', '00:00'] as const]).map(([opens, closes]) => ({
              '@type': 'OpeningHoursSpecification',
              'validFrom': day.from,
              'validThrough': day.until,
              opens,
              closes,
            }))),
          }
        : {}),
      ...(farm.rating !== null && farm.reviewCount > 0
        ? { aggregateRating: { '@type': 'AggregateRating', 'ratingValue': farm.rating, 'reviewCount': farm.reviewCount, 'bestRating': 5, 'worstRating': 1 } }
        : {}),
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      'itemListElement': [
        { '@type': 'ListItem', 'position': 1, 'name': 'Open Farming', 'item': `${SITE}/{t:og.localePrefix}` },
        { '@type': 'ListItem', 'position': 2, 'name': '{t:nav.farms}', 'item': `${SITE}/{t:og.localePrefix}farms` },
        { '@type': 'ListItem', 'position': 3, 'name': farm.name, 'item': pageUrl },
      ],
    },
  ]
}
