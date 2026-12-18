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
  combineGrainLossPct?: number
  expectedYieldTonnesHa?: number
  grainPriceEurPerTonne?: number
}

export interface MachineryEfficiencyVerdict {
  machineName: string
  efficiencyScore: number
  wheelSlipStatus: 'optimal' | 'high_slip_adjust_tires'
  recommendedFieldTireBar: number
  combineLossEurPerHa: number
  alerts: string[]
  recommendations: string[]
}

export function evaluateMachineryEfficiency(input: MachineryTelemetryInput): MachineryEfficiencyVerdict {
  const alerts: string[] = []
  const recs: string[] = []
  let score = 100

  const slip = Math.max(0, Number(input.wheelSlipPct))
  const tireBar = Math.max(0.4, Number(input.currentTirePressureBar))
  const idle = Math.max(0, Math.min(100, Number(input.idleTimePct)))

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

  let combineLossEurPerHa = 0
  if (input.machineKind === 'combine_harvester' && input.combineGrainLossPct !== undefined) {
    const lossPct = Math.max(0, Number(input.combineGrainLossPct))
    const yieldT = Math.max(1, Number(input.expectedYieldTonnesHa ?? 8.2))
    const price = Math.max(50, Number(input.grainPriceEurPerTonne ?? 215))
    combineLossEurPerHa = Number((yieldT * (lossPct / 100) * price).toFixed(2))
    if (lossPct > 1.5) {
      score -= Math.min(35, Math.round((lossPct - 1.0) * 15))
      alerts.push(`Combine grain loss ${lossPct}% (> 1.5% threshold) costing EUR ${combineLossEurPerHa}/ha.`)
      recs.push('Reduce forward harvest speed by 1 km/h and verify rotor/concave clearance and upper sieve opening.')
    }
  }

  if (alerts.length === 0 && recs.length === 0)
    recs.push(`Telemetry optimal (${input.fuelLitersPerHa} L/ha, ${slip}% slip, ${idle}% idle).`)

  return {
    machineName: input.machineName.trim().slice(0, 120),
    efficiencyScore: Math.max(0, Math.min(100, score)),
    wheelSlipStatus,
    recommendedFieldTireBar,
    combineLossEurPerHa,
    alerts,
    recommendations: recs,
  }
}
