/**
 * The records a law makes a holding keep, for how long, and on what basis.
 *
 * One table for every place that keeps or deletes them: account erasure
 * (what a deleted account leaves behind), the operational store's erasure
 * policy, the daily retention sweep, and the sweep of detached holdings.
 *
 * `minDays` is the legal minimum in days, rounded up so that it covers the
 * period in calendar years whatever leap days fall inside it: a record is
 * never deleted a day early.
 */

export interface StatutoryRetention {
  /** The legal minimum, in days counted from the record's own date. */
  minDays: number
  /** The law, for receipts and the erasure policy. */
  basis: string
}

/** Days that cover `years` calendar years, whichever leap days they hold. */
export function daysCovering(years: number): number {
  return 365 * years + Math.ceil(years / 4)
}

export const STATUTORY_RETENTION = {
  /** Plant protection records: three years from the application. */
  plantProtection: { minDays: daysCovering(3), basis: 'plant protection records (PflSchG sec. 11, Reg. (EC) 1107/2009 Art. 67)' },
  /**
   * Fertiliser records: seven years after the end of the fertilising year.
   * Counted from the year's end, not the record's date, so its day is worked
   * out by `applicationRetainUntil` in account-erasure/plan.ts.
   */
  fertiliser: { minDays: daysCovering(7), basis: 'fertiliser records (DüV sec. 10(4))' },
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
} as const satisfies Record<string, StatutoryRetention>

/**
 * On a holding with an owner, statutory records stay past their legal
 * minimum as the farmer's own history, up to this long. On a detached
 * holding nobody owns them, so they go when the minimum ends.
 */
export const LIVE_HOLDING_CEILING_DAYS = daysCovering(10)
