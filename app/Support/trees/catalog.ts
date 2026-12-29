import { db } from '@stacksjs/database'
import TreeAdoption from '../../Models/TreeAdoption'
import TreeOffering from '../../Models/TreeOffering'
import TreeShipment from '../../Models/TreeShipment'
import TreeUpdate from '../../Models/TreeUpdate'
import type { SiteLocale } from '../translations'
import { holdingId } from '../farmer-ownership'
import { buildHoldingCalendarIcs, toSafeCsv } from '../interoperability'
import type { CalendarEventItem } from '../interoperability'
import { queryFallback } from '../query-fallback'
import { fillPlaceholders, numberLocale, pageLocale, translationsFor } from '../translations'
import { orchardCopy } from './orchard-copy'

const safely = queryFallback('trees')

export const TREE_SPECIES = [
  'orange',
  'olive',
  'lemon',
  'almond',
  'apple',
  'cherry',
  'fig',
  'walnut',
  'avocado',
  'peach',
] as const

export type TreeSpecies = typeof TREE_SPECIES[number]

export const TREE_STAGES = [
  'dormant',
  'blossom',
  'fruit_set',
  'growing',
  'ripening',
  'harvest',
  'pruning',
  'drone_scan',
] as const

export type TreeStage = typeof TREE_STAGES[number]

export const LIFECYCLE_STAGES: readonly TreeStage[] = [
  'dormant',
  'blossom',
  'fruit_set',
  'growing',
  'ripening',
  'harvest',
]

export const SHIPMENT_STATUSES = [
  'scheduled',
  'harvested',
  'packed',
  'shipped',
  'delivered',
] as const

export type ShipmentStatus = typeof SHIPMENT_STATUSES[number]

export const TREE_CURRENCIES = ['eur', 'usd', 'gbp'] as const
export type TreeCurrency = typeof TREE_CURRENCIES[number]

export const TREE_INTERVALS = ['year', 'month'] as const
export type TreeBillingInterval = typeof TREE_INTERVALS[number]

export const TREE_OFFERING_STATUSES = ['active', 'paused', 'archived'] as const
export type TreeOfferingStatus = typeof TREE_OFFERING_STATUSES[number]

export const SPECIES_ICONS: Record<TreeSpecies, string> = {
  orange: 'i-hugeicons-orange',
  olive: 'i-hugeicons-leaf-01',
  lemon: 'i-hugeicons-sun-03',
  almond: 'i-hugeicons-seedling',
  apple: 'i-hugeicons-apple',
  cherry: 'i-hugeicons-cherry',
  fig: 'i-hugeicons-plant-04',
  walnut: 'i-hugeicons-tree-01',
  avocado: 'i-hugeicons-avocado',
  peach: 'i-hugeicons-peach',
}

export interface TreeOfferingRecord {
  id: number
  farmId: number
  farmName: string
  farmRegion: string
  fieldId: number | null
  fieldName: string | null
  slug: string
  name: string
  species: TreeSpecies
  variety: string
  treeCode: string
  region: string
  story: string
  plantedYear: number | null
  latitude: number | null
  longitude: number | null
  annualPriceCents: number
  currency: TreeCurrency
  billingInterval: TreeBillingInterval
  shipmentsPerYear: number
  harvestMonths: string
  boxWeightKg: number | null
  boxContents: string
  capacity: number
  status: TreeOfferingStatus
  paymentProductId: number | null
  providerProductId: string | null
  providerPriceId: string | null
  activeAdoptions: number
  remainingSpots: number
  latestUpdate: TreeUpdateRecord | null
}

export interface TreeUpdateRecord {
  id: number
  treeOfferingId: number
  farmId: number
  stage: TreeStage
  title: string
  body: string
  canopyHealthPct: number | null
  rainfallMm: number | null
  recordedAt: string
}

export interface TreeShipmentRecord {
  id: number
  treeAdoptionId: number
  treeOfferingId: number
  farmId: number
  seasonLabel: string
  status: ShipmentStatus
  scheduledFor: string
  harvestedAt: string
  shippedAt: string
  deliveredAt: string
  weightKg: number | null
  carrier: string
  trackingCode: string
  notes: string
}

export interface TreeAdoptionRecord {
  id: number
  treeOfferingId: number
  farmId: number
  userId: number
  subscriptionId: number | null
  providerSubscriptionId: string | null
  billingMode: 'stripe' | 'local'
  status: 'pending' | 'active' | 'past_due' | 'canceling' | 'canceled'
  treeNickname: string
  dedication: string
  quantity: number
  unitPriceCents: number
  currency: TreeCurrency
  billingInterval: TreeBillingInterval
  shipmentsPerYear: number
  shippingName: string
  shippingAddress: string
  currentPeriodEnd: string
  cancelAtPeriodEnd: boolean
  startedAt: string
  canceledAt: string
  shipments: TreeShipmentRecord[]
}

export interface TreeOfferingInput {
  name: string
  species: TreeSpecies
  variety: string
  tree_code: string
  region: string
  story: string
  planted_year: number | null
  latitude: number | null
  longitude: number | null
  annual_price_cents: number
  currency: TreeCurrency
  billing_interval: TreeBillingInterval
  shipments_per_year: number
  harvest_months: string
  box_weight_kg: number | null
  box_contents: string
  capacity: number
  field_id: number | null
  status: TreeOfferingStatus
}

export interface TreeUpdateInput {
  stage: TreeStage
  title: string
  body: string
  canopy_health_pct: number | null
  rainfall_mm: number | null
  recorded_at: string
}

export interface TreeShipmentInput {
  tree_adoption_id: number
  season_label: string
  status: ShipmentStatus
  scheduled_for: string
  weight_kg: number | null
  carrier: string
  tracking_code: string
  notes: string
}

export interface TreeShipmentUpdateInput {
  status: ShipmentStatus
  scheduled_for: string
  weight_kg: number | null
  carrier: string
  tracking_code: string
  notes: string
}

export interface TreeAdoptionProfileInput {
  tree_nickname: string
  dedication: string
  shipping_name: string
  shipping_address: string
}

function cleanText(raw: unknown, maxLen: number): string {
  return String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, maxLen)
}

function cleanMultiline(raw: unknown, maxLen: number): string {
  return String(raw ?? '').replace(/\r\n/g, '\n').trim().slice(0, maxLen)
}

function parseOptionalInt(raw: unknown, min: number, max: number): number | null | 'invalid' {
  const text = String(raw ?? '').trim()
  if (!text)
    return null
  const num = Number(text)
  if (!Number.isSafeInteger(num) || num < min || num > max)
    return 'invalid'
  return num
}

function parseOptionalFloat(raw: unknown, min: number, max: number): number | null | 'invalid' {
  const text = String(raw ?? '').trim().replace(',', '.')
  if (!text)
    return null
  const num = Number(text)
  if (!Number.isFinite(num) || num < min || num > max)
    return 'invalid'
  return Math.round(num * 10000) / 10000
}

export function isTreeSpecies(value: unknown): value is TreeSpecies {
  return typeof value === 'string' && (TREE_SPECIES as readonly string[]).includes(value)
}

export function isTreeStage(value: unknown): value is TreeStage {
  return typeof value === 'string' && (TREE_STAGES as readonly string[]).includes(value)
}

export function isShipmentStatus(value: unknown): value is ShipmentStatus {
  return typeof value === 'string' && (SHIPMENT_STATUSES as readonly string[]).includes(value)
}

export function slugifyTreeBase(name: string, species: string): string {
  const base = `${name} ${species}`
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036F]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72)
  return base.length >= 2 ? base : `orchard-${species}`
}

