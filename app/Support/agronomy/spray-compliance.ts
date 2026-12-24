import type { PyrethroidAzoleMixNote } from './bee-protection-b1b4'
import type { SprayLimitBreach } from './spray-limits'
import { evaluateBeeProtectionB1B4 } from './bee-protection-b1b4'
import { toSafeCsv } from '../interoperability'
import { canonicalJson, sha256Hex } from '../security/privacy'
import { wetBulbC } from './psychrometrics'
import { deltaTOf, SPRAY_LIMITS, sprayBreachReason, sprayLimitBreaches } from './spray-limits'

/**
 * European & German Precision Spraying Compliance Engines:
 * 1. Delta-T (`T_dry - T_wet`) droplet evaporation & inversion drift window
 * 2. German `Bienenschutzverordnung` (`B1` / `B2` / `B4`) bee-flight gate
 * 3. Statutory 3-year `PflSchG §11` Spray Application Journal (`Spritzbuch`)
 */

export interface DeltaTResult {
  airTempC: number
  relativeHumidityPercent: number
  wetBulbTempC: number
  deltaTC: number
  /** Where the Delta-T itself falls; temperature and humidity have limits of their own. */
  band: 'inversion_drift_risk' | 'optimal' | 'marginal_evaporation' | 'prohibited_evaporation'
  /** True only when Delta-T, temperature and humidity all keep the shared spray limits. Wind is not judged here. */
  sprayPermitted: boolean
  limitsBroken: SprayLimitBreach[]
  advisory: string
}

/** Delta-T, temperature and humidity against the shared spray limits. */
export function evaluateDeltaTSprayWindow(airTempC: number, relativeHumidityPercent: number): DeltaTResult {
  if (!Number.isFinite(airTempC) || !Number.isFinite(relativeHumidityPercent) || relativeHumidityPercent < 0 || relativeHumidityPercent > 100) {
    return {
      airTempC: Number.NaN,
      relativeHumidityPercent: Number.NaN,
      wetBulbTempC: Number.NaN,
      deltaTC: Number.NaN,
      band: 'inversion_drift_risk',
      sprayPermitted: false,
      limitsBroken: [],
      advisory: 'Unreadable temperature or humidity: spraying blocked.',
    }
  }
  const readings = { temperatureC: airTempC, humidityPct: relativeHumidityPercent }
  const deltaT = deltaTOf(airTempC, relativeHumidityPercent)
  const limitsBroken = sprayLimitBreaches(readings)
  const deltaTC = Number(deltaT.toFixed(2))

  const band: DeltaTResult['band'] = deltaT < SPRAY_LIMITS.deltaTMinC
    ? 'inversion_drift_risk'
    : deltaT > SPRAY_LIMITS.deltaTMaxC
      ? 'prohibited_evaporation'
      : deltaT > SPRAY_LIMITS.deltaTCautionC ? 'marginal_evaporation' : 'optimal'

  const advisory = limitsBroken.length > 0
    ? `${limitsBroken.map(breach => sprayBreachReason(breach, readings)).join(' ')} Do not spray.`
    : band === 'marginal_evaporation'
      ? `Delta-T ${deltaTC} C (${SPRAY_LIMITS.deltaTCautionC}-${SPRAY_LIMITS.deltaTMaxC} C): marginal evaporation risk; use coarse anti-drift nozzles and low boom/flight height.`
      : `Delta-T ${deltaTC} C is inside the optimal ${SPRAY_LIMITS.deltaTMinC}-${SPRAY_LIMITS.deltaTCautionC} C spray window.`

  return {
    airTempC,
    relativeHumidityPercent,
    wetBulbTempC: Number(wetBulbC(airTempC, relativeHumidityPercent).toFixed(2)),
    deltaTC,
    band,
    sprayPermitted: limitsBroken.length === 0,
    limitsBroken,
    advisory,
  }
}

export type BeeHazardClass = 'B1' | 'B2' | 'B3' | 'B4'

export interface BeeProtectionInput {
  beeClass: BeeHazardClass
  cropFloweringOrHoneydew: boolean
  floweringWeedsInField: boolean
  localHour24: number
  isAfterEveningBeeFlight?: boolean
  sunsetHourLocal24?: number
  tankMixContainsPyrethroid?: boolean
  tankMixContainsAzoleFungicide?: boolean
  pyrethroidMixNote?: PyrethroidAzoleMixNote
  tankMixContainsOtherInsecticide?: boolean
  /** Metres to the nearest hive. Left out, a B1 or B2 pass during bee flight stays closed. */
  hiveDistanceM?: number
  beekeeperConsent?: boolean
}

