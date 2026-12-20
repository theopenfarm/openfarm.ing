import DemoRequest from '../Models/DemoRequest'
import { isoDay, queryFallback } from './query-fallback'

const safely = queryFallback('account')

/**
 * What a signed-in farmer has with us.
 *
 * Today that is the field visits they have asked for, matched on the address
 * they signed in with. Accounts and demo requests are separate records on
 * purpose: a farmer books a visit long before anyone signs up, and the visit
 * should still be theirs when they do. The email is the join.
 */
export interface Visit {
  farmName: string
  summary: string
  status: string
  requestedOn: string
}

export async function visitsFor(email: string, options?: { verified?: boolean }): Promise<Visit[]> {
  const normalized = email.trim().toLowerCase()
  if (!normalized || options?.verified !== true)
    return []

  const rows = await safely(() => DemoRequest.where('email', normalized).orderByDesc('created_at').limit(100).get(), [])

  return rows.map(row => ({
    // A visit booked without a farm name is still a visit; the address it
    // was booked with is the next best label for it.
    farmName: String(row.farm_name || normalized),
    summary: [row.segment, row.hectares ? `${row.hectares} ha` : ''].filter(Boolean).join(' · '),
    status: String(row.status || 'new'),
    // Rendered as a UTC calendar day, the neutral form every locale here reads.
    requestedOn: isoDay(row.created_at),
  }))
}
