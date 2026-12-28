/**
 * What a farm's public page is made of, and how each part is read from a form.
 *
 * Nothing here touches the database, so the rules can be tested on their own.
 */

export const FARM_PRACTICES = ['organic', 'demeter', 'regenerative', 'pasture', 'integrated', 'agroforestry', 'heritage', 'biodiversity', 'renewable'] as const
export type FarmPractice = typeof FARM_PRACTICES[number]

export const FARM_OFFERS = ['farm_shop', 'vending', 'box', 'delivery', 'pick_your_own', 'visits', 'events', 'stays', 'restaurant', 'school', 'jobs', 'wholesale'] as const
export type FarmOffer = typeof FARM_OFFERS[number]

/** What it is like to come by. */
export const FARM_AMENITIES = ['parking', 'bus', 'bike', 'wheelchair', 'toilets', 'playground', 'dogs', 'self_service', 'card', 'cash'] as const
export type FarmAmenity = typeof FARM_AMENITIES[number]

export const PRODUCT_CATEGORIES = ['vegetables', 'fruit', 'eggs', 'dairy', 'meat', 'grain', 'honey', 'drinks', 'preserves', 'plants', 'wool', 'other'] as const
export type ProductCategory = typeof PRODUCT_CATEGORIES[number]

export const AVAILABILITIES = ['available', 'soon', 'out'] as const
export type Availability = typeof AVAILABILITIES[number]

export const POST_KINDS = ['news', 'harvest', 'offer', 'event'] as const
export type PostKind = typeof POST_KINDS[number]

export const CLAIM_ROLES = ['owner', 'family', 'manager'] as const
export type ClaimRole = typeof CLAIM_ROLES[number]

export const REPORT_REASONS = ['wrong', 'closed', 'impersonation', 'offensive', 'spam', 'privacy', 'removal'] as const
export type ReportReason = typeof REPORT_REASONS[number]

export const REPORT_SUBJECTS = ['profile', 'photo', 'post', 'review', 'product'] as const
export type ReportSubject = typeof REPORT_SUBJECTS[number]

export const PRACTICE_ICONS: Record<FarmPractice, string> = {
  organic: 'i-hugeicons-leaf-01',
  demeter: 'i-hugeicons-plant-04',
  regenerative: 'i-hugeicons-recycle-03',
  pasture: 'i-hugeicons-route-01',
  integrated: 'i-hugeicons-chart-line-data-01',
  agroforestry: 'i-hugeicons-tree-01',
  heritage: 'i-hugeicons-wheat',
  biodiversity: 'i-hugeicons-flower',
  renewable: 'i-hugeicons-sun-03',
}

export const OFFER_ICONS: Record<FarmOffer, string> = {
  farm_shop: 'i-hugeicons-store-01',
  vending: 'i-hugeicons-refrigerator',
  box: 'i-hugeicons-package',
  delivery: 'i-hugeicons-delivery-truck-01',
  pick_your_own: 'i-hugeicons-apple',
  visits: 'i-hugeicons-user-group',
  events: 'i-hugeicons-calendar-03',
  stays: 'i-hugeicons-home-01',
  restaurant: 'i-hugeicons-restaurant-01',
  school: 'i-hugeicons-book-open-01',
  jobs: 'i-hugeicons-briefcase-01',
  wholesale: 'i-hugeicons-building-03',
}

export const AMENITY_ICONS: Record<FarmAmenity, string> = {
  parking: 'i-hugeicons-parking-area-circle',
  bus: 'i-hugeicons-bus-01',
  bike: 'i-hugeicons-bicycle-01',
  wheelchair: 'i-hugeicons-wheelchair',
  toilets: 'i-hugeicons-toilet-01',
  playground: 'i-hugeicons-baby-01',
  dogs: 'i-hugeicons-bone-01',
  self_service: 'i-hugeicons-shopping-basket-01',
  card: 'i-hugeicons-credit-card',
  cash: 'i-hugeicons-coins-euro',
}

