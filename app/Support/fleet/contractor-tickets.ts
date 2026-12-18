import { createHash, randomBytes } from 'node:crypto'
import { toSafeCsv } from '../interoperability'
import { opsKvGet, opsKvList, opsKvSet, opsKvTransaction } from '../sqlite-kv'

/**
 * Machinery Ring (Maschinenring) / Contractor Geotagged Proof-of-Work Engine.
 *
 * Issues scoped work tickets for custom contractors (Lohnunternehmer), validates
 * geotagged start/end proof-of-work completion, computes exact EUR billing, and
 * emits SHA-256 sealed receipts + formula-safe CSV exports.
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
  geofenceVerified: boolean
  windCompliant: boolean
  quotedEur: number
  totalEur: number | null
  proofSha256: string | null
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
    geofenceVerified: false,
    windCompliant: false,
    totalEur: null,
    quotedEur: Number((planned * rate).toFixed(2)),
    proofSha256: null,
  }
  opsKvSet(NS, `${input.farmId}:${ticketId}`, ticket, null)
  return ticket
}

export function completeContractorTicket(input: {
  farmId: number
  ticketId: string
  actualHectares: number
  geofenceVerified: boolean
  windCompliant: boolean
  completedAt?: string
}): ContractorWorkTicket | null {
  return opsKvTransaction(() => {
    const key = `${input.farmId}:${input.ticketId}`
    const existing = opsKvGet<ContractorWorkTicket>(NS, key)
    if (!existing || existing.status !== 'dispatched')
      return null

    const actualHa = input.actualHectares
    if (!Number.isFinite(actualHa) || actualHa < 0 || typeof input.windCompliant !== 'boolean' || typeof input.geofenceVerified !== 'boolean')
      return null
    const verified = input.windCompliant && input.geofenceVerified && Math.abs(actualHa - existing.plannedHectares) <= existing.plannedHectares * 0.1
    const status = actualHa === 0 ? 'cancelled' : verified ? 'completed' : 'review'
    const completedAt = input.completedAt ?? new Date().toISOString()
    const totalEur = status === 'completed' ? Number((actualHa * existing.rateEurPerHa).toFixed(2)) : null
    const proofBody = {
      ticketId: existing.ticketId,
      farmId: existing.farmId,
      contractorName: existing.contractorName,
      fieldName: existing.fieldName,
      actualHectares: actualHa,
      geofenceVerified: input.geofenceVerified,
      windCompliant: input.windCompliant,
      totalEur,
      completedAt,
    }
    const updated: ContractorWorkTicket = {
      ...existing,
      status,
      completedAt,
      actualHectares: actualHa,
      geofenceVerified: input.geofenceVerified,
      windCompliant: input.windCompliant,
      totalEur,
      proofSha256: verified && actualHa > 0 ? createHash('sha256').update(JSON.stringify(proofBody)).digest('hex') : null,
    }
    opsKvSet(NS, key, updated, null)
    return updated
  })
}

export function listContractorTickets(farmId: number): ContractorWorkTicket[] {
  const prefix = `${farmId}:`
  return opsKvList<ContractorWorkTicket>(NS)
    .filter(item => item.key.startsWith(prefix))
    .map(item => item.value)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export function contractorTicketsToCsv(tickets: ContractorWorkTicket[]): string {
  return toSafeCsv(
    ['ticket_id', 'contractor', 'task', 'field', 'status', 'planned_ha', 'quoted_eur', 'actual_ha', 'rate_eur_ha', 'total_eur', 'geofence_ok', 'wind_ok', 'proof_sha256'],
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
      t.actualHectares == null ? '' : t.geofenceVerified ? 'yes' : 'no',
      t.actualHectares == null ? '' : t.windCompliant ? 'yes' : 'no',
      t.proofSha256 ?? '',
    ]),
  )
}
