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
  taskKind: 'drone_scouting' | 'spot_spraying' | 'fertilizing' | 'harvesting' | 'slurry_spreading'
  fieldName: string
  plannedHectares: number
  rateEurPerHa: number
  status: 'dispatched' | 'completed' | 'review' | 'cancelled'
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

  const ticket: ContractorWorkTicket = {
    ticketId,
    farmId: input.farmId,
    contractorName: input.contractorName.trim().slice(0, 120),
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
    quotedEur: Number((planned * rate).toFixed(2)),
    receiptSha256: null,
  }
  opsKvSet(NS, `${input.farmId}:${ticketId}`, ticket, null)
  return ticket
}

export function completeContractorTicket(input: {
  farmId: number
  ticketId: string
  actualHectares: number
  geofenceDeclared: boolean
  windDeclared: boolean
  /** Who records the outcome: an account's email, or an API key. */
  declaredBy: string
  completedAt?: string
}): ContractorWorkTicket | null {
  return opsKvTransaction(() => {
    const key = `${input.farmId}:${input.ticketId}`
    const stored = opsKvGet<ContractorWorkTicket & LegacyTicketFields>(NS, key)
    if (!stored || stored.status !== 'dispatched')
      return null
    const existing = normaliseTicket(stored)

    const actualHa = input.actualHectares
    const declaredBy = String(input.declaredBy ?? '').trim().slice(0, 160)
    if (!Number.isFinite(actualHa) || actualHa < 0 || typeof input.windDeclared !== 'boolean' || typeof input.geofenceDeclared !== 'boolean' || !declaredBy)
      return null
    const withinTerms = input.windDeclared && input.geofenceDeclared && Math.abs(actualHa - existing.plannedHectares) <= existing.plannedHectares * 0.1
    const status = actualHa === 0 ? 'cancelled' : withinTerms ? 'completed' : 'review'
    const completedAt = input.completedAt ?? new Date().toISOString()
    const totalEur = status === 'completed' ? Number((actualHa * existing.rateEurPerHa).toFixed(2)) : null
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
      receiptSha256: actualHa > 0 ? createHash('sha256').update(JSON.stringify(receiptBody)).digest('hex') : null,
    }
    opsKvSet(NS, key, updated, null)
    return updated
  })
}

export function listContractorTickets(farmId: number): ContractorWorkTicket[] {
  const prefix = `${farmId}:`
  return opsKvList<ContractorWorkTicket>(NS)
    .filter(item => item.key.startsWith(prefix))
    .map(item => normaliseTicket(item.value as ContractorWorkTicket & LegacyTicketFields))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export function contractorTicketsToCsv(tickets: ContractorWorkTicket[]): string {
  return toSafeCsv(
    ['ticket_id', 'contractor', 'task', 'field', 'status', 'planned_ha', 'quoted_eur', 'actual_ha', 'rate_eur_ha', 'total_eur', 'geofence_declared', 'wind_declared', 'declared_by', 'receipt_sha256'],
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
      t.receiptSha256 ?? '',
    ]),
  )
}
