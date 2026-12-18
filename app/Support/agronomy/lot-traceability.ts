import { createHash } from 'node:crypto'
import { opsKvGet, opsKvList, opsKvSet } from '../sqlite-kv'
import { checkFieldEntryClearance } from './phi-rei-lockout'

/**
 * EU Food Safety Regulation (EC) 178/2002 Seed-to-Silo Lot Traceability Ledger.
 *
 * Links Parcel -> Variety -> Spray PHI Clearance -> Harvest -> Silo -> Buyer Delivery
 * in a tamper-evident SHA-256 hash chain persisted in SQLite. Automatically refuses
 * `cleared_for_sale` status if an active Pre-Harvest Interval (Wartezeit) lockout
 * existed at harvest time.
 */

export type LotStage = 'seeding' | 'harvest' | 'silo_intake' | 'quality_lab' | 'buyer_delivery'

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
  previousHash: string
  eventHash: string
}

const NS = 'eu178_lot_chain'

function keyFor(farmId: number, lotCode: string): string {
  return `${farmId}::${lotCode.trim().toUpperCase()}`
}

function hashEvent(body: Omit<HarvestLotEvent, 'eventHash'>): string {
  return createHash('sha256').update(JSON.stringify(body)).digest('hex')
}

export function recordHarvestLotEvent(input: {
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
}): HarvestLotEvent {
  const lotCode = input.lotCode.trim().toUpperCase().replace(/[^A-Z0-9._-]/g, '').slice(0, 48)
  if (!lotCode)
    throw new Error('Invalid lotCode')

  const timestamp = input.timestampIso && Number.isFinite(Date.parse(input.timestampIso))
    ? new Date(Date.parse(input.timestampIso)).toISOString()
    : new Date().toISOString()

  const clearance = checkFieldEntryClearance(input.farmId, input.fieldId, 'harvest', timestamp)
  const key = keyFor(input.farmId, lotCode)
  const list = opsKvGet<HarvestLotEvent[]>(NS, key) ?? []
  const prev = list[list.length - 1]
  // Quarantine is sticky across the lot chain: a lot harvested during an active PHI
  // must never silently become cleared_for_sale at silo intake or buyer delivery.
  const priorQuarantined = list.find(e => e.saleStatus === 'quarantined_phi_active' || e.phiCleared === false)
  const phiCleared = priorQuarantined ? false : clearance.cleared
  const phiBlockingReason = priorQuarantined
    ? (priorQuarantined.phiBlockingReason ?? 'Lot was previously quarantined due to an active PHI lockout.')
    : (clearance.blockingLockouts[0]?.reason ?? null)

  let saleStatus: HarvestLotEvent['saleStatus'] = priorQuarantined ? 'quarantined_phi_active' : 'in_progress'
  if (input.stage === 'harvest' || input.stage === 'silo_intake' || input.stage === 'buyer_delivery')
    saleStatus = phiCleared ? 'cleared_for_sale' : 'quarantined_phi_active'

  const body: Omit<HarvestLotEvent, 'eventHash'> = {
    step: (prev?.step ?? 0) + 1,
    farmId: input.farmId,
    lotCode,
    fieldId: input.fieldId,
    stage: input.stage,
    crop: input.crop.trim().slice(0, 64),
    variety: (input.variety ?? 'Standard').trim().slice(0, 64),
    tonnes: input.tonnes !== undefined ? Number(input.tonnes) : undefined,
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

export function verifyHarvestLot(farmId: number, lotCode: string): {
  valid: boolean
  steps: number
  lotCode: string
  saleStatus: HarvestLotEvent['saleStatus'] | 'unknown'
  tipHash: string | null
  events: HarvestLotEvent[]
} {
  const clean = lotCode.trim().toUpperCase()
  const events = opsKvGet<HarvestLotEvent[]>(NS, keyFor(farmId, clean)) ?? []
  for (let i = 0; i < events.length; i++) {
    const item = events[i]
    if (!item)
      continue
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
  return {
    valid: true,
    steps: events.length,
    lotCode: clean,
    saleStatus: last?.saleStatus ?? 'unknown',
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
  for (const item of opsKvList<HarvestLotEvent[]>(NS)) {
    if (!item.key.startsWith(prefix) || item.value.length === 0)
      continue
    const last = item.value[item.value.length - 1]
    if (!last)
      continue
    out.push({
      lotCode: last.lotCode,
      crop: last.crop,
      latestStage: last.stage,
      saleStatus: last.saleStatus,
      steps: item.value.length,
      tipHash: last.eventHash,
      updatedAt: last.timestamp,
    })
  }
  return out
}