export const CATEGORY_ICONS: Record<ProductCategory, string> = {
  vegetables: 'i-hugeicons-carrot',
  fruit: 'i-hugeicons-apple',
  eggs: 'i-hugeicons-egg',
  dairy: 'i-hugeicons-milk-bottle',
  meat: 'i-hugeicons-steak',
  grain: 'i-hugeicons-bread-01',
  honey: 'i-hugeicons-honey-01',
  drinks: 'i-hugeicons-soft-drink-01',
  preserves: 'i-hugeicons-jar',
  plants: 'i-hugeicons-plant-02',
  wool: 'i-hugeicons-clothes',
  other: 'i-hugeicons-shopping-basket-01',
}

/** Monday to Sunday, each a list of `[from, until]` times. An empty day is closed. */
export type OpeningHours = [string, string][][]

export interface FarmProfileInput {
  name: string
  tagline: string
  about: string
  founded_year: number | null
  hectares: number | null
  region: string
  town: string
  postal_code: string
  street: string
  email: string
  phone: string
  website: string
  instagram: string
  facebook: string
  youtube: string
  practices: string
  offers: string
  products: string
  amenities: string
  opening_hours: string
  hours_note: string
}

/** The parts of the page a form can send, each saved on its own so no form empties what it does not show. */
export const PROFILE_SECTIONS = {
  basics: ['name', 'tagline', 'about', 'founded_year', 'hectares'],
  contact: ['region', 'town', 'postal_code', 'street', 'email', 'phone', 'website', 'instagram', 'facebook', 'youtube'],
  offer: ['practices', 'offers', 'products', 'amenities'],
  hours: ['opening_hours', 'hours_note'],
} as const satisfies Record<string, readonly (keyof FarmProfileInput)[]>
export type ProfileSection = keyof typeof PROFILE_SECTIONS

export function isProfileSection(value: unknown): value is ProfileSection {
  return typeof value === 'string' && Object.hasOwn(PROFILE_SECTIONS, value)
}

/**
 * Text somebody typed for others to read. The pages are translated after they
 * are rendered, so a `{t:...}` in it would be filled in; it is taken apart.
 */
function typed(raw: unknown): string {
  // eslint-disable-next-line no-control-regex
  return String(raw ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/\{t:/gi, '{ t:')
}

export function cleanLine(raw: unknown, max: number): string {
  return typed(raw).replace(/\s+/g, ' ').trim().slice(0, max).trim()
}

export function cleanText(raw: unknown, max: number): string {
  return typed(raw).replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, max).trim()
}

/** A web address to link to, with `https://` filled in; '' when left empty, null when it is none. */
export function readWebsite(raw: unknown): string | null {
  const text = cleanLine(raw, 400)
  if (!text)
    return ''
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text}`)
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || !/^[^.\s]+(?:\.[^.\s]+)+$/.test(url.hostname))
      return null
    const clean = url.href.replace(/\/$/, '')
    return clean.length <= 300 ? clean : null
  }
  catch {
    return null
  }
}

const NETWORKS = {
  instagram: { hosts: ['instagram.com'], page: (name: string) => `https://www.instagram.com/${name}` },
  facebook: { hosts: ['facebook.com', 'fb.com'], page: (name: string) => `https://www.facebook.com/${name}` },
  youtube: { hosts: ['youtube.com', 'youtu.be'], page: (name: string) => `https://www.youtube.com/@${name}` },
} as const

/** A page on a social network, given as its address or as `@name`. A link to anywhere else is refused. */
export function readSocial(network: keyof typeof NETWORKS, raw: unknown): string | null {
  const text = cleanLine(raw, 300)
  if (!text)
    return ''
  const { hosts, page } = NETWORKS[network]
  if (/^@?[\w.-]{2,60}$/.test(text) && !hosts.some(host => text.toLowerCase().endsWith(host)))
    return page(text.replace(/^@/, ''))
  const url = readWebsite(text)
  if (!url)
    return null
  const { hostname, pathname, protocol } = new URL(url)
  return protocol === 'https:' && pathname.length > 1 && hosts.some(host => hostname === host || hostname.endsWith(`.${host}`)) ? url : null
}

