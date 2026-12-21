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

  const principal = Math.max(0, input.annualDebtPrincipalEur)
  const debtBalance = Math.max(0, input.totalDebtBalanceEur)
  const ratePct = Math.max(0, input.currentInterestRatePct)
  const altenteil = Math.max(0, input.annualAltenteilAnnuityEur)
  const familyDraw = Math.max(0, input.annualFamilyLivingDrawEur)

  const interestEur = debtBalance * (ratePct / 100)
  const baselineDebtServiceEur = Math.round(Math.max(1, principal + interestEur))
  const cashAvailableBase = input.annualEbitdaEur - altenteil - familyDraw
  const baselineDscr = Number((cashAvailableBase / baselineDebtServiceEur).toFixed(2))

  // Stress test: adverse 20% EBITDA shock (worsens negative EBITDA by 20% rather than shrinking losses!) + +2.0% rate jump
  const stressedEbitda = input.annualEbitdaEur >= 0
    ? input.annualEbitdaEur * 0.8
    : input.annualEbitdaEur * 1.2
  const stressedInterestEur = debtBalance * ((ratePct + 2.0) / 100)
  const stressedDebtServiceEur = Math.max(1, principal + stressedInterestEur)
  const cashAvailableStressed = stressedEbitda - altenteil - familyDraw
  const rawStressedDscr = Number((cashAvailableStressed / stressedDebtServiceEur).toFixed(2))
  // When cash available is already negative, a higher interest-rate denominator would artificially
  // pull a negative ratio closer to zero; ensure an adverse stress shock never looks better than baseline.
  const stressedDscr = cashAvailableStressed < 0
    ? Math.min(rawStressedDscr, baselineDscr)
    : rawStressedDscr

  const altenteilSustainable = baselineDscr >= 1.25 && stressedDscr >= 1.0

  // Bankable headroom at 1.25x target DSCR assuming ~8.5% combined annual debt-service constant
  const surplusCashForNewDebt = Math.max(0, cashAvailableBase / 1.25 - baselineDebtServiceEur)
  const maxAdditionalCapexDebtEur = Math.round(surplusCashForNewDebt / 0.085)

  let bankableStatus: FarmSuccessionDscrEvaluation['bankableStatus'] = 'strong_bankable'
  let guidance = `Succession structure clears both baseline (${baselineDscr}x) and stress (${stressedDscr}x) DSCR thresholds.`
  // The guidance names the threshold that was actually missed.
  if (baselineDscr < 1.15 || stressedDscr < 0.9) {
    bankableStatus = 'restructure_before_handover'
    const missed = [
      baselineDscr < 1.15 ? `baseline DSCR (${baselineDscr}x) is below 1.15x` : '',
      stressedDscr < 0.9 ? `stressed DSCR (${stressedDscr}x) is below 0.90x` : '',
    ].filter(Boolean).join(' and ')
    guidance = `${missed.charAt(0).toUpperCase()}${missed.slice(1)}: lengthen loan amortization or lower fixed Altenteil cash draw before Hofuebergabe.`
  }
  else if (!altenteilSustainable) {
    bankableStatus = 'tight_covenant_watch'
    guidance = baselineDscr < 1.25
      ? `Baseline DSCR (${baselineDscr}x) is under the 1.25x bank target, leaving little room${stressedDscr < 1.0 ? `, and a -20% price / +2% rate shock dips to ${stressedDscr}x` : ''}; fix interest rates where possible.`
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
