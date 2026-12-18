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
  // EU Food Hygiene Reg. 852/2004: refrigerated meat/dairy vending must lock out above 7 C
  const hasPerishables = input.slots.some(s => s.category === 'raw_milk_dairy' || s.category === 'meat_sausage')
  const chillerColdLockTriggered = hasPerishables && input.chillerTempC > 7.0
  if (chillerColdLockTriggered) {
    alerts.push(`Chiller temperature (${input.chillerTempC} C > 7.0 C): engage automatic door cold-lock on dairy/meat vending slots until inspected.`)
  }

  const unguardedAlcohol = input.slots.filter(s => s.category === 'alcohol_wine_cider' && !s.ageGateEnabled)
  const juschgAgeGateCompliant = unguardedAlcohol.length === 0
  if (!juschgAgeGateCompliant) {
    alerts.push(`German JuSchG compliance breach: alcohol SKU(s) (${unguardedAlcohol.map(s => s.sku).join(', ')}) require eID/bank-card age-verification module.`)
  }

  const restockNeededSkus = input.slots
    .filter(s => s.stockRemaining <= s.restockThreshold)
    .map(s => s.sku)

  const cashVarianceEur = Number((input.countedCashEur - input.expectedCashEur).toFixed(2))
  if (Math.abs(cashVarianceEur) >= 15) {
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
