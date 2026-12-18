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
  customerNotices: Array<{ customerName: string, contactMasked: string, units: number }>
  manifestSha256: string
  issuedAt: string
}

export function buildHofladenLmivLabel(input: HofladenProductLabelInput): HofladenProductLabel {
  const packedMs = Number.isFinite(Date.parse(input.packedAtIso)) ? Date.parse(input.packedAtIso) : Date.now()
  const mhdIso = new Date(packedMs + Math.max(1, input.shelfLifeDays) * 86_400_000).toISOString().slice(0, 10)
  const allergenSet = new Set(input.allergens)

  // LMIV Art. 21 requires emphasizing allergens (e.g. UPPERCASE) inside the ingredient list.
  const ingredientsFormatted = input.ingredients
    .map((ing) => {
      const lower = ing.toLowerCase()
      const hit = [...allergenSet].some(a => lower.includes(a.replace('_', ' ')) || lower.includes(a))
      return hit ? ing.toUpperCase() : ing
    })
    .join(', ')

  const body = {
    productName: input.productName.trim().slice(0, 120),
    producerName: input.producerName.trim().slice(0, 120),
    lotCode: input.lotCode.trim().toUpperCase(),
    bestBeforeMhdIso: mhdIso,
    netWeightGrams: Math.max(1, Math.round(input.netWeightGrams)),
    storageTempNote: (input.storageTempNote ?? 'Store cool and dry (<= 7 C for dairy/fresh goods)').trim(),
    ingredientsFormatted,
    highlightedAllergens: [...allergenSet],
    lmivCompliant: input.ingredients.length > 0 && input.netWeightGrams > 0 && input.lotCode.trim().length > 0,
  }

  return { ...body, labelSha256: createHash('sha256').update(JSON.stringify(body)).digest('hex') }
}

function maskContact(contact: string): string {
  const clean = contact.trim()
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
  const lotCode = input.lotCode.trim().toUpperCase()
  const customerNotices = input.orders.map(o => ({
    customerName: o.customerName.trim().slice(0, 80),
    contactMasked: maskContact(o.contact),
    units: Math.max(1, Math.floor(o.units)),
  }))
  const totalUnitsAffected = customerNotices.reduce((s, n) => s + n.units, 0)
  const recallId = `RCL-${issuedAt.slice(0, 10).replace(/-/g, '')}-${createHash('sha256').update(`${lotCode}:${issuedAt}`).digest('hex').slice(0, 6).toUpperCase()}`

  const body = {
    recallId,
    lotCode,
    reason: input.reason.trim().slice(0, 240),
    affectedCustomersCount: customerNotices.length,
    totalUnitsAffected,
    customerNotices,
    issuedAt,
  }
  return { ...body, manifestSha256: createHash('sha256').update(JSON.stringify(body)).digest('hex') }
}