export function readEmail(raw: unknown): string | null {
  const text = cleanLine(raw, 260).toLowerCase()
  if (!text)
    return ''
  return text.length <= 254 && /^[^\s@<>"',;:()[\]\\]+@[a-z\d\u00A1-\uFFFF.-]+\.[a-z\d\u00A1-\uFFFF-]{2,}$/.test(text) ? text : null
}

export function readPhone(raw: unknown): string | null {
  const text = cleanLine(raw, 60)
  if (!text)
    return ''
  return text.length <= 40 && /^\+?[\d\s()/.-]+$/.test(text) && text.replace(/\D/g, '').length >= 5 ? text : null
}

/** The ids of `known` in a form value: ticked boxes arrive as a list, one box as text. */
export function readChoices(raw: unknown, known: readonly string[]): string {
  const sent = (Array.isArray(raw) ? raw : String(raw ?? '').split(',')).map(value => String(value).trim())
  return known.filter(id => sent.includes(id)).join(',')
}

export function choices<T extends string>(stored: unknown, known: readonly T[]): T[] {
  const ids = String(stored ?? '').split(',')
  return known.filter(id => ids.includes(id))
}

/** Products in the farm's own words: trimmed, each once, at most 30. */
export function readProducts(raw: unknown): string {
  const seen = new Set<string>()
  const list: string[] = []
  for (const part of typed(raw).split(/[,;\n]/)) {
    const product = part.replace(/\s+/g, ' ').trim().slice(0, 40).trim()
    if (!product || seen.has(product.toLowerCase()) || list.length >= 30 || [...list, product].join(', ').length > 600)
      continue
    seen.add(product.toLowerCase())
    list.push(product)
  }
  return list.join(', ')
}

export function products(stored: unknown): string[] {
  return String(stored ?? '').split(',').map(part => part.trim()).filter(Boolean)
}

const minutes = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3))

/**
 * One day's hours as people write them: `9-12, 14:00-18:30`. Null when a part
 * is no span of time, or two of them overlap.
 */
export function readDayHours(raw: unknown): [string, string][] | null {
  const text = cleanLine(raw, 120)
  if (!text)
    return []
  const spans: [string, string][] = []
  for (const part of text.split(/[,;]|\s(?:und|and|en)\s/).map(value => value.trim()).filter(Boolean)) {
    const match = /^(\d{1,2})(?:[:.](\d{2}))?\s*(?:-|\u2013|bis|to|tot)\s*(\d{1,2})(?:[:.](\d{2}))?(?:\s*(?:h|uhr|uur))?$/i.exec(part)
    if (!match)
      return null
    const from = `${match[1]!.padStart(2, '0')}:${match[2] ?? '00'}`
    const until = `${match[3]!.padStart(2, '0')}:${match[4] ?? '00'}`
    if (minutes(from) >= 24 * 60 || minutes(until) > 24 * 60 || Number(match[2] ?? 0) > 59 || Number(match[4] ?? 0) > 59 || minutes(until) <= minutes(from))
      return null
    spans.push([from, until])
  }
  spans.sort((a, b) => minutes(a[0]) - minutes(b[0]))
  if (spans.length > 3 || spans.some((span, i) => i > 0 && minutes(span[0]) < minutes(spans[i - 1]![1])))
    return null
  return spans
}

export function openingHours(stored: unknown): OpeningHours | null {
  try {
    const days = JSON.parse(String(stored || 'null')) as unknown
    if (!Array.isArray(days) || days.length !== 7)
      return null
    const hours = days.map(day => Array.isArray(day)
      ? day.filter((span): span is [string, string] => Array.isArray(span) && span.length === 2 && span.every(time => /^\d{2}:\d{2}$/.test(String(time))))
      : [])
    return hours.some(day => day.length > 0) ? hours : null
  }
  catch {
    return null
  }
}

export function dayHoursText(day: readonly (readonly [string, string])[]): string {
  return day.map(([from, until]) => `${from}-${until}`).join(', ')
}

export type ProfileRefusal = 'name' | 'year' | 'hectares' | 'email' | 'phone' | 'website' | 'social' | 'hours'

