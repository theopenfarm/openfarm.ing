import { isoToWallDay } from './local-time'

/**
 * The records a law makes a holding keep, for how long, and on what basis.
 *
 * One table for every place that keeps or deletes them: account erasure
 * (what a deleted account leaves behind), the operational store's erasure
 * policy, the daily retention sweep, and the sweep of detached holdings.
 *
 * `minDays` or `yearsAfterYear` is the legal minimum. `minDays` is in days, rounded up so that it covers the
 * period in calendar years whatever leap days fall inside it: a record is
 * never deleted a day early.
 */

export interface StatutoryRetention {
  /** The legal minimum, in days counted from the record's own date. */
  minDays?: number
  /** The legal minimum, in whole years counted from the end of the record's own year. */
  yearsAfterYear?: number
  /** The law, for receipts and the erasure policy. */
  basis: string
}

/** Days that cover `years` calendar years, whichever leap days they hold. */
export function daysCovering(years: number): number {
  return 365 * years + Math.ceil(years / 4)
}

/**
 * The last day the law wants a record kept, when the period runs from the end
 * of the record's year: 31 December, that many years on. The year is the one
 * on the farm's clock. Null when the record's date cannot be read.
 */
export function keptUntilYearEnd(recordedAt: string, years: number): string | null {
  const year = Number(isoToWallDay(recordedAt).slice(0, 4))
  return year > 0 ? `${year + years}-12-31` : null
}

/** When a record's legal minimum has passed, in milliseconds; NaN when its date cannot be read. */
export function legalMinimumEndsMs(retention: StatutoryRetention, recordedAt: string): number {
  if (retention.yearsAfterYear === undefined)
    return Date.parse(recordedAt) + (retention.minDays ?? 0) * 86_400_000
  const lastDay = keptUntilYearEnd(recordedAt, retention.yearsAfterYear)
  // The day after the last one, a day later still so no time zone cuts it short.
  return lastDay ? Date.parse(lastDay) + 2 * 86_400_000 : Number.NaN
}

export const STATUTORY_RETENTION = {
  /** Plant protection records: three years, counted from the start of the year after the application. */
  plantProtection: { yearsAfterYear: 3, basis: 'plant protection records (PflSchG sec. 11, Reg. (EC) 1107/2009 Art. 67)' },
  /** Fertiliser records: seven years after the end of the fertilising year. */
  fertiliser: { yearsAfterYear: 7, basis: 'fertiliser records (DüV sec. 10(4))' },
  /**
   * Drone flight logs: Implementing Reg. (EU) 2019/947 UAS.SPEC.050(1)(g)
   * requires the record and sets no period; EASA's AMC for the specific
   * category asks for at least three years.
   */
  flightLogs: { minDays: daysCovering(3), basis: 'flight logs of the drone operator (Reg. (EU) 2019/947 UAS.SPEC.050(1)(g), EASA AMC: three years)' },
  /** Veterinary treatment records: at least five years. */
  veterinaryTreatments: { minDays: daysCovering(5), basis: 'veterinary treatment records (Reg. (EU) 2019/6 Art. 108(5), THAMNV sec. 1(1): five years)' },
  /** Logs of automated decisions: at least six months (184 days covers any six). */
  automatedDecisions: { minDays: 184, basis: 'automated decision log (EU AI Act Art. 12 and 26(6): six months)' },
  /** Aviation occurrence reports: Reg. (EU) 376/2014 & Reg. (EU) 2019/947 UAS.SPEC.050 (three years). */
  aviationOccurrences: { minDays: daysCovering(3), basis: 'mandatory aviation occurrence reports (Reg. (EU) 376/2014 & Reg. (EU) 2019/947 Art. 19(2): three years)' },
  /** GDPR Art. 33(5) personal data breach register (accountability record, five years). */
  gdprBreachRegister: { minDays: daysCovering(5), basis: 'GDPR Art. 33(5) personal data breach accountability register (five years)' },
  /** GDPR Art. 7 & Art. 12 DSAR / consent proof (regular limitation BGB sec. 195: three years after year-end). */
  gdprConsentAndDsarProof: { yearsAfterYear: 3, basis: 'GDPR Art. 7 / Art. 12 accountability & BGB sec. 195 limitation proof (three years after year-end)' },
  /** Kitzrettung pre-mowing TierSchG due-diligence certificates (BGB sec. 195 / TierSchG sec. 17 proof: three years after year-end). */
  kitzrettungDueDiligence: { yearsAfterYear: 3, basis: 'TierSchG sec. 1 / sec. 17 pre-mowing wildlife due-diligence record (three years after year-end)' },
} as const satisfies Record<string, StatutoryRetention>

/**
 * On a holding with an owner, statutory records stay past their legal
 * minimum as the farmer's own history, up to this long. On a detached
 * holding nobody owns them, so they go when the minimum ends.
 */
export const LIVE_HOLDING_CEILING_DAYS = daysCovering(10)
