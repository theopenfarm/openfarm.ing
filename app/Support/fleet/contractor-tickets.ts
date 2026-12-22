import type { ContractorBillingRow } from './maintenance'
import { createHash, randomBytes } from 'node:crypto'
import { toSafeCsv } from '../interoperability'
import { opsKvGet, opsKvList, opsKvSet, opsKvTransaction } from '../sqlite-kv'

/**
 * Machinery ring (Maschinenring) and contractor work tickets.
 *
 * Issues work tickets for contractors (Lohnunternehmer), records the outcome
 * they report, computes the bill, and exports formula-safe CSV. A contractor's
 * own machine sends us no telemetry, so whether they kept to the field and
 * worked within the wind limit is their declaration, recorded with who made
 * it. The receipt hash fixes what was declared; it does not prove it.
 */

export interface ContractorWorkTicket {
  ticketId: string
  farmId: number
  contractorName: string
  /** The address the contractor signs in with, which lets them report this ticket's outcome themselves. */
  contractorEmail?: string | null
  taskKind: 'drone_scouting' | 'spot_spraying' | 'fertilizing' | 'harvesting' | 'slurry_spreading'
  fieldName: string
  plannedHectares: number
  rateEurPerHa: number
  status: 'dispatched' | 'completed' | 'review' | 'rejected' | 'cancelled'
  createdAt: string
  completedAt: string | null
  actualHectares: number | null
  /** The contractor's declaration that the work stayed inside the field. */
  geofenceDeclared: boolean
  /** The contractor's declaration that the work stayed within the wind limit. */
  windDeclared: boolean
  /** Who recorded the outcome and its declarations. */
  declaredBy: string | null
  quotedEur: number
  totalEur: number | null
  /** SHA-256 of the recorded outcome, so it cannot be changed unnoticed later. */
  receiptSha256: string | null
  /** Who settled an outcome that was outside the ticket's terms, and when. */
  reviewedBy?: string | null
  reviewedAt?: string | null
}

/**
 * Whether the area worked is within 10 % of the area planned. Compared in
 * whole hundredths of a hectare, so exactly 10 % counts as within, which
 * floating-point arithmetic would get wrong (26.4 vs 24 * 1.1).
 */
export function withinAreaTolerance(plannedHectares: number, actualHectares: number): boolean {
  const planned = Math.round(plannedHectares * 100)
  const actual = Math.round(actualHectares * 100)
  return Math.abs(actual - planned) * 10 <= planned
}

/**
 * More than twice the planned area is a slipped decimal point, not a big day:
 * 1250 for 12.5 ha would bill a hundred times the job.
 */
export function implausibleArea(plannedHectares: number, actualHectares: number): boolean {
  return Math.round(actualHectares * 100) > Math.round(plannedHectares * 100) * 2
}

export class ImplausibleArea extends RangeError {
  constructor(plannedHectares: number, actualHectares: number) {
    super(`${actualHectares} ha is more than twice the ${plannedHectares} ha planned. Check the decimal point, or issue a new ticket for the larger area.`)
  }
}

function receiptFor(body: Record<string, unknown>): string {
  return createHash('sha256').update(JSON.stringify(body)).digest('hex')
}

function billFor(hectares: number, rateEurPerHa: number): number {
  return Math.round(Math.round(hectares * 100) * Math.round(rateEurPerHa * 100) / 100) / 100
}

/** Tickets written before declarations were named as such. */
interface LegacyTicketFields {
  geofenceVerified?: boolean
  windCompliant?: boolean
  proofSha256?: string | null
}

function normaliseTicket(stored: ContractorWorkTicket & LegacyTicketFields): ContractorWorkTicket {
  const { geofenceVerified, windCompliant, proofSha256, ...rest } = stored
  return {
    ...rest,
    geofenceDeclared: rest.geofenceDeclared ?? geofenceVerified ?? false,
    windDeclared: rest.windDeclared ?? windCompliant ?? false,
    declaredBy: rest.declaredBy ?? null,
    receiptSha256: rest.receiptSha256 ?? proofSha256 ?? null,
  }
}

const NS = 'maschinenring_tickets'

