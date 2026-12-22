/**
 * LoRaWAN EU868 (ETSI EN 300 220 <= 1% Duty-Cycle) Airtime, Link-Budget
 * & Field-Sensor Battery-Life Estimator.
 */

import { isAbove, isBelow, roundDown, roundUp } from '../limits'

export interface LoRaWanBudgetInput {
  spreadingFactor: 7 | 8 | 9 | 10 | 11 | 12
  payloadBytes: number
  uplinksPerHour: number
  distanceKm: number
  txPowerDbm: number
  batteryCapacityMah: number
}

export interface LoRaWanBudgetEvaluation {
  timeOnAirMs: number
  hourlyAirtimeSeconds: number
  dutyCyclePct: number
  etsiDutyCycleCompliant: boolean
  estimatedRssiDbm: number
  linkMarginDb: number
  linkViable: boolean
  estimatedBatteryYears: number
  advisories: string[]
}

const SENSITIVITY_DBM: Record<number, number> = {
  7: -123,
  8: -126,
  9: -129,
  10: -132,
  11: -134.5,
  12: -137,
}

// EU868 LoRaWAN Regional Parameters maximum MAC payload size (bytes) per SF/DR (DR5=SF7..DR0=SF12)
const EU868_MAX_PAYLOAD_BYTES: Record<number, number> = {
  7: 222,
  8: 222,
  9: 115,
  10: 51,
  11: 51,
  12: 51,
}

export function evaluateLoRaWanBudget(input: LoRaWanBudgetInput): LoRaWanBudgetEvaluation {
  const sf = input.spreadingFactor
  const validSf = Object.prototype.hasOwnProperty.call(SENSITIVITY_DBM, sf)
  const validInputs = validSf
    && Number.isFinite(input.payloadBytes) && input.payloadBytes >= 1
    && Number.isFinite(input.uplinksPerHour) && input.uplinksPerHour >= 0
    && Number.isFinite(input.distanceKm) && input.distanceKm > 0
    && Number.isFinite(input.txPowerDbm)
    && Number.isFinite(input.batteryCapacityMah) && input.batteryCapacityMah > 0

  if (!validInputs) {
    return {
      timeOnAirMs: 0,
      hourlyAirtimeSeconds: 0,
      dutyCyclePct: 100,
      etsiDutyCycleCompliant: false,
      estimatedRssiDbm: -140,
      linkMarginDb: -20,
      linkViable: false,
      estimatedBatteryYears: 0,
      advisories: ['Fail-closed LoRaWAN guard: invalid spreading factor (expected SF7-SF12) or non-finite RF/battery telemetry.'],
    }
  }

  const maxDrPayload = EU868_MAX_PAYLOAD_BYTES[sf]!
  const payloadExceedsDr = input.payloadBytes > maxDrPayload
  const bwHz = 125_000
  const tSymMs = (2 ** sf / bwHz) * 1000
  const tPreambleMs = (8 + 4.25) * tSymMs
  const de = sf >= 11 ? 1 : 0
  const pl = Math.max(1, Math.min(222, input.payloadBytes)) + 13 // LoRaWAN MAC header
  const num = 8 * pl - 4 * sf + 28 + 16
  const den = 4 * (sf - 2 * de)
  const payloadSymbNb = 8 + Math.max(Math.ceil(num / den) * 5, 0) // CR 4/5
  const airtimeMs = tPreambleMs + payloadSymbNb * tSymMs
  const timeOnAirMs = roundUp(airtimeMs, 1)

  const airtimeSeconds = (airtimeMs * input.uplinksPerHour) / 1000
  const hourlyAirtimeSeconds = roundUp(airtimeSeconds, 2)
  // ETSI EN 300 220 sub-band g1: <= 1.0% duty cycle (36 s/hour)
  const rawDutyPct = (airtimeSeconds / 3600) * 100
  const dutyCyclePct = roundUp(rawDutyPct, 3)
  const etsiDutyCycleCompliant = !isAbove(rawDutyPct, 1) && !payloadExceedsDr

  // Free-space path loss at 868 MHz + ~12 dB rural crop/foliage attenuation
  const distKm = Math.max(0.05, input.distanceKm)
  const fsplDb = 32.45 + 20 * Math.log10(868) + 20 * Math.log10(distKm) + 12
  const txDbm = Math.min(14, input.txPowerDbm)
  const rssiDbm = txDbm + 2.15 - fsplDb
  const estimatedRssiDbm = roundDown(rssiDbm, 1)
  const marginDb = rssiDbm - SENSITIVITY_DBM[sf]!
  const linkMarginDb = roundDown(marginDb, 1)
  const linkViable = !isBelow(marginDb, 6) && !payloadExceedsDr

  // Rough Li-SOCl2 budget: 15 uA sleep + 40 mA TX during ToA
  const txMahPerHour = 40 * (airtimeSeconds / 3600)
  const sleepMahPerHour = 0.015
  const totalMahPerHour = txMahPerHour + sleepMahPerHour
  // The cell's own capacity: a 20 mAh coin cell is not treated as a 100 mAh one.
  const estimatedBatteryYears = roundDown(input.batteryCapacityMah / (totalMahPerHour * 8760), 1)

  const advisories: string[] = []
  if (payloadExceedsDr) {
    advisories.push(`Payload (${input.payloadBytes} bytes) exceeds EU868 SF${sf} maximum (${maxDrPayload} bytes): compress payload or lower spreading factor.`)
  }
  if (isAbove(rawDutyPct, 1)) {
    advisories.push(`LoRaWAN EU868 duty cycle (${dutyCyclePct}%) exceeds 1.0% ETSI EN 300 220 ceiling: lower uplink frequency or use SF${Math.max(7, sf - 1)}.`)
  }
  if (!linkViable) {
    advisories.push(`Marginal RF link (${linkMarginDb} dB margin at ${distKm} km): raise gateway mast height or step up spreading factor.`)
  }

  return {
    timeOnAirMs,
    hourlyAirtimeSeconds,
    dutyCyclePct,
    etsiDutyCycleCompliant,
    estimatedRssiDbm,
    linkMarginDb,
    linkViable,
    estimatedBatteryYears,
    advisories,
  }
}