export async function uniqueTreeSlug(name: string, species: string): Promise<string> {
  const base = slugifyTreeBase(name, species)
  for (let suffix = 0; suffix < 50; suffix++) {
    const candidate = suffix === 0 ? base : `${base}-${suffix + 1}`
    const existing = await db.selectFrom('tree_offerings').select(['id']).where('slug', '=', candidate).executeTakeFirst()
    if (!existing)
      return candidate
  }
  return `${base}-${Date.now().toString(36)}`
}

export function readTreeOfferingInput(get: (key: string) => unknown): TreeOfferingInput | null {
  const name = cleanText(get('name'), 160)
  const speciesRaw = String(get('species') ?? '').trim().toLowerCase()
  if (name.length < 2 || !isTreeSpecies(speciesRaw))
    return null

  const centsRaw = String(get('annual_price_cents') ?? '').trim()
  const eurosRaw = String(get('annual_price_eur') ?? '').trim().replace(',', '.')
  let priceCents = Number.NaN
  if (centsRaw) {
    priceCents = Number(centsRaw)
  }
  else if (eurosRaw) {
    const euros = Number(eurosRaw)
    if (Number.isFinite(euros))
      priceCents = Math.round(euros * 100)
  }
  if (!Number.isSafeInteger(priceCents) || priceCents < 500 || priceCents > 10_000_000)
    return null

  const currencyRaw = String(get('currency') ?? 'eur').trim().toLowerCase()
  const currency: TreeCurrency = (TREE_CURRENCIES as readonly string[]).includes(currencyRaw) ? currencyRaw as TreeCurrency : 'eur'

  const intervalRaw = String(get('billing_interval') ?? 'year').trim().toLowerCase()
  const billingInterval: TreeBillingInterval = (TREE_INTERVALS as readonly string[]).includes(intervalRaw) ? intervalRaw as TreeBillingInterval : 'year'

  const shipmentsPerYear = Number(String(get('shipments_per_year') ?? '2').trim())
  if (!Number.isSafeInteger(shipmentsPerYear) || shipmentsPerYear < 1 || shipmentsPerYear > 12)
    return null

  const harvestMonths = cleanText(get('harvest_months'), 120)
  if (harvestMonths.length < 2)
    return null

  const boxContents = cleanText(get('box_contents'), 320)
  if (boxContents.length < 4)
    return null

  const capacity = Number(String(get('capacity') ?? '1').trim())
  if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 500)
    return null

  const plantedYear = parseOptionalInt(get('planted_year'), 1800, 2100)
  const latitude = parseOptionalFloat(get('latitude'), -90, 90)
  const longitude = parseOptionalFloat(get('longitude'), -180, 180)
  const boxWeightKg = parseOptionalFloat(get('box_weight_kg'), 0.1, 200)
  if (plantedYear === 'invalid' || latitude === 'invalid' || longitude === 'invalid' || boxWeightKg === 'invalid')
    return null

  const fieldRaw = String(get('field_id') ?? '').trim()
  const fieldId = fieldRaw ? holdingId(fieldRaw) : null
  if (fieldRaw && fieldId === null)
    return null

  const statusRaw = String(get('status') ?? 'active').trim().toLowerCase()
  const status: TreeOfferingStatus = (TREE_OFFERING_STATUSES as readonly string[]).includes(statusRaw) ? statusRaw as TreeOfferingStatus : 'active'

  return {
    name,
    species: speciesRaw,
    variety: cleanText(get('variety'), 120),
    tree_code: cleanText(get('tree_code'), 64),
    region: cleanText(get('region'), 120),
    story: cleanMultiline(get('story'), 4000),
    planted_year: plantedYear,
    latitude,
    longitude,
    annual_price_cents: priceCents,
    currency,
    billing_interval: billingInterval,
    shipments_per_year: shipmentsPerYear,
    harvest_months: harvestMonths,
    box_weight_kg: boxWeightKg,
    box_contents: boxContents,
    capacity,
    field_id: fieldId,
    status,
  }
}

export function readTreeUpdateInput(get: (key: string) => unknown): TreeUpdateInput | null {
  const stageRaw = String(get('stage') ?? 'growing').trim().toLowerCase()
  if (!isTreeStage(stageRaw))
    return null
  const title = cleanText(get('title'), 160)
  const body = cleanMultiline(get('body'), 3000)
  if (title.length < 2 || body.length < 4)
    return null
  const canopyHealthPct = parseOptionalInt(get('canopy_health_pct'), 0, 100)
  const rainfallMm = parseOptionalFloat(get('rainfall_mm'), 0, 500)
  if (canopyHealthPct === 'invalid' || rainfallMm === 'invalid')
    return null
  const recordedRaw = cleanText(get('recorded_at'), 64)
  const recordedAt = /^\d{4}-\d{2}-\d{2}/.test(recordedRaw) ? recordedRaw.slice(0, 10) : new Date().toISOString().slice(0, 10)
  return {
    stage: stageRaw,
    title,
    body,
    canopy_health_pct: canopyHealthPct,
    rainfall_mm: rainfallMm,
    recorded_at: recordedAt,
  }
}

export function readTreeShipmentInput(get: (key: string) => unknown): TreeShipmentInput | null {
  const adoptionId = holdingId(get('tree_adoption_id'))
  if (!adoptionId)
    return null
  const seasonLabel = cleanText(get('season_label'), 120)
  if (seasonLabel.length < 2)
    return null
  const statusRaw = String(get('status') ?? 'scheduled').trim().toLowerCase()
  if (!isShipmentStatus(statusRaw))
    return null
  const weightKg = parseOptionalFloat(get('weight_kg'), 0.1, 500)
  if (weightKg === 'invalid')
    return null
  return {
    tree_adoption_id: adoptionId,
    season_label: seasonLabel,
    status: statusRaw,
    scheduled_for: cleanText(get('scheduled_for'), 64),
    weight_kg: weightKg,
    carrier: cleanText(get('carrier'), 80),
    tracking_code: cleanText(get('tracking_code'), 120),
    notes: cleanMultiline(get('notes'), 1000),
  }
}

export function readTreeShipmentUpdateInput(get: (key: string) => unknown): TreeShipmentUpdateInput | null {
  const statusRaw = String(get('status') ?? '').trim().toLowerCase()
  if (!isShipmentStatus(statusRaw))
    return null
  const weightKg = parseOptionalFloat(get('weight_kg'), 0.1, 500)
  if (weightKg === 'invalid')
    return null
  return {
    status: statusRaw,
    scheduled_for: cleanText(get('scheduled_for'), 64),
    weight_kg: weightKg,
    carrier: cleanText(get('carrier'), 80),
    tracking_code: cleanText(get('tracking_code'), 120),
    notes: cleanMultiline(get('notes'), 1000),
  }
}

export function readTreeAdoptionProfileInput(get: (key: string) => unknown): TreeAdoptionProfileInput {
  return {
    tree_nickname: cleanText(get('tree_nickname'), 80),
    dedication: cleanText(get('dedication'), 240),
    shipping_name: cleanText(get('shipping_name'), 120),
    shipping_address: cleanMultiline(get('shipping_address'), 500),
  }
}

/** Month names a farmer types, in English, German and Dutch, by their first letters. */
const MONTH_PREFIXES: ReadonlyArray<readonly string[]> = [
  ['jan', 'jän'],
  ['feb'],
  ['mar', 'mär', 'mrt', 'maa', 'mae'],
  ['apr'],
  ['may', 'mai', 'mei'],
  ['jun'],
  ['jul'],
  ['aug'],
  ['sep'],
  ['oct', 'okt'],
  ['nov'],
  ['dec', 'dez'],
]

