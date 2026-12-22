/**
 * EU Organic Certification (EU Bio-VO 2018/848 / Bioland) & FiBL Input Audit Guard.
 *
 * Rates each crop by the conversion period of its land (Annex II Part I 1.7.1: 24 months
 * before sowing, or before the use of forage; 36 before the first organic harvest of
 * other perennials) and by Art. 10(4) for in-conversion produce. Validates proposed
 * crop inputs against EU Annex II / FiBL organic allowlists, checks drift buffer
 * strips against conventional neighbors, and enforces parallel-production segregation.
 */

export const ORGANIC_CROP_KINDS = ['arable', 'perennial_forage', 'perennial_orchard'] as const

export interface OrganicCropInput {
  crop: string
  kind: typeof ORGANIC_CROP_KINDS[number]
  /** Decides the status of an arable crop. */
  sowingDateIso?: string
  /** Decides the status of a perennial, for forage the day it is first fed. */
  harvestDateIso?: string
}

export interface OrganicCropStatus {
  crop: string
  kind: string
  /** `in_conversion` may be sold as such only as a product of this one plant ingredient. */
  status: 'organic' | 'in_conversion' | 'conventional' | 'not_assessed'
  requiredConversionMonths: number
  /** Whole months from the start of the conversion to the date that decides. */
  monthsBeforeDecidingDate: number | null
  reason: string
}

export interface OrganicAuditInput {
  farmName: string
  crops: OrganicCropInput[]
  conversionStartIso: string
  /** An empty list says that no input is planned. */
  proposedInputSubstances: string[]
  conventionalNeighborBufferM: number
  parallelConventionalSameCrop: boolean
  checkedAtIso?: string
}

export interface OrganicAuditVerdict {
  farmName: string
  crops: OrganicCropStatus[]
  /** Of the land, up to the day of the audit. Null when the start of the conversion cannot be read. */
  monthsInConversion: number | null
  prohibitedSubstances: string[]
  compliant: boolean
  violations: string[]
  advisory: string
}

// EU Implementing Regulation (EU) 2021/1165 Annex I / FiBL organic positive allowlist
const ALLOWED_ORGANIC_SUBSTANCES = new Set([
  'azadirachtin',
  'neem_extract',
  'neem_oil',
  'bacillus_thuringiensis',
  'bt',
  'beauveria_bassiana',
  'cydia_pomonella_granulovirus',
  'trichoderma',
  'spinosad',
  'pyrethrins',
  'natural_pyrethrum',
  'copper_hydroxide',
  'copper_oxychloride',
  'copper_sulfate',
  'bordeaux_mixture',
  'sulfur',
  'elemental_sulfur',
  'wettable_sulfur',
  'potassium_bicarbonate',
  'sodium_bicarbonate',
  'ferric_phosphate',
  'iron_phosphate',
  'paraffin_oil',
  'rapeseed_oil',
  'plant_oils',
  'potassium_soap',
  'fatty_acids',
  'kaolin',
  'calcium_carbonate',
  'lime',
  'gypsum',
  'rock_phosphate',
  'compost',
  'farmyard_manure',
  'organic_slurry',
  'wood_ash',
  'seaweed_extract',
  'vinasse',
  'horn_meal',
  'feather_meal',
  'blood_meal',
  'lecithin',
  'vinegar',
  'nettle_extract',
  'horsetail_extract',
  'pheromones',
  'diatomaceous_earth',
])

/**
 * Calendar months completed from `startMs` to `nowMs` (UTC). A month counts once
 * its date comes round: 15 March to 15 April is one, to 14 April none. A start
 * on the 31st completes on the last day of a shorter month.
 */
export function completedCalendarMonths(startMs: number, nowMs: number): number {
  if (nowMs < startMs)
    return 0
  const start = new Date(startMs)
  const now = new Date(nowMs)
  let months = (now.getUTCFullYear() - start.getUTCFullYear()) * 12 + (now.getUTCMonth() - start.getUTCMonth())
  if (months > 0 && addCalendarMonthsUtc(startMs, months) > nowMs)
    months -= 1
  return months
}

function addCalendarMonthsUtc(startMs: number, months: number): number {
  const start = new Date(startMs)
  const year = start.getUTCFullYear()
  const month = start.getUTCMonth() + months
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return Date.UTC(year, month, Math.min(start.getUTCDate(), lastDay), start.getUTCHours(), start.getUTCMinutes(), start.getUTCSeconds(), start.getUTCMilliseconds())
}

const IN_CONVERSION_MONTHS = 12

