import { AssessmentRefusal } from '../assessment-refusal'
import { toSafeCsv } from '../interoperability'
import { verifyEasaOperatorIdChecksum } from './remote-id'

/**
 * Airframe, Battery & OFR-1 Rover Lifecycle Maintenance Logbook, Mandatory
 * Aviation Liability Insurance Gate (LuftVG §37/§43 & Reg. (EC) 785/2004),
 * Cross-Farm Equipment Conflict Detector, and Cooperative / Contractor
 * Multi-Farm Billing Summary (#7-#11).
 */

/** Statutory minimum third-party aviation liability cover in EUR (~750,000 SDR under LuftVG §37(1)(a) & Reg. (EC) 785/2004 for MTOM < 500 kg). */
export const MIN_EU_AVIATION_LIABILITY_EUR = 900_000

const EASA_FULL_OP_ID_RE = /^[A-Z]{3}[a-z0-9]{13}-[a-z0-9]{3}$/

export interface FleetAssetRecord {
  serial: string
  name: string
  platform: 'drone_class_a' | 'drone_class_b' | 'drone_class_c' | 'ofr1_rover' | 'dock'
  flightOrDriveHours: number
  hoursSinceLastInspection: number
  inspectionIntervalHours: number
  batteryCycles: number
  maxBatteryCycles: number
  batteryQuarantined?: boolean
  operatorRegistrationId?: string | null
  insuranceExpiresAt?: string | null
  /** Optional policy liability cover in EUR; when provided for UAS, checked against LuftVG §37(1)(a) 750,000 SDR floor. */
  liabilityCoverEur?: number | null
  /** Optional remote pilot competency expiry (UAS.OPEN.070 5-year validity). */
  pilotCompetencyExpiresAt?: string | null
  lastEstopTestAt?: string | null
}

export interface AssetMaintenanceVerdict {
  serial: string
  name: string
  dispatchPermitted: boolean
  status: 'airworthy' | 'inspection_due' | 'grounded'
  blockingReasons: string[]
  warnings: string[]
}

/** A logbook record the holding has not entered, so dispatch cannot be cleared on it. */
export type UnrecordedLogbookEntry = 'insurance' | 'operator_registration' | 'battery_cycles' | 'inspection' | 'estop_test'

/**
 * A registered drone or rover as the maintenance logbook sees it. Only what
 * the record holds is used: a missing insurance date, operator registration or
 * battery count stays missing (and grounds the asset) instead of being filled
 * with a value that would clear it. `unrecorded` names what is missing, so a
 * console can say why rather than show a verdict built on assumptions.
 */
export function fleetAssetFromDrone(d: Record<string, unknown>): FleetAssetRecord & { unrecorded: UnrecordedLogbookEntry[] } {
  const num = (v: unknown): number | null => v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v)
  const text = (v: unknown): string | null => typeof v === 'string' && v.trim() ? v.trim() : null
  const totalHours = Math.max(0, num(d.flight_hours) ?? 0)
  const modelStr = String(d.model ?? '').toLowerCase()
  const platform: FleetAssetRecord['platform'] = modelStr.includes('rover') || modelStr.includes('ofr1')
    ? 'ofr1_rover'
    : modelStr.includes('class a')
      ? 'drone_class_a'
      : 'drone_class_b'
  const sinceInspection = num(d.hours_since_inspection)
  const cycles = num(d.battery_cycles)
  const registration = text(d.operator_registration_id) ?? text(d.operator_reg_id)
  const insurance = text(d.insurance_expires_at)
  const estop = text(d.last_estop_test_at)
  const unrecorded: UnrecordedLogbookEntry[] = []
  if (!insurance)
    unrecorded.push('insurance')
  if (platform !== 'ofr1_rover' && !registration)
    unrecorded.push('operator_registration')
  if (cycles === null)
    unrecorded.push('battery_cycles')
  if (sinceInspection === null)
    unrecorded.push('inspection')
  if (platform === 'ofr1_rover' && !estop)
    unrecorded.push('estop_test')
  return {
    serial: text(d.serial_number) ?? text(d.callsign) ?? `DRONE-${String(d.id ?? '')}`,
    name: text(d.model) ?? text(d.callsign) ?? `Drone #${String(d.id ?? '')}`,
    platform,
    flightOrDriveHours: totalHours,
    // With no inspection recorded, every hour flown counts since the last one.
    hoursSinceLastInspection: Math.round((sinceInspection ?? totalHours) * 10) / 10,
    inspectionIntervalHours: platform === 'ofr1_rover' ? 50 : 25,
    batteryCycles: cycles === null ? Number.NaN : Math.max(0, cycles),
    maxBatteryCycles: platform === 'ofr1_rover' ? 1500 : 250,
    operatorRegistrationId: registration,
    insuranceExpiresAt: insurance,
    ...(platform === 'ofr1_rover' ? { lastEstopTestAt: estop } : {}),
    unrecorded,
  }
}

