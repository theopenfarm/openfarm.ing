import { normalizeLotCode } from './lot-traceability'
import { createHash } from 'node:crypto'

/**
 * Farm-Shop (Hofladen / CSA) LMIV (EU Reg. 1169/2011) 14-Allergen Labeling
 * & 1-Click Lot Recall Manifest Generator.
 */

export const EU_14_ALLERGENS = [
  'gluten',
  'crustaceans',
  'eggs',
  'fish',
  'peanuts',
  'soybeans',
  'milk',
  'tree_nuts',
  'celery',
  'mustard',
  'sesame',
  'sulphites',
  'lupin',
  'molluscs',
] as const

export type EuAllergen = (typeof EU_14_ALLERGENS)[number]

export interface HofladenProductLabelInput {
  productName: string
  producerName: string
  lotCode: string
  packedAtIso: string
  shelfLifeDays: number
  /** The shop's time zone, which decides the packing day; Germany when not given. */
  timeZone?: string
  storageTempNote?: string
  ingredients: string[]
  allergens: EuAllergen[]
  allergenReviewConfirmed?: boolean
  netWeightGrams: number
}

export interface HofladenProductLabel {
  productName: string
  producerName: string
  lotCode: string
  bestBeforeMhdIso: string
  netWeightGrams: number
  storageTempNote: string
  ingredientsFormatted: string
  highlightedAllergens: EuAllergen[]
  lmivCompliant: boolean
  allergenReviewComplete: boolean
  labelSha256: string
}

export interface LotRecallManifest {
  recallId: string
  lotCode: string
  reason: string
  affectedCustomersCount: number
  totalUnitsAffected: number
  orderCount: number
  uncontactableCount: number
  customerNotices: Array<{ customerName: string, contactMasked: string, units: number, orderUnits: number[] }>
  manifestSha256: string
  issuedAt: string
}

