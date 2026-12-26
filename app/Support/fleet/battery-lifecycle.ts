/**
 * LiPo Battery Lifecycle State-of-Health (SoH) Predictor &
 * ADR Special Provision 188 / UN3480 and UN3481 Road-Transport Compliance Manifest.
 */

import { roundDown, roundUp } from '../limits'

/** How a pack travels. On its own it is UN3480; packed with a drone or built into one it is UN3481. */
export const BATTERY_CARRIAGE = ['alone', 'with_equipment', 'in_equipment'] as const
type BatteryCarriage = typeof BATTERY_CARRIAGE[number]

const ADR_ENTRY: Record<BatteryCarriage, { unNumber: 'UN3480' | 'UN3481', shippingName: string }> = {
  alone: { unNumber: 'UN3480', shippingName: 'LITHIUM ION BATTERIES' },
  with_equipment: { unNumber: 'UN3481', shippingName: 'LITHIUM ION BATTERIES PACKED WITH EQUIPMENT' },
  in_equipment: { unNumber: 'UN3481', shippingName: 'LITHIUM ION BATTERIES CONTAINED IN EQUIPMENT' },
}

export interface BatteryPackInput {
  packSerial: string
  nominalWh: number
  nominalCapacityAh: number
  measuredCapacityAh: number
  cycleCount: number
  maxRatedCycles: number
  cellInternalResistanceMOhm: number
  baselineResistanceMOhm: number
  highTempStorageHours: number
  /** Somebody looked at the pack: true or false. Anything else counts as not inspected. */
  swollenOrDamaged: boolean
  /** Decides the UN number and the shipping name on the transport document. */
  carriage: BatteryCarriage
}

export interface BatterySoHAssessment {
  packSerial: string
  sohPercent: number
  resistanceRatio: number
  predictedRemainingCycles: number
  status: 'healthy' | 'monitor' | 'retire_quarantine'
  roadTransportAllowed: boolean
  reasons: string[]
}

export interface AdrUn3481TransportManifest {
  /** One entry for each way the listed packs travel. */
  unNumbers: ('UN3480' | 'UN3481')[]
  shippingNames: string[]
  vehicleLabel: string
  totalPacks: number
  approvedPacks: number
  blockedDamagedPacks: string[]
  totalEnergyWh: number
  exceedsSp188CellLimit: boolean
  fireproofContainmentCasesRequired: number
  roadTransportApproved: boolean
  checklist: string[]
  generatedAt: string
}

/**
 * A pack is cleared for the road only on its own measurements: one that is
 * missing or unreadable quarantines it, and none has a typical value here.
 */
export function evaluateBatteryPackSoH(input: BatteryPackInput): BatterySoHAssessment {
  const readable = [input.nominalWh, input.nominalCapacityAh, input.maxRatedCycles, input.baselineResistanceMOhm].every(v => Number.isFinite(v) && v > 0)
    && [input.measuredCapacityAh, input.cellInternalResistanceMOhm, input.cycleCount, input.highTempStorageHours].every(v => Number.isFinite(v) && v >= 0)
  if (!readable) {
    return {
      packSerial: String(input.packSerial ?? 'UNKNOWN').trim(),
      sohPercent: 0,
      resistanceRatio: 9.99,
      predictedRemainingCycles: 0,
      status: 'retire_quarantine',
      roadTransportAllowed: false,
      reasons: ['Missing or unreadable battery measurements; defaulting to quarantine and road-transport ban (fail-closed).'],
    }
  }

  const capacityPct = Math.min(100, (input.measuredCapacityAh / input.nominalCapacityAh) * 100)
  const rawResistanceRatio = input.cellInternalResistanceMOhm / input.baselineResistanceMOhm
  const cyclePenalty = (input.cycleCount / input.maxRatedCycles) * 18
  const heatPenalty = Math.min(15, input.highTempStorageHours * 0.04)
  const irPenalty = Math.max(0, (rawResistanceRatio - 1.2) * 15)
  const rawSoh = Math.max(0, Math.min(capacityPct, 100 - cyclePenalty - heatPenalty - irPenalty))

  // Rounded for display, and never up to a limit the pack is under.
  const sohPercent = roundDown(rawSoh, 1)
  const resistanceRatio = roundUp(rawResistanceRatio, 2)
  const remainingByCycles = Math.max(0, input.maxRatedCycles - input.cycleCount)
  const predictedRemainingCycles = input.swollenOrDamaged !== false || rawSoh < 75
    ? 0
    : Math.floor(remainingByCycles * (rawSoh / 100))

  const reasons: string[] = []
  let status: BatterySoHAssessment['status'] = 'healthy'
  let roadTransportAllowed = true

  if (input.swollenOrDamaged) {
    status = 'retire_quarantine'
    roadTransportAllowed = false
    reasons.push('Pack flagged swollen or physically damaged: immediate fireproof quarantine and road-transport ban (ADR SV 376).')
  }
  else if (input.swollenOrDamaged !== false) {
    status = 'retire_quarantine'
    roadTransportAllowed = false
    reasons.push('Nobody has checked the pack for swelling or damage: inspect it before it goes on the road.')
  }
  if (rawSoh < 75) {
    status = 'retire_quarantine'
    reasons.push(`State-of-Health ${sohPercent}% is below 75% agricultural aviation safety floor.`)
  }
  if (rawResistanceRatio >= 2.2) {
    status = 'retire_quarantine'
    roadTransportAllowed = false
    reasons.push(`Cell internal resistance (${input.cellInternalResistanceMOhm} mOhm, ${resistanceRatio}x baseline) signals thermal-sag hazard; road transport prohibited (ADR SV 376).`)
  }
  else if (rawSoh < 84 || rawResistanceRatio >= 1.6 || predictedRemainingCycles < 40) {
    if (status === 'healthy')
      status = 'monitor'
    reasons.push(`Aging pack (SoH ${sohPercent}%, ${predictedRemainingCycles} cycles remaining): schedule replacement order.`)
  }

  if (reasons.length === 0)
    reasons.push(`Pack healthy (SoH ${sohPercent}%, ${predictedRemainingCycles} safe cycles remaining).`)

  return {
    packSerial: input.packSerial.trim(),
    sohPercent,
    resistanceRatio,
    predictedRemainingCycles,
    status,
    roadTransportAllowed,
    reasons,
  }
}