// Translate only whole calendar names. A farmer's own harvest windows stay intact.
const monthNames = new Map<string, number>()
const calendarMonths = new Map<SiteLocale, string[]>()
for (const locale of ['en', 'de', 'nl'] as const) {
  const formatter = new Intl.DateTimeFormat(numberLocale(locale), { month: 'long', timeZone: 'UTC' })
  const names = MONTH_PREFIXES.map((prefixes, month) => {
    const name = formatter.format(Date.UTC(2000, month, 1))
    for (const variant of [...prefixes, name.toLowerCase()])
      monthNames.set(variant, month)
    return name
  })
  calendarMonths.set(locale, names)
}

export function harvestMonthsText(text: string, locale: SiteLocale = pageLocale()): string {
  return text.split(/([,;/])/).map((part) => {
    const match = /^(\s*)(\p{L}+)\.?(\s+\d{4})?(\s*)$/u.exec(part)
    if (!match)
      return part
    const month = monthNames.get(match[2]!.toLowerCase())
    if (month === undefined)
      return part
    return match[1] + calendarMonths.get(locale)![month]! + (match[3] ?? '') + match[4]
  }).join('')
}

/** The month a harvest window opens in, 0 to 11, or null when the text names none. */
function harvestMonthIndex(window: string): number | null {
  const text = window.toLowerCase()
  const index = MONTH_PREFIXES.findIndex(names => names.some(name => text.startsWith(name)))
  return index === -1 ? null : index
}

/**
 * The harvest boxes one paid year holds, from `shipments_per_year` and
 * `harvest_months`: every box falls within the twelve months from `startDate`,
 * the soonest first, so nobody is promised a box in a month already past.
 * With more boxes than harvest months, a month carries several. A window that
 * names no month keeps the farmer's own wording and the start year.
 */
export function buildInitialShipmentSchedule(
  offering: { shipments_per_year: number, harvest_months: string, box_weight_kg?: number | null },
  startDate = new Date(),
): Array<{ season_label: string, scheduled_for: string, weight_kg: number | null }> {
  const count = Math.max(1, Math.min(12, Math.trunc(offering.shipments_per_year || 2)))
  const months = offering.harvest_months
    .split(/[,;/]+/)
    .map(part => part.trim())
    .filter(Boolean)
  const year = startDate.getUTCFullYear()
  const thisMonth = startDate.getUTCMonth()
  const windows = (months.length > 0 ? months : ['Harvest'])
    .map((label, position) => {
      const month = harvestMonthIndex(label)
      const monthsAhead = month === null ? position : (month - thisMonth + 12) % 12
      return { when: `${label} ${month !== null && month < thisMonth ? year + 1 : year}`, monthsAhead, position }
    })
    .sort((a, b) => a.monthsAhead - b.monthsAhead || a.position - b.position)
  const weight = typeof offering.box_weight_kg === 'number' && Number.isFinite(offering.box_weight_kg) ? offering.box_weight_kg : null
  return Array.from({ length: count }, (_, i) => {
    const slot = count > windows.length ? Math.floor((i * windows.length) / count) : i
    const { when } = windows[slot]!
    return { season_label: `Box ${i + 1} of ${count} (${when})`, scheduled_for: when, weight_kg: weight }
  })
}

/**
 * A box's label in the reader's language. Boxes are stored under the English
 * label the schedule gave them; one the farmer named keeps that name.
 */
export function boxLabelText(seasonLabel: string, locale: SiteLocale = pageLocale()): string {
  const scheduled = /^Box (\d+) of (\d+) \((.+)\)$/.exec(seasonLabel)
  if (!scheduled)
    return seasonLabel
  const [, number, total, when] = scheduled
  return fillPlaceholders(translationsFor(locale).trees.boxLabel, { number: number!, total: total!, when: harvestMonthsText(when!, locale) }, locale)
}

/** Boxes still to be delivered to people whose adoption is running. */
export function countOpenBoxes(adoptions: ReadonlyArray<Pick<TreeAdoptionRecord, 'status' | 'shipments'>>): number {
  return adoptions
    .filter(adoption => adoption.status !== 'canceled')
    .reduce((sum, adoption) => sum + adoption.shipments.filter(box => box.status !== 'delivered').length, 0)
}

function mapUpdate(row: Record<string, unknown>): TreeUpdateRecord {
  return {
    id: Number(row.id),
    treeOfferingId: Number(row.tree_offering_id),
    farmId: Number(row.farm_id),
    stage: (isTreeStage(row.stage) ? row.stage : 'growing'),
    title: String(row.title ?? ''),
    body: String(row.body ?? ''),
    canopyHealthPct: row.canopy_health_pct != null ? Number(row.canopy_health_pct) : null,
    rainfallMm: row.rainfall_mm != null ? Number(row.rainfall_mm) : null,
    recordedAt: String(row.recorded_at ?? ''),
  }
}

function mapShipment(row: Record<string, unknown>): TreeShipmentRecord {
  return {
    id: Number(row.id),
    treeAdoptionId: Number(row.tree_adoption_id),
    treeOfferingId: Number(row.tree_offering_id),
    farmId: Number(row.farm_id),
    seasonLabel: String(row.season_label ?? ''),
    status: (isShipmentStatus(row.status) ? row.status : 'scheduled'),
    scheduledFor: String(row.scheduled_for ?? ''),
    harvestedAt: String(row.harvested_at ?? ''),
    shippedAt: String(row.shipped_at ?? ''),
    deliveredAt: String(row.delivered_at ?? ''),
    weightKg: row.weight_kg != null ? Number(row.weight_kg) : null,
    carrier: String(row.carrier ?? ''),
    trackingCode: String(row.tracking_code ?? ''),
    notes: String(row.notes ?? ''),
  }
}

function mapAdoption(row: Record<string, unknown>, shipments: TreeShipmentRecord[] = []): TreeAdoptionRecord {
  return {
    id: Number(row.id),
    treeOfferingId: Number(row.tree_offering_id),
    farmId: Number(row.farm_id),
    userId: Number(row.user_id),
    subscriptionId: row.subscription_id != null ? Number(row.subscription_id) : null,
    providerSubscriptionId: row.provider_subscription_id ? String(row.provider_subscription_id) : null,
    billingMode: row.billing_mode === 'stripe' ? 'stripe' : 'local',
    status: (['pending', 'active', 'past_due', 'canceling', 'canceled'].includes(String(row.status)) ? String(row.status) : 'pending') as TreeAdoptionRecord['status'],
    treeNickname: String(row.tree_nickname ?? ''),
    dedication: String(row.dedication ?? ''),
    quantity: Number(row.quantity ?? 1),
    unitPriceCents: Number(row.unit_price_cents ?? 0),
    currency: (TREE_CURRENCIES as readonly string[]).includes(String(row.currency)) ? String(row.currency) as TreeCurrency : 'eur',
    billingInterval: row.billing_interval === 'month' ? 'month' : 'year',
    shipmentsPerYear: Number(row.shipments_per_year ?? 2),
    shippingName: String(row.shipping_name ?? ''),
    shippingAddress: String(row.shipping_address ?? ''),
    currentPeriodEnd: String(row.current_period_end ?? ''),
    cancelAtPeriodEnd: Boolean(row.cancel_at_period_end),
    startedAt: String(row.started_at ?? ''),
    canceledAt: String(row.canceled_at ?? ''),
    shipments,
  }
}

