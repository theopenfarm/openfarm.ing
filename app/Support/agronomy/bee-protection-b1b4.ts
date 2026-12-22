/**
 * German Bienenschutzverordnung (B1 / B2 / B3 / B4) Pollinator Protection &
 * Pyrethroid + Azole Tank-Mix Synergism Lockout.
 */

export const BEE_HAZARD_CLASSES = ['B1', 'B2', 'B3', 'B4'] as const
export type BeeHazardClass = typeof BEE_HAZARD_CLASSES[number]

/**
 * The note a B4 pyrethroid's approval carries for mixing it with an azole
 * fungicide: NB6623 makes the mix B2; NB6612 and NB6613 bar the mix from
 * flowering plants and where bees forage, which treats it as B1 there.
 */
export const PYRETHROID_MIX_NOTES = ['NB6623', 'NB6612', 'NB6613'] as const
export type PyrethroidAzoleMixNote = typeof PYRETHROID_MIX_NOTES[number]

export interface BeeProtectionInput {
  parcelName: string
  productBeeClass: BeeHazardClass
  cropFlowering: boolean
  floweringWeedsPresent: boolean
  aphidHoneydewPresent: boolean
  applicationHourLocal24: number
  /** Local sunset hour (0-23.99). Without it a B2 pass where bees forage needs `isAfterEveningBeeFlight: true`. */
  sunsetHourLocal24?: number
  isAfterEveningBeeFlight?: boolean
  tankMixContainsPyrethroid: boolean
  tankMixContainsAzoleFungicide: boolean
  /** The pyrethroid's mixing note from its approval, when the mix has a pyrethroid and an azole. */
  pyrethroidMixNote?: PyrethroidAzoleMixNote
  /** The tank mix holds an insecticide that is not a pyrethroid. */
  tankMixContainsOtherInsecticide?: boolean
  /** Distance to the nearest bee hive. Without it a B1 or B2 pass during daily bee flight stays closed. */
  hiveDistanceM?: number
  /** The beekeeper agreed to this pass. Asked for within 60 m of a hive during daily bee flight (BienSchV § 2(3)). */
  beekeeperConsent?: boolean
}

export interface BeeProtectionResult {
  parcelName: string
  effectiveBeeClass: BeeHazardClass
  synergismEscalatedToB1: boolean
  /** The class the tank mix itself has, when it is stricter than none; the product's own class may be stricter still. */
  tankMixClass: BeeHazardClass | null
  applicationPermitted: boolean
  allowedWindow: string
  violations: string[]
  recommendations: string[]
}

/** BienSchV § 2(3): this close to a hive, bee-hazardous products need the beekeeper's consent during daily bee flight. */
const HIVE_CONSENT_M = 60

const VALID_BEE_CLASSES = new Set<BeeHazardClass>(['B1', 'B2', 'B3', 'B4'])
/** Strictest first. */
const CLASS_ORDER: readonly BeeHazardClass[] = ['B1', 'B2', 'B3', 'B4']

export interface TankMixMakeup {
  /** How many products in the tank are insecticides. */
  insecticides: number
  /** One of them is not a pyrethroid. */
  otherInsecticide: boolean
  azoleFungicide: boolean
  pyrethroidMixNote?: PyrethroidAzoleMixNote
}

/** The bee class the mix itself has, or `null` when no mix rule applies. A product's own class can still be stricter. */
export function tankMixRating(mix: TankMixMakeup): { beeClass: BeeHazardClass, reason: string } | null {
  if (mix.insecticides > 1)
    return { beeClass: 'B1', reason: 'A tank mix of two insecticides is bee-hazardous (B1).' }
  if (mix.otherInsecticide && mix.azoleFungicide)
    return { beeClass: 'B1', reason: 'A non-pyrethroid insecticide mixed with an azole fungicide is bee-hazardous (B1).' }
  if (!(mix.insecticides && mix.azoleFungicide))
    return null
  if (mix.pyrethroidMixNote === 'NB6623')
    return { beeClass: 'B2', reason: 'The pyrethroid\'s approval (NB6623) rates its mix with an azole fungicide B2.' }
  if (mix.pyrethroidMixNote === 'NB6612' || mix.pyrethroidMixNote === 'NB6613')
    return { beeClass: 'B1', reason: `The pyrethroid's approval (${mix.pyrethroidMixNote}) bars its mix with an azole fungicide from flowering plants and where bees forage.` }
  return { beeClass: 'B1', reason: 'A pyrethroid mixed with an azole fungicide is treated as B1 unless the pyrethroid\'s approval carries NB6623, which makes the mix B2.' }
}

