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
  /** Optional local sunset hour (0-23); defaults to 21 in summer / 20 otherwise. */
  sunsetHourLocal24?: number
  isAfterEveningBeeFlight?: boolean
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

const VALID_BEE_CLASSES = new Set<BeeHazardClass>(['B1', 'B2', 'B3', 'B4'])

export function evaluateBeeProtectionB1B4(input: BeeProtectionInput): BeeProtectionResult {
  const violations: string[] = []
  const recommendations: string[] = []

  const validClass = typeof input.productBeeClass === 'string' && VALID_BEE_CLASSES.has(input.productBeeClass)
  const validHour = typeof input.applicationHourLocal24 === 'number'
    && Number.isFinite(input.applicationHourLocal24)
    && input.applicationHourLocal24 >= 0
    && input.applicationHourLocal24 < 24
    && (input.sunsetHourLocal24 == null || (Number.isFinite(input.sunsetHourLocal24) && input.sunsetHourLocal24 >= 0 && input.sunsetHourLocal24 < 24))

  if (!validClass || !validHour) {
    return {
      parcelName: input.parcelName,
      effectiveBeeClass: 'B1',
      synergismEscalatedToB1: false,
      applicationPermitted: false,
      allowedWindow: 'LOCKED: invalid product bee class or local application hour',
      violations: [
        !validClass
          ? `Invalid BienenschutzV productBeeClass "${String(input.productBeeClass)}"; expected B1, B2, B3, or B4. Treating as B1 fail-closed.`
          : 'Invalid applicationHourLocal24 (must be finite 0..23.99); spraying locked out fail-closed.',
      ],
      recommendations: ['Verify BVL product label (NB6611=B1, NB6621=B2, NB663=B3, NB6641=B4) and local application time.'],
    }
  }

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
    // B2 may only be applied after daily bee flight ends (after local sunset) until 23:00 local time.
    // Never downgrade sunset to 18:00 when omitted; default conservatively to 21:00 if sunsetHourLocal24 is absent.
    const sunsetHour = typeof input.sunsetHourLocal24 === 'number' && Number.isFinite(input.sunsetHourLocal24)
      ? input.sunsetHourLocal24
      : 21
    const inEveningWindow = input.isAfterEveningBeeFlight !== false && input.applicationHourLocal24 >= sunsetHour && input.applicationHourLocal24 < 23
    allowedWindow = `After daily bee flight ends (>= ${sunsetHour}:00 sunset) until 23:00 local time only`
    if (!inEveningWindow) {
      applicationPermitted = false
      violations.push(`B2 application at ${input.applicationHourLocal24}:00 violates evening-only bee-flight window (${sunsetHour}:00 sunset to 23:00).`)
      recommendations.push(`Reschedule B2 pass after daily bee flight ends (>= ${sunsetHour}:00) and complete strictly before 23:00.`)
    }
  }
  else if (effectiveBeeClass === 'B3' && (input.cropFlowering || input.floweringWeedsPresent)) {
    applicationPermitted = false
    allowedWindow = 'LOCKED on flowering crops/weeds: B3 requires non-exposure application mode per BVL approval (NB663)'
    violations.push('B3 product is non-bee-hazardous only under approved non-exposure application modes; foliar exposure on flowering crops or weeds is prohibited.')
    recommendations.push('Verify BVL NB663 label restrictions, eliminate flowering weeds, or switch to a B4 product for foliar application.')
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
