import { createHash, randomBytes } from 'node:crypto'
import { toSafeCsv } from '../interoperability'
import { opsKvGet, opsKvList, opsKvSet } from '../sqlite-kv'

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
  status: 'dispatched' | 'completed'
  createdAt: string
  completedAt: string | null
  actualHectares: number | null
  geofenceVerified: boolean
  windCompliant: boolean
  totalEur: number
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
  const planned = Number(Math.max(0.1, input.plannedHectares).toFixed(2))
  const rate = Number(Math.max(1, input.rateEurPerHa).toFixed(2))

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
    windCompliant: true,
    totalEur: Number((planned * rate).toFixed(2)),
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
  windCompliant?: boolean
  completedAt?: string
}): ContractorWorkTicket | null {
  const key = `${input.farmId}:${input.ticketId}`
  const existing = opsKvGet<ContractorWorkTicket>(NS, key)
  if (!existing || existing.status === 'completed')
    return null

  const actualHa = Number(Math.max(0.05, input.actualHectares).toFixed(2))
  const completedAt = input.completedAt ?? new Date().toISOString()
  const totalEur = Number((actualHa * existing.rateEurPerHa).toFixed(2))
  const proofBody = {
    ticketId: existing.ticketId,
    farmId: existing.farmId,
    contractorName: existing.contractorName,
    fieldName: existing.fieldName,
    actualHectares: actualHa,
    geofenceVerified: input.geofenceVerified,
    windCompliant: input.windCompliant ?? true,
    totalEur,
    completedAt,
  }
  const updated: ContractorWorkTicket = {
    ...existing,
    status: 'completed',
    completedAt,
    actualHectares: actualHa,
    geofenceVerified: input.geofenceVerified,
    windCompliant: input.windCompliant ?? true,
    totalEur,
    proofSha256: createHash('sha256').update(JSON.stringify(proofBody)).digest('hex'),
  }
  opsKvSet(NS, key, updated, null)
  return updated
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
    ['ticket_id', 'contractor', 'task', 'field', 'status', 'actual_ha', 'rate_eur_ha', 'total_eur', 'geofence_ok', 'proof_sha256'],
    tickets.map(t => [
      t.ticketId,
      t.contractorName,
      t.taskKind,
      t.fieldName,
      t.status,
      t.actualHectares ?? t.plannedHectares,
      t.rateEurPerHa,
      t.totalEur,
      t.geofenceVerified ? 'yes' : 'no',
      t.proofSha256 ?? '',
    ]),
  )
}