/** 20.75 as 20:45, so a sunset inside the hour reads as a time. */
function clockTime(hour: number): string {
  const minutes = Math.floor(hour * 60)
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`
}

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
      tankMixClass: null,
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

  // Tank mixes (BienSchV and the BVL approval notes): two insecticides in one mix, or a
  // non-pyrethroid insecticide with an azole fungicide, are B1. A B4 pyrethroid with an
  // azole is B2 where its approval carries NB6623; NB6612 and NB6613 bar the mix where
  // bees forage, so it is B1 there. Without the note the mix is treated as B1. A mix never
  // makes a product milder than its own class.
  const otherInsecticide = input.tankMixContainsOtherInsecticide === true
  const tank = tankMixRating({
    insecticides: Number(input.tankMixContainsPyrethroid) + Number(otherInsecticide),
    otherInsecticide,
    azoleFungicide: input.tankMixContainsAzoleFungicide,
    pyrethroidMixNote: input.pyrethroidMixNote,
  })
  const effectiveBeeClass: BeeHazardClass = tank && CLASS_ORDER.indexOf(tank.beeClass) < CLASS_ORDER.indexOf(input.productBeeClass)
    ? tank.beeClass
    : input.productBeeClass
  const synergismEscalatedToB1 = effectiveBeeClass === 'B1' && input.productBeeClass !== 'B1'
  const beesForagingSite = input.cropFlowering || input.floweringWeedsPresent || input.aphidHoneydewPresent

  if (tank && effectiveBeeClass !== input.productBeeClass)
    recommendations.push(`${tank.reason} The application is rated ${effectiveBeeClass}.`)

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
    // Midsummer sunset in Germany is after 21:00, so an unknown sunset cannot open the window on its own:
    // somebody has to have seen bee flight end, and even then not before 21:00.
    const sunsetKnown = typeof input.sunsetHourLocal24 === 'number'
    const sunsetHour = input.sunsetHourLocal24 ?? 21
    const flightOver = sunsetKnown ? input.isAfterEveningBeeFlight !== false : input.isAfterEveningBeeFlight === true
    const inEveningWindow = flightOver && input.applicationHourLocal24 >= sunsetHour && input.applicationHourLocal24 < 23
    allowedWindow = `After daily bee flight ends (>= ${clockTime(sunsetHour)} sunset) until 23:00 local time only`
    if (!inEveningWindow && !sunsetKnown && input.isAfterEveningBeeFlight === undefined && input.applicationHourLocal24 >= sunsetHour && input.applicationHourLocal24 < 23) {
      applicationPermitted = false
      violations.push('B2 application where bees forage: the end of daily bee flight is not known.')
      recommendations.push('Give the local sunset hour, or confirm on site that bee flight has ended.')
    }
    else if (!inEveningWindow) {
      applicationPermitted = false
      violations.push(`B2 application at ${clockTime(input.applicationHourLocal24)} violates evening-only bee-flight window (${clockTime(sunsetHour)} sunset to 23:00).`)
      recommendations.push(`Reschedule B2 pass after daily bee flight ends (>= ${clockTime(sunsetHour)}) and complete strictly before 23:00.`)
    }
  }
  else if (effectiveBeeClass === 'B3' && (input.cropFlowering || input.floweringWeedsPresent)) {
    applicationPermitted = false
    allowedWindow = 'LOCKED on flowering crops/weeds: B3 requires non-exposure application mode per BVL approval (NB663)'
    violations.push('B3 product is non-bee-hazardous only under approved non-exposure application modes; foliar exposure on flowering crops or weeds is prohibited.')
    recommendations.push('Verify BVL NB663 label restrictions, eliminate flowering weeds, or switch to a B4 product for foliar application.')
  }

  const beeFlightOver = input.isAfterEveningBeeFlight
    ?? (typeof input.sunsetHourLocal24 === 'number' && input.applicationHourLocal24 >= input.sunsetHourLocal24)
  if ((effectiveBeeClass === 'B1' || effectiveBeeClass === 'B2') && !beeFlightOver) {
    const hiveKnown = typeof input.hiveDistanceM === 'number' && input.hiveDistanceM >= 0
    if (!hiveKnown || (input.hiveDistanceM! <= HIVE_CONSENT_M && input.beekeeperConsent !== true)) {
      if (applicationPermitted)
        allowedWindow = `After daily bee flight ends, or more than ${HIVE_CONSENT_M} m from every hive, or with the beekeeper's consent`
      applicationPermitted = false
      violations.push(hiveKnown
        ? `BienSchV §2(3): a hive stands ${input.hiveDistanceM} m away. Within ${HIVE_CONSENT_M} m a ${effectiveBeeClass} application during daily bee flight needs the beekeeper's consent.`
        : `BienSchV §2(3): the distance to the nearest hive is not known. Within ${HIVE_CONSENT_M} m a ${effectiveBeeClass} application during daily bee flight needs the beekeeper's consent.`)
      recommendations.push(hiveKnown
        ? 'Ask the beekeeper, or spray after daily bee flight ends.'
        : 'Give the distance to the nearest hive, or spray after daily bee flight ends.')
    }
  }

  if (applicationPermitted && violations.length === 0) {
    recommendations.push(`Application compliant with Bienenschutzverordnung (${effectiveBeeClass}).`)
  }

  return {
    parcelName: input.parcelName,
    effectiveBeeClass,
    synergismEscalatedToB1,
    tankMixClass: tank?.beeClass ?? null,
    applicationPermitted,
    allowedWindow,
    violations,
    recommendations,
  }
}