export function createContractorTicket(input: {
  farmId: number
  contractorName: string
  contractorEmail?: string | null
  taskKind: ContractorWorkTicket['taskKind']
  fieldName: string
  plannedHectares: number
  rateEurPerHa: number
}): ContractorWorkTicket {
  const now = new Date().toISOString()
  const ticketId = `MR-${Date.now().toString(36).toUpperCase()}-${randomBytes(2).toString('hex').toUpperCase()}`
  const planned = input.plannedHectares
  const rate = input.rateEurPerHa
  if (!input.fieldName?.trim() || !input.contractorName?.trim() || !['drone_scouting', 'spot_spraying', 'fertilizing', 'harvesting', 'slurry_spreading'].includes(input.taskKind)
    || ![planned, rate].every(n => Number.isFinite(n) && n > 0) || Number(rate.toFixed(2)) !== rate || !Number.isSafeInteger(Math.round(planned * rate * 100)))
    throw new RangeError('Supply a contractor, task, field, positive hectares and a positive rate in euros to cent precision.')

  const contractorEmail = input.contractorEmail?.trim().toLowerCase() || null
  if (contractorEmail && (contractorEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contractorEmail)))
    throw new RangeError('The contractor\'s email address is not valid. Leave it out if they do not report the work themselves.')

  const ticket: ContractorWorkTicket = {
    ticketId,
    farmId: input.farmId,
    contractorName: input.contractorName.trim().slice(0, 120),
    contractorEmail,
    taskKind: input.taskKind,
    fieldName: input.fieldName.trim().slice(0, 120),
    plannedHectares: planned,
    rateEurPerHa: rate,
    status: 'dispatched',
    createdAt: now,
    completedAt: null,
    actualHectares: null,
    geofenceDeclared: false,
    windDeclared: false,
    declaredBy: null,
    totalEur: null,
    quotedEur: billFor(planned, rate),
    receiptSha256: null,
  }
  opsKvSet(NS, `${input.farmId}:${ticketId}`, ticket, null)
  return ticket
}

/** Whether a ticket was issued to this address. */
export function isTicketFor(ticket: Pick<ContractorWorkTicket, 'contractorEmail'>, email: string | null | undefined): boolean {
  return Boolean(ticket.contractorEmail) && ticket.contractorEmail === email?.trim().toLowerCase()
}

/**
 * Record what the contractor reports. Answers null when there is no such
 * ticket waiting for an outcome, and throws `ImplausibleArea` for an area
 * that cannot be meant.
 */
export function completeContractorTicket(input: {
  farmId: number
  ticketId: string
  actualHectares: number
  geofenceDeclared: boolean
  windDeclared: boolean
  /** Who records the outcome: an account's email, or an API key. */
  declaredBy: string
  /** Only a ticket issued to this address: the contractor reports their own work. */
  onlyFor?: string
  completedAt?: string
}): ContractorWorkTicket | null {
  return opsKvTransaction(() => {
    const key = `${input.farmId}:${input.ticketId}`
    const stored = opsKvGet<ContractorWorkTicket & LegacyTicketFields>(NS, key)
    if (!stored || stored.status !== 'dispatched')
      return null
    const existing = normaliseTicket(stored)
    if (input.onlyFor !== undefined && !isTicketFor(existing, input.onlyFor))
      return null

    const actualHa = input.actualHectares
    const declaredBy = String(input.declaredBy ?? '').trim().slice(0, 160)
    if (!Number.isFinite(actualHa) || actualHa < 0 || typeof input.windDeclared !== 'boolean' || typeof input.geofenceDeclared !== 'boolean' || !declaredBy)
      return null
    if (implausibleArea(existing.plannedHectares, actualHa))
      throw new ImplausibleArea(existing.plannedHectares, actualHa)
    const withinTerms = input.windDeclared && input.geofenceDeclared && withinAreaTolerance(existing.plannedHectares, actualHa)
    const status = actualHa === 0 ? 'cancelled' : withinTerms ? 'completed' : 'review'
    const completedAt = input.completedAt ?? new Date().toISOString()
    const totalEur = status === 'completed' ? billFor(actualHa, existing.rateEurPerHa) : null
    const receiptBody = {
      ticketId: existing.ticketId,
      farmId: existing.farmId,
      contractorName: existing.contractorName,
      fieldName: existing.fieldName,
      actualHectares: actualHa,
      evidence: 'self_declared',
      geofenceDeclared: input.geofenceDeclared,
      windDeclared: input.windDeclared,
      declaredBy,
      totalEur,
      completedAt,
    }
    const updated: ContractorWorkTicket = {
      ...existing,
      status,
      completedAt,
      actualHectares: actualHa,
      geofenceDeclared: input.geofenceDeclared,
      windDeclared: input.windDeclared,
      declaredBy,
      totalEur,
      receiptSha256: actualHa > 0 ? receiptFor(receiptBody) : null,
    }
    opsKvSet(NS, key, updated, null)
    return updated
  })
}

/**
 * Settle an outcome that was outside the ticket's terms. The holding checks it
 * and either accepts it, billing the area recorded, or rejects it, so nothing
 * is billed. Either way the ticket leaves review, and the receipt covers the
 * decision and who made it. Only a ticket in review can be settled, and an
 * area that cannot be meant (`ImplausibleArea`) can only be rejected.
 */
