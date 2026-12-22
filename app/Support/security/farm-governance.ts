/**
 * Farm Governance Compliance Guard:
 * 1. German Land Lease (Landpachtvertrag BGB §594a) statutory 2-year notice tracker
 * 2. German Working-Hours Act (ArbZG) harvest-crew daily ceiling (10h), mandatory
 *    breaks (30/45 min), and 11-hour uninterrupted rest period validator
 */

import { AssessmentRefusal } from '../assessment-refusal'

export interface LandLeaseItem {
  leaseId: string
  parcelName: string
  hectares: number
  annualRentEurHa: number
  leaseEndDateIso: string
  noticeLeadDays?: number // German BGB §594a default for open-ended/renewal = 730 days (2 years)
}

export interface HarvestShiftRecord {
  workerName: string
  shiftHours: number
  breakMinutes: number
  hoursRestSinceLastShift: number
}

export interface FarmGovernanceReport {
  leases: Array<{
    leaseId: string
    parcelName: string
    annualRentTotalEur: number
    noticeDeadlineIso: string
    daysUntilNoticeDeadline: number
    urgency: 'green' | 'due_90d' | 'due_30d' | 'missed_auto_renewed'
  }>
  /** Null when no shift was given: nothing was checked. */
  arbzgCompliant: boolean | null
  arbzgViolations: string[]
}

export function evaluateFarmGovernance(
  input: {
    leases?: LandLeaseItem[]
    harvestShifts?: HarvestShiftRecord[]
  },
  nowMs = Date.now(),
): FarmGovernanceReport {
  const leases = (input.leases ?? []).map((l) => {
    const endMs = Date.parse(l.leaseEndDateIso)
    if (!Number.isFinite(endMs))
      throw new AssessmentRefusal(`The end date of lease ${l.leaseId} cannot be read.`)
    const leadDays = Math.max(30, Number(l.noticeLeadDays ?? 730))
    const noticeMs = endMs - leadDays * 86_400_000
    const daysLeft = (noticeMs - nowMs) / 86_400_000

    let urgency: FarmGovernanceReport['leases'][number]['urgency'] = 'green'
    if (daysLeft < 0)
      urgency = 'missed_auto_renewed'
    else if (daysLeft <= 30)
      urgency = 'due_30d'
    else if (daysLeft <= 90)
      urgency = 'due_90d'

    return {
      leaseId: l.leaseId,
      parcelName: l.parcelName,
      annualRentTotalEur: Number((l.hectares * l.annualRentEurHa).toFixed(2)),
      noticeDeadlineIso: new Date(noticeMs).toISOString().slice(0, 10),
      daysUntilNoticeDeadline: Math.floor(daysLeft * 10) / 10,
      urgency,
    }
  })

  const arbzgViolations: string[] = []
  const shifts = input.harvestShifts ?? []
  for (const s of shifts) {
    if (![s.shiftHours, s.breakMinutes, s.hoursRestSinceLastShift].every(Number.isFinite))
      arbzgViolations.push(`${s.workerName}: the shift, break or rest time cannot be read, so the shift was not assessed.`)
    if (s.shiftHours > 10)
      arbzgViolations.push(`ArbZG §3: ${s.workerName} worked ${s.shiftHours}h (> 10.0h statutory daily maximum).`)
    if (s.shiftHours > 9 && s.breakMinutes < 45)
      arbzgViolations.push(`ArbZG §4: ${s.workerName} had ${s.breakMinutes} min break on >9h shift (45 min required).`)
    else if (s.shiftHours > 6 && s.breakMinutes < 30)
      arbzgViolations.push(`ArbZG §4: ${s.workerName} had ${s.breakMinutes} min break on >6h shift (30 min required).`)
    if (s.hoursRestSinceLastShift < 11)
      arbzgViolations.push(`ArbZG §5: ${s.workerName} had only ${s.hoursRestSinceLastShift}h rest (< 11h statutory minimum).`)
  }

  return {
    leases,
    arbzgCompliant: shifts.length === 0 ? null : arbzgViolations.length === 0,
    arbzgViolations,
  }
}
