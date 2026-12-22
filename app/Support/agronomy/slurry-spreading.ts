/**
 * Spreading gate for slurry and other liquid manure or digestate (at least 2 % dry matter)
 * under the German Duengeverordnung (DueV).
 *
 * Checks soil state, distance and slope to water (sec. 5), incorporation, spreading
 * technique and closed periods (sec. 6), and the extra rules for nitrate-polluted
 * "red" areas (sec. 13a). A fact a rule turns on that was not given holds the spreading
 * back: it is listed in `missingFacts` and `permitted` stays false.
 *
 * Source: DueV secs. 5, 6 and 13a on gesetze-im-internet.de/d_v_2017, checked 2026-12-22.
 */

export const SLURRY_LAND_COVERS = ['bare_arable', 'growing_arable', 'permanent_grassland', 'multi_year_forage_sown_by_15_may'] as const
export const SLURRY_APPLICATION_METHODS = ['broadcast_splash_plate', 'trailing_hose', 'trailing_shoe', 'direct_injection'] as const
/** The crop the slurry is meant for. Between harvest and 31 January only the first five have an exception. */
export const SLURRY_CROPS = [
  'catch_crop',
  'winter_rape',
  'winter_barley_after_cereal',
  'field_forage',
  'vegetables_or_berries',
  'other_winter_crop',
  'spring_sown_crop',
] as const

export type LandCoverKind = typeof SLURRY_LAND_COVERS[number]
export type SlurryApplicationMethod = typeof SLURRY_APPLICATION_METHODS[number]
export type SlurryCrop = typeof SLURRY_CROPS[number]

export interface SlurrySpreadingInput {
  dateIso: string
  landCover: LandCoverKind
  applicationMethod: SlurryApplicationMethod
  /** Total nitrogen of this pass. */
  nRateKgHa?: number
  /** Ammonium nitrogen of this pass. Decides the autumn exception. */
  ammoniumNRateKgHa?: number
  soilFrozen?: boolean
  snowCovered?: boolean
  waterlogged?: boolean
  /** Average slope towards the water within 20 m (30 m from 15 %) of the top of the bank. */
  slopePercent?: number
  /** Distance from the edge of the spreading to the top of the bank. */
  distanceToWaterwayM?: number
  /** Whether the field lies in a nitrate-polluted ("red") area under DueV sec. 13a. */
  nitratePollutedArea?: boolean
  /** Arable only: the day the most recent main crop on this field was harvested. */
  lastMainCropHarvestDateIso?: string
  /** Arable only: the crop the slurry is for. */
  crop?: SlurryCrop
  /** When that crop was or will be sown. Decides the autumn exception. */
  sowingDateIso?: string
  /** Whether a fertiliser requirement for this autumn is on record (DueV sec. 3). */
  autumnNitrogenNeedDocumented?: boolean
  /** Red area: whether the catch crop is used as feed. */
  catchCropUsedAsFeed?: boolean
  /** Red area, winter rape: available soil nitrogen from a representative sample of this field. */
  availableSoilNitrogenKgHa?: number
  /** Red area, crop sown after 1 February: a catch crop stood here last autumn until 15 January, or an exemption applies. */
  precedingCatchCropConditionMet?: boolean
  plannedIncorporationMinutes?: number
  /** Spreading width equals working width, or a border-spreading device is used: 1 m instead of 4 m. */
  preciseEdgeEquipment?: boolean
  /** Growing arable on a slope by water: crop or undersown crop well developed, or mulch or direct sowing. */
  sufficientGroundCover?: boolean
  airTempC?: number
  windSpeedMs?: number
}

export interface SlurrySpreadingVerdict {
  permitted: boolean
  /** null when the facts that decide the closed period are missing. */
  inBlockingPeriod: boolean | null
  incorporationDeadlineMinutes: number | null
  requiredWaterwayDistanceM: number | null
  ammoniaLossRisk: 'low' | 'moderate' | 'high' | 'not_assessed'
  /** Facts a rule turns on that were not given, or cannot be read. */
  missingFacts: string[]
  blocks: string[]
  advisories: string[]
  notAssessed: string[]
}

const NOT_ASSESSED = [
  'Fertiliser requirement for the field and year (DueV sec. 3 and 4)',
  'Holding ceiling of 170 kg organic nitrogen per hectare and year (DueV sec. 6(4))',
  'State rules that shift closed periods or add to them, water protection zones, and nature protection rules',
]

const berlinDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' })

/** The local calendar day in Germany as YYYY-MM-DD, or null when it cannot be read. */
function localDay(iso: string | undefined): string | null {
  const ms = typeof iso === 'string' ? Date.parse(iso) : Number.NaN
  return Number.isFinite(ms) ? berlinDay.format(new Date(ms)) : null
}

function reading(value: number | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

export function evaluateSlurrySpreadingGate(input: SlurrySpreadingInput): SlurrySpreadingVerdict {
  const blocks: string[] = []
  const advisories: string[] = []
  const missing = new Set<string>()

  /** Notes a missing fact and returns null, so a rule can only pass on a real answer. */
  const fact = <T>(name: string, value: T | null | undefined): T | null => {
    if (value === null || value === undefined) {
      missing.add(name)
      return null
    }
    return value
  }

  const day = fact('dateIso', localDay(input.dateIso))
  const landCover = fact('landCover', SLURRY_LAND_COVERS.find(c => c === input.landCover))
  const method = fact('applicationMethod', SLURRY_APPLICATION_METHODS.find(m => m === input.applicationMethod))
  const redArea = fact('nitratePollutedArea', input.nitratePollutedArea)
  const nRate = fact('nRateKgHa', reading(input.nRateKgHa))
  const slope = fact('slopePercent', reading(input.slopePercent))
  const waterDistance = fact('distanceToWaterwayM', reading(input.distanceToWaterwayM))
  const arable = landCover === 'bare_arable' || landCover === 'growing_arable'

  if (fact('soilFrozen', input.soilFrozen))
    blocks.push('DueV sec. 5(1): Spreading on frozen soil is prohibited.')
  if (fact('snowCovered', input.snowCovered))
    blocks.push('DueV sec. 5(1): Spreading on snow-covered soil is prohibited.')
  if (fact('waterlogged', input.waterlogged))
    blocks.push('DueV sec. 5(1): Spreading on flooded or waterlogged soil is prohibited.')

  let inBlockingPeriod: boolean | null = null
  const closed = (reason: string) => {
    inBlockingPeriod = true
    blocks.push(reason)
  }

  if (day && landCover) {
    const year = Number(day.slice(0, 4))
    const monthDay = day.slice(5)
    if (monthDay >= '12-01' || monthDay <= '01-15')
      closed(`DueV sec. 6(8): Fertiliser with substantial phosphate, slurry included, is banned from 1 December to 15 January (${day}).`)

    if (!arable) {
      if (monthDay >= '11-01' || monthDay <= '01-31') {
        closed(`DueV sec. 6(8): Closed period on grassland from 1 November to 31 January (${day}).`)
      }
      else if (monthDay >= '10-01' && redArea !== false) {
        // Without the red-area answer October stays undecided: `nitratePollutedArea` is already missing.
        if (redArea)
          closed(`DueV sec. 13a(2) no. 3: Closed period on grassland in a red area from 1 October to 31 January (${day}).`)
      }
      else {
        inBlockingPeriod = false
      }
      const autumnCap = redArea === false ? 80 : 60
      if (monthDay >= '09-01' && monthDay <= '10-31' && nRate !== null && nRate > autumnCap && redArea !== null)
        blocks.push(`DueV sec. ${redArea ? '13a(2) no. 6' : '6(11)'}: From 1 September grassland may take at most ${autumnCap} kg total N/ha of liquid manure (planned: ${nRate} kg).`)
    }
    else {
      const crop = fact('crop', SLURRY_CROPS.find(c => c === input.crop))
      const harvested = fact('lastMainCropHarvestDateIso', localDay(input.lastMainCropHarvestDateIso))
      if (harvested && harvested > day) {
        missing.add('lastMainCropHarvestDateIso')
        advisories.push('The last harvest lies after the spreading date. Give the day the most recent main crop was harvested.')
      }
      else if (harvested) {
        const harvestYear = Number(harvested.slice(0, 4))
        const closedUntil = `${harvested.slice(5) <= '01-31' ? harvestYear : harvestYear + 1}-01-31`
        if (day <= closedUntil) {
          autumnOnArable(crop, year, monthDay)
        }
        else if (landCover === 'bare_arable' && monthDay >= '08-01') {
          // Bare in autumn although the last reported harvest was a season ago: one of the two is out of date.
          missing.add('lastMainCropHarvestDateIso')
          advisories.push(`The field is bare on ${day}, but the last harvest given is ${harvested}. Give this year's harvest.`)
        }
        else {
          inBlockingPeriod ??= false
        }
      }
      if (redArea && (crop === 'spring_sown_crop' || crop === 'vegetables_or_berries')
        && fact('precedingCatchCropConditionMet', input.precedingCatchCropConditionMet) === false)
        blocks.push('DueV sec. 13a(2) no. 7: In a red area a crop sown after 1 February may only be fertilised when a catch crop stood on the field last autumn until 15 January.')
    }
  }

  /** Between the harvest of the main crop and 31 January arable is closed, with two exceptions (sec. 6(9)). */
  function autumnOnArable(crop: SlurryCrop | null, year: number, monthDay: string) {
    if (crop === null)
      return
    if (crop === 'vegetables_or_berries') {
      if (monthDay > '12-01' || monthDay <= '01-31')
        return closed(`DueV sec. 6(9) no. 2: Vegetables, strawberries and soft fruit may be fertilised until 1 December at the latest (${day}).`)
      inBlockingPeriod ??= false
      if (redArea)
        advisories.push('A state may end this exception on 1 November in red areas (DueV sec. 13a(3) no. 8). Check the state rules.')
    }
    else if (crop === 'other_winter_crop' || crop === 'spring_sown_crop') {
      return closed(`DueV sec. 6(8): Arable land is closed from the harvest of the last main crop until 31 January (${day}).`)
    }
    else {
      if (monthDay > '10-01' || monthDay <= '01-31')
        return closed(`DueV sec. 6(9) no. 1: The autumn exception ended on 1 October (${day}).`)
      const sowingLimit = crop === 'winter_barley_after_cereal' ? '10-01' : '09-15'
      const sown = fact('sowingDateIso', localDay(input.sowingDateIso))
      if (sown && (sown > `${year}-${sowingLimit}` || sown < `${year}-01-01`))
        return closed(`DueV sec. 6(9) no. 1: The autumn exception needs sowing by ${crop === 'winter_barley_after_cereal' ? '1 October' : '15 September'} ${year} (given: ${sown}).`)

      if (redArea) {
        if (crop === 'winter_barley_after_cereal')
          return closed('DueV sec. 13a(2) no. 5: In a red area winter barley may not be fertilised with nitrogen in autumn.')
        if (crop === 'catch_crop' && fact('catchCropUsedAsFeed', input.catchCropUsedAsFeed) === false)
          return closed('DueV sec. 13a(2) no. 5: In a red area a catch crop that is not used as feed may not get slurry in autumn.')
        if (crop === 'winter_rape') {
          const soilN = fact('availableSoilNitrogenKgHa', reading(input.availableSoilNitrogenKgHa))
          if (soilN !== null && soilN > 45)
            return closed(`DueV sec. 13a(2) no. 5: In a red area winter rape may only be fertilised in autumn when the soil holds at most 45 kg available N/ha (sample: ${soilN} kg).`)
        }
      }
      if (sown && redArea !== null)
        inBlockingPeriod ??= false

      const ammoniumN = fact('ammoniumNRateKgHa', reading(input.ammoniumNRateKgHa))
      if (nRate !== null && nRate > 60)
        blocks.push(`DueV sec. 6(9) no. 1: Autumn slurry on arable land is capped at 60 kg total N/ha (planned: ${nRate} kg).`)
      if (ammoniumN !== null && ammoniumN > 30)
        blocks.push(`DueV sec. 6(9) no. 1: Autumn slurry on arable land is capped at 30 kg ammonium N/ha (planned: ${ammoniumN} kg).`)
    }
    if (fact('autumnNitrogenNeedDocumented', input.autumnNitrogenNeedDocumented) === false)
      blocks.push('DueV sec. 6(9): Autumn slurry on arable land is only allowed up to a documented nitrogen requirement.')
  }

  if (method === 'broadcast_splash_plate' && landCover !== 'bare_arable' && landCover !== null)
    blocks.push('DueV sec. 6(3): On sown arable land and grassland liquid manure must be applied in strips or injected.')

  // "Unverzueglich", at the latest one hour after spreading starts, since 1 February 2025.
  const incorporationDeadlineMinutes = landCover === 'bare_arable' && method !== 'direct_injection' ? 60 : null
  const plannedIncorporation = reading(input.plannedIncorporationMinutes)
  if (incorporationDeadlineMinutes !== null && fact('plannedIncorporationMinutes', plannedIncorporation) !== null && plannedIncorporation! > incorporationDeadlineMinutes)
    blocks.push(`DueV sec. 6(1): On bare arable land slurry must be worked in within 60 minutes of the start of spreading (planned: ${plannedIncorporation} min).`)

  let requiredWaterwayDistanceM: number | null = null
  if (slope !== null && waterDistance !== null) {
    const slopeDistance = slope >= 15 ? 10 : slope >= 10 ? 5 : slope >= 5 ? 3 : 0
    requiredWaterwayDistanceM = Math.max(input.preciseEdgeEquipment === true ? 1 : 4, slopeDistance)
    if (waterDistance < requiredWaterwayDistanceM) {
      blocks.push(`DueV sec. 5(${slopeDistance === requiredWaterwayDistanceM ? 3 : 2}): Keep ${requiredWaterwayDistanceM} m from the top of the bank at ${slope} % slope (planned: ${waterDistance} m).`)
    }
    const slopeZone = slope >= 15 ? 30 : slope >= 5 ? 20 : 0
    const inSlopeZone = waterDistance < slopeZone
    // From 15 % slope the whole field counts, not only the strip by the water.
    if (landCover === 'bare_arable' && (inSlopeZone || slope >= 15) && method !== 'direct_injection' && plannedIncorporation !== 0)
      blocks.push(`DueV sec. 5(3): At ${slope} % slope by water, bare arable land may only take slurry that is worked in at once (injection, or 0 minutes planned).`)
    if (landCover === 'growing_arable' && (inSlopeZone || slope >= 15) && method !== 'direct_injection'
      && fact('sufficientGroundCover', input.sufficientGroundCover) === false)
      blocks.push(`DueV sec. 5(3): At ${slope} % slope by water, sown arable land needs a well developed crop or undersown crop, or mulch or direct sowing.`)
    if (slope >= 10 && nRate !== null && nRate > 80)
      blocks.push(`DueV sec. 5(3): From 10 % slope a single dose may not exceed 80 kg total N/ha (planned: ${nRate} kg).`)
    if (redArea && slope >= 10)
      advisories.push('A state may require 10 m to the top of the bank at this slope in red areas (DueV sec. 13a(3) no. 4). Check the state rules.')
    else if (redArea)
      advisories.push('A state may require 5 m to the top of the bank in red areas (DueV sec. 13a(3) no. 4). Check the state rules.')
  }

  const ammoniaLossRisk = ammoniaRisk(input, advisories)
  const missingFacts = [...missing]
  if (missingFacts.length > 0)
    blocks.push(`Held back: the rules cannot be checked without ${missingFacts.join(', ')}.`)

  return {
    permitted: blocks.length === 0,
    inBlockingPeriod,
    incorporationDeadlineMinutes,
    requiredWaterwayDistanceM,
    ammoniaLossRisk,
    missingFacts,
    blocks,
    advisories,
    notAssessed: NOT_ASSESSED,
  }
}

/** Advice only: ammonia losses do not decide whether spreading is allowed. */
function ammoniaRisk(input: SlurrySpreadingInput, advisories: string[]): SlurrySpreadingVerdict['ammoniaLossRisk'] {
  const temp = typeof input.airTempC === 'number' && Number.isFinite(input.airTempC) ? input.airTempC : null
  const wind = reading(input.windSpeedMs)
  const injected = input.applicationMethod === 'direct_injection'
  if (!injected && ((temp !== null && temp >= 20) || (wind !== null && wind >= 6))) {
    advisories.push(`High ammonia loss risk (${temp ?? 'unknown'} C, wind ${wind ?? 'unknown'} m/s): spread in the cool evening or inject.`)
    return 'high'
  }
  if (temp === null || wind === null) {
    advisories.push('Ammonia loss risk not assessed: air temperature and wind speed are needed.')
    return 'not_assessed'
  }
  if (temp >= 15 || wind >= 4.5) {
    advisories.push('Moderate ammonia loss conditions: keep the boom low and work the slurry in at once on bare soil.')
    return 'moderate'
  }
  advisories.push('Low ammonia loss conditions.')
  return 'low'
}
