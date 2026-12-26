import { requireFacts } from '../assessment-refusal'
import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * EU CAP 2023-2027 Conditionality (Reg. (EU) 2021/2115 Annex III) & German
 * GAPKondG / GAPKondV (GLÖZ 1, 2, 4, 5, 6, 7, 8) Cross-Compliance Gate.
 */

export interface GaecCapConditionalityInput {
  parcelName: string
  /** GLÖZ 1: permanent grassland (Dauergrünland) ploughed without state permit. */
  permanentGrasslandPloughedWithoutPermit: boolean
  /** GLÖZ 2: peatland / wetland (Moorboden) drained or deep-ploughed. */
  peatlandOrWetlandDrainedOrDeepPloughed: boolean
  /** GLÖZ 4: 3 m unfertilised/unsprayed buffer strip along all surface waterways. */
  waterwayBufferStripM: number
  /** GLÖZ 5: KWasser1 / KWasser2 erosion class ploughing restriction (1 Dec - 15 Feb). */
  erosionClass: 'none' | 'KWasser1' | 'KWasser2'
  winterPloughingPerformedDecToFeb?: boolean
  /** GLÖZ 6: >= 80% arable minimum winter soil cover (15 Nov - 15 Jan). */
  arableWinterSoilCoverPct: number
  /** GLÖZ 7: crop rotation (different main crop on >= 33% / max 2 consecutive years same crop). */
  consecutiveYearsSameMainCrop: number
  /** GLÖZ 8: landscape element removal or woody hedge cutting during 1 Mar - 30 Sep. */
  landscapeElementRemovedOrHedgeCutInBreedingBan: boolean
}

export interface GaecCapConditionalityVerdict {
  standard: 'EU-2021-2115-DE-GAPKondV-GAEC-v1'
  compliant: boolean
  breachedStandards: string[]
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  certificateSha256: string
}

export function evaluateGaecCapConditionality(input: GaecCapConditionalityInput): GaecCapConditionalityVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const breachedStandards: string[] = []
  const legalReferences = [
    'Regulation (EU) 2021/2115 Annex III (GAEC 1, 2, 4, 5, 6, 7, 8 Conditionality)',
    'German GAPKondG & GAPKondV (GLÖZ Standards Governing Direct-Payment Eligibility)',
  ]

  if (input.permanentGrasslandPloughedWithoutPermit) {
    breachedStandards.push('GAEC_1')
    violations.push('GLÖZ 1 (GAPKondG §5): ploughing or converting permanent grassland without prior state authorisation breaches CAP conditionality.')
  }
  if (input.peatlandOrWetlandDrainedOrDeepPloughed) {
    breachedStandards.push('GAEC_2')
    violations.push('GLÖZ 2 (GAPKondV §11): new drainage or deep ploughing on designated peatland/wetland (Feuchtgebiete/Moore) is prohibited.')
  }
  if (input.waterwayBufferStripM < 3) {
    breachedStandards.push('GAEC_4')
    violations.push(`GLÖZ 4 (GAPKondV §15): waterway buffer strip (${input.waterwayBufferStripM} m) is below the mandatory 3 m no-PPP / no-fertiliser CAP minimum.`)
  }
  if (input.erosionClass !== 'none')
    requireFacts(`the parcel is in erosion class ${input.erosionClass}`, { winterPloughingPerformedDecToFeb: input.winterPloughingPerformedDecToFeb })
  if (input.erosionClass !== 'none' && input.winterPloughingPerformedDecToFeb) {
    breachedStandards.push('GAEC_5')
    violations.push(`GLÖZ 5 (GAPKondV §16): ploughing on ${input.erosionClass} water-erosion parcels between 1 December and 15 February is prohibited.`)
  }
  if (input.arableWinterSoilCoverPct < 80) {
    breachedStandards.push('GAEC_6')
    violations.push(`GLÖZ 6 (GAPKondV §17): arable minimum winter soil cover (${input.arableWinterSoilCoverPct}%) is below the 80% statutory floor (15 Nov to 15 Jan).`)
  }
  if (input.consecutiveYearsSameMainCrop >= 3) {
    breachedStandards.push('GAEC_7')
    violations.push(`GLÖZ 7 (GAPKondV §18): ${input.consecutiveYearsSameMainCrop} consecutive years of the same main crop on "${input.parcelName}" breaches CAP crop-rotation rules (change main crop by year 3).`)
  }
  else if (input.consecutiveYearsSameMainCrop === 2) {
    warnings.push(`GLÖZ 7 watch: "${input.parcelName}" is in year 2 of the same crop; schedule a catch crop or crop switch next season.`)
  }
  if (input.landscapeElementRemovedOrHedgeCutInBreedingBan) {
    breachedStandards.push('GAEC_8')
    violations.push('GLÖZ 8 (GAPKondV §23 & BNatSchG §39): removing protected landscape features or cutting hedges/trees between 1 March and 30 September violates CAP conditionality.')
  }

  const core = {
    standard: 'EU-2021-2115-DE-GAPKondV-GAEC-v1' as const,
    parcelName: input.parcelName.trim().slice(0, 120),
    compliant: violations.length === 0,
    breachedStandards,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    certificateSha256: sha256Hex(canonicalJson(core)),
  }
}
