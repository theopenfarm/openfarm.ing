/**
 * ISOBUS / Tractor & Combine Telemetry Efficiency Guard.
 *
 * Detects fuel-wasting wheel slip (> 15%), recommends field tire-pressure
 * reductions (Reifendruckregelanlage), tracks idle time %, and alerts when
 * combine sieve/walker grain loss exceeds 1.5%.
 */

export interface MachineryTelemetryInput {
  machineName: string
  machineKind: 'tractor_tillage' | 'tractor_seeding' | 'combine_harvester'
  wheelSlipPct: number
  currentTirePressureBar: number
  fuelLitersPerHa: number
  idleTimePct: number
  /** A combine cannot be judged without it. */
  combineGrainLossPct?: number
  /** Both are needed to put a price on the loss; without them the cost is null. */
  expectedYieldTonnesHa?: number
  grainPriceEurPerTonne?: number
}

export interface MachineryEfficiencyVerdict {
  machineName: string
  efficiencyScore: number
  wheelSlipStatus: 'optimal' | 'high_slip_adjust_tires'
  recommendedFieldTireBar: number
  combineLossEurPerHa: number | null
  alerts: string[]
  recommendations: string[]
}

export const MACHINE_KINDS = ['tractor_tillage', 'tractor_seeding', 'combine_harvester'] as const

export function evaluateMachineryEfficiency(input: MachineryTelemetryInput): MachineryEfficiencyVerdict {
  const alerts: string[] = []
  const recs: string[] = []
  const machineName = String(input.machineName ?? 'Machine').trim().slice(0, 120)

  const validKind = MACHINE_KINDS.includes(input.machineKind)
  const slipRaw = Number(input.wheelSlipPct)
  const tireBarRaw = Number(input.currentTirePressureBar)
  const fuelRaw = Number(input.fuelLitersPerHa)
  const idleRaw = Number(input.idleTimePct)
  const isCombine = input.machineKind === 'combine_harvester'
  const lossPct = Number(input.combineGrainLossPct)
  const yieldTonnesHa = input.expectedYieldTonnesHa
  const priceEurPerTonne = input.grainPriceEurPerTonne

  const invalid = !validKind
    || !Number.isFinite(slipRaw) || slipRaw < 0 || slipRaw > 100
    || !Number.isFinite(tireBarRaw) || tireBarRaw <= 0 || tireBarRaw > 12
    || !Number.isFinite(fuelRaw) || fuelRaw < 0
    || !Number.isFinite(idleRaw) || idleRaw < 0 || idleRaw > 100
    || (isCombine && !(lossPct >= 0 && lossPct <= 100))
    || (yieldTonnesHa !== undefined && !(Number.isFinite(yieldTonnesHa) && yieldTonnesHa > 0))
    || (priceEurPerTonne !== undefined && !(Number.isFinite(priceEurPerTonne) && priceEurPerTonne >= 0))

  if (invalid) {
    return {
      machineName,
      efficiencyScore: 0,
      wheelSlipStatus: 'high_slip_adjust_tires',
      recommendedFieldTireBar: 0,
      combineLossEurPerHa: null,
      alerts: ['Fail-closed machinery telemetry alert: unrecognized machineKind or missing, non-finite or out-of-range slip, tire pressure, fuel, idle, or grain-loss reading.'],
      recommendations: ['Inspect ISOBUS CAN gateway and wheel-radar/sieve-loss sensors before relying on efficiency telemetry.'],
    }
  }

  let score = 100
  const slip = slipRaw
  const tireBar = tireBarRaw
  const idle = idleRaw

  const wheelSlipStatus: MachineryEfficiencyVerdict['wheelSlipStatus'] = slip > 15 ? 'high_slip_adjust_tires' : 'optimal'
  const recommendedFieldTireBar = tireBar > 1.2 && slip > 12 ? Number(Math.max(0.8, tireBar - 0.4).toFixed(1)) : tireBar

  if (slip > 15) {
    score -= Math.min(35, Math.round((slip - 12) * 3))
    alerts.push(`Excessive wheel slip (${slip}% > 15%): high diesel waste and topsoil smearing.`)
    recs.push(`Drop field tire pressure via CTIS from ${tireBar} bar toward ${recommendedFieldTireBar} bar and verify front ballast.`)
  }
  else if (slip < 4 && input.machineKind === 'tractor_tillage') {
    score -= 8
    recs.push(`Very low wheel slip (${slip}%): tractor may be over-ballasted; remove unused front weight to cut compaction.`)
  }

  if (idle > 18) {
    score -= Math.min(20, Math.round((idle - 15) * 1.2))
    alerts.push(`High engine idle ratio (${idle}% > 18%): review headland turns and grain-cart logistics.`)
  }

  let combineLossEurPerHa: number | null = null
  if (isCombine) {
    if (yieldTonnesHa !== undefined && priceEurPerTonne !== undefined)
      combineLossEurPerHa = Number((yieldTonnesHa * (lossPct / 100) * priceEurPerTonne).toFixed(2))
    if (lossPct > 1.5) {
      score -= Math.min(35, Math.round((lossPct - 1.0) * 15))
      alerts.push(`Combine grain loss ${lossPct}% (> 1.5% threshold)${combineLossEurPerHa === null ? '' : ` costing EUR ${combineLossEurPerHa}/ha`}.`)
      recs.push('Reduce forward harvest speed by 1 km/h and verify rotor/concave clearance and upper sieve opening.')
    }
  }

  if (alerts.length === 0 && recs.length === 0)
    recs.push(`Telemetry optimal (${fuelRaw} L/ha, ${slip}% slip, ${idle}% idle).`)

  return {
    machineName,
    efficiencyScore: Math.max(0, Math.min(100, score)),
    wheelSlipStatus,
    recommendedFieldTireBar,
    combineLossEurPerHa,
    alerts,
    recommendations: recs,
  }
}