async function hydrateOfferings(rawOfferings: Record<string, unknown>[]): Promise<TreeOfferingRecord[]> {
  if (rawOfferings.length === 0)
    return []

  const offeringIds = rawOfferings.map(row => Number(row.id))
  const farmIds = [...new Set(rawOfferings.map(row => Number(row.farm_id)))]
  const fieldIds = [...new Set(rawOfferings.map(row => row.field_id != null ? Number(row.field_id) : 0).filter(id => id > 0))]

  const farms = await db.selectFrom('farms').select(['id', 'name', 'region']).where('id', 'in', farmIds).execute()
  const farmMap = new Map(farms.map(farm => [Number(farm.id), { name: String(farm.name ?? ''), region: String(farm.region ?? '') }]))

  const fieldMap = new Map<number, string>()
  if (fieldIds.length > 0) {
    const fields = await db.selectFrom('fields').select(['id', 'name']).where('id', 'in', fieldIds).execute()
    for (const field of fields)
      fieldMap.set(Number(field.id), String(field.name ?? ''))
  }

  const adoptions = await db
    .selectFrom('tree_adoptions')
    .select(['tree_offering_id', 'quantity', 'status'])
    .where('tree_offering_id', 'in', offeringIds)
    .where('status', 'in', ['active', 'canceling', 'past_due', 'pending'])
    .execute()

  const reservedByOffering = new Map<number, number>()
  for (const row of adoptions) {
    const oid = Number(row.tree_offering_id)
    reservedByOffering.set(oid, (reservedByOffering.get(oid) ?? 0) + Number(row.quantity ?? 1))
  }

  const updates = await db
    .selectFrom('tree_updates')
    .selectAll()
    .where('tree_offering_id', 'in', offeringIds)
    .orderBy('recorded_at', 'desc')
    .orderBy('id', 'desc')
    .execute() as Record<string, unknown>[]

  const latestUpdateByOffering = new Map<number, TreeUpdateRecord>()
  for (const row of updates) {
    const oid = Number(row.tree_offering_id)
    if (!latestUpdateByOffering.has(oid))
      latestUpdateByOffering.set(oid, mapUpdate(row))
  }

  return rawOfferings.map((row) => {
    const id = Number(row.id)
    const farmId = Number(row.farm_id)
    const fieldId = row.field_id != null ? Number(row.field_id) : null
    const farm = farmMap.get(farmId)
    const capacity = Math.max(1, Number(row.capacity ?? 1))
    const activeAdoptions = reservedByOffering.get(id) ?? 0
    return {
      id,
      farmId,
      farmName: farm?.name ?? '',
      farmRegion: farm?.region ?? '',
      fieldId,
      fieldName: fieldId ? (fieldMap.get(fieldId) ?? null) : null,
      slug: String(row.slug ?? ''),
      name: String(row.name ?? ''),
      species: isTreeSpecies(row.species) ? row.species : 'orange',
      variety: String(row.variety ?? ''),
      treeCode: String(row.tree_code ?? ''),
      region: String(row.region ?? farm?.region ?? ''),
      story: String(row.story ?? ''),
      plantedYear: row.planted_year != null ? Number(row.planted_year) : null,
      latitude: row.latitude != null ? Number(row.latitude) : null,
      longitude: row.longitude != null ? Number(row.longitude) : null,
      annualPriceCents: Number(row.annual_price_cents ?? 0),
      currency: (TREE_CURRENCIES as readonly string[]).includes(String(row.currency)) ? String(row.currency) as TreeCurrency : 'eur',
      billingInterval: row.billing_interval === 'month' ? 'month' : 'year',
      shipmentsPerYear: Number(row.shipments_per_year ?? 2),
      harvestMonths: String(row.harvest_months ?? ''),
      boxWeightKg: row.box_weight_kg != null ? Number(row.box_weight_kg) : null,
      boxContents: String(row.box_contents ?? ''),
      capacity,
      status: (TREE_OFFERING_STATUSES as readonly string[]).includes(String(row.status)) ? String(row.status) as TreeOfferingStatus : 'active',
      paymentProductId: row.payment_product_id != null ? Number(row.payment_product_id) : null,
      providerProductId: row.provider_product_id ? String(row.provider_product_id) : null,
      providerPriceId: row.provider_price_id ? String(row.provider_price_id) : null,
      activeAdoptions,
      remainingSpots: Math.max(0, capacity - activeAdoptions),
      latestUpdate: latestUpdateByOffering.get(id) ?? null,
    }
  })
}

export async function listPublicTreeOfferings(filter: {
  locale?: SiteLocale
  species?: string
  availableOnly?: boolean
  sort?: 'newest' | 'price_asc' | 'shipments_desc'
  query?: string
} = {}): Promise<TreeOfferingRecord[]> {
  return safely(async () => {
    let query = db
      .selectFrom('tree_offerings')
      .selectAll()
      .where('deleted_at', 'is', null)
      .where('status', '=', 'active')
    if (filter.species && isTreeSpecies(filter.species))
      query = query.where('species', '=', filter.species)
    const rows = await query.orderBy('id', 'desc').execute() as Record<string, unknown>[]
    let items = await hydrateOfferings(rows)
    if (filter.availableOnly)
      items = items.filter(item => item.remainingSpots > 0)
    const locale = filter.locale ?? 'en'
    const names = translationsFor(locale).trees.species
    if (locale !== 'en')
      items = items.map(item => orchardCopy(item, locale)?.offering(item) ?? item)
    const needle = String(filter.query ?? '').trim().toLowerCase()
    if (needle) {
      items = items.filter(item => [
        item.name,
        item.variety,
        item.farmName,
        item.region,
        item.species,
        names[item.species],
        item.boxContents,
      ].some(part => String(part ?? '').toLowerCase().includes(needle)))
    }
    if (filter.sort === 'price_asc')
      items.sort((a, b) => a.annualPriceCents - b.annualPriceCents || b.id - a.id)
    else if (filter.sort === 'shipments_desc')
      items.sort((a, b) => b.shipmentsPerYear - a.shipmentsPerYear || a.annualPriceCents - b.annualPriceCents)
    return items
  }, [])
}

export async function countActiveAdoptionsForUser(userId: number): Promise<number> {
  if (!userId)
    return 0
  return safely(async () => {
    const rows = await db
      .selectFrom('tree_adoptions')
      .select(['id'])
      .where('user_id', '=', userId)
      .where('status', 'in', ['active', 'canceling', 'past_due'])
      .execute()
    return rows.length
  }, 0)
}

export async function getPublicTreeProfile(slug: string, locale: SiteLocale = 'en'): Promise<{ offering: TreeOfferingRecord, updates: TreeUpdateRecord[] } | null> {
  const cleanSlug = String(slug ?? '').trim().toLowerCase()
  if (!cleanSlug)
    return null
  return safely(async () => {
    const row = await db
      .selectFrom('tree_offerings')
      .selectAll()
      .where('slug', '=', cleanSlug)
      .where('deleted_at', 'is', null)
      .where('status', '!=', 'archived')
      .executeTakeFirst() as Record<string, unknown> | undefined
    if (!row)
      return null
    const [offering] = await hydrateOfferings([row])
    if (!offering)
      return null
    const updateRows = await db
      .selectFrom('tree_updates')
      .selectAll()
      .where('tree_offering_id', '=', offering.id)
      .orderBy('recorded_at', 'desc')
      .orderBy('id', 'desc')
      .execute() as Record<string, unknown>[]
    const copy = orchardCopy(offering, locale)
    const updates = updateRows.map(mapUpdate)
    return {
      offering: copy?.offering(offering) ?? offering,
      updates: copy ? updates.map(copy.update) : updates,
    }
  }, null)
}

