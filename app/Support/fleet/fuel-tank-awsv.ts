/**
 * German AwSV (WGK 2) Farm Diesel, Heating Oil & AdBlue (DEF)
 * Tank Bunding, WSG Prohibitions, Anlage 5/6 Inspection Cadence & ISO 22241 Thermal Compliance Auditor.
 */

/** Zones I (Fassungsbereich), II (engere Zone) and III (weitere Zone) of a water or spring protection area. */
export const WATER_PROTECTION_ZONES = ['none', 'I', 'II', 'III'] as const

/** A tank is underground when any part of it is buried. */
export const TANK_INSTALLATIONS = ['above_ground', 'underground'] as const

export interface FuelTankAwsvInput {
  tankId: string
  dieselVolumeLiters: number
  doubleWalledWithLeakDetector: boolean
  retentionBundVolumeLiters: number
  waterProtectionZone: typeof WATER_PROTECTION_ZONES[number]
  installation: typeof TANK_INSTALLATIONS[number]
  /** Left out when no inspection is on record. */
  monthsSinceExpertInspection?: number
  /** Left out when AdBlue is not stored or its temperature is not measured. */
  adBlueStorageTempC?: number
}

export interface FuelTankAwsvResult {
  tankId: string
  awsvCompliant: boolean
  hazardTier: 'A' | 'B' | 'C' | 'D'
  inspectionIntervalMonths: number
  inspectionOverdue: boolean
  /** `null` when the AdBlue temperature was not measured. */
  adBlueFrostRisk: boolean | null
  adBlueHeatDegradationRisk: boolean | null
  violations: string[]
  recommendations: string[]
}

/** Months between expert inspections (AwSV Anlage 5, and Anlage 6 inside a protection area); 0 when none recurs. */
function inspectionInterval(tier: FuelTankAwsvResult['hazardTier'], inProtectionArea: boolean, underground: boolean): number {
  if (underground)
    return inProtectionArea ? 30 : 60
  if (tier === 'A' || (tier === 'B' && !inProtectionArea))
    return 0
  return 60
}

export function evaluateFuelTankAwsv(input: FuelTankAwsvInput): FuelTankAwsvResult {
  const violations: string[] = []
  const recommendations: string[] = []

  const invalid = !Number.isFinite(input.dieselVolumeLiters) || input.dieselVolumeLiters < 0
    || !Number.isFinite(input.retentionBundVolumeLiters) || input.retentionBundVolumeLiters < 0
    || (input.monthsSinceExpertInspection !== undefined && !(input.monthsSinceExpertInspection >= 0))
    || (input.adBlueStorageTempC !== undefined && !Number.isFinite(input.adBlueStorageTempC))
    || typeof input.doubleWalledWithLeakDetector !== 'boolean' || !WATER_PROTECTION_ZONES.includes(input.waterProtectionZone)
    || !TANK_INSTALLATIONS.includes(input.installation)

  if (invalid) {
    return {
      tankId: input.tankId,
      awsvCompliant: false,
      hazardTier: 'D',
      inspectionIntervalMonths: 30,
      inspectionOverdue: true,
      adBlueFrostRisk: null,
      adBlueHeatDegradationRisk: null,
      violations: ['Missing, non-finite or negative fuel tank / bund telemetry; AwSV compliance check failed closed.'],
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

  const zone = input.waterProtectionZone
  const underground = input.installation === 'underground'
  if (zone === 'I' || zone === 'II') {
    violations.push(`AwSV §49(1): no fuel tank of any size may be built or operated in water protection zone ${zone}.`)
    recommendations.push('Move the tank out of zones I and II. Only the water authority can grant an exemption (AwSV §49(4)).')
  }
  else if (zone === 'III' && (hazardTier === 'D' || (underground && hazardTier === 'C'))) {
    violations.push(`AwSV §49(2): ${underground ? 'an underground' : 'a'} Tier ${hazardTier} tank (${input.dieselVolumeLiters} L) may not be built or expanded in water protection zone III.`)
    recommendations.push('An existing tank may stay only as it is: confirm that with the water authority, or ask it for an exemption (AwSV §49(4)).')
  }
  if (zone !== 'none')
    recommendations.push('The ordinance of the protection area, or state law, can be stricter than AwSV §49: check it with the water authority.')

  const inspectionIntervalMonths = inspectionInterval(hazardTier, zone !== 'none', underground)
  const inspectionRequired = inspectionIntervalMonths > 0
  const inspectionOverdue = inspectionRequired && (input.monthsSinceExpertInspection === undefined || input.monthsSinceExpertInspection > inspectionIntervalMonths)
  if (inspectionOverdue) {
    violations.push(input.monthsSinceExpertInspection === undefined
      ? `No AwSV Sachverstaendiger inspection is on record (one is due every ${inspectionIntervalMonths} months).`
      : `AwSV Sachverstaendiger inspection overdue (${input.monthsSinceExpertInspection} months vs. ${inspectionIntervalMonths}-month limit).`)
    recommendations.push('Book certified AwSV expert inspection immediately and log inspection certificate.')
  }

  // ISO 22241 AdBlue (32.5% urea): freezes at -11 C; rapidly hydrolyzes above 30 C
  const adBlueFrostRisk = input.adBlueStorageTempC === undefined ? null : input.adBlueStorageTempC <= -10
  const adBlueHeatDegradationRisk = input.adBlueStorageTempC === undefined ? null : input.adBlueStorageTempC > 30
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
