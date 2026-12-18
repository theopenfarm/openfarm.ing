/**
 * LoRaWAN EU868 (ETSI EN 300 220 <= 1% Duty-Cycle) Airtime, Link-Budget
 * & Field-Sensor Battery-Life Estimator.
 */

export interface LoRaWanBudgetInput {
  spreadingFactor: 7 | 8 | 9 | 10 | 11 | 12
  payloadBytes: number
  uplinksPerHour: number
  distanceKm: number
  txPowerDbm?: number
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

export function evaluateLoRaWanBudget(input: LoRaWanBudgetInput): LoRaWanBudgetEvaluation {
  const sf = input.spreadingFactor
  const bwHz = 125_000
  const tSymMs = (2 ** sf / bwHz) * 1000
  const tPreambleMs = (8 + 4.25) * tSymMs
  const de = sf >= 11 ? 1 : 0
  const pl = Math.max(1, Math.min(222, input.payloadBytes)) + 13 // LoRaWAN MAC header
  const num = 8 * pl - 4 * sf + 28 + 16
  const den = 4 * (sf - 2 * de)
  const payloadSymbNb = 8 + Math.max(Math.ceil(num / den) * 5, 0) // CR 4/5
  const timeOnAirMs = Number((tPreambleMs + payloadSymbNb * tSymMs).toFixed(1))

  const hourlyAirtimeSeconds = Number(((timeOnAirMs * Math.max(0, input.uplinksPerHour)) / 1000).toFixed(2))
  // ETSI EN 300 220 sub-band g1: <= 1.0% duty cycle (36 s/hour)
  const dutyCyclePct = Number(((hourlyAirtimeSeconds / 3600) * 100).toFixed(3))
  const etsiDutyCycleCompliant = dutyCyclePct <= 1.0

  // Free-space path loss at 868 MHz + ~12 dB rural crop/foliage attenuation
  const distKm = Math.max(0.05, input.distanceKm)
  const fsplDb = 32.45 + 20 * Math.log10(868) + 20 * Math.log10(distKm) + 12
  const txDbm = Math.min(14, input.txPowerDbm ?? 14)
  const estimatedRssiDbm = Number((txDbm + 2.15 - fsplDb).toFixed(1))
  const linkMarginDb = Number((estimatedRssiDbm - SENSITIVITY_DBM[sf]!).toFixed(1))
  const linkViable = linkMarginDb >= 6

  // Rough Li-SOCl2 budget: 15 uA sleep + 40 mA TX during ToA
  const txMahPerHour = (40 * (hourlyAirtimeSeconds / 3600))
  const sleepMahPerHour = 0.015
  const totalMahPerHour = txMahPerHour + sleepMahPerHour
  const estimatedBatteryYears = Number((Math.max(100, input.batteryCapacityMah) / (totalMahPerHour * 8760)).toFixed(1))

  const advisories: string[] = []
  if (!etsiDutyCycleCompliant) {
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