export async function listHoldingTreeOfferings(farmId: number): Promise<TreeOfferingRecord[]> {
  return safely(async () => {
    const rows = await db
      .selectFrom('tree_offerings')
      .selectAll()
      .where('farm_id', '=', farmId)
      .where('deleted_at', 'is', null)
      .orderBy('id', 'desc')
      .execute() as Record<string, unknown>[]
    return hydrateOfferings(rows)
  }, [])
}

export interface HoldingAdoptionView extends TreeAdoptionRecord {
  offeringName: string
  offeringSlug: string
  species: TreeSpecies
  adopterName: string
  adopterEmail: string
}

export async function listHoldingAdoptionsAndShipments(farmId: number): Promise<HoldingAdoptionView[]> {
  return safely(async () => {
    const rows = await db
      .selectFrom('tree_adoptions')
      .selectAll()
      .where('farm_id', '=', farmId)
      .orderBy('id', 'desc')
      .execute() as Record<string, unknown>[]
    if (rows.length === 0)
      return []

    const adoptionIds = rows.map(row => Number(row.id))
    const offeringIds = [...new Set(rows.map(row => Number(row.tree_offering_id)))]
    const userIds = [...new Set(rows.map(row => Number(row.user_id)))]

    const [offerings, users, shipmentRows] = await Promise.all([
      db.selectFrom('tree_offerings').select(['id', 'name', 'slug', 'species']).where('id', 'in', offeringIds).execute(),
      db.selectFrom('users').select(['id', 'name', 'email']).where('id', 'in', userIds).execute(),
      db.selectFrom('tree_shipments').selectAll().where('tree_adoption_id', 'in', adoptionIds).orderBy('id', 'asc').execute() as Promise<Record<string, unknown>[]>,
    ])

    const offeringMap = new Map(offerings.map(o => [Number(o.id), o]))
    const userMap = new Map(users.map(u => [Number(u.id), u]))
    const shipmentsByAdoption = new Map<number, TreeShipmentRecord[]>()
    for (const s of shipmentRows) {
      const aid = Number(s.tree_adoption_id)
      const list = shipmentsByAdoption.get(aid) ?? []
      list.push(mapShipment(s))
      shipmentsByAdoption.set(aid, list)
    }

    return rows.map((row) => {
      const adoption = mapAdoption(row, shipmentsByAdoption.get(Number(row.id)) ?? [])
      const offering = offeringMap.get(adoption.treeOfferingId)
      const user = userMap.get(adoption.userId)
      return {
        ...adoption,
        offeringName: String(offering?.name ?? ''),
        offeringSlug: String(offering?.slug ?? ''),
        species: isTreeSpecies(offering?.species) ? offering.species : 'orange',
        adopterName: String(user?.name ?? ''),
        adopterEmail: String(user?.email ?? ''),
      }
    })
  }, [])
}

export interface UserAdoptionView extends TreeAdoptionRecord {
  offering: TreeOfferingRecord
  updates: TreeUpdateRecord[]
}

export async function listUserAdoptions(userId: number, locale: SiteLocale = 'en'): Promise<UserAdoptionView[]> {
  return safely(async () => {
    const rows = await db
      .selectFrom('tree_adoptions')
      .selectAll()
      .where('user_id', '=', userId)
      .orderBy('id', 'desc')
      .execute() as Record<string, unknown>[]
    if (rows.length === 0)
      return []

    const adoptionIds = rows.map(row => Number(row.id))
    const offeringIds = [...new Set(rows.map(row => Number(row.tree_offering_id)))]

    const [offeringRows, shipmentRows, updateRows] = await Promise.all([
      db.selectFrom('tree_offerings').selectAll().where('id', 'in', offeringIds).execute() as Promise<Record<string, unknown>[]>,
      db.selectFrom('tree_shipments').selectAll().where('tree_adoption_id', 'in', adoptionIds).orderBy('id', 'asc').execute() as Promise<Record<string, unknown>[]>,
      db.selectFrom('tree_updates').selectAll().where('tree_offering_id', 'in', offeringIds).orderBy('recorded_at', 'desc').orderBy('id', 'desc').execute() as Promise<Record<string, unknown>[]>,
    ])

    const hydratedOfferings = await hydrateOfferings(offeringRows)
    const offeringMap = new Map(hydratedOfferings.map(item => [item.id, item]))
    const shipmentsByAdoption = new Map<number, TreeShipmentRecord[]>()
    for (const row of shipmentRows) {
      const aid = Number(row.tree_adoption_id)
      const list = shipmentsByAdoption.get(aid) ?? []
      list.push(mapShipment(row))
      shipmentsByAdoption.set(aid, list)
    }

    const updatesByOffering = new Map<number, TreeUpdateRecord[]>()
    for (const row of updateRows) {
      const oid = Number(row.tree_offering_id)
      const list = updatesByOffering.get(oid) ?? []
      if (list.length < 5)
        list.push(mapUpdate(row))
      updatesByOffering.set(oid, list)
    }

    const result: UserAdoptionView[] = []
    for (const row of rows) {
      const adoption = mapAdoption(row, shipmentsByAdoption.get(Number(row.id)) ?? [])
      const offering = offeringMap.get(adoption.treeOfferingId)
      if (!offering)
        continue
      const copy = orchardCopy(offering, locale)
      const updates = updatesByOffering.get(offering.id) ?? []
      result.push({
        ...adoption,
        offering: copy?.offering(offering) ?? offering,
        updates: copy ? updates.map(copy.update) : updates,
      })
    }
    return result
  }, [])
}

export async function getUserAdoptionForOffering(userId: number, offeringId: number): Promise<TreeAdoptionRecord | null> {
  return safely(async () => {
    const row = await db
      .selectFrom('tree_adoptions')
      .selectAll()
      .where('user_id', '=', userId)
      .where('tree_offering_id', '=', offeringId)
      .where('status', '!=', 'canceled')
      .orderBy('id', 'desc')
      .executeTakeFirst() as Record<string, unknown> | undefined
    if (!row)
      return null
    const shipmentRows = await db
      .selectFrom('tree_shipments')
      .selectAll()
      .where('tree_adoption_id', '=', Number(row.id))
      .orderBy('id', 'asc')
      .execute() as Record<string, unknown>[]
    return mapAdoption(row, shipmentRows.map(mapShipment))
  }, null)
}

