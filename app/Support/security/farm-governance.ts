/**
 * Farm Governance Compliance Guard:
 * 1. German Land Lease (Landpachtvertrag BGB §594a) statutory 2-year notice tracker
 * 2. German Working-Hours Act (ArbZG) harvest-crew daily ceiling (10h), mandatory
 *    breaks (30/45 min), and 11-hour uninterrupted rest period validator
 */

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
  arbzgCompliant: boolean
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
    const endMs = Number.isFinite(Date.parse(l.leaseEndDateIso)) ? Date.parse(l.leaseEndDateIso) : nowMs
    const leadDays = Math.max(30, Number(l.noticeLeadDays ?? 730))
    const noticeMs = endMs - leadDays * 86_400_000
    const daysLeft = Number(((noticeMs - nowMs) / 86_400_000).toFixed(1))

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
      daysUntilNoticeDeadline: daysLeft,
      urgency,
    }
  })

  const arbzgViolations: string[] = []
  for (const s of input.harvestShifts ?? []) {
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
    arbzgCompliant: arbzgViolations.length === 0,
    arbzgViolations,
  }
}
