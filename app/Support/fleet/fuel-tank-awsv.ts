/**
 * German AwSV (WGK 2) Farm Diesel, Heating Oil & AdBlue (DEF)
 * Tank Bunding, Leak-Detector & Frost Compliance Auditor.
 */

export interface FuelTankAwsvInput {
  tankId: string
  dieselVolumeLiters: number
  doubleWalledWithLeakDetector: boolean
  retentionBundVolumeLiters: number
  inWaterProtectionZoneWsg: boolean
  monthsSinceExpertInspection: number
  adBlueStorageTempC: number
}

export interface FuelTankAwsvResult {
  tankId: string
  awsvCompliant: boolean
  hazardTier: 'A' | 'B' | 'C' | 'D'
  inspectionIntervalMonths: number
  inspectionOverdue: boolean
  adBlueFrostRisk: boolean
  violations: string[]
  recommendations: string[]
}

export function evaluateFuelTankAwsv(input: FuelTankAwsvInput): FuelTankAwsvResult {
  const violations: string[] = []
  const recommendations: string[] = []

  // AwSV §39 hazard tiers for WGK 2 (Diesel / Heating Oil)
  let hazardTier: FuelTankAwsvResult['hazardTier'] = 'A'
  if (input.dieselVolumeLiters > 100_000) hazardTier = 'D'
  else if (input.dieselVolumeLiters > 10_000) hazardTier = 'C'
  else if (input.dieselVolumeLiters > 1000) hazardTier = 'B'

  const containmentOk = input.doubleWalledWithLeakDetector || input.retentionBundVolumeLiters >= input.dieselVolumeLiters
  if (!containmentOk) {
    violations.push(`Secondary containment insufficient: bund ${input.retentionBundVolumeLiters} L < tank ${input.dieselVolumeLiters} L without double-wall leak detector.`)
    recommendations.push('Upgrade to an AwSV-approved double-wall tank with leak alarm or expand oil-tight retention bund to >= 100% tank volume.')
  }

  if (input.inWaterProtectionZoneWsg && input.dieselVolumeLiters > 10_000) {
    violations.push(`Diesel storage ${input.dieselVolumeLiters} L exceeds 10,000 L WSG restriction threshold; special water-authority permit required.`)
    recommendations.push('Verify WSG exemption permit and impermeable concrete fueling pad with oil separator.')
  }

  // Periodic Sachverstaendiger inspection: 60 months standard (Tier B/C), 30 months in WSG
  const inspectionIntervalMonths = input.inWaterProtectionZoneWsg ? 30 : 60
  const inspectionRequired = hazardTier !== 'A' || input.inWaterProtectionZoneWsg
  const inspectionOverdue = inspectionRequired && input.monthsSinceExpertInspection > inspectionIntervalMonths
  if (inspectionOverdue) {
    violations.push(`AwSV Sachverstaendiger inspection overdue (${input.monthsSinceExpertInspection} months vs. ${inspectionIntervalMonths}-month limit).`)
    recommendations.push('Book certified AwSV expert inspection immediately and log inspection certificate.')
  }

  // AdBlue (32.5% urea solution) crystallizes at -11 C
  const adBlueFrostRisk = input.adBlueStorageTempC <= -10
  if (adBlueFrostRisk) {
    recommendations.push(`AdBlue storage temperature ${input.adBlueStorageTempC} C approaches -11 C freezing point; enable heated cabinet to protect SCR injectors.`)
  }

  if (violations.length === 0) {
    recommendations.push(`Fuel tank compliant with German AwSV (WGK 2 Tier ${hazardTier}).`)
  }

  return {
    tankId: input.tankId,
    awsvCompliant: violations.length === 0,
    hazardTier,
    inspectionIntervalMonths,
    inspectionOverdue,
    adBlueFrostRisk,
    violations,
    recommendations,
  }
}
