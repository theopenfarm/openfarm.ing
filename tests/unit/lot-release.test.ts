import { expect, test } from 'bun:test'
import { evaluateFarmVending } from '../../app/Support/agronomy/farm-vending'
import { buildHofladenLmivLabel, buildLotRecallManifest } from '../../app/Support/agronomy/hofladen-recall'
import { recordHarvestLotEvent, verifyHarvestLot } from '../../app/Support/agronomy/lot-traceability'
import { recordFieldSprayLockout } from '../../app/Support/agronomy/phi-rei-lockout'

const base = { farmId: 7001, fieldId: 42, lotCode: 'W1', crop: 'Wheat', tonnes: 10, stage: 'harvest' as const }

test('stage order, origin, moisture, mass and label validation precede ledger mutation', () => {
  for (const bad of [{ stage: 'buyer_delivery' as const, buyerRef: 'A' }, { lotCode: 'A/B' }, { tonnes: -1 }, { moisturePct: 101 }])
    expect(() => recordHarvestLotEvent({ ...base, ...bad })).toThrow()
  recordHarvestLotEvent(base)
  for (const bad of [{ crop: 'Barley' }, { fieldId: 1 }, { variety: 'Other' }])
    expect(() => recordHarvestLotEvent({ ...base, ...bad, stage: 'quality_lab' })).toThrow()
  expect(recordHarvestLotEvent({ ...base, stage: 'quality_lab' }).saleStatus).toBe('cleared_for_sale')
  const delivery = { ...base, stage: 'buyer_delivery' as const, buyerRef: 'A', tonnes: 6 }
  recordHarvestLotEvent(delivery)
  expect(() => recordHarvestLotEvent(delivery)).toThrow()
  expect(verifyHarvestLot(base.farmId, base.lotCode).steps).toBe(3)
})

test('linked transfers roll back together and later PHI evidence holds every descendant', () => {
  const source = { ...base, lotCode: 'A', fieldId: 46 }
  recordHarvestLotEvent(source)
  recordHarvestLotEvent({ ...source, lotCode: 'B' })
  const blend = { ...source, lotCode: 'C', stage: 'blend' as const, sources: [{ lotCode: 'A', tonnes: 6 }, { lotCode: 'B', tonnes: 4 }] }
  expect(() => recordHarvestLotEvent({ ...blend, tonnes: 9 })).toThrow()
  expect(verifyHarvestLot(base.farmId, 'A').steps).toBe(1)
  recordHarvestLotEvent(blend)
  expect(verifyHarvestLot(base.farmId, 'C').saleStatus).toBe('cleared_for_sale')
  recordFieldSprayLockout({ farmId: base.farmId, fieldId: 46, productName: 'P', reiHours: 24, grazingBanDays: 14, phiDays: 21, sprayedAt: new Date(Date.now() - 60000).toISOString() })
  expect(verifyHarvestLot(base.farmId, 'C').saleStatus).toBe('quarantined_phi_active')
  expect(() => recordHarvestLotEvent({ ...source, lotCode: 'C', stage: 'buyer_delivery', buyerRef: 'X' })).toThrow()
})

test('late harvest requires review before release', () => {
  const event = recordHarvestLotEvent({ ...base, lotCode: 'LATE', timestampIso: new Date(Date.now() - 600000).toISOString() })
  expect(event.saleStatus).toBe('in_progress')
  expect(event.recordedAt).not.toBe(event.timestamp)
  const review = { ...base, lotCode: 'LATE', tonnes: undefined, stage: 'harvest_review' as const, evidenceRef: 'weighbridge-88' }
  const deliver = { ...base, lotCode: 'LATE', stage: 'buyer_delivery' as const, buyerRef: 'B' }
  expect(() => recordHarvestLotEvent(deliver)).toThrow()
  expect(() => recordHarvestLotEvent(review)).toThrow()
  expect(recordHarvestLotEvent({ ...review, reviewedBy: 6 }).saleStatus).toBe('cleared_for_sale')
  expect(recordHarvestLotEvent(deliver).saleStatus).toBe('cleared_for_sale')
})

test('recall covers 501 orders, preserves unit counts and flags unreachable recipients', () => {
  const orders = Array.from({ length: 500 }, () => ({ contact: 'a@b.de', units: 1, customerName: 'A' }))
  orders.push({ contact: '', units: 2, customerName: 'B' })
  const input = { lotCode: 'AB', reason: 'test', orders }
  const recall = buildLotRecallManifest(input)
  expect(recall.totalUnitsAffected).toBe(502)
  expect(recall.affectedCustomersCount).toBe(2)
  expect(recall.uncontactableCount).toBe(1)
  expect(recall.customerNotices[0]?.orderUnits.length).toBe(500)
  expect(() => buildLotRecallManifest({ ...input, lotCode: 'A/B' })).toThrow()
  orders[0]!.units = 0
  expect(() => buildLotRecallManifest(input)).toThrow()
})

test('review cannot override an undeclared milk ingredient or unrecognized allergen', () => {
  const label = { lotCode: 'AB', productName: 'P', producerName: 'F', packedAtIso: new Date().toISOString(),
    shelfLifeDays: 1, ingredients: ['milk'], allergens: [], netWeightGrams: 50, allergenReviewConfirmed: true }
  expect(buildHofladenLmivLabel(label).lmivCompliant).toBe(false)
  expect(buildHofladenLmivLabel({ ...label, allergens: ['milk', 'bad' as any] }).lmivCompliant).toBe(false)
  expect(buildHofladenLmivLabel({ ...label, allergens: ['milk'], allergenReviewConfirmed: false }).lmivCompliant).toBe(false)
})

test('slot 201 and invalid age-gate flags can lock sales', () => {
  const slot = { sku: 'P', stockRemaining: 2, restockThreshold: 1, category: 'eggs_produce' as const, ageGateEnabled: false }
  const input = { chillerTempC: 10, expectedCashEur: 1, countedCashEur: 1 }
  expect(evaluateFarmVending({ ...input, slots: [...Array(200).fill(slot), { ...slot, category: 'raw_milk_dairy' }] }).chillerColdLockTriggered).toBe(true)
  expect(evaluateFarmVending({ ...input, slots: [{ ...slot, ageGateEnabled: 'false' as any }] }).status).toBe('locked_safety_or_legal')
})