/** One section of the page from its form. Only that section's columns come back. */
export function readProfileSection(section: ProfileSection, get: (key: string) => unknown): { ok: true, values: Partial<FarmProfileInput> } | { ok: false, reason: ProfileRefusal } {
  const refuse = (reason: ProfileRefusal) => ({ ok: false as const, reason })

  if (section === 'basics') {
    const name = cleanLine(get('name'), 160)
    if (name.length < 2)
      return refuse('name')
    const yearText = cleanLine(get('founded_year'), 10)
    const year = yearText ? Number(yearText) : null
    if (year !== null && (!Number.isInteger(year) || year < 1000 || year > new Date().getUTCFullYear()))
      return refuse('year')
    const areaText = cleanLine(get('hectares'), 20).replace(',', '.')
    const hectares = areaText ? Number(areaText) : null
    if (hectares !== null && (!Number.isFinite(hectares) || hectares <= 0 || hectares > 100_000))
      return refuse('hectares')
    return { ok: true, values: { name, tagline: cleanLine(get('tagline'), 160), about: cleanText(get('about'), 6000), founded_year: year, hectares: hectares === null ? null : Math.round(hectares * 10) / 10 } }
  }

  if (section === 'contact') {
    const email = readEmail(get('email'))
    if (email === null)
      return refuse('email')
    const phone = readPhone(get('phone'))
    if (phone === null)
      return refuse('phone')
    const website = readWebsite(get('website'))
    if (website === null)
      return refuse('website')
    const [instagram, facebook, youtube] = (['instagram', 'facebook', 'youtube'] as const).map(network => readSocial(network, get(network)))
    if (instagram == null || facebook == null || youtube == null)
      return refuse('social')
    return {
      ok: true,
      values: {
        region: cleanLine(get('region'), 120),
        town: cleanLine(get('town'), 120),
        postal_code: cleanLine(get('postal_code'), 16),
        street: cleanLine(get('street'), 160),
        email,
        phone,
        website,
        instagram,
        facebook,
        youtube,
      },
    }
  }

  if (section === 'offer') {
    // A form ticks one box per choice, `practice_organic`; an app sends a list.
    const ticked = (list: string, box: string, known: readonly string[]) =>
      get(list) === undefined || get(list) === null ? known.filter(id => Boolean(get(`${box}_${id}`))).join(',') : readChoices(get(list), known)
    return {
      ok: true,
      values: {
        practices: ticked('practices', 'practice', FARM_PRACTICES),
        offers: ticked('offers', 'offer', FARM_OFFERS),
        products: readProducts(get('products')),
        amenities: ticked('amenities', 'amenity', FARM_AMENITIES),
      },
    }
  }

  const days: OpeningHours = []
  for (let day = 0; day < 7; day++) {
    const hours = readDayHours(get(`day_${day}`))
    if (hours === null)
      return refuse('hours')
    days.push(hours)
  }
  return { ok: true, values: { opening_hours: days.some(day => day.length > 0) ? JSON.stringify(days) : '', hours_note: cleanLine(get('hours_note'), 300) } }
}

/** What makes a page worth visiting, in the order worth doing it. */
export const PROFILE_STEPS = ['tagline', 'about', 'cover', 'logo', 'place', 'map', 'contact', 'products', 'offers', 'hours', 'gallery', 'post'] as const
export type ProfileStep = typeof PROFILE_STEPS[number]

export interface CompletenessFacts {
  tagline: string
  about: string
  town: string
  region: string
  email: string
  phone: string
  website: string
  products: readonly unknown[]
  practices: readonly unknown[]
  offers: readonly unknown[]
  hours: OpeningHours | null
  hoursNote: string
  /** Null while the farm is not on the map. */
  location: unknown
  catalog: readonly unknown[]
  cover: unknown
  logo: unknown
  gallery: readonly unknown[]
  posts: number
}

