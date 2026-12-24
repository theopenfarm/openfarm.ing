import { createHash } from 'node:crypto'
import { opsKvGet, opsKvList, opsKvSet, opsKvTransaction } from '../sqlite-kv'
import { checkFieldEntryClearance } from './phi-rei-lockout'

/**
 * EU Food Safety Regulation (EC) 178/2002 Seed-to-Silo Lot Traceability Ledger.
 *
 * Links Parcel -> Variety -> Spray PHI Clearance -> Harvest -> Silo -> Buyer Delivery
 * in a tamper-evident SHA-256 hash chain persisted in SQLite. Automatically refuses
 * `cleared_for_sale` status if an active Pre-Harvest Interval (Wartezeit) lockout
 * existed at harvest time.
 */

export const LOT_STAGES = ['seeding', 'harvest', 'silo_intake', 'quality_lab', 'buyer_delivery', 'transfer_out', 'blend', 'harvest_review'] as const
export type LotStage = typeof LOT_STAGES[number]

export interface HarvestLotEvent {
  step: number
  farmId: number
  lotCode: string
  fieldId: number
  stage: LotStage
  crop: string
  variety: string
  tonnes?: number
  moisturePct?: number
  siloId?: string
  buyerRef?: string
  phiCleared: boolean
  phiBlockingReason: string | null
  saleStatus: 'cleared_for_sale' | 'quarantined_phi_active' | 'in_progress'
  timestamp: string
  recordedAt?: string
  reviewedBy?: number
  evidenceRef?: string
  sources?: LotTransfer[]
  targetLot?: string
  previousHash: string
  eventHash: string
}

const NS = 'eu178_lot_chain'
const MAX_LOT_EVENTS = 250
interface LotTransfer {
  lotCode: string
  tonnes: number
}

export function normalizeLotCode(lotCode: string): string {
  const code = typeof lotCode === 'string' ? lotCode.trim() : ''
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/.test(code) ? code.toUpperCase() : ''
}

function keyFor(farmId: number, lotCode: string): string {
  return `${farmId}::${normalizeLotCode(lotCode)}`
}

function hashEvent(body: Omit<HarvestLotEvent, 'eventHash'>): string {
  return createHash('sha256').update(JSON.stringify(body)).digest('hex')
}

interface LotInput {
  farmId: number
  lotCode: string
  fieldId: number
  stage: LotStage
  crop: string
  variety?: string
  tonnes?: number
  moisturePct?: number
  siloId?: string
  buyerRef?: string
  timestampIso?: string
  reviewedBy?: number
  evidenceRef?: string
  sources?: LotTransfer[]
}

export function recordHarvestLotEvent(input: LotInput): HarvestLotEvent {
  return opsKvTransaction(() => appendEvent(input))
}

/** Why an event was not taken: `code` names the reason for the page, which has it in the visitor's language. */
export class LotRefusal extends RangeError {
  constructor(readonly code: string, message: string) {
    super(message)
  }
}

function mass(tonnes: number): number {
  const grams = Math.round(tonnes * 1_000_000)
  if (!Number.isSafeInteger(grams) || grams <= 0 || grams / 1_000_000 !== tonnes)
    throw new LotRefusal('lot', 'Supply positive tonnes to gram precision.')
  return grams
}

