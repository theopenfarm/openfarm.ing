/**
 * Unstaffed Farm-Shop Vending Locker (Regiomat / Milchtankstelle)
 * EU Food-Safety Cold-Lock (Tier-LMHV §17 <= 4.0 C raw milk / <= 7.0 C meat), JuSchG Age-Gate & Restock Guard.
 */

export interface VendingSlot {
  sku: string
  category: 'raw_milk_dairy' | 'meat_sausage' | 'eggs_produce' | 'alcohol_wine_cider'
  stockRemaining: number
  restockThreshold: number
  ageGateEnabled: boolean
}

export interface FarmVendingInput {
  chillerTempC: number
  slots: VendingSlot[]
  expectedCashEur: number
  countedCashEur: number
}

export interface FarmVendingEvaluation {
  chillerColdLockTriggered: boolean
  juschgAgeGateCompliant: boolean
  restockNeededSkus: string[]
  cashVarianceEur: number
  status: 'operational' | 'restock_needed' | 'locked_safety_or_legal'
  alerts: string[]
}

const categories = new Set(['raw_milk_dairy', 'meat_sausage', 'eggs_produce', 'alcohol_wine_cider'])

export function evaluateFarmVending(input: FarmVendingInput): FarmVendingEvaluation {
  const alerts: string[] = []
  const rawSlots = Array.isArray(input.slots) ? input.slots : []
  const slots: VendingSlot[] = rawSlots.filter((s): s is VendingSlot => Boolean(s && typeof s === 'object'))

  const invalidInventory = !slots.length || slots.length !== rawSlots.length || slots.some(s =>
    !categories.has(s.category) || typeof s.ageGateEnabled !== 'boolean' || !s.sku?.trim()
    || ![s.stockRemaining, s.restockThreshold].every(n => Number.isSafeInteger(n) && n >= 0))
  if (invalidInventory)
    alerts.push('Verify the complete inventory, categories and age gates before enabling sales.')

  const tempFinite = typeof input.chillerTempC === 'number' && Number.isFinite(input.chillerTempC)
  // German Tier-LMHV §17 / EU 853/2004: raw milk must be held <= 4.0 C; meat/sausage <= 7.0 C
  const hasRawMilk = slots.some(s => s.category === 'raw_milk_dairy')
  const hasMeat = slots.some(s => s.category === 'meat_sausage')
  const maxAllowedTempC = hasRawMilk ? 4.0 : (hasMeat ? 7.0 : null)
  const chillerColdLockTriggered = !tempFinite || (maxAllowedTempC !== null && input.chillerTempC > maxAllowedTempC)

  if (!tempFinite) {
    alerts.push('Chiller temperature sensor fault (non-finite reading): automatic door cold-lock engaged fail-closed.')
  }
  else if (chillerColdLockTriggered && maxAllowedTempC !== null) {
    alerts.push(`Chiller temperature (${input.chillerTempC} C > ${maxAllowedTempC.toFixed(1)} C limit): engage automatic door cold-lock on dairy/meat vending slots until inspected.`)
  }

  const unguardedAlcohol = slots.filter(s => s.category === 'alcohol_wine_cider' && !s.ageGateEnabled)
  const juschgAgeGateCompliant = !invalidInventory && unguardedAlcohol.length === 0
  if (unguardedAlcohol.length) {
    alerts.push(`German JuSchG compliance breach: alcohol SKU(s) (${unguardedAlcohol.map(s => String(s.sku ?? 'unknown')).join(', ')}) require eID/bank-card age-verification module.`)
  }

  const restockNeededSkus = slots
    .filter(s => Number.isFinite(s.stockRemaining) && Number.isFinite(s.restockThreshold) && s.stockRemaining <= s.restockThreshold)
    .map(s => String(s.sku ?? 'unknown'))

  const cashValid = Number.isFinite(input.countedCashEur) && Number.isFinite(input.expectedCashEur)
  const cashVarianceEur = cashValid ? Number((input.countedCashEur - input.expectedCashEur).toFixed(2)) : 0
  if (!cashValid) {
    alerts.push('Invalid cash counter telemetry: inspect coin acceptor and reconciliation log.')
  }
  else if (Math.abs(cashVarianceEur) >= 15) {
    alerts.push(`Cash drawer reconciliation variance (EUR ${cashVarianceEur.toFixed(2)}): audit coin acceptor and door tamper sensor.`)
  }

  let status: FarmVendingEvaluation['status'] = 'operational'
  if (chillerColdLockTriggered || !juschgAgeGateCompliant) status = 'locked_safety_or_legal'
  else if (restockNeededSkus.length > 0) status = 'restock_needed'

  return {
    chillerColdLockTriggered,
    juschgAgeGateCompliant,
    restockNeededSkus,
    cashVarianceEur,
    status,
    alerts,
  }
}
