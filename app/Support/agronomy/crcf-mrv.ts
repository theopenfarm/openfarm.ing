/**
 * EU Carbon Removal Certification Framework (CRCF, Regulation (EU) 2024/3012)
 * QU.A.L.ITY Audit, Reversal Buffer-Pool Sizing & Net Issuable Units.
 */

export interface CrcfMrvInput {
  practiceType: 'soil_carbon_farming' | 'agroforestry_paludiculture' | 'biochar_permanent'
  grossRemovedTonnesCo2e: number
  baselineVerifiedByLabOrModel: boolean
  additionalityProven: boolean
  /** Carbon farming: the activity period in years. */
  monitoringCommitmentYears: number
  /** Biochar: evidence that the carbon stays stored for several centuries. */
  centuriesOfStorageDemonstrated?: boolean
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

const VALID_PRACTICES = new Set(['soil_carbon_farming', 'agroforestry_paludiculture', 'biochar_permanent'])

export function evaluateCrcfMrv(input: CrcfMrvInput): CrcfMrvEvaluation {
  const failedCriteria: string[] = []
  if (!VALID_PRACTICES.has(input.practiceType)) {
    return {
      qualityCriteriaPassed: false,
      bufferPoolWithholdingPct: 20,
      bufferWithheldTonnesCo2e: 0,
      netIssuableTonnesCo2e: 0,
      reversalPenaltyTriggered: false,
      failedCriteria: [`Unsupported CRCF practiceType "${String(input.practiceType)}".`],
    }
  }
  if (!Number.isFinite(input.grossRemovedTonnesCo2e) || input.grossRemovedTonnesCo2e < 0 || !Number.isFinite(input.monitoringCommitmentYears) || input.monitoringCommitmentYears < 0) {
    return {
      qualityCriteriaPassed: false,
      bufferPoolWithholdingPct: 20,
      bufferWithheldTonnesCo2e: 0,
      netIssuableTonnesCo2e: 0,
      reversalPenaltyTriggered: false,
      failedCriteria: ['Non-finite or negative carbon removal tonnage or monitoring horizon; certification rejected fail-closed.'],
    }
  }

  if (!input.baselineVerifiedByLabOrModel) failedCriteria.push('Quantification: verified soil/biomass baseline required.')
  if (!input.additionalityProven) failedCriteria.push('Additionality: practice must exceed statutory CAP/GAEC baseline.')
  // Reg. 2024/3012 Art. 2(9): a permanent removal stores carbon for several centuries. How long it is monitored is
  // set by the certification methodology (Art. 2(8)), not by a number of years in the regulation.
  // Art. 2(10): carbon farming runs over an activity period of at least five years.
  if (input.practiceType === 'biochar_permanent') {
    if (input.centuriesOfStorageDemonstrated !== true)
      failedCriteria.push('Long-term storage: show that the biochar stores its carbon for several centuries (Reg. 2024/3012 Art. 2(9)).')
  }
  else if (input.monitoringCommitmentYears < 5) {
    failedCriteria.push(`Long-term storage: an activity period of ${input.monitoringCommitmentYears} years is below the 5 years carbon farming needs (Reg. 2024/3012 Art. 2(10)).`)
  }
  if (!input.coBenefitBiodiversityPositive) {
    failedCriteria.push('Sustainability: EU CRCF requires neutral-or-positive biodiversity/soil co-benefits.')
  }

  const qualityCriteriaPassed = failedCriteria.length === 0 && !input.tillageReversalEventDetected
  // Permanence risk buffer pool: 5% biochar, 15% agroforestry, 20% arable soil carbon
  const bufferPoolWithholdingPct = input.practiceType === 'biochar_permanent' ? 5 : input.practiceType === 'agroforestry_paludiculture' ? 15 : 20
  const gross = input.grossRemovedTonnesCo2e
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