export async function listUserTreeTransactions(userId: number): Promise<Array<{ id: number, subscriptionId?: number, name: string, description: string, amount: number, currency: TreeCurrency, type: string, providerId: string }>> {
  return safely(async () => {
    const adoptions = await db
      .selectFrom('tree_adoptions')
      .select(['subscription_id', 'provider_subscription_id', 'currency'])
      .where('user_id', '=', userId)
      .execute()
    const currencyBySubId = new Map<number, TreeCurrency>()
    const currencyByProviderSub = new Map<string, TreeCurrency>()
    for (const row of adoptions) {
      const cur: TreeCurrency = (TREE_CURRENCIES as readonly string[]).includes(String(row.currency)) ? String(row.currency) as TreeCurrency : 'eur'
      if (row.subscription_id != null)
        currencyBySubId.set(Number(row.subscription_id), cur)
      if (row.provider_subscription_id)
        currencyByProviderSub.set(String(row.provider_subscription_id), cur)
    }

    let hasTxTable = false
    try {
      const row = await db
        .selectFrom('sqlite_master' as any)
        .select(['name'] as any)
        .where('type' as any, '=', 'table')
        .where('name' as any, '=', 'payment_transactions')
        .executeTakeFirst()
      hasTxTable = Boolean(row)
    }
    catch {
      hasTxTable = false
    }

    if (hasTxTable) {
      const rows = await db
        .selectFrom('payment_transactions')
        .select(['id', 'name', 'description', 'amount', 'type', 'provider_id'])
        .where('user_id', '=', userId)
        .orderBy('id', 'desc')
        .limit(25)
        .execute()
      if (rows.length > 0) {
        const defaultCur = currencyBySubId.values().next().value ?? 'eur'
        return rows.map(row => ({
          id: Number(row.id),
          name: String(row.name ?? ''),
          description: String(row.description ?? ''),
          amount: Number(row.amount ?? 0),
          currency: defaultCur,
          type: String(row.type ?? ''),
          providerId: String(row.provider_id ?? ''),
        }))
      }
    }

    // Fall back to Stacks' native `subscriptions` table when commerce's
    // `payment_transactions` table is not enabled.
    const subs = await db
      .selectFrom('subscriptions')
      .select(['id', 'plan', 'provider_status', 'unit_price', 'quantity', 'provider_type', 'provider_id'])
      .where('user_id', '=', userId)
      .where('type', '=', 'tree_adoption')
      .orderBy('id', 'desc')
      .limit(25)
      .execute()
    return subs.map(row => ({
      id: Number(row.id),
      subscriptionId: Number(row.id),
      name: String(row.plan ?? 'Tree adoption'),
      description: `${String(row.provider_type ?? 'local')} (${String(row.provider_status ?? 'active')})`,
      amount: Number(row.unit_price ?? 0) * Math.max(1, Number(row.quantity ?? 1)),
      currency: currencyBySubId.get(Number(row.id)) ?? currencyByProviderSub.get(String(row.provider_id ?? '')) ?? 'eur',
      type: 'subscription',
      providerId: String(row.provider_id ?? ''),
    }))
  }, [])
}

export async function createTreeOfferingForHolding(farmId: number, input: TreeOfferingInput): Promise<{ id: number, slug: string }> {
  if (input.field_id !== null) {
    const field = await db
      .selectFrom('fields')
      .select(['id'])
      .where('id', '=', input.field_id)
      .where('farm_id', '=', farmId)
      .where('deleted_at', 'is', null)
      .executeTakeFirst()
    if (!field)
      throw new Error('field_not_found')
  }

  const slug = await uniqueTreeSlug(input.name, input.species)
  const created = await TreeOffering.create({
    farm_id: farmId,
    field_id: input.field_id,
    slug,
    name: input.name,
    species: input.species,
    variety: input.variety || null,
    tree_code: input.tree_code || null,
    region: input.region || null,
    story: input.story || null,
    planted_year: input.planted_year,
    latitude: input.latitude,
    longitude: input.longitude,
    annual_price_cents: input.annual_price_cents,
    currency: input.currency,
    billing_interval: input.billing_interval,
    shipments_per_year: input.shipments_per_year,
    harvest_months: input.harvest_months,
    box_weight_kg: input.box_weight_kg,
    box_contents: input.box_contents,
    capacity: input.capacity,
    status: input.status,
  })
  return { id: Number(created.id), slug }
}

export async function updateTreeOfferingForHolding(farmId: number, offeringId: number, input: TreeOfferingInput, options: { keepPosition?: boolean } = {}): Promise<{ updated: boolean, priceChanged: boolean }> {
  const existing = await db
    .selectFrom('tree_offerings')
    .select(['id', 'annual_price_cents', 'currency', 'billing_interval'])
    .where('id', '=', offeringId)
    .where('farm_id', '=', farmId)
    .where('deleted_at', 'is', null)
    .executeTakeFirst()
  if (!existing)
    return { updated: false, priceChanged: false }

  if (input.field_id !== null) {
    const field = await db
      .selectFrom('fields')
      .select(['id'])
      .where('id', '=', input.field_id)
      .where('farm_id', '=', farmId)
      .where('deleted_at', 'is', null)
      .executeTakeFirst()
    if (!field)
      return { updated: false, priceChanged: false }
  }

  const priceChanged = Number(existing.annual_price_cents) !== input.annual_price_cents
    || String(existing.currency) !== input.currency
    || String(existing.billing_interval) !== input.billing_interval

  await db
    .updateTable('tree_offerings')
    .set({
      field_id: input.field_id,
      name: input.name,
      species: input.species,
      variety: input.variety || null,
      tree_code: input.tree_code || null,
      region: input.region || null,
      story: input.story || null,
      planted_year: input.planted_year,
      ...(options.keepPosition ? {} : { latitude: input.latitude, longitude: input.longitude }),
      annual_price_cents: input.annual_price_cents,
      currency: input.currency,
      billing_interval: input.billing_interval,
      shipments_per_year: input.shipments_per_year,
      harvest_months: input.harvest_months,
      box_weight_kg: input.box_weight_kg,
      box_contents: input.box_contents,
      capacity: input.capacity,
      status: input.status,
      updated_at: new Date().toISOString(),
    })
    .where('id', '=', offeringId)
    .where('farm_id', '=', farmId)
    .execute()
  return { updated: true, priceChanged }
}

export async function setTreeOfferingStatusForHolding(farmId: number, offeringId: number, status: TreeOfferingStatus): Promise<boolean> {
  const existing = await db
    .selectFrom('tree_offerings')
    .select(['id'])
    .where('id', '=', offeringId)
    .where('farm_id', '=', farmId)
    .where('deleted_at', 'is', null)
    .executeTakeFirst()
  if (!existing)
    return false

  await db
    .updateTable('tree_offerings')
    .set({ status, updated_at: new Date().toISOString() })
    .where('id', '=', offeringId)
    .where('farm_id', '=', farmId)
    .execute()
  return true
}

export async function createTreeUpdateForHolding(farmId: number, offeringId: number, authorUserId: number, input: TreeUpdateInput): Promise<number | null> {
  const existing = await db
    .selectFrom('tree_offerings')
    .select(['id'])
    .where('id', '=', offeringId)
    .where('farm_id', '=', farmId)
    .where('deleted_at', 'is', null)
    .executeTakeFirst()
  if (!existing)
    return null

  const created = await TreeUpdate.create({
    tree_offering_id: offeringId,
    farm_id: farmId,
    author_user_id: authorUserId || null,
    stage: input.stage,
    title: input.title,
    body: input.body,
    canopy_health_pct: input.canopy_health_pct,
    rainfall_mm: input.rainfall_mm,
    recorded_at: input.recorded_at,
  })
  return Number(created.id)
}

export async function createTreeShipmentForHolding(farmId: number, input: TreeShipmentInput): Promise<number | null> {
  const adoption = await db
    .selectFrom('tree_adoptions')
    .select(['id', 'tree_offering_id', 'farm_id'])
    .where('id', '=', input.tree_adoption_id)
    .where('farm_id', '=', farmId)
    .executeTakeFirst()
  if (!adoption)
    return null

  const now = new Date().toISOString()
  const created = await TreeShipment.create({
    tree_adoption_id: Number(adoption.id),
    tree_offering_id: Number(adoption.tree_offering_id),
    farm_id: farmId,
    season_label: input.season_label,
    status: input.status,
    scheduled_for: input.scheduled_for || null,
    harvested_at: input.status === 'harvested' || input.status === 'packed' || input.status === 'shipped' || input.status === 'delivered' ? now : null,
    shipped_at: input.status === 'shipped' || input.status === 'delivered' ? now : null,
    delivered_at: input.status === 'delivered' ? now : null,
    weight_kg: input.weight_kg,
    carrier: input.carrier || null,
    tracking_code: input.tracking_code || null,
    notes: input.notes || null,
  })
  return Number(created.id)
}