export interface BeeProtectionVerdict {
  allowed: boolean
  beeClass: BeeHazardClass
  regulation: 'Bienenschutzverordnung (BienSchV)'
  recommendedWindow: string
  reason: string
}

export function evaluateBeeProtectionGate(input: BeeProtectionInput): BeeProtectionVerdict {
  const result = evaluateBeeProtectionB1B4({
    parcelName: '',
    productBeeClass: input.beeClass,
    cropFlowering: input.cropFloweringOrHoneydew,
    floweringWeedsPresent: input.floweringWeedsInField,
    aphidHoneydewPresent: false,
    applicationHourLocal24: input.localHour24,
    isAfterEveningBeeFlight: input.isAfterEveningBeeFlight,
    sunsetHourLocal24: input.sunsetHourLocal24,
    tankMixContainsPyrethroid: input.tankMixContainsPyrethroid === true,
    tankMixContainsAzoleFungicide: input.tankMixContainsAzoleFungicide === true,
    pyrethroidMixNote: input.pyrethroidMixNote,
    tankMixContainsOtherInsecticide: input.tankMixContainsOtherInsecticide === true,
    hiveDistanceM: input.hiveDistanceM,
    beekeeperConsent: input.beekeeperConsent,
  })
  return {
    allowed: result.applicationPermitted,
    beeClass: result.effectiveBeeClass,
    regulation: 'Bienenschutzverordnung (BienSchV)',
    recommendedWindow: result.allowedWindow,
    reason: [...result.violations, ...result.recommendations].join(' '),
  }
}

/** How the record names the treated place: the parcel of the area aid application, or a point where there is none. */
export interface SprayLocation {
  kind: 'iacs_parcel' | 'coordinates'
  value: string
}

/**
 * What Reg. (EU) 2023/564 adds to a record of a spray from this day on:
 * the crop's EPPO code, the type of use, the place, and the growth stage and
 * start time where the approval limits them.
 */
export const RECORD_CONTENT_FROM = '2026-01-01'

/** Reg. (EU) 2023/564 Art. 1(3): from 1 January 2027, records must be transferred into electronic machine-readable format within 30 days. */
export const ELECTRONIC_MANDATORY_FROM = '2027-01-01'
export const ELECTRONIC_TRANSFER_MAX_DAYS = 30

/** Standard German BVL plant-protection product authorisation format (e.g. 006543-00). */
export const BVL_REG_NO_RE = /^\d{6}-\d{2}$/

export type SprayTypeOfUse = 'surface_treatment' | 'seed_treatment' | 'indoor_storage'

/** A recorded spray whose details nobody has confirmed yet. */
export interface UnconfirmedSpray {
  lockoutId: string
  fieldId: number
  fieldName: string
  productName: string
  appliedAt: string
}

export interface SprayJournalEntry {
  entryId: string
  mapId?: number
  revision?: string
  operatorId?: number
  appliedAt: string
  /** When the entry was recorded electronically; checked against the 30-day Reg. (EU) 2023/564 Art. 1(3) transfer window. */
  recordedAt?: string
  fieldName: string
  crop: string
  treatedHectares: number
  productName: string
  bvlRegistrationNo: string
  /** The amount per hectare, in litres or in kilograms: one of the two. */
  rateLPerHa?: number
  rateKgPerHa?: number
  beeClass: BeeHazardClass
  operatorName?: string
  operatorCertificateId: string
  /** Weather and buffer at the spray. A spray recorded without a map may not have them. */
  windSpeedMs?: number
  deltaTC?: number
  waterwayBufferM?: number
  /** Annex to Reg. (EU) 2023/564: surface treatment (land area), seed treatment, or indoor/storage treatment. */
  typeOfUse?: SprayTypeOfUse
  eppoCode?: string
  /** Optional EPPO code of the target pest/weed/disease (IPM / SUD Art. 14). */
  targetOrganismEppo?: string
  growthStageBbch?: number
  /** Application start time (HH:MM or ISO timestamp), mandatory under Reg. (EU) 2023/564 when time-of-day conditions (e.g. B2) apply. */
  applicationStartTime?: string
  location?: SprayLocation
  retainUntil: string
}

/** What the law asks of a record from 2026 that this one, made earlier, does not hold. */
export function missingRecordContent(entry: SprayJournalEntry): string[] {
  if (entry.appliedAt < RECORD_CONTENT_FROM)
    return []
  const hasStartTime = Boolean(entry.applicationStartTime?.trim())
    || (typeof entry.appliedAt === 'string' && /T\d{2}:\d{2}/.test(entry.appliedAt))
  return [
    ...(entry.eppoCode ? [] : ['eppo_code']),
    ...(entry.typeOfUse ? [] : ['type_of_use']),
    ...(entry.location ? [] : ['location']),
    ...(entry.operatorName ? [] : ['operator_name']),
    ...(entry.beeClass === 'B2' && !hasStartTime ? ['application_start_time'] : []),
  ]
}