function appendEvent(input: LotInput, targetLot?: string): HarvestLotEvent {
  const lotCode = normalizeLotCode(input.lotCode)
  if (!lotCode || !Number.isSafeInteger(input.fieldId) || input.fieldId <= 0 || !input.crop?.trim()
    || !LOT_STAGES.includes(input.stage)
    || (input.stage === 'transfer_out' && !targetLot))
    throw new LotRefusal('lot', 'Supply an unambiguous lot identifier, origin, crop and supported stage.')
  const nowMs = Date.now()
  const parsedMs = input.timestampIso == null ? nowMs : Date.parse(input.timestampIso)
  if (!Number.isFinite(parsedMs) || parsedMs > nowMs)
    throw new LotRefusal('lot_time', 'Provide a valid event time no later than now.')
  const timestamp = new Date(parsedMs).toISOString()
  const key = keyFor(input.farmId, lotCode)
  const list = opsKvGet<HarvestLotEvent[]>(NS, key, nowMs, true) ?? []
  const prior = list.length ? verifyHarvestLot(input.farmId, lotCode) : null
  if (prior && !prior.valid)
    throw new LotRefusal('lot_broken', 'Lot chain failed verification.')
  if (list.length >= MAX_LOT_EVENTS)
    throw new LotRefusal('lot_full', 'Lot event capacity exceeded.')
  const prev = list.at(-1)
  const first = list[0]
  const origin = list.find(e => e.stage === 'harvest' || e.stage === 'blend')
  const crop = input.crop.trim()
  const variety = input.variety?.trim() ?? first?.variety ?? 'Standard'
  if (!variety || crop.length > 64 || variety.length > 64
    || (first && (first.crop !== crop || first.fieldId !== input.fieldId || first.variety !== variety)))
    throw new LotRefusal('lot_origin', 'A lot cannot change field, crop or variety.')
  if (prev && Date.parse(prev.timestamp) > parsedMs)
    throw new LotRefusal('lot_order', 'Events must be in chronological order.')
  if ((input.stage === 'seeding' && first) || (input.stage === 'harvest' && origin)
    || (input.stage === 'blend' && first) || (!origin && !['seeding', 'harvest', 'blend'].includes(input.stage)))
    throw new LotRefusal('lot_harvest', 'Record one harvest before processing or delivery.')
  if (input.stage === 'harvest_review' && (origin?.stage !== 'harvest' || prior?.saleStatus !== 'in_progress'
    || !Number.isSafeInteger(input.reviewedBy) || !(input.reviewedBy! > 0) || !input.evidenceRef?.trim()
    || input.evidenceRef.length > 200 || input.timestampIso != null || input.tonnes != null))
    throw new LotRefusal('lot_review', 'Review a pending harvest with a signed-in operator and supporting evidence.')
  if (input.stage === 'buyer_delivery' && prior?.saleStatus !== 'cleared_for_sale')
    throw new LotRefusal('lot_waiting', 'Resolve outstanding harvest evidence or quarantine before delivery.')
  if (input.moisturePct != null && (!Number.isFinite(input.moisturePct) || input.moisturePct < 0 || input.moisturePct > 100))
    throw new LotRefusal('lot', 'Moisture must be between 0 and 100 percent.')
  if (input.tonnes != null)
    mass(input.tonnes)
  if (input.stage === 'harvest' && !input.tonnes)
    throw new LotRefusal('lot_tonnes', 'Record the harvested tonnage.')
  if (input.stage === 'buyer_delivery' && (!input.buyerRef?.trim() || !input.tonnes))
    throw new LotRefusal('lot_buyer', 'Record buyer and delivered tonnes.')
  if (input.stage === 'silo_intake' && !input.siloId?.trim())
    throw new LotRefusal('lot_silo', 'Record the receiving silo.')
  if (origin && input.tonnes != null) {
    const used = list.filter(e => e.stage === 'buyer_delivery' || e.stage === 'transfer_out')
      .reduce((sum, e) => sum + mass(e.tonnes!), 0)
    if (used + mass(input.tonnes) > mass(origin.tonnes!))
      throw new LotRefusal('lot_mass', 'Transfer exceeds remaining lot mass.')
  }
  let sources: LotTransfer[] | undefined
  let tonnes = input.tonnes
  if (input.stage === 'blend') {
    if (!Array.isArray(input.sources) || !input.sources.length)
      throw new LotRefusal('lot', 'Link the source lots and transferred tonnes.')
    sources = []
    let grams = 0
    for (const source of input.sources) {
      const code = normalizeLotCode(source?.lotCode)
      const verified = verifyHarvestLot(input.farmId, code)
      const parent = verified.events[0]
      if (!parent || code === lotCode || parent.crop !== crop || !verified.valid || verified.saleStatus !== 'cleared_for_sale')
        throw new LotRefusal('lot', 'Only cleared source lots of the same crop can be transferred.')
      grams += mass(source.tonnes)
      appendEvent({ farmId: input.farmId, fieldId: parent.fieldId, crop, lotCode: code, stage: 'transfer_out',
        tonnes: source.tonnes, timestampIso: timestamp }, lotCode)
      sources.push({ lotCode: code, tonnes: source.tonnes })
    }
    if (!Number.isSafeInteger(grams) || (tonnes != null && mass(tonnes) !== grams))
      throw new LotRefusal('lot', 'Blend mass does not reconcile.')
    tonnes = grams / 1_000_000
  }
  const clearance = input.stage === 'harvest'
    ? checkFieldEntryClearance(input.farmId, input.fieldId, 'harvest', timestamp)
    : undefined
  const retrospective = input.stage === 'harvest' && nowMs - parsedMs > 300000
  const phiCleared = prior?.saleStatus !== 'quarantined_phi_active' && (clearance?.cleared ?? origin?.phiCleared ?? true)
  const phiBlockingReason = clearance?.blockingLockouts[0]?.reason ?? (clearance?.unavailable ? 'Treatment history unavailable' : origin?.phiBlockingReason ?? null)
  const saleStatus: HarvestLotEvent['saleStatus'] = !phiCleared ? 'quarantined_phi_active'
    : input.stage === 'harvest_review' ? 'cleared_for_sale'
      : retrospective || input.stage === 'seeding' || (origin && prior?.saleStatus === 'in_progress') ? 'in_progress' : 'cleared_for_sale'

  const body: Omit<HarvestLotEvent, 'eventHash'> = {
    step: (prev?.step ?? 0) + 1,
    farmId: input.farmId,
    lotCode,
    fieldId: input.fieldId,
    stage: input.stage,
    crop,
    variety,
    tonnes,
    sources,
    targetLot,
    recordedAt: new Date(nowMs).toISOString(),
    reviewedBy: input.stage === 'harvest_review' ? input.reviewedBy : undefined,
    evidenceRef: input.evidenceRef?.trim(),
    moisturePct: input.moisturePct !== undefined ? Number(input.moisturePct) : undefined,
    siloId: input.siloId?.trim().slice(0, 48),
    buyerRef: input.buyerRef?.trim().slice(0, 80),
    phiCleared,
    phiBlockingReason,
    saleStatus,
    timestamp,
    previousHash: prev?.eventHash ?? 'GENESIS',
  }

  const event: HarvestLotEvent = { ...body, eventHash: hashEvent(body) }
  opsKvSet(NS, key, [...list, event], null)
  return event
}

