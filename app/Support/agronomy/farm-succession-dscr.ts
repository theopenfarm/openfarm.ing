/**
 * Farm Succession (Hofuebergabe) & Debt-Service Coverage Ratio (DSCR) Stress Test.
 */

export interface FarmSuccessionDscrInput {
  annualEbitdaEur: number
  annualDebtPrincipalEur: number
  totalDebtBalanceEur: number
  currentInterestRatePct: number
  annualAltenteilAnnuityEur: number
  annualFamilyLivingDrawEur: number
}

export interface FarmSuccessionDscrEvaluation {
  baselineDebtServiceEur: number
  baselineDscr: number
  stressedDscr: number // -20% EBITDA + +200 bps interest rate
  altenteilSustainable: boolean
  bankableStatus: 'strong_bankable' | 'tight_covenant_watch' | 'restructure_before_handover'
  maxAdditionalCapexDebtEur: number
  guidance: string
}

export function evaluateFarmSuccessionDscr(input: FarmSuccessionDscrInput): FarmSuccessionDscrEvaluation {
  const interestEur = Math.max(0, input.totalDebtBalanceEur) * (Math.max(0, input.currentInterestRatePct) / 100)
  const baselineDebtServiceEur = Math.round(Math.max(1, input.annualDebtPrincipalEur + interestEur))
  const cashAvailableBase = input.annualEbitdaEur - input.annualAltenteilAnnuityEur - input.annualFamilyLivingDrawEur
  const baselineDscr = Number((cashAvailableBase / baselineDebtServiceEur).toFixed(2))

  // Stress test: -20% EBITDA shock + +2.0% interest rate jump
  const stressedInterestEur = Math.max(0, input.totalDebtBalanceEur) * ((Math.max(0, input.currentInterestRatePct) + 2.0) / 100)
  const stressedDebtServiceEur = Math.max(1, input.annualDebtPrincipalEur + stressedInterestEur)
  const cashAvailableStressed = input.annualEbitdaEur * 0.8 - input.annualAltenteilAnnuityEur - input.annualFamilyLivingDrawEur
  const stressedDscr = Number((cashAvailableStressed / stressedDebtServiceEur).toFixed(2))

  const altenteilSustainable = baselineDscr >= 1.25 && stressedDscr >= 1.0

  // Bankable headroom at 1.25x target DSCR assuming ~8.5% combined annual debt-service constant
  const surplusCashForNewDebt = Math.max(0, cashAvailableBase / 1.25 - baselineDebtServiceEur)
  const maxAdditionalCapexDebtEur = Math.round(surplusCashForNewDebt / 0.085)

  let bankableStatus: FarmSuccessionDscrEvaluation['bankableStatus'] = 'strong_bankable'
  let guidance = `Succession structure clears both baseline (${baselineDscr}x) and stress (${stressedDscr}x) DSCR thresholds.`
  if (baselineDscr < 1.15 || stressedDscr < 0.9) {
    bankableStatus = 'restructure_before_handover'
    guidance = `Stressed DSCR (${stressedDscr}x) falls below 0.90x: lengthen loan amortization or lower fixed Altenteil cash draw before Hofuebergabe.`
  }
  else if (!altenteilSustainable) {
    bankableStatus = 'tight_covenant_watch'
    guidance = `Baseline DSCR (${baselineDscr}x) is workable, but -20% price / +2% rate shock dips to ${stressedDscr}x; fix interest rates where possible.`
  }

  return {
    baselineDebtServiceEur,
    baselineDscr,
    stressedDscr,
    altenteilSustainable,
    bankableStatus,
    maxAdditionalCapexDebtEur,
    guidance,
  }
}
