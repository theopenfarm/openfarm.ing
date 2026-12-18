/**
 * Unstaffed Farm-Shop Vending Locker (Regiomat / Milchtankstelle)
 * EU Food-Safety Cold-Lock (> 7 C), JuSchG Age-Gate & Restock Guard.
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

export function evaluateFarmVending(input: FarmVendingInput): FarmVendingEvaluation {
  const alerts: string[] = []
  const slots = Array.isArray(input.slots) ? input.slots : []
  const tempFinite = typeof input.chillerTempC === 'number' && Number.isFinite(input.chillerTempC)
  // EU Food Hygiene Reg. 852/2004: refrigerated meat/dairy vending must lock out above 7 C (or on sensor failure)
  const hasPerishables = slots.some(s => s.category === 'raw_milk_dairy' || s.category === 'meat_sausage')
  const chillerColdLockTriggered = !tempFinite || (hasPerishables && input.chillerTempC > 7.0)
  if (!tempFinite) {
    alerts.push('Chiller temperature sensor fault (non-finite reading): automatic door cold-lock engaged fail-closed.')
  }
  else if (chillerColdLockTriggered) {
    alerts.push(`Chiller temperature (${input.chillerTempC} C > 7.0 C): engage automatic door cold-lock on dairy/meat vending slots until inspected.`)
  }

  const unguardedAlcohol = slots.filter(s => s.category === 'alcohol_wine_cider' && !s.ageGateEnabled)
  const juschgAgeGateCompliant = unguardedAlcohol.length === 0
  if (!juschgAgeGateCompliant) {
    alerts.push(`German JuSchG compliance breach: alcohol SKU(s) (${unguardedAlcohol.map(s => s.sku).join(', ')}) require eID/bank-card age-verification module.`)
  }

  const restockNeededSkus = slots
    .filter(s => s.stockRemaining <= s.restockThreshold)
    .map(s => s.sku)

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