/** Entries whose electronic recording lagged more than 30 days after application (Reg. (EU) 2023/564 Art. 1(3)). */
export function electronicRecordingLagDays(entry: SprayJournalEntry): number | null {
  if (!entry.recordedAt)
    return null
  const appliedMs = Date.parse(entry.appliedAt)
  const recordedMs = Date.parse(entry.recordedAt)
  if (!Number.isFinite(appliedMs) || !Number.isFinite(recordedMs))
    return null
  return Number(((recordedMs - appliedMs) / 86_400_000).toFixed(1))
}

export function buildSprayJournal(
  farmName: string,
  entries: readonly SprayJournalEntry[],
  now = new Date(),
  interval?: { from: string, until: string, sourceCount: number },
  /** Sprays on record that are not in the journal yet. They are listed, never left out in silence. */
  unconfirmed: readonly UnconfirmedSpray[] = [],
) {
  const lateElectronicEntries = entries.flatMap((e) => {
    const lagDays = electronicRecordingLagDays(e)
    return lagDays !== null && lagDays > ELECTRONIC_TRANSFER_MAX_DAYS
      ? [{ entryId: e.entryId, appliedAt: e.appliedAt, recordedAt: e.recordedAt!, lagDays }]
      : []
  })

  const core = {
    standard: 'PflSchG §11 / EU 1107/2009 Art. 67 / EU 2023/564',
    retentionYears: 3,
    ...(interval ? { interval } : {}),
    farmName,
    generatedAt: now.toISOString(),
    entryCount: entries.length,
    totalTreatedHectares: Math.round(entries.reduce((acc, e) => acc + e.treatedHectares, 0) * 100) / 100,
    entries,
    incomplete: entries.flatMap((e) => {
      const missing = missingRecordContent(e)
      return missing.length > 0 ? [{ entryId: e.entryId, missing }] : []
    }),
    lateElectronicEntries,
    unconfirmedCount: unconfirmed.length,
    unconfirmed,
  }

  const csv = toSafeCsv(
    [
      'entry_id',
      'applied_at',
      'field_name',
      'crop',
      'treated_ha',
      'product_name',
      'bvl_reg_no',
      'rate_l_per_ha',
      'bee_class',
      'operator_sachkunde_id',
      'wind_ms',
      'delta_t_c',
      'waterway_buffer_m',
      'statutory_retain_until', 'map_id', 'revision', 'operator_id',
      'rate_kg_per_ha', 'operator_name', 'type_of_use', 'eppo_code', 'bbch_stage', 'location_kind', 'location', 'record_status',
      'application_start_time', 'target_organism_eppo', 'total_product_quantity', 'total_quantity_unit', 'recorded_at', 'electronic_lag_days',
    ],
    [...entries.map((e) => {
      const rate = e.rateLPerHa ?? e.rateKgPerHa
      const totalQty = typeof rate === 'number' && Number.isFinite(rate) ? Number((rate * e.treatedHectares).toFixed(3)) : ''
      const totalUnit = e.rateLPerHa !== undefined ? 'L' : e.rateKgPerHa !== undefined ? 'kg' : ''
      const lagDays = electronicRecordingLagDays(e)
      return [
        e.entryId,
        e.appliedAt,
        e.fieldName,
        e.crop,
        e.treatedHectares,
        e.productName,
        e.bvlRegistrationNo,
        e.rateLPerHa ?? '',
        e.beeClass,
        e.operatorCertificateId,
        e.windSpeedMs ?? '',
        e.deltaTC ?? '',
        e.waterwayBufferM ?? '',
        e.retainUntil, e.mapId ?? '', e.revision ?? '', e.operatorId ?? '',
        e.rateKgPerHa ?? '', e.operatorName ?? '', e.typeOfUse ?? '', e.eppoCode ?? '', e.growthStageBbch ?? '',
        e.location?.kind ?? '', e.location?.value ?? '',
        missingRecordContent(e).length > 0 ? `missing ${missingRecordContent(e).join(' ')}` : 'complete',
        e.applicationStartTime ?? '', e.targetOrganismEppo ?? '', totalQty, totalUnit, e.recordedAt ?? '', lagDays ?? '',
      ]
    }), ...unconfirmed.map(u => [
      u.lockoutId, u.appliedAt, u.fieldName, '', '', u.productName, '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 'details not confirmed',
      '', '', '', '', '', '',
    ])],
  )

  return {
    ...core,
    journalSha256: sha256Hex(canonicalJson(core)),
    csv,
  }
}