export function evaluateAssetAirworthiness(asset: FleetAssetRecord, now = new Date()): AssetMaintenanceVerdict {
  const blockingReasons: string[] = []
  const warnings: string[] = []

  if (asset.batteryQuarantined)
    blockingReasons.push('Battery pack quarantined after BMS thermal or cell-delta anomaly.')

  if (
    !Number.isFinite(asset.batteryCycles)
    || asset.batteryCycles < 0
    || !Number.isFinite(asset.maxBatteryCycles)
    || asset.maxBatteryCycles <= 0
  ) {
    blockingReasons.push('Battery cycle telemetry or rated cycle limit is invalid or missing.')
  }
  else if (asset.batteryCycles >= asset.maxBatteryCycles) {
    blockingReasons.push(`Battery cycle count (${asset.batteryCycles}) reached retirement ceiling (${asset.maxBatteryCycles}).`)
  }
  else if (asset.batteryCycles >= asset.maxBatteryCycles * 0.85) {
    warnings.push(`Battery pack at ${Math.round((asset.batteryCycles / asset.maxBatteryCycles) * 100)}% of rated cycle life.`)
  }

  if (
    !Number.isFinite(asset.hoursSinceLastInspection)
    || asset.hoursSinceLastInspection < 0
    || !Number.isFinite(asset.inspectionIntervalHours)
    || asset.inspectionIntervalHours <= 0
  ) {
    blockingReasons.push('Scheduled inspection hours or interval telemetry is invalid or missing.')
  }
  else if (asset.hoursSinceLastInspection >= asset.inspectionIntervalHours) {
    blockingReasons.push(`Scheduled inspection overdue (${asset.hoursSinceLastInspection} h >= ${asset.inspectionIntervalHours} h interval).`)
  }
  else if (asset.hoursSinceLastInspection >= asset.inspectionIntervalHours * 0.85) {
    warnings.push(`Inspection due soon (${(asset.inspectionIntervalHours - asset.hoursSinceLastInspection).toFixed(1)} h remaining).`)
  }

  if (asset.platform.startsWith('drone_')) {
    const rawOpId = String(asset.operatorRegistrationId ?? '').trim()
    if (!rawOpId) {
      blockingReasons.push('EASA Operator Registration ID is required for UAS dispatch.')
    }
    else {
      const normalizedOpId = `${rawOpId.slice(0, 3).toUpperCase()}${rawOpId.slice(3).toLowerCase()}`
      if (EASA_FULL_OP_ID_RE.test(normalizedOpId) && !verifyEasaOperatorIdChecksum(normalizedOpId)) {
        blockingReasons.push('EASA Operator Registration ID failed Luhn mod 36 checksum verification (Reg. (EU) 2019/947 Art. 14).')
      }
    }
  }

  if (asset.insuranceExpiresAt) {
    const expMs = new Date(asset.insuranceExpiresAt).getTime()
    const remainingMs = expMs - now.getTime()
    const daysLeft = Math.floor(remainingMs / 86_400_000)
    if (!Number.isFinite(expMs) || expMs <= now.getTime())
      blockingReasons.push('Mandatory third-party liability insurance has expired.')
    else if (daysLeft <= 30)
      warnings.push(`Liability insurance expires in ${daysLeft} day(s).`)
  }
  else {
    blockingReasons.push('Mandatory third-party liability insurance expiry date is missing.')
  }

  if (asset.platform.startsWith('drone_') && asset.liabilityCoverEur !== undefined && asset.liabilityCoverEur !== null) {
    if (!Number.isFinite(asset.liabilityCoverEur) || asset.liabilityCoverEur < MIN_EU_AVIATION_LIABILITY_EUR) {
      blockingReasons.push(`Third-party UAS liability cover (${asset.liabilityCoverEur} EUR) is below the LuftVG §37(1)(a) / Reg. (EC) 785/2004 statutory floor (${MIN_EU_AVIATION_LIABILITY_EUR} EUR / 750,000 SDR).`)
    }
  }

  if (asset.platform.startsWith('drone_') && asset.pilotCompetencyExpiresAt !== undefined && asset.pilotCompetencyExpiresAt !== null) {
    const compMs = new Date(asset.pilotCompetencyExpiresAt).getTime()
    const compDaysLeft = Math.floor((compMs - now.getTime()) / 86_400_000)
    if (!Number.isFinite(compMs) || compMs <= now.getTime())
      blockingReasons.push('Remote pilot competency certificate has expired (Reg. (EU) 2019/947 UAS.OPEN.070 5-year validity).')
    else if (compDaysLeft <= 60)
      warnings.push(`Remote pilot competency certificate expires in ${compDaysLeft} day(s).`)
  }

  if (asset.platform === 'ofr1_rover') {
    const estopMs = asset.lastEstopTestAt ? new Date(asset.lastEstopTestAt).getTime() : Number.NaN
    const hoursSinceTest = Number.isFinite(estopMs) ? (now.getTime() - estopMs) / 3_600_000 : Number.POSITIVE_INFINITY
    if (!Number.isFinite(hoursSinceTest) || hoursSinceTest < 0 || hoursSinceTest > 24)
      blockingReasons.push('Daily ISO 12100 hardwired E-Stop & bumper functional sign-off is required before autonomous rover drive.')
  }

  const dispatchPermitted = blockingReasons.length === 0
  const status = !dispatchPermitted ? 'grounded' : warnings.length > 0 ? 'inspection_due' : 'airworthy'

  return {
    serial: asset.serial,
    name: asset.name,
    dispatchPermitted,
    status,
    blockingReasons,
    warnings,
  }
}