export function verifyHarvestLot(farmId: number, lotCode: string, ancestors = new Set<string>()): {
  valid: boolean
  steps: number
  lotCode: string
  saleStatus: HarvestLotEvent['saleStatus'] | 'unknown'
  tipHash: string | null
  events: HarvestLotEvent[]
} {
  const clean = normalizeLotCode(lotCode)
  const events = clean ? (opsKvGet<HarvestLotEvent[]>(NS, keyFor(farmId, clean), Date.now(), true) ?? []) : []
  if (events.length === 0 || ancestors.has(clean)) {
    return { valid: false, steps: 0, lotCode: clean, saleStatus: 'unknown', tipHash: null, events: [] }
  }
  for (let i = 0; i < events.length; i++) {
    const item = events[i]
    if (!item || item.step !== i + 1 || item.farmId !== farmId || item.lotCode !== clean
      || item.fieldId !== events[0]?.fieldId || item.crop !== events[0]?.crop || item.variety !== events[0]?.variety)
      return { valid: false, steps: events.length, lotCode: clean, saleStatus: 'unknown', tipHash: null, events }
    const { eventHash, ...rest } = item
    if (hashEvent(rest) !== eventHash) {
      return { valid: false, steps: events.length, lotCode: clean, saleStatus: 'unknown', tipHash: null, events }
    }
    const prev = i > 0 ? events[i - 1] : undefined
    const expectedPrev = prev ? prev.eventHash : 'GENESIS'
    if (item.previousHash !== expectedPrev) {
      return { valid: false, steps: events.length, lotCode: clean, saleStatus: 'unknown', tipHash: null, events }
    }
  }
  const last = events[events.length - 1]
  const origin = events.find(e => e.stage === 'harvest' || e.stage === 'blend')
  if (!origin && events.some(e => e.stage !== 'seeding'))
    return { valid: false, steps: events.length, lotCode: clean, saleStatus: 'unknown', tipHash: null, events }
  const held = origin?.stage === 'harvest'
    ? !checkFieldEntryClearance(farmId, origin.fieldId, 'harvest', origin.timestamp).cleared
    : origin?.sources?.some(source => verifyHarvestLot(farmId, source.lotCode, new Set([...ancestors, clean])).saleStatus !== 'cleared_for_sale')

  return {
    valid: true,
    steps: events.length,
    lotCode: clean,
    saleStatus: held || origin?.saleStatus === 'quarantined_phi_active' ? 'quarantined_phi_active'
      : events.some(e => e.stage === 'harvest_review' && e.reviewedBy && e.evidenceRef) ? 'cleared_for_sale'
        : origin?.saleStatus ?? 'in_progress',
    tipHash: last?.eventHash ?? null,
    events,
  }
}

export function listHarvestLots(farmId: number): Array<{
  lotCode: string
  crop: string
  latestStage: LotStage
  saleStatus: HarvestLotEvent['saleStatus']
  steps: number
  tipHash: string
  updatedAt: string
}> {
  const prefix = `${farmId}::`
  const out: Array<{
    lotCode: string
    crop: string
    latestStage: LotStage
    saleStatus: HarvestLotEvent['saleStatus']
    steps: number
    tipHash: string
    updatedAt: string
  }> = []
  for (const item of opsKvList<HarvestLotEvent[]>(NS, Date.now(), true, prefix)) {
    if (item.value.length === 0)
      continue
    const last = item.value[item.value.length - 1]
    if (!last)
      continue
    const verified = verifyHarvestLot(farmId, last.lotCode)
    if (!verified.valid || verified.saleStatus === 'unknown')
      throw new Error('Unverifiable lot chain.')
    out.push({
      lotCode: last.lotCode,
      crop: last.crop,
      latestStage: last.stage,
      saleStatus: verified.saleStatus,
      steps: item.value.length,
      tipHash: last.eventHash,
      updatedAt: last.timestamp,
    })
  }
  return out
}
