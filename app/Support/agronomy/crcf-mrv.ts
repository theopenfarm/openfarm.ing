/**
 * EU Carbon Removal Certification Framework (CRCF, Regulation (EU) 2024/3012)
 * QU.A.L.ITY Audit, Reversal Buffer-Pool Sizing & Net Issuable Units.
 */

export interface CrcfMrvInput {
  practiceType: 'soil_carbon_farming' | 'agroforestry_paludiculture' | 'biochar_permanent'
  grossRemovedTonnesCo2e: number
  baselineVerifiedByLabOrModel: boolean
  additionalityProven: boolean
  monitoringCommitmentYears: number
  coBenefitBiodiversityPositive: boolean
  tillageReversalEventDetected: boolean
}

export interface CrcfMrvEvaluation {
  qualityCriteriaPassed: boolean
  bufferPoolWithholdingPct: number
  bufferWithheldTonnesCo2e: number
  netIssuableTonnesCo2e: number
  reversalPenaltyTriggered: boolean
  failedCriteria: string[]
}

export function evaluateCrcfMrv(input: CrcfMrvInput): CrcfMrvEvaluation {
  const failedCriteria: string[] = []
  if (!input.baselineVerifiedByLabOrModel) failedCriteria.push('Quantification: verified soil/biomass baseline required.')
  if (!input.additionalityProven) failedCriteria.push('Additionality: practice must exceed statutory CAP/GAEC baseline.')
  const minYears = input.practiceType === 'biochar_permanent' ? 10 : 5
  if (input.monitoringCommitmentYears < minYears) {
    failedCriteria.push(`Long-term storage: monitoring commitment (${input.monitoringCommitmentYears} yr) below ${minYears} yr CRCF floor.`)
  }
  if (!input.coBenefitBiodiversityPositive) {
    failedCriteria.push('Sustainability: EU CRCF requires neutral-or-positive biodiversity/soil co-benefits.')
  }

  const qualityCriteriaPassed = failedCriteria.length === 0 && !input.tillageReversalEventDetected
  // Permanence risk buffer pool: 5% biochar, 15% agroforestry, 20% arable soil carbon
  const bufferPoolWithholdingPct = input.practiceType === 'biochar_permanent' ? 5 : input.practiceType === 'agroforestry_paludiculture' ? 15 : 20
  const gross = Math.max(0, input.grossRemovedTonnesCo2e)
  const bufferWithheldTonnesCo2e = Number((gross * (bufferPoolWithholdingPct / 100)).toFixed(2))
  const netIssuableTonnesCo2e = qualityCriteriaPassed ? Number((gross - bufferWithheldTonnesCo2e).toFixed(2)) : 0

  if (input.tillageReversalEventDetected) {
    failedCriteria.push('Reversal detected (deep inversion plowing): freeze credit issuance and trigger buffer-pool compensation.')
  }

  return {
    qualityCriteriaPassed,
    bufferPoolWithholdingPct,
    bufferWithheldTonnesCo2e,
    netIssuableTonnesCo2e,
    reversalPenaltyTriggered: input.tillageReversalEventDetected,
    failedCriteria,
  }
}