export async function updateTreeShipmentForHolding(
  farmId: number,
  shipmentId: number,
  input: TreeShipmentUpdateInput,
): Promise<{ updated: boolean, transitionedToShipped: boolean }> {
  const existing = await db
    .selectFrom('tree_shipments')
    .select(['id', 'status', 'harvested_at', 'shipped_at', 'delivered_at'])
    .where('id', '=', shipmentId)
    .where('farm_id', '=', farmId)
    .executeTakeFirst()
  if (!existing)
    return { updated: false, transitionedToShipped: false }

  const now = new Date().toISOString()
  const harvestedAt = existing.harvested_at ?? (['harvested', 'packed', 'shipped', 'delivered'].includes(input.status) ? now : null)
  const shippedAt = existing.shipped_at ?? (['shipped', 'delivered'].includes(input.status) ? now : null)
  const deliveredAt = existing.delivered_at ?? (input.status === 'delivered' ? now : null)
  const transitionedToShipped = existing.status !== 'shipped' && existing.status !== 'delivered' && input.status === 'shipped'

  await db
    .updateTable('tree_shipments')
    .set({
      status: input.status,
      scheduled_for: input.scheduled_for || null,
      harvested_at: harvestedAt,
      shipped_at: shippedAt,
      delivered_at: deliveredAt,
      weight_kg: input.weight_kg,
      carrier: input.carrier || null,
      tracking_code: input.tracking_code || null,
      notes: input.notes || null,
      updated_at: now,
    })
    .where('id', '=', shipmentId)
    .where('farm_id', '=', farmId)
    .execute()
  return { updated: true, transitionedToShipped }
}

export async function updateAdoptionProfileForUser(userId: number, adoptionId: number, input: TreeAdoptionProfileInput): Promise<boolean> {
  const existing = await db
    .selectFrom('tree_adoptions')
    .select(['id'])
    .where('id', '=', adoptionId)
    .where('user_id', '=', userId)
    .executeTakeFirst()
  if (!existing)
    return false

  await db
    .updateTable('tree_adoptions')
    .set({
      tree_nickname: input.tree_nickname || null,
      dedication: input.dedication || null,
      shipping_name: input.shipping_name || null,
      shipping_address: input.shipping_address || null,
      updated_at: new Date().toISOString(),
    })
    .where('id', '=', adoptionId)
    .where('user_id', '=', userId)
    .execute()
  return true
}

export async function ensureInitialShipmentsForAdoption(
  adoptionId: number,
  offering: { id: number, farm_id: number, shipments_per_year: number, harvest_months: string, box_weight_kg?: number | null },
  connection: typeof db = db,
): Promise<number> {
  const existing = await connection
    .selectFrom('tree_shipments')
    .select(['id'])
    .where('tree_adoption_id', '=', adoptionId)
    .execute()
  if (existing.length > 0)
    return existing.length

  const schedule = buildInitialShipmentSchedule(offering)
  for (const box of schedule) {
    await connection.insertInto('tree_shipments').values({
      uuid: crypto.randomUUID(),
      tree_adoption_id: adoptionId,
      tree_offering_id: offering.id,
      farm_id: offering.farm_id,
      season_label: box.season_label,
      status: 'scheduled',
      scheduled_for: box.scheduled_for,
      weight_kg: box.weight_kg,
      notes: null,
    }).execute()
  }
  return schedule.length
}

/**
 * Schedules the next cycle's harvest boxes on a subscription renewal. A month
 * that already holds its boxes gets no more, whatever number they carry, so
 * neither a repeated webhook nor a monthly renewal creates a box twice.
 */
export async function scheduleRenewalShipmentsForAdoption(
  adoptionId: number,
  offering: { id: number, farm_id: number, shipments_per_year: number, harvest_months: string, box_weight_kg?: number | null },
  renewalDate = new Date(),
): Promise<number> {
  const existing = await db
    .selectFrom('tree_shipments')
    .select(['scheduled_for'])
    .where('tree_adoption_id', '=', adoptionId)
    .execute()
  const planned = new Map<string, number>()
  for (const row of existing) {
    const when = String(row.scheduled_for ?? '')
    planned.set(when, (planned.get(when) ?? 0) + 1)
  }
  const schedule = buildInitialShipmentSchedule(offering, renewalDate)
  let added = 0
  for (const box of schedule) {
    const already = planned.get(box.scheduled_for) ?? 0
    if (already > 0) {
      planned.set(box.scheduled_for, already - 1)
      continue
    }
    await TreeShipment.create({
      tree_adoption_id: adoptionId,
      tree_offering_id: offering.id,
      farm_id: offering.farm_id,
      season_label: box.season_label,
      status: 'scheduled',
      scheduled_for: box.scheduled_for,
      weight_kg: box.weight_kg,
      notes: null,
    })
    added++
  }
  return added
}

/**
 * Builds an RFC 4180, DDE formula-safe CSV harvest shipping manifest for a holding.
 */
export async function buildTreeShipmentsCsv(farmId: number, statusFilter = ''): Promise<string> {
  const adoptions = await listHoldingAdoptionsAndShipments(farmId)
  const headers = [
    'shipment_id',
    'tree_name',
    'species',
    'tree_nickname',
    'adopter_name',
    'adopter_email',
    'shipping_name',
    'shipping_address',
    'season_label',
    'status',
    'scheduled_for',
    'weight_kg',
    'carrier',
    'tracking_code',
    'notes',
  ]
  const rows: unknown[][] = []
  for (const adoption of adoptions) {
    for (const box of adoption.shipments) {
      // An open box of a cancelled adoption is not going anywhere.
      if (statusFilter === 'open' && (box.status === 'delivered' || adoption.status === 'canceled'))
        continue
      if (statusFilter && statusFilter !== 'open' && statusFilter !== 'all' && box.status !== statusFilter)
        continue
      rows.push([
        box.id,
        adoption.offeringName,
        adoption.species,
        adoption.treeNickname,
        adoption.adopterName,
        adoption.adopterEmail,
        adoption.shippingName || adoption.adopterName,
        adoption.shippingAddress,
        box.seasonLabel,
        box.status,
        box.scheduledFor,
        box.weightKg ?? '',
        box.carrier,
        box.trackingCode,
        box.notes,
      ])
    }
  }
  return toSafeCsv(headers, rows)
}

/**
 * Builds an RFC 5545 iCalendar (.ics) feed of all scheduled and shipped
 * harvest boxes across a signed-in adopter's active and canceling tree
 * subscriptions.
 */
export async function buildUserHarvestCalendarIcs(userId: number, userName?: string | null): Promise<string> {
  const adoptions = await listUserAdoptions(userId)
  const events: CalendarEventItem[] = []
  for (const adoption of adoptions) {
    if (adoption.status === 'canceled' || adoption.status === 'pending')
      continue
    const displayName = adoption.treeNickname || adoption.offering.name
    for (const box of adoption.shipments) {
      const startsAt = box.scheduledFor || box.shippedAt || box.deliveredAt
      if (!startsAt)
        continue
      const details = [
        `${adoption.offering.farmName} - ${adoption.offering.name}`,
        `Status: ${box.status}`,
        ...(box.weightKg != null ? [`Weight: ${box.weightKg} kg`] : []),
        ...(box.carrier ? [`Carrier: ${box.carrier}`] : []),
        ...(box.trackingCode ? [`Tracking: ${box.trackingCode}`] : []),
        ...(box.notes ? [box.notes] : []),
      ]
      events.push({
        uid: `tree-shipment-${box.id}`,
        startsAt,
        allDay: true,
        summary: `Harvest box: ${displayName} (${box.seasonLabel})`,
        description: details.join(' | '),
      })
    }
  }
  const calLabel = userName && userName.trim() ? `${userName.trim()} Harvest Boxes` : 'Harvest Boxes'
  return buildHoldingCalendarIcs(calLabel, events)
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/[\u2014\u2013]/g, '-')
}