export interface FleetBookingSlot {
  bookingId: string
  assetSerial: string
  farmId: number
  farmName: string
  startsAt: string
  endsAt: string
}

export interface FleetConflict {
  assetSerial: string
  firstBookingId: string
  secondBookingId: string
  farms: [string, string]
  overlapStart: string
  overlapEnd: string
}

export function detectFleetConflicts(slots: readonly FleetBookingSlot[]): FleetConflict[] {
  const byAsset = new Map<string, Array<FleetBookingSlot & { startMs: number, endMs: number }>>()
  for (const slot of slots) {
    const startMs = new Date(slot.startsAt).getTime()
    const endMs = new Date(slot.endsAt).getTime()
    // A booking left out of the check would be reported as free of conflicts.
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs)
      throw new AssessmentRefusal(`Booking ${slot.bookingId} needs a start and a later end.`)
    const list = byAsset.get(slot.assetSerial) ?? []
    list.push({ ...slot, startMs, endMs })
    byAsset.set(slot.assetSerial, list)
  }

  const conflicts: FleetConflict[] = []
  for (const [assetSerial, list] of byAsset.entries()) {
    list.sort((a, b) => a.startMs - b.startMs)
    for (let i = 0; i < list.length; i++) {
      const a = list[i]!
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j]!
        if (b.startMs >= a.endMs)
          break
        conflicts.push({
          assetSerial,
          firstBookingId: a.bookingId,
          secondBookingId: b.bookingId,
          farms: [a.farmName, b.farmName],
          overlapStart: new Date(Math.max(a.startMs, b.startMs)).toISOString(),
          overlapEnd: new Date(Math.min(a.endMs, b.endMs)).toISOString(),
        })
      }
    }
  }
  return conflicts
}

export interface ContractorBillingRow {
  farmId: number
  farmName: string
  /** `null` when the holding has no completed ticket, and so nothing to bill. */
  contractorName: string | null
  ticketsCompleted: number
  billableHectares: number
  /** The rate agreed on the tickets; `null` when there is none. */
  rateEurPerHa: number | null
  totalEur: number | null
  status: 'billable' | 'no_completed_tickets'
}

export function buildContractorBillingCsv(rows: readonly ContractorBillingRow[]): string {
  return toSafeCsv(
    ['farm_id', 'farm_name', 'contractor', 'tickets_completed', 'billable_hectares', 'rate_eur_per_ha', 'total_eur', 'status'],
    rows.map(r => [r.farmId, r.farmName, r.contractorName ?? '', r.ticketsCompleted, r.billableHectares, r.rateEurPerHa ?? '', r.totalEur ?? '', r.status]),
  )
}
