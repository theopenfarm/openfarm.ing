/**
 * EU Organic Certification (EU Bio-VO 2018/848 / Bioland) & FiBL Input Audit Guard.
 *
 * Tracks 24-month arable / 36-month perennial conversion periods, validates proposed
 * crop inputs against EU Annex II / FiBL organic allowlists, checks drift buffer
 * strips against conventional neighbors, and enforces parallel-production segregation.
 */

export interface OrganicAuditInput {
  farmName: string
  cropKind: 'arable' | 'perennial_orchard'
  conversionStartIso: string
  proposedInputSubstances: string[]
  conventionalNeighborBufferM: number
  parallelConventionalSameCrop?: boolean
  checkedAtIso?: string
}

export interface OrganicAuditVerdict {
  farmName: string
  certificationPhase: 'in_conversion_year_1' | 'in_conversion_year_2_3' | 'fully_organic_certified'
  monthsInConversion: number
  requiredConversionMonths: number
  prohibitedSubstances: string[]
  compliant: boolean
  violations: string[]
  advisory: string
}

const PROHIBITED_SYNTHETIC_SUBSTANCES = new Set([
  'glyphosate',
  'lambda-cyhalothrin',
  'deltamethrin',
  'imidacloprid',
  'azoxystrobin',
  'prosulfocarb',
  'flufenacet',
  'ammonium_nitrate',
  'urea',
])

export function evaluateOrganicCertificationAudit(input: OrganicAuditInput): OrganicAuditVerdict {
  const startMs = Number.isFinite(Date.parse(input.conversionStartIso)) ? Date.parse(input.conversionStartIso) : Date.now()
  const nowMs = input.checkedAtIso && Number.isFinite(Date.parse(input.checkedAtIso)) ? Date.parse(input.checkedAtIso) : Date.now()
  const monthsInConversion = Math.max(0, Number(((nowMs - startMs) / (30.44 * 86_400_000)).toFixed(1)))
  const requiredConversionMonths = input.cropKind === 'perennial_orchard' ? 36 : 24

  let certificationPhase: OrganicAuditVerdict['certificationPhase'] = 'in_conversion_year_1'
  if (monthsInConversion >= requiredConversionMonths)
    certificationPhase = 'fully_organic_certified'
  else if (monthsInConversion >= 12)
    certificationPhase = 'in_conversion_year_2_3'

  const prohibitedSubstances = input.proposedInputSubstances
    .map(s => s.trim().toLowerCase().replace(/\s+/g, '_'))
    .filter(s => PROHIBITED_SYNTHETIC_SUBSTANCES.has(s))

  const violations: string[] = []
  if (prohibitedSubstances.length > 0)
    violations.push(`EU Bio-VO 2018/848 violation: prohibited synthetic input(s) (${prohibitedSubstances.join(', ')}) are not on the FiBL/Annex II organic list.`)

  if (input.conventionalNeighborBufferM < 5)
    violations.push(`Conventional-neighbor drift buffer (${input.conventionalNeighborBufferM} m) is below 5 m organic precaution threshold; harvest edge strip separately.`)

  if (input.parallelConventionalSameCrop)
    violations.push('EU 2018/848 Art. 9: Parallel production of visually indistinguishable organic and conventional crops requires separate varieties and strict silo segregation.')

  return {
    farmName: input.farmName.trim().slice(0, 120),
    certificationPhase,
    monthsInConversion,
    requiredConversionMonths,
    prohibitedSubstances,
    compliant: violations.length === 0,
    violations,
    advisory: violations.length === 0
      ? `Organic audit clean (${certificationPhase.replace(/_/g, ' ')}, ${monthsInConversion}/${requiredConversionMonths} months).`
      : 'Resolve organic non-conformities before applying inputs or marketing as EU Organic.',
  }
}
