/**
 * German Bienenschutzverordnung (B1 / B2 / B3 / B4) Pollinator Protection &
 * Pyrethroid + Azole Tank-Mix Synergism Lockout.
 */

export type BeeHazardClass = 'B1' | 'B2' | 'B3' | 'B4'

export interface BeeProtectionInput {
  parcelName: string
  productBeeClass: BeeHazardClass
  cropFlowering: boolean
  floweringWeedsPresent: boolean
  aphidHoneydewPresent: boolean
  applicationHourLocal24: number
  tankMixContainsPyrethroid: boolean
  tankMixContainsAzoleFungicide: boolean
}

export interface BeeProtectionResult {
  parcelName: string
  effectiveBeeClass: BeeHazardClass
  synergismEscalatedToB1: boolean
  applicationPermitted: boolean
  allowedWindow: string
  violations: string[]
  recommendations: string[]
}

export function evaluateBeeProtectionB1B4(input: BeeProtectionInput): BeeProtectionResult {
  const violations: string[] = []
  const recommendations: string[] = []

  // Statutory German BienenschutzV tank-mix rule: B4 pyrethroid + EBI/azole fungicide escalates to B1!
  const synergismEscalatedToB1 = input.tankMixContainsPyrethroid && input.tankMixContainsAzoleFungicide && input.productBeeClass !== 'B1'
  const effectiveBeeClass: BeeHazardClass = synergismEscalatedToB1 ? 'B1' : input.productBeeClass
  const beesForagingSite = input.cropFlowering || input.floweringWeedsPresent || input.aphidHoneydewPresent

  if (synergismEscalatedToB1) {
    recommendations.push('Tank-mix combines pyrethroid insecticide with azole (EBI) fungicide; German BienenschutzV escalates effective rating to B1 (bee-hazardous).')
  }

  let applicationPermitted = true
  let allowedWindow = 'Any weather-compliant daylight or evening window'

  if (effectiveBeeClass === 'B1' && beesForagingSite) {
    applicationPermitted = false
    allowedWindow = 'PROHIBITED on flowering crops, flowering weeds, or honeydew-infested stands'
    violations.push('B1 bee-hazardous application is legally prohibited where bees forage (flowering crop, weeds, or aphid honeydew).')
    recommendations.push('Switch to a B4 selective product or remove flowering weeds before spraying; split pyrethroid and azole passes.')
  }
  else if (effectiveBeeClass === 'B2' && beesForagingSite) {
    // B2 may only be applied after daily bee flight ends until 23:00 local time
    const inEveningWindow = input.applicationHourLocal24 >= 20 && input.applicationHourLocal24 < 23
    allowedWindow = 'After daily bee flight ends until 23:00 local time only'
    if (!inEveningWindow) {
      applicationPermitted = false
      violations.push(`B2 application at ${input.applicationHourLocal24}:00 violates evening-only bee-flight window (after bee flight until 23:00).`)
      recommendations.push('Reschedule B2 pass after daily bee flight ends and complete strictly before 23:00.')
    }
  }

  if (applicationPermitted && violations.length === 0) {
    recommendations.push(`Application compliant with Bienenschutzverordnung (${effectiveBeeClass}).`)
  }

  return {
    parcelName: input.parcelName,
    effectiveBeeClass,
    synergismEscalatedToB1,
    applicationPermitted,
    allowedWindow,
    violations,
    recommendations,
  }
}