export function buildHofladenLmivLabel(input: HofladenProductLabelInput): HofladenProductLabel {
  const parsedPackedMs = Date.parse(input.packedAtIso)
  const packedValid = Number.isFinite(parsedPackedMs)
  const packedMs = packedValid ? parsedPackedMs : Date.now()
  const safeShelfDays = typeof input.shelfLifeDays === 'number' && Number.isFinite(input.shelfLifeDays)
    ? Math.max(1, Math.min(3650, Math.floor(input.shelfLifeDays)))
    : 7
  // The best-before date counts from the day the shop packed it, in its own time zone: a pack
  // at 00:30 in Germany is that day's, not the UTC day before.
  const [packedYear, packedMonth, packedDay] = new Intl.DateTimeFormat('en-CA', { timeZone: input.timeZone ?? 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(packedMs)).split('-').map(Number) as [number, number, number]
  const mhdIso = new Date(Date.UTC(packedYear, packedMonth - 1, packedDay + safeShelfDays)).toISOString().slice(0, 10)
  const rawAllergens = Array.isArray(input.allergens) ? input.allergens : []
  const allergenSet = new Set(rawAllergens.filter((a): a is EuAllergen => typeof a === 'string' && (EU_14_ALLERGENS as readonly string[]).includes(a)))
  const safeIngredients = Array.isArray(input.ingredients)
    ? input.ingredients.filter((ing): ing is string => typeof ing === 'string' && ing.trim().length > 0)
    : []

  const aliases: Partial<Record<EuAllergen, RegExp>> = {
    // Plant butters, creams and drinks (peanut butter, cocoa butter, coconut milk) are not dairy.
    milk: /\b(whey|cheese|yogh?urt|casein|(?<!(?:peanut|nut|shea|cocoa|cacao|apple|almond|cashew|hazelnut|coconut|soy|soya|oat|rice)\s)(?:buttermilk|milk|butter|cream))\b/i,
    gluten: /\b(gluten|spelt|barley|wheat|rye|oats?)\b/i,
    eggs: /\beggs?\b/i,
    peanuts: /\bpeanuts?\b/i,
    soybeans: /\b(soy|soya|soybeans?)\b/i,
    tree_nuts: /\b(tree nuts?|almonds?|hazelnuts?|walnuts?|cashews?|pistachios?)\b/i,
  }
  const found = new Set<EuAllergen>()
  const ingredientsFormatted = safeIngredients.map((ingredient) => {
    // An allergen with its own word list is matched by that list alone, so its exceptions hold.
    const hits = EU_14_ALLERGENS.filter(a => aliases[a] ? aliases[a]!.test(ingredient) : ingredient.toLowerCase().includes(a))
    hits.forEach(a => found.add(a))
    return hits.length ? ingredient.toUpperCase() : ingredient
  }).join(', ')
  const allergenReviewComplete = input.allergenReviewConfirmed === true && Array.isArray(input.allergens)
    && rawAllergens.every(a => allergenSet.has(a)) && safeIngredients.length === input.ingredients?.length
    && [...found].every(a => allergenSet.has(a)) && [...allergenSet].every(a => found.has(a))

  const safeWeight = typeof input.netWeightGrams === 'number' && Number.isFinite(input.netWeightGrams) && input.netWeightGrams > 0
    ? Math.round(input.netWeightGrams)
    : 0
  const shelfValid = typeof input.shelfLifeDays === 'number' && Number.isFinite(input.shelfLifeDays) && input.shelfLifeDays >= 1
  const cleanProduct = String(input.productName ?? '').trim().slice(0, 120)
  const cleanProducer = String(input.producerName ?? '').trim().slice(0, 120)
  const cleanLot = normalizeLotCode(input.lotCode)

  const body = {
    productName: cleanProduct,
    producerName: cleanProducer,
    lotCode: cleanLot,
    bestBeforeMhdIso: mhdIso,
    netWeightGrams: Math.max(1, safeWeight),
    storageTempNote: String(input.storageTempNote ?? 'Store cool and dry (<= 4 C raw milk, <= 7 C dairy/fresh goods)').trim(),
    ingredientsFormatted,
    highlightedAllergens: [...allergenSet],
    allergenReviewComplete,
    lmivCompliant: allergenReviewComplete && cleanProduct.length > 0 && cleanProducer.length > 0 && cleanLot.length > 0 && packedValid && safeIngredients.length > 0 && safeWeight > 0 && shelfValid,
  }

  return { ...body, labelSha256: createHash('sha256').update(JSON.stringify(body)).digest('hex') }
}

function maskContact(contact: string): string {
  const clean = String(contact ?? '').trim()
  const at = clean.indexOf('@')
  if (at > 0)
    return `${clean[0]}***${clean.slice(at)}`
  return clean.length >= 6 ? `${clean.slice(0, 3)}****${clean.slice(-2)}` : '***'
}

export function buildLotRecallManifest(input: {
  lotCode: string
  reason: string
  orders: Array<{ customerId?: string, customerName: string, contact: string, units: number }>
}): LotRecallManifest {
  const issuedAt = new Date().toISOString()
  const lotCode = normalizeLotCode(input.lotCode)
  if (!lotCode || !Array.isArray(input.orders))
    throw new RangeError('Supply a valid lot code and all orders.')
  const notices = new Map<string, LotRecallManifest['customerNotices'][number]>()
  let totalUnitsAffected = 0
  for (const [index, order] of input.orders.entries()) {
    if (!order || !Number.isSafeInteger(order.units) || order.units < 1 || !Number.isSafeInteger(totalUnitsAffected + order.units))
      throw new RangeError(`Invalid unit count on order ${index + 1}.`)
    const contact = String(order.contact ?? '').trim().toLowerCase()
    const id = String(order.customerId ?? '').trim()
    const key = id ? `id:${id}` : contact ? `contact:${contact}` : `order:${index}`
    const notice = notices.get(key) ?? {
      customerName: String(order.customerName ?? '').trim(),
      contactMasked: '***',
      units: 0,
      orderUnits: [] as number[],
    }
    if (contact)
      notice.contactMasked = maskContact(contact)
    notice.units += order.units
    notice.orderUnits.push(order.units)
    notices.set(key, notice)
    totalUnitsAffected += order.units
  }
  const customerNotices = [...notices.values()]
  const recallId = `RCL-${issuedAt.slice(0, 10).replace(/-/g, '')}-${createHash('sha256').update(`${lotCode}:${issuedAt}`).digest('hex').slice(0, 6).toUpperCase()}`

  const body = {
    recallId,
    lotCode,
    reason: input.reason.trim().slice(0, 240),
    affectedCustomersCount: customerNotices.length,
    totalUnitsAffected,
    orderCount: input.orders.length,
    uncontactableCount: customerNotices.filter(n => n.contactMasked === '***').length,
    customerNotices,
    issuedAt,
  }
  return { ...body, manifestSha256: createHash('sha256').update(JSON.stringify(body)).digest('hex') }
}
