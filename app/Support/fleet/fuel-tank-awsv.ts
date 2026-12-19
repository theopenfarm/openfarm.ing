/**
 * German AwSV (WGK 2) Farm Diesel, Heating Oil & AdBlue (DEF)
 * Tank Bunding, WSG Prohibitions, Anlage 5/6 Inspection Cadence & ISO 22241 Thermal Compliance Auditor.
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
  adBlueHeatDegradationRisk: boolean
  violations: string[]
  recommendations: string[]
}

export function evaluateFuelTankAwsv(input: FuelTankAwsvInput): FuelTankAwsvResult {
  const violations: string[] = []
  const recommendations: string[] = []

  const invalid = !Number.isFinite(input.dieselVolumeLiters) || input.dieselVolumeLiters < 0
    || !Number.isFinite(input.retentionBundVolumeLiters) || input.retentionBundVolumeLiters < 0
    || !Number.isFinite(input.monthsSinceExpertInspection) || input.monthsSinceExpertInspection < 0
    || !Number.isFinite(input.adBlueStorageTempC)

  if (invalid) {
    return {
      tankId: input.tankId,
      awsvCompliant: false,
      hazardTier: 'D',
      inspectionIntervalMonths: 30,
      inspectionOverdue: true,
      adBlueFrostRisk: false,
      adBlueHeatDegradationRisk: false,
      violations: ['Non-finite or negative fuel tank / bund telemetry; AwSV compliance check failed closed.'],
      recommendations: ['Verify tank volume, retention bund capacity, and inspection log before fueling operations.'],
    }
  }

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

  if (input.inWaterProtectionZoneWsg && (hazardTier === 'C' || hazardTier === 'D')) {
    violations.push(`AwSV §49(1) prohibition: WGK 2 Tier ${hazardTier} storage (${input.dieselVolumeLiters} L > 10,000 L) is prohibited inside a Water Protection Zone (WSG) without formal water-authority exemption.`)
    recommendations.push('Relocate bulk fuel storage outside the WSG boundary or obtain a statutory AwSV §49(4) exemption with impermeable fueling pad and oil separator.')
  }

  // AwSV Anlage 5/6 periodic Sachverstaendiger inspection:
  // Outside WSG: Tier C/D -> 60 months (Tier A & above-ground Tier B have no periodic inspection interval)
  // Inside WSG: Tier B/C/D -> 30 months (Tier A -> 0, no periodic inspection)
  const inspectionRequired = input.inWaterProtectionZoneWsg
    ? (hazardTier !== 'A')
    : (hazardTier === 'C' || hazardTier === 'D')
  const inspectionIntervalMonths = !inspectionRequired ? 0 : (input.inWaterProtectionZoneWsg ? 30 : 60)
  const inspectionOverdue = inspectionRequired && input.monthsSinceExpertInspection > inspectionIntervalMonths
  if (inspectionOverdue) {
    violations.push(`AwSV Sachverstaendiger inspection overdue (${input.monthsSinceExpertInspection} months vs. ${inspectionIntervalMonths}-month limit).`)
    recommendations.push('Book certified AwSV expert inspection immediately and log inspection certificate.')
  }

  // ISO 22241 AdBlue (32.5% urea): freezes at -11 C; rapidly hydrolyzes above 30 C
  const adBlueFrostRisk = input.adBlueStorageTempC <= -10
  const adBlueHeatDegradationRisk = input.adBlueStorageTempC > 30
  if (adBlueFrostRisk) {
    recommendations.push(`AdBlue storage temperature ${input.adBlueStorageTempC} C approaches -11 C freezing point; enable heated cabinet to protect SCR injectors.`)
  }
  if (adBlueHeatDegradationRisk) {
    recommendations.push(`AdBlue storage temperature ${input.adBlueStorageTempC} C exceeds ISO 22241 30 C ceiling (urea hydrolysis degrades shelf life); shade or cool tank.`)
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
    adBlueHeatDegradationRisk,
    violations,
    recommendations,
  }
}
