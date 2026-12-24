import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * EASA Specific Category Continuing Airworthiness, Life-Limited Parts (LLP),
 * Mandatory Airworthiness Directives / Service Bulletins (AD/SB), Dual-Inspection
 * Sign-Off (RII / Vier-Augen-Prinzip), and Post-Maintenance Functional Check Flight
 * (Reg. (EU) 2019/947 AMC1 UAS.SPEC.050(1)(f) & EASA Part-CAO UAS guidance).
 */

export interface LifeLimitedPartStatus {
  partName: string
  currentHours: number
  maxHours: number
  currentCycles: number
  maxCycles: number
  monthsInstalled: number
  maxCalendarMonths: number
}

export interface CampMaintenanceInput {
  assetSerial: string
  lifeLimitedParts: LifeLimitedPartStatus[]
  /** Number of open mandatory EASA Airworthiness Directives or manufacturer Safety Bulletins past compliance date. */
  overdueMandatoryAdOrSbCount: number
  /** True when flight-critical maintenance was performed since last operational flight (FC, ESC/motor, FTS, major firmware). */
  flightCriticalMaintenancePerformed: boolean
  independentDualInspectionSignedOff?: boolean
  functionalCheckFlightCompletedInSafeArea?: boolean
  /** Days since last scheduled airframe/payload calibration & corrosion/chemical-residue inspection. */
  daysSinceCorrosionAndChemicalInspection: number
  /** True when aircraft is used for corrosive liquid/granular agricultural payloads. */
  handlesCorrosiveAgPayloads: boolean
}

export interface CampMaintenanceVerdict {
  standard: 'EASA-AMC1-UAS-SPEC-050-CAMP-LLP-v1'
  releasedToService: boolean
  expiredParts: string[]
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  certificateSha256: string
}

export function evaluateCampMaintenance(input: CampMaintenanceInput): CampMaintenanceVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const expiredParts: string[] = []
  const legalReferences = [
    'Implementing Regulation (EU) 2019/947 AMC1 UAS.SPEC.050(1)(f) (Maintenance Instructions & Continuing Airworthiness)',
    'EASA SORA 2.5 OSO #03 (UAS Maintained by Competent and/or Proven Entity)',
    'EASA Safety Information Bulletins (SIB) & Mandatory Airworthiness Directives (AD)',
  ]

  for (const part of input.lifeLimitedParts) {
    const overHours = part.currentHours >= part.maxHours
    const overCycles = part.currentCycles >= part.maxCycles
    const overCal = part.monthsInstalled >= part.maxCalendarMonths
    if (overHours || overCycles || overCal) {
      expiredParts.push(part.partName)
      violations.push(`LLP hard limit reached on "${part.partName}" (hours ${part.currentHours}/${part.maxHours}, cycles ${part.currentCycles}/${part.maxCycles}, age ${part.monthsInstalled}/${part.maxCalendarMonths} mo); replace before flight.`)
    }
    else if (
      part.currentHours / part.maxHours >= 0.9
      || part.currentCycles / part.maxCycles >= 0.9
      || part.monthsInstalled / part.maxCalendarMonths >= 0.9
    ) {
      warnings.push(`LLP "${part.partName}" is above 90% of its service life; stage replacement spare now.`)
    }
  }

  if (input.overdueMandatoryAdOrSbCount > 0) {
    violations.push(`EASA AD/SB compliance hold: ${input.overdueMandatoryAdOrSbCount} mandatory Airworthiness Directive(s) or manufacturer Safety Bulletin(s) are overdue; aircraft grounded.`)
  }

  if (input.flightCriticalMaintenancePerformed) {
    if (input.independentDualInspectionSignedOff !== true) {
      violations.push('Flight-critical maintenance (FC, propulsion, FTS, or major firmware) requires an independent dual-inspection sign-off (Vier-Augen-Prinzip) before return to service.')
    }
    if (input.functionalCheckFlightCompletedInSafeArea !== true) {
      violations.push('Post-maintenance Functional Check Flight (FCF) in an isolated test area must be logged before resuming operational agricultural missions.')
    }
  }

  const maxInspectDays = input.handlesCorrosiveAgPayloads ? 14 : 60
  if (input.daysSinceCorrosionAndChemicalInspection > maxInspectDays) {
    violations.push(`Airframe corrosion and harness inspection (${input.daysSinceCorrosionAndChemicalInspection} d) exceeds the ${maxInspectDays}-day ${input.handlesCorrosiveAgPayloads ? 'corrosive-payload' : 'standard'} maintenance interval.`)
  }

  const core = {
    standard: 'EASA-AMC1-UAS-SPEC-050-CAMP-LLP-v1' as const,
    assetSerial: input.assetSerial.trim().slice(0, 64),
    releasedToService: violations.length === 0,
    expiredParts,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    certificateSha256: sha256Hex(canonicalJson(core)),
  }
}