function rateCrop(crop: OrganicCropInput, conversionStartMs: number): OrganicCropStatus {
  const arable = crop.kind === 'arable'
  const requiredConversionMonths = crop.kind === 'perennial_orchard' ? 36 : 24
  const rated = (status: OrganicCropStatus['status'], monthsBeforeDecidingDate: number | null, reason: string): OrganicCropStatus =>
    ({ crop: crop.crop, kind: crop.kind, status, requiredConversionMonths, monthsBeforeDecidingDate, reason })

  if (!ORGANIC_CROP_KINDS.includes(crop.kind))
    return rated('not_assessed', null, `Unknown kind "${String(crop.kind)}": use ${ORGANIC_CROP_KINDS.join(', ')}.`)
  if (!Number.isFinite(conversionStartMs))
    return rated('not_assessed', null, 'The start of the conversion is not known.')
  const sowing = crop.sowingDateIso === undefined ? null : Date.parse(crop.sowingDateIso)
  const harvest = crop.harvestDateIso === undefined ? null : Date.parse(crop.harvestDateIso)
  if (Number.isNaN(sowing) || Number.isNaN(harvest))
    return rated('not_assessed', null, 'A sowing or harvest date cannot be read.')
  const deciding = arable ? sowing : harvest
  if (deciding === null)
    return rated('not_assessed', null, arable ? 'Give the sowing date: an arable crop is organic only if it was sown after the conversion.' : 'Give the date of the harvest or first use: it decides the status of a perennial crop.')
  if (arable && harvest !== null && harvest < deciding)
    return rated('not_assessed', null, 'The harvest date lies before the sowing date.')

  const months = completedCalendarMonths(conversionStartMs, deciding)
  const decidedBy = arable ? 'sowing' : crop.kind === 'perennial_forage' ? 'use' : 'harvest'
  if (months >= requiredConversionMonths)
    return rated('organic', months, `${months} months of conversion before ${decidedBy}, ${requiredConversionMonths} are required.`)
  const short = `Only ${months} of ${requiredConversionMonths} months of conversion before ${decidedBy}.`
  if (harvest === null)
    return rated('conventional', months, `${short} Give the harvest date to see whether it can be sold as in conversion.`)
  return completedCalendarMonths(conversionStartMs, harvest) >= IN_CONVERSION_MONTHS
    ? rated('in_conversion', months, `${short} The harvest comes at least ${IN_CONVERSION_MONTHS} months into the conversion.`)
    : rated('conventional', months, `${short} The harvest comes less than ${IN_CONVERSION_MONTHS} months into the conversion.`)
}

export function evaluateOrganicCertificationAudit(input: OrganicAuditInput): OrganicAuditVerdict {
  const parsedStart = Date.parse(input.conversionStartIso)
  const parsedNow = input.checkedAtIso ? Date.parse(input.checkedAtIso) : Date.now()
  const nowValid = Number.isFinite(parsedNow)
  const startValid = Number.isFinite(parsedStart)
  // Whole calendar months completed: the period ends on the same date N months on,
  // never on an average month length that can land a day before it.
  const monthsInConversion = startValid && nowValid ? completedCalendarMonths(parsedStart, parsedNow) : null
  const crops = (Array.isArray(input.crops) ? input.crops : []).map(crop => rateCrop(crop, parsedStart))

  const prohibitedSubstances = (Array.isArray(input.proposedInputSubstances) ? input.proposedInputSubstances : [])
    .map(s => s.trim().toLowerCase().replace(/\s+/g, '_'))
    .filter(s => s.length > 0 && !ALLOWED_ORGANIC_SUBSTANCES.has(s))

  const violations: string[] = []
  if (!crops.length)
    violations.push('Name at least one crop: the organic status belongs to the crop, not to the holding.')
  for (const { crop, status, reason } of crops) {
    if (status === 'not_assessed')
      violations.push(`"${crop}" was not assessed: ${reason}`)
  }
  if (!startValid)
    violations.push('Invalid conversionStartIso date: organic conversion period cannot be verified.')
  if (!nowValid)
    violations.push('Invalid checkedAtIso date: organic conversion period cannot be verified.')
  if (!Array.isArray(input.proposedInputSubstances))
    violations.push('The planned inputs were not stated: send an empty list if there are none.')
  if (prohibitedSubstances.length > 0)
    violations.push(`EU Bio-VO 2018/848 violation: unlisted or synthetic input(s) (${prohibitedSubstances.join(', ')}) are not on the EU 2021/1165 / FiBL organic allowlist.`)

  if (!Number.isFinite(input.conventionalNeighborBufferM) || input.conventionalNeighborBufferM < 5)
    violations.push(`Conventional-neighbor drift buffer (${input.conventionalNeighborBufferM} m) is invalid or below 5 m organic precaution threshold; harvest edge strip separately.`)

  if (typeof input.parallelConventionalSameCrop !== 'boolean')
    violations.push('It was not stated whether the same crop is also grown conventionally (EU 2018/848 Art. 9).')
  else if (input.parallelConventionalSameCrop)
    violations.push('EU 2018/848 Art. 9: Parallel production of visually indistinguishable organic and conventional crops requires separate varieties and strict silo segregation.')

  return {
    farmName: input.farmName.trim().slice(0, 120),
    crops,
    monthsInConversion,
    prohibitedSubstances,
    compliant: violations.length === 0,
    violations,
    advisory: violations.length === 0
      ? `Organic audit clean (${crops.map(({ crop, status }) => `${crop}: ${status.replace('_', ' ')}`).join(', ')}).`
      : 'Resolve organic non-conformities before applying inputs or marketing as EU Organic.',
  }
}