export function buildAdrUn3481Manifest(
  vehicleLabel: string,
  packs: BatteryPackInput[],
  nowIso = new Date().toISOString(),
): AdrUn3481TransportManifest {
  const assessments = packs.map(evaluateBatteryPackSoH)
  const blockedDamagedPacks = assessments.filter(a => !a.roadTransportAllowed).map(a => a.packSerial)
  const totalEnergyWh = Number(
    packs.reduce((sum, p) => sum + (Number.isFinite(p.nominalWh) && p.nominalWh > 0 ? p.nominalWh : 0), 0).toFixed(1),
  )
  const exceedsSp188CellLimit = packs.some(p => !Number.isFinite(p.nominalWh) || p.nominalWh > 100)
  const entries = BATTERY_CARRIAGE.filter(carriage => packs.some(p => p.carriage === carriage)).map(carriage => ADR_ENTRY[carriage])
  const unNumbers = [...new Set(entries.map(entry => entry.unNumber))]
  const unText = unNumbers.join(' and ')
  const fireproofContainmentCasesRequired = Math.max(1, Math.ceil(packs.length / 2))

  const checklist = [
    'Verify all packs are discharged to <= 30% state-of-charge (SoC) before road transit.',
    `Pack batteries in ${fireproofContainmentCasesRequired} fireproof LiPo containment case(s) with terminal short-circuit protection.`,
    packs.length === 0
      ? 'No packs were listed, so nothing is approved for the road.'
      : exceedsSp188CellLimit
      ? `Packs exceed 100 Wh (ADR SP 188 limit): carry Class 9 lithium-battery placard, ${unText} transport document, and 2 kg ABC fire extinguisher.`
      : `All packs <= 100 Wh: ADR Special Provision 188 exemption applies with a battery mark that shows ${unText}. A package of batteries alone may weigh 30 kg at most.`,
  ]
  if (blockedDamagedPacks.length > 0)
    checklist.unshift(`BLOCKED: Remove damaged/swollen packs (${blockedDamagedPacks.join(', ')}) before vehicle departure.`)

  return {
    unNumbers,
    shippingNames: entries.map(entry => entry.shippingName),
    vehicleLabel: vehicleLabel.trim().slice(0, 80) || 'Service Van',
    totalPacks: packs.length,
    approvedPacks: packs.length - blockedDamagedPacks.length,
    blockedDamagedPacks,
    totalEnergyWh,
    exceedsSp188CellLimit,
    fireproofContainmentCasesRequired,
    roadTransportApproved: packs.length > 0 && blockedDamagedPacks.length === 0,
    checklist,
    generatedAt: nowIso,
  }
}