export function resolveContractorTicketReview(input: {
  farmId: number
  ticketId: string
  decision: 'accept' | 'reject'
  /** Who settled it: an account's email, or an API key. */
  reviewedBy: string
  reviewedAt?: string
}): ContractorWorkTicket | null {
  if (input.decision !== 'accept' && input.decision !== 'reject')
    return null
  const reviewedBy = String(input.reviewedBy ?? '').trim().slice(0, 160)
  if (!reviewedBy)
    return null
  return opsKvTransaction(() => {
    const key = `${input.farmId}:${input.ticketId}`
    const stored = opsKvGet<ContractorWorkTicket & LegacyTicketFields>(NS, key)
    if (!stored || stored.status !== 'review')
      return null
    const existing = normaliseTicket(stored)
    const actualHa = existing.actualHectares ?? 0
    if (input.decision === 'accept' && implausibleArea(existing.plannedHectares, actualHa))
      throw new ImplausibleArea(existing.plannedHectares, actualHa)
    const status = input.decision === 'accept' ? 'completed' : 'rejected'
    const totalEur = status === 'completed' ? billFor(actualHa, existing.rateEurPerHa) : null
    const reviewedAt = input.reviewedAt ?? new Date().toISOString()
    const updated: ContractorWorkTicket = {
      ...existing,
      status,
      totalEur,
      reviewedBy,
      reviewedAt,
      receiptSha256: receiptFor({
        ticketId: existing.ticketId,
        farmId: existing.farmId,
        outcomeReceiptSha256: existing.receiptSha256,
        decision: input.decision,
        totalEur,
        reviewedBy,
        reviewedAt,
      }),
    }
    opsKvSet(NS, key, updated, null)
    return updated
  })
}

export function listContractorTickets(farmId: number): ContractorWorkTicket[] {
  const prefix = `${farmId}:`
  return opsKvList<ContractorWorkTicket>(NS, Date.now(), false, prefix)
    .map(item => normaliseTicket(item.value as ContractorWorkTicket & LegacyTicketFields))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

/**
 * What a holding owes for completed work tickets: one row for each contractor
 * and agreed rate, the sum of the ticket bills to the cent. Work in review,
 * rejected or not yet done is not billed. A holding without a completed ticket
 * gets one row that says so, with no rate and no amount.
 */
export function contractorBilling(farm: { id: number, name: string }): ContractorBillingRow[] {
  const groups = new Map<string, { contractorName: string, rateEurPerHa: number, tickets: number, hectaresHundredths: number, cents: number }>()
  for (const ticket of listContractorTickets(farm.id)) {
    if (ticket.status !== 'completed' || ticket.actualHectares === null)
      continue
    const { contractorName, rateEurPerHa, actualHectares } = ticket
    const key = JSON.stringify([contractorName, rateEurPerHa])
    const group = groups.get(key) ?? { contractorName, rateEurPerHa, tickets: 0, hectaresHundredths: 0, cents: 0 }
    group.tickets += 1
    group.hectaresHundredths += Math.round(actualHectares * 100)
    group.cents += Math.round((ticket.totalEur ?? billFor(actualHectares, rateEurPerHa)) * 100)
    groups.set(key, group)
  }
  const holding = { farmId: farm.id, farmName: farm.name }
  if (groups.size === 0)
    return [{ ...holding, contractorName: null, ticketsCompleted: 0, billableHectares: 0, rateEurPerHa: null, totalEur: null, status: 'no_completed_tickets' }]
  return [...groups.values()]
    .sort((a, b) => a.contractorName.localeCompare(b.contractorName) || a.rateEurPerHa - b.rateEurPerHa)
    .map(group => ({
      ...holding,
      contractorName: group.contractorName,
      ticketsCompleted: group.tickets,
      billableHectares: group.hectaresHundredths / 100,
      rateEurPerHa: group.rateEurPerHa,
      totalEur: group.cents / 100,
      status: 'billable',
    }))
}

export function contractorTicketsToCsv(tickets: ContractorWorkTicket[]): string {
  return toSafeCsv(
    ['ticket_id', 'contractor', 'task', 'field', 'status', 'planned_ha', 'quoted_eur', 'actual_ha', 'rate_eur_ha', 'total_eur', 'geofence_declared', 'wind_declared', 'declared_by', 'reviewed_by', 'receipt_sha256'],
    tickets.map(t => [
      t.ticketId,
      t.contractorName,
      t.taskKind,
      t.fieldName,
      t.status,
      t.plannedHectares,
      t.quotedEur ?? t.plannedHectares * t.rateEurPerHa,
      t.actualHectares ?? '',
      t.rateEurPerHa,
      t.status === 'completed' ? t.totalEur : '',
      t.actualHectares == null ? '' : t.geofenceDeclared ? 'yes' : 'no',
      t.actualHectares == null ? '' : t.windDeclared ? 'yes' : 'no',
      t.declaredBy ?? '',
      t.reviewedBy ?? '',
      t.receiptSha256 ?? '',
    ]),
  )
}
