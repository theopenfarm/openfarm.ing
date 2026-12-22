import { createHash } from 'node:crypto'
import { EU_14_ALLERGENS, type EuAllergen, readIngredient } from './allergen-words'
import { normalizeLotCode } from './lot-traceability'

/**
 * Farm-Shop (Hofladen / CSA) LMIV (EU Reg. 1169/2011) 14-Allergen Labeling
 * & 1-Click Lot Recall Manifest Generator.
 */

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
  /** A person has checked the declaration against the recipe. */
  allergenReviewConfirmed?: boolean
  /** Ingredients this check does not know, which that person has looked up. */
  reviewedIngredients?: string[]
  netWeightGrams: number
}

export interface HofladenProductLabel {
  productName: string
  producerName: string
  lotCode: string
  /** Null when the packing date or shelf life cannot be read. */
  bestBeforeMhdIso: string | null
  netWeightGrams: number | null
  storageTempNote: string | null
  ingredientsFormatted: string
  highlightedAllergens: EuAllergen[]
  /** Found in the ingredients and not declared: the label must not be printed. */
  undeclaredAllergens: EuAllergen[]
  /** Declared, but no ingredient names it; name the ingredient that carries it. */
  allergensWithoutIngredient: EuAllergen[]
  /** Ingredients nobody has checked yet. The label is not complete while there are any. */
  ingredientsToReview: string[]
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
  const packedMs = Date.parse(input.packedAtIso)
  const shelfDays = Number.isSafeInteger(input.shelfLifeDays) && input.shelfLifeDays >= 1 && input.shelfLifeDays <= 3650 ? input.shelfLifeDays : null
  let bestBeforeMhdIso: string | null = null
  if (Number.isFinite(packedMs) && shelfDays !== null) {
    // The best-before date counts from the day the shop packed it, in its own time zone: a pack
    // at 00:30 in Germany is that day's, not the UTC day before.
    const [packedYear, packedMonth, packedDay] = new Intl.DateTimeFormat('en-CA', { timeZone: input.timeZone ?? 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' })
      .format(new Date(packedMs)).split('-').map(Number) as [number, number, number]
    bestBeforeMhdIso = new Date(Date.UTC(packedYear, packedMonth - 1, packedDay + shelfDays)).toISOString().slice(0, 10)
  }

  const rawAllergens: unknown[] = Array.isArray(input.allergens) ? input.allergens : []
  const declared = new Set(EU_14_ALLERGENS.filter(allergen => rawAllergens.includes(allergen)))
  const rawIngredients: unknown[] = Array.isArray(input.ingredients) ? input.ingredients : []
  const ingredients = rawIngredients.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
  const nameKey = (ingredient: string) => ingredient.trim().toLowerCase()
  const reviewed = new Set((input.reviewedIngredients ?? []).map(nameKey))

  const found = new Set<EuAllergen>()
  const ingredientsToReview: string[] = []
  const ingredientsFormatted = ingredients.map((ingredient) => {
    const reading = readIngredient(ingredient)
    reading.allergens.forEach(allergen => found.add(allergen))
    if (!reading.known && !reviewed.has(nameKey(ingredient)))
      ingredientsToReview.push(ingredient.trim())
    return reading.allergens.length > 0 ? ingredient.toUpperCase() : ingredient
  }).join(', ')
  const undeclaredAllergens = [...found].filter(allergen => !declared.has(allergen))
  // A declared allergen is always kept: the maker may know what an ingredient's name does not say.
  const allergenReviewComplete = input.allergenReviewConfirmed === true && Array.isArray(input.allergens)
    && rawAllergens.every(allergen => (EU_14_ALLERGENS as readonly unknown[]).includes(allergen))
    && ingredients.length > 0 && ingredients.length === rawIngredients.length
    && undeclaredAllergens.length === 0 && ingredientsToReview.length === 0

  const netWeightGrams = typeof input.netWeightGrams === 'number' && Number.isFinite(input.netWeightGrams) && input.netWeightGrams > 0
    ? Number(input.netWeightGrams.toFixed(1))
    : null
  const cleanProduct = String(input.productName ?? '').trim().slice(0, 120)
  const cleanProducer = String(input.producerName ?? '').trim().slice(0, 120)
  const cleanLot = normalizeLotCode(input.lotCode)

  const body = {
    productName: cleanProduct,
    producerName: cleanProducer,
    lotCode: cleanLot,
    bestBeforeMhdIso,
    netWeightGrams,
    storageTempNote: input.storageTempNote?.trim() || null,
    ingredientsFormatted,
    highlightedAllergens: [...declared],
    undeclaredAllergens,
    allergensWithoutIngredient: [...declared].filter(allergen => !found.has(allergen)),
    ingredientsToReview,
    allergenReviewComplete,
    lmivCompliant: allergenReviewComplete && cleanProduct.length > 0 && cleanProducer.length > 0 && cleanLot.length > 0 && bestBeforeMhdIso !== null && netWeightGrams !== null,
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
  orders: Array<{ customerId?: string, customerName?: string, contact?: string, units: number }>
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
