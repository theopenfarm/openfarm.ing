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
  storageTempNote?: string
  ingredients: string[]
  allergens: EuAllergen[]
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
  labelSha256: string
}

export interface LotRecallManifest {
  recallId: string
  lotCode: string
  reason: string
  affectedCustomersCount: number
  totalUnitsAffected: number
  truncated?: boolean
  customerNotices: Array<{ customerName: string, contactMasked: string, units: number }>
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
  const mhdIso = new Date(packedMs + safeShelfDays * 86_400_000).toISOString().slice(0, 10)
  const rawAllergens = Array.isArray(input.allergens) ? input.allergens.slice(0, 30) : []
  const allergenSet = new Set(rawAllergens.filter((a): a is EuAllergen => typeof a === 'string' && (EU_14_ALLERGENS as readonly string[]).includes(a)))
  const safeIngredients = Array.isArray(input.ingredients)
    ? input.ingredients.slice(0, 100).filter((ing): ing is string => typeof ing === 'string' && ing.trim().length > 0)
    : []

  // LMIV Art. 21 requires emphasizing allergens (e.g. UPPERCASE) inside the ingredient list.
  const ingredientsFormatted = safeIngredients
    .map((ing) => {
      const lower = ing.toLowerCase()
      const hit = [...allergenSet].some(a => lower.includes(a.replace('_', ' ')) || lower.includes(a))
      return hit ? ing.toUpperCase() : ing
    })
    .join(', ')

  const safeWeight = typeof input.netWeightGrams === 'number' && Number.isFinite(input.netWeightGrams) && input.netWeightGrams > 0
    ? Math.round(input.netWeightGrams)
    : 0
  const shelfValid = typeof input.shelfLifeDays === 'number' && Number.isFinite(input.shelfLifeDays) && input.shelfLifeDays >= 1
  const cleanProduct = String(input.productName ?? '').trim().slice(0, 120)
  const cleanProducer = String(input.producerName ?? '').trim().slice(0, 120)
  const cleanLot = String(input.lotCode ?? '').trim().toUpperCase()

  const body = {
    productName: cleanProduct,
    producerName: cleanProducer,
    lotCode: cleanLot,
    bestBeforeMhdIso: mhdIso,
    netWeightGrams: Math.max(1, safeWeight),
    storageTempNote: String(input.storageTempNote ?? 'Store cool and dry (<= 4 C raw milk, <= 7 C dairy/fresh goods)').trim(),
    ingredientsFormatted,
    highlightedAllergens: [...allergenSet],
    lmivCompliant: cleanProduct.length > 0 && cleanProducer.length > 0 && cleanLot.length > 0 && packedValid && safeIngredients.length > 0 && safeWeight > 0 && shelfValid,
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
  orders: Array<{ customerName: string, contact: string, units: number }>
}): LotRecallManifest {
  const issuedAt = new Date().toISOString()
  const lotCode = String(input.lotCode ?? '').trim().toUpperCase()
  const totalOrders = Array.isArray(input.orders) ? input.orders.length : 0
  const truncated = totalOrders > 500
  const rawOrders = Array.isArray(input.orders) ? input.orders.slice(0, 500) : []
  const customerNotices = rawOrders
    .filter((o): o is { customerName: string, contact: string, units: number } => Boolean(o && typeof o === 'object'))
    .map(o => ({
      customerName: String(o.customerName ?? 'Customer').trim().slice(0, 80),
      contactMasked: maskContact(String(o.contact ?? '')),
      units: typeof o.units === 'number' && Number.isFinite(o.units) ? Math.max(1, Math.floor(o.units)) : 1,
    }))
  const totalUnitsAffected = customerNotices.reduce((s, n) => s + n.units, 0)
  const recallId = `RCL-${issuedAt.slice(0, 10).replace(/-/g, '')}-${createHash('sha256').update(`${lotCode}:${issuedAt}`).digest('hex').slice(0, 6).toUpperCase()}`

  const body = {
    recallId,
    lotCode,
    reason: input.reason.trim().slice(0, 240),
    affectedCustomersCount: customerNotices.length,
    totalUnitsAffected,
    ...(truncated ? { truncated: true } : {}),
    customerNotices,
    issuedAt,
  }
  return { ...body, manifestSha256: createHash('sha256').update(JSON.stringify(body)).digest('hex') }
}
