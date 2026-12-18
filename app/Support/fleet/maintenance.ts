import { toSafeCsv } from '../interoperability'

/**
 * Airframe, Battery & OFR-1 Rover Lifecycle Maintenance Logbook, Mandatory
 * Aviation Liability Insurance Gate, Cross-Farm Equipment Conflict Detector,
 * and Cooperative / Contractor Multi-Farm Billing Summary (#7-#11).
 */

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

  if (asset.platform.startsWith('drone_') && !String(asset.operatorRegistrationId ?? '').trim())
    blockingReasons.push('EASA Operator Registration ID is required for UAS dispatch.')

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
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs)
      continue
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
  flightsCompleted: number
  billableHectares: number
  rateEurPerHa: number
  totalEur: number
}

export function buildContractorBillingCsv(rows: readonly ContractorBillingRow[]): string {
  return toSafeCsv(
    ['farm_id', 'farm_name', 'flights_completed', 'billable_hectares', 'rate_eur_per_ha', 'total_eur'],
    rows.map(r => [r.farmId, r.farmName, r.flightsCompleted, r.billableHectares, r.rateEurPerHa, r.totalEur]),
  )
}
