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
  stressedDscr: number // -20% EBITDA shock + +200 bps interest rate
  altenteilSustainable: boolean
  bankableStatus: 'strong_bankable' | 'tight_covenant_watch' | 'restructure_before_handover'
  maxAdditionalCapexDebtEur: number
  guidance: string
}

export function evaluateFarmSuccessionDscr(input: FarmSuccessionDscrInput): FarmSuccessionDscrEvaluation {
  const invalid = !Number.isFinite(input.annualEbitdaEur)
    || !Number.isFinite(input.annualDebtPrincipalEur)
    || !Number.isFinite(input.totalDebtBalanceEur)
    || !Number.isFinite(input.currentInterestRatePct)
    || !Number.isFinite(input.annualAltenteilAnnuityEur)
    || !Number.isFinite(input.annualFamilyLivingDrawEur)
    // A debt or draw entered as a negative figure is a typing slip, not a debt of 0.
    || [input.annualDebtPrincipalEur, input.totalDebtBalanceEur, input.currentInterestRatePct, input.annualAltenteilAnnuityEur, input.annualFamilyLivingDrawEur].some(v => v < 0)

  if (invalid) {
    return {
      baselineDebtServiceEur: 0,
      baselineDscr: 0,
      stressedDscr: 0,
      altenteilSustainable: false,
      bankableStatus: 'restructure_before_handover',
      maxAdditionalCapexDebtEur: 0,
      guidance: 'Non-finite succession financial inputs; verify EBITDA, debt schedule, and Altenteil commitments.',
    }
  }

  const principal = input.annualDebtPrincipalEur
  const debtBalance = input.totalDebtBalanceEur
  const ratePct = input.currentInterestRatePct
  const altenteil = input.annualAltenteilAnnuityEur
  const familyDraw = input.annualFamilyLivingDrawEur

  const interestEur = debtBalance * (ratePct / 100)
  const debtService = Math.max(1, principal + interestEur)
  const baselineDebtServiceEur = Math.round(debtService)
  const cashAvailableBase = input.annualEbitdaEur - altenteil - familyDraw
  const baseline = cashAvailableBase / debtService
  const baselineDscr = Number(baseline.toFixed(2))

  // Stress test: adverse 20% EBITDA shock (worsens negative EBITDA by 20% rather than shrinking losses!) + +2.0% rate jump
  const stressedEbitda = input.annualEbitdaEur >= 0
    ? input.annualEbitdaEur * 0.8
    : input.annualEbitdaEur * 1.2
  const stressedInterestEur = debtBalance * ((ratePct + 2.0) / 100)
  const stressedDebtServiceEur = Math.max(1, principal + stressedInterestEur)
  const cashAvailableStressed = stressedEbitda - altenteil - familyDraw
  const unboundedStress = cashAvailableStressed / stressedDebtServiceEur
  // When cash available is already negative, a higher interest-rate denominator would artificially
  // pull a negative ratio closer to zero; ensure an adverse stress shock never looks better than baseline.
  const stressed = cashAvailableStressed < 0 ? Math.min(unboundedStress, baseline) : unboundedStress
  const stressedDscr = Number(stressed.toFixed(2))

  const altenteilSustainable = baseline >= 1.25 && stressed >= 1

  // Bankable headroom at 1.25x target DSCR assuming ~8.5% combined annual debt-service constant
  const surplusCashForNewDebt = Math.max(0, cashAvailableBase / 1.25 - debtService)
  const maxAdditionalCapexDebtEur = Math.round(surplusCashForNewDebt / 0.085)

  let bankableStatus: FarmSuccessionDscrEvaluation['bankableStatus'] = 'strong_bankable'
  let guidance = `Succession structure clears both baseline (${baselineDscr}x) and stress (${stressedDscr}x) DSCR thresholds.`
  // The guidance names the threshold that was actually missed.
  if (baseline < 1.15 || stressed < 0.9) {
    bankableStatus = 'restructure_before_handover'
    const missed = [
      baseline < 1.15 ? `baseline DSCR (${baselineDscr}x) is below 1.15x` : '',
      stressed < 0.9 ? `stressed DSCR (${stressedDscr}x) is below 0.90x` : '',
    ].filter(Boolean).join(' and ')
    guidance = `${missed.charAt(0).toUpperCase()}${missed.slice(1)}: lengthen loan amortization or lower fixed Altenteil cash draw before Hofübergabe.`
  }
  else if (!altenteilSustainable) {
    bankableStatus = 'tight_covenant_watch'
    guidance = baseline < 1.25
      ? `Baseline DSCR (${baselineDscr}x) is under the 1.25x bank target, leaving little room${stressed < 1 ? `, and a -20% price / +2% rate shock dips to ${stressedDscr}x` : ''}; fix interest rates where possible.`
      : `Baseline DSCR (${baselineDscr}x) is workable, but -20% price / +2% rate shock dips to ${stressedDscr}x; fix interest rates where possible.`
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