/** How much of a page is filled in, and what is still open. */
export function completeness(facts: CompletenessFacts): { percent: number, open: ProfileStep[] } {
  const done: Record<ProfileStep, boolean> = {
    tagline: Boolean(facts.tagline),
    about: facts.about.length >= 80,
    cover: Boolean(facts.cover),
    logo: Boolean(facts.logo),
    place: Boolean(facts.town && facts.region),
    contact: Boolean(facts.email || facts.phone || facts.website),
    map: Boolean(facts.location),
    products: facts.catalog.length > 0,
    offers: facts.offers.length > 0 || facts.practices.length > 0,
    hours: Boolean(facts.hours || facts.hoursNote),
    gallery: facts.gallery.length >= 3,
    post: facts.posts > 0,
  }
  const open = PROFILE_STEPS.filter(step => !done[step])
  return { percent: Math.round((PROFILE_STEPS.length - open.length) / PROFILE_STEPS.length * 100), open }
}

/** A price as people type it, `3,50` or `3.50 €`, in cents; null when left empty, undefined when it is none. */
export function readPrice(raw: unknown): number | null | undefined {
  const text = cleanLine(raw, 20).replace(/\s|€|eur/gi, '')
  if (!text)
    return null
  const match = /^(\d{1,6})(?:[.,](\d{1,2}))?$/.exec(text)
  const cents = match ? Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')) : 0
  return cents >= 1 && cents <= 10_000_000 ? cents : undefined
}

/** Months from 1 to 12, each once and in order. Every month is the same as none: all year. */
export function months(stored: unknown): number[] {
  const list = [...new Set(String(stored ?? '').split(',').map(Number).filter(month => Number.isInteger(month) && month >= 1 && month <= 12))].sort((a, b) => a - b)
  return list.length === 12 ? [] : list
}

export interface ProductInput {
  name: string
  category: ProductCategory
  description: string
  price_cents: number | null
  unit: string
  season: string
  availability: Availability
}

/** A product from its form, or what is wrong with it. Months arrive as one box each, `month_4`, or as a list. */
export function readProduct(get: (key: string) => unknown): { ok: true, values: ProductInput } | { ok: false, reason: 'product_name' | 'price' } {
  const name = cleanLine(get('name'), 80)
  if (name.length < 2)
    return { ok: false, reason: 'product_name' }
  const price = readPrice(get('price'))
  if (price === undefined)
    return { ok: false, reason: 'price' }
  const listed = get('season')
  const season = listed === undefined || listed === null
    ? Array.from({ length: 12 }, (_, i) => i + 1).filter(month => Boolean(get(`month_${month}`)))
    : listed
  return {
    ok: true,
    values: {
      name,
      category: PRODUCT_CATEGORIES.find(id => id === get('category')) ?? 'other',
      description: cleanText(get('description'), 600),
      price_cents: price,
      unit: cleanLine(get('unit'), 40),
      season: months(season).join(','),
      availability: AVAILABILITIES.find(id => id === get('availability')) ?? 'available',
    },
  }
}

export interface Position { latitude: number, longitude: number }

/** A place on the map, to about a metre. Null when it is none; the corner where both are 0 is an empty form, not a farm. */
export function readPosition(latitude: unknown, longitude: unknown): Position | null {
  const [lat, lng] = [latitude, longitude].map(value => value === '' || value === null || value === undefined ? Number.NaN : Number(String(value).replace(',', '.')))
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat!) > 85 || Math.abs(lng!) > 180 || (lat === 0 && lng === 0))
    return null
  return { latitude: Math.round(lat! * 1e5) / 1e5, longitude: Math.round(lng! * 1e5) / 1e5 }
}

export function slugBase(name: string): string {
  const base = name.toLowerCase()
    .replace(/\u00E4/g, 'ae').replace(/\u00F6/g, 'oe').replace(/\u00FC/g, 'ue').replace(/\u00DF/g, 'ss')
    .normalize('NFKD').replace(/[\u0300-\u036F]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70).replace(/-+$/, '')
  return base.length >= 2 ? base : 'farm'
}

/** How a person signs a review: first name and the initial of the last. */
export function publicPersonName(name: unknown): string {
  const parts = cleanLine(name, 120).split(' ').filter(Boolean)
  // An address typed as a name must not end up on a public page.
  if (parts.length === 0 || parts[0]!.includes('@'))
    return ''
  return parts.length === 1 ? parts[0]!.slice(0, 40) : `${parts[0]!.slice(0, 40)} ${[...parts.at(-1)!][0]}.`
}
