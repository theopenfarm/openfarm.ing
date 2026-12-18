/**
 * LiPo Battery Lifecycle State-of-Health (SoH) Predictor &
 * ADR Special Provision 188 / UN3481 Road-Transport Compliance Manifest.
 */

export interface BatteryPackInput {
  packSerial: string
  nominalWh: number
  nominalCapacityAh: number
  measuredCapacityAh: number
  cycleCount: number
  maxRatedCycles?: number
  cellInternalResistanceMOhm: number
  baselineResistanceMOhm?: number
  highTempStorageHours?: number
  swollenOrDamaged?: boolean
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
  unNumber: 'UN3481'
  shippingName: 'Lithium ion batteries packed with or contained in equipment'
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

export function evaluateBatteryPackSoH(input: BatteryPackInput): BatterySoHAssessment {
  const nominalWh = Number(input.nominalWh)
  const nominalAh = Number(input.nominalCapacityAh)
  const measuredAh = Number(input.measuredCapacityAh)
  const cellIr = Number(input.cellInternalResistanceMOhm)
  const cycles = Number(input.cycleCount)
  if (!Number.isFinite(nominalWh) || nominalWh <= 0 || !Number.isFinite(nominalAh) || !Number.isFinite(measuredAh) || !Number.isFinite(cellIr) || !Number.isFinite(cycles) || nominalAh <= 0 || measuredAh < 0 || cellIr < 0 || cycles < 0) {
    return {
      packSerial: String(input.packSerial ?? 'UNKNOWN').trim(),
      sohPercent: 0,
      resistanceRatio: 9.99,
      predictedRemainingCycles: 0,
      status: 'retire_quarantine',
      roadTransportAllowed: false,
      reasons: ['Invalid or non-finite battery telemetry; defaulting to quarantine and road-transport ban (fail-closed).'],
    }
  }

  const rawMaxCycles = input.maxRatedCycles ?? 300
  const rawBaseIr = input.baselineResistanceMOhm ?? 4.5
  const rawHighTemp = input.highTempStorageHours ?? 0
  if (!Number.isFinite(rawMaxCycles) || !Number.isFinite(rawBaseIr) || !Number.isFinite(rawHighTemp) || rawMaxCycles <= 0 || rawBaseIr <= 0 || rawHighTemp < 0) {
    return {
      packSerial: String(input.packSerial ?? 'UNKNOWN').trim(),
      sohPercent: 0,
      resistanceRatio: 9.99,
      predictedRemainingCycles: 0,
      status: 'retire_quarantine',
      roadTransportAllowed: false,
      reasons: ['Invalid optional battery parameters (maxRatedCycles/baselineResistanceMOhm/highTempStorageHours); quarantined fail-closed.'],
    }
  }
  const maxCycles = Math.max(50, Number(rawMaxCycles))
  const baseIr = Math.max(1, Number(rawBaseIr))
  const capacityPct = Math.max(0, Math.min(100, (measuredAh / Math.max(0.1, nominalAh)) * 100))
  const resistanceRatio = Number((cellIr / baseIr).toFixed(2))
  const cyclePenalty = (cycles / maxCycles) * 18
  const heatPenalty = Math.min(15, Number(rawHighTemp) * 0.04)
  const irPenalty = Math.max(0, (resistanceRatio - 1.2) * 15)

  const sohPercent = Number(Math.max(0, Math.min(100, Math.min(capacityPct, 100 - cyclePenalty - heatPenalty - irPenalty))).toFixed(1))
  const remainingByCycles = Math.max(0, maxCycles - input.cycleCount)
  const predictedRemainingCycles = input.swollenOrDamaged || sohPercent < 75
    ? 0
    : Math.max(0, Math.round(remainingByCycles * (sohPercent / 100)))

  const reasons: string[] = []
  let status: BatterySoHAssessment['status'] = 'healthy'
  let roadTransportAllowed = true

  if (input.swollenOrDamaged) {
    status = 'retire_quarantine'
    roadTransportAllowed = false
    reasons.push('Pack flagged swollen or physically damaged: immediate fireproof quarantine and road-transport ban (ADR SV 376).')
  }
  if (sohPercent < 75) {
    status = 'retire_quarantine'
    reasons.push(`State-of-Health ${sohPercent}% is below 75% agricultural aviation safety floor.`)
  }
  if (resistanceRatio >= 2.2) {
    status = 'retire_quarantine'
    roadTransportAllowed = false
    reasons.push(`Cell internal resistance (${input.cellInternalResistanceMOhm} mOhm, ${resistanceRatio}x baseline) signals thermal-sag hazard; road transport prohibited (ADR SV 376).`)
  }
  else if (sohPercent < 84 || resistanceRatio >= 1.6 || predictedRemainingCycles < 40) {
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
  const fireproofContainmentCasesRequired = Math.max(1, Math.ceil(packs.length / 2))

  const checklist = [
    'Verify all packs are discharged to <= 30% state-of-charge (SoC) before road transit.',
    `Pack batteries in ${fireproofContainmentCasesRequired} fireproof LiPo containment case(s) with terminal short-circuit protection.`,
    exceedsSp188CellLimit
      ? 'Packs exceed 100 Wh (ADR SP 188 limit): carry Class 9 lithium-battery placard, UN3481 transport document, and 2 kg ABC fire extinguisher.'
      : 'All packs <= 100 Wh: ADR Special Provision 188 exemption applies with lithium-battery handling mark.',
  ]
  if (blockedDamagedPacks.length > 0)
    checklist.unshift(`BLOCKED: Remove damaged/swollen packs (${blockedDamagedPacks.join(', ')}) before vehicle departure.`)

  return {
    unNumber: 'UN3481',
    shippingName: 'Lithium ion batteries packed with or contained in equipment',
    vehicleLabel: vehicleLabel.trim().slice(0, 80) || 'Service Van',
    totalPacks: packs.length,
    approvedPacks: packs.length - blockedDamagedPacks.length,
    blockedDamagedPacks,
    totalEnergyWh,
    exceedsSp188CellLimit,
    fireproofContainmentCasesRequired,
    roadTransportApproved: blockedDamagedPacks.length === 0,
    checklist,
    generatedAt: nowIso,
  }
}