export function toAtomIso(raw: string | null | undefined, fallback: string): string {
  if (!raw)
    return fallback
  const parsed = new Date(raw.includes('T') ? raw : `${raw}T12:00:00Z`)
  return Number.isNaN(parsed.getTime()) ? fallback : parsed.toISOString()
}

/**
 * Builds an RFC 4287 Atom 1.0 XML feed of seasonal orchard journal updates
 * for a public adoptable tree profile.
 */
export async function buildTreeUpdatesAtomXml(slug: string, origin = 'https://openfarm.ing'): Promise<string | null> {
  const profile = await getPublicTreeProfile(slug)
  if (!profile)
    return null
  const base = origin.replace(/\/+$/, '')
  const pageUrl = `${base}/trees/${encodeURIComponent(profile.offering.slug)}`
  const feedUrl = `${base}/api/trees/${encodeURIComponent(profile.offering.slug)}/updates.xml`
  const fallbackIso = new Date().toISOString()
  const updatedIso = profile.updates[0] ? toAtomIso(profile.updates[0].recordedAt, fallbackIso) : fallbackIso

  const entries = profile.updates.map((entry) => {
    const entryIso = toAtomIso(entry.recordedAt, updatedIso)
    const metrics: string[] = [`Stage: ${entry.stage.replace(/_/g, ' ')}`]
    if (entry.canopyHealthPct !== null)
      metrics.push(`Canopy health: ${entry.canopyHealthPct}%`)
    if (entry.rainfallMm !== null)
      metrics.push(`Rainfall: ${entry.rainfallMm} mm`)
    const summaryText = `${entry.body} (${metrics.join(', ')})`
    return [
      '  <entry>',
      `    <id>${escapeXml(`${pageUrl}#update-${entry.id}`)}</id>`,
      `    <title>${escapeXml(entry.title)}</title>`,
      `    <updated>${escapeXml(entryIso)}</updated>`,
      `    <link rel="alternate" href="${escapeXml(`${pageUrl}#update-${entry.id}`)}"/>`,
      `    <author><name>${escapeXml(profile.offering.farmName)}</name></author>`,
      `    <summary type="text">${escapeXml(summaryText)}</summary>`,
      '  </entry>',
    ].join('\n')
  }).join('\n')

  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom">',
    `  <id>${escapeXml(feedUrl)}</id>`,
    `  <title>${escapeXml(`${profile.offering.name} - Orchard Journal`)}</title>`,
    `  <subtitle>${escapeXml(`${profile.offering.farmName} seasonal updates and harvest progress`)}</subtitle>`,
    `  <updated>${escapeXml(updatedIso)}</updated>`,
    `  <link rel="self" type="application/atom+xml" href="${escapeXml(feedUrl)}"/>`,
    `  <link rel="alternate" type="text/html" href="${escapeXml(pageUrl)}"/>`,
    `  <author><name>${escapeXml(profile.offering.farmName)}</name></author>`,
    ...(entries ? [entries] : []),
    '</feed>',
    '',
  ].join('\n')
}

/**
 * Allows the authenticated adopter to confirm delivery of one of their own
 * shipped harvest boxes, transitioning it from `shipped` to `delivered`.
 */
export async function confirmTreeShipmentDeliveryForUser(
  userId: number,
  shipmentId: number,
): Promise<{ confirmed: boolean, farmId?: number, offeringId?: number }> {
  const shipment = await db
    .selectFrom('tree_shipments')
    .select(['id', 'tree_adoption_id', 'tree_offering_id', 'farm_id', 'status'])
    .where('id', '=', shipmentId)
    .executeTakeFirst()
  if (!shipment || shipment.status !== 'shipped')
    return { confirmed: false }

  const adoption = await db
    .selectFrom('tree_adoptions')
    .select(['id'])
    .where('id', '=', Number(shipment.tree_adoption_id))
    .where('user_id', '=', userId)
    .executeTakeFirst()
  if (!adoption)
    return { confirmed: false }

  const now = new Date().toISOString()
  await db
    .updateTable('tree_shipments')
    .set({
      status: 'delivered',
      delivered_at: now,
      updated_at: now,
    })
    .where('id', '=', shipmentId)
    .where('status', '=', 'shipped')
    .execute()

  return {
    confirmed: true,
    farmId: Number(shipment.farm_id),
    offeringId: Number(shipment.tree_offering_id),
  }
}

/**
 * Moves the next open harvest box of every running adoption on a holding
 * (optionally of one tree offering) to `packed` or `shipped`, returning the
 * updated shipment IDs and those that newly became `shipped`. Boxes planned
 * for later in the year stay as they are, and a cancelled adoption gets none.
 */
export async function bulkDispatchTreeShipmentsForHolding(
  farmId: number,
  input: { targetStatus: 'packed' | 'shipped', offeringId?: number | null, carrier?: string, notes?: string },
): Promise<{ updatedIds: number[], shippedIds: number[] }> {
  let q = db
    .selectFrom('tree_shipments')
    .select(['id', 'tree_adoption_id', 'status', 'harvested_at', 'shipped_at', 'carrier', 'notes'])
    .where('farm_id', '=', farmId)
    .where('status', 'in', ['scheduled', 'harvested', 'packed'])
  if (input.offeringId && input.offeringId > 0)
    q = q.where('tree_offering_id', '=', input.offeringId)

  const open = await q.orderBy('id', 'asc').execute()
  if (open.length === 0)
    return { updatedIds: [], shippedIds: [] }

  const running = await db
    .selectFrom('tree_adoptions')
    .select(['id'])
    .where('farm_id', '=', farmId)
    .where('status', 'in', ['active', 'canceling'])
    .execute()
  const waiting = new Set(running.map(row => Number(row.id)))
  const rows = open.filter((row) => {
    // The first open box is the next one; deleting the adoption skips its later boxes.
    if (!waiting.delete(Number(row.tree_adoption_id)))
      return false
    return !(input.targetStatus === 'packed' && row.status === 'packed')
  })

  const now = new Date().toISOString()
  const cleanCarrier = String(input.carrier ?? '').trim().slice(0, 80)
  const cleanNotes = String(input.notes ?? '').trim().slice(0, 1000)
  const updatedIds: number[] = []
  const shippedIds: number[] = []

  for (const row of rows) {
    const id = Number(row.id)
    await db
      .updateTable('tree_shipments')
      .set({
        status: input.targetStatus,
        harvested_at: row.harvested_at ?? now,
        shipped_at: input.targetStatus === 'shipped' ? (row.shipped_at ?? now) : row.shipped_at,
        carrier: cleanCarrier || row.carrier || null,
        notes: cleanNotes || row.notes || null,
        updated_at: now,
      })
      .where('id', '=', id)
      .where('farm_id', '=', farmId)
      .execute()
    updatedIds.push(id)
    if (input.targetStatus === 'shipped')
      shippedIds.push(id)
  }

  return { updatedIds, shippedIds }
}

/** Ensures `TreeAdoption` model is imported and typed for direct queries. */
export { TreeAdoption, TreeOffering, TreeShipment, TreeUpdate }
