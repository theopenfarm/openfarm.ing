/**
 * Forestry & Agroforestry Bark-Beetle (Borkenkaefer / Ips typographus) Swarming,
 * Timber Volume (Festmeter) & Wildfire Danger Index (WBI 1-5) Guard.
 */

export interface ForestryWildfireInput {
  parcelName: string
  hectares: number
  dominantSpecies: 'spruce' | 'pine' | 'oak' | 'beech'
  standingVolumeFmPerHa?: number
  timberPriceEurPerFm?: number
  airTempMaxC: number
  relativeHumidityPct: number
  daysSinceRain: number
  accumulatedThermalSumAbove8C?: number
}

export interface ForestryWildfireVerdict {
  parcelName: string
  wildfireIndexWbi1To5: 1 | 2 | 3 | 4 | 5
  hotMachineryPermitted: boolean
  barkBeetleSwarmingRisk: 'low' | 'swarming_active_scout_now'
  totalTimberVolumeFm: number
  estimatedTimberValueEur: number
  advisories: string[]
}

export function evaluateForestryAndWildfire(input: ForestryWildfireInput): ForestryWildfireVerdict {
  const numericsOk = [
    input.hectares,
    input.airTempMaxC,
    input.relativeHumidityPct,
    input.daysSinceRain,
  ].every(v => typeof v === 'number' && Number.isFinite(v))
  if (!numericsOk) {
    return {
      parcelName: input.parcelName.trim().slice(0, 120),
      wildfireIndexWbi1To5: 5,
      hotMachineryPermitted: false,
      barkBeetleSwarmingRisk: 'swarming_active_scout_now',
      totalTimberVolumeFm: 0,
      estimatedTimberValueEur: 0,
      advisories: ['Fail-closed WBI 5 wildfire lockout: non-finite forestry weather telemetry.'],
    }
  }
  const ha = Math.max(0.1, Number(input.hectares))
  const fmHa = Math.max(50, Number(input.standingVolumeFmPerHa ?? 280))
  const priceFm = Math.max(20, Number(input.timberPriceEurPerFm ?? 95))

  // German DWD-style WBI 1-5 heuristic from max temp, RH, and dry spell days.
  const drynessScore = (input.airTempMaxC >= 28 ? 2 : input.airTempMaxC >= 22 ? 1 : 0)
    + (input.relativeHumidityPct <= 35 ? 2 : input.relativeHumidityPct <= 50 ? 1 : 0)
    + (input.daysSinceRain >= 12 ? 2 : input.daysSinceRain >= 5 ? 1 : 0)

  const wbi = Math.max(1, Math.min(5, Math.ceil((drynessScore + 1) * 0.85))) as 1 | 2 | 3 | 4 | 5
  const hotMachineryPermitted = wbi <= 3

  // Ips typographus spruce bark-beetle swarms at >= 16.5 C once thermal sum > 140 dd.
  const spruceSwarm = input.dominantSpecies === 'spruce'
    && input.airTempMaxC >= 16.5
    && (input.accumulatedThermalSumAbove8C ?? 180) >= 140
  const barkBeetleSwarmingRisk: ForestryWildfireVerdict['barkBeetleSwarmingRisk'] = spruceSwarm
    ? 'swarming_active_scout_now'
    : 'low'

  const totalTimberVolumeFm = Math.round(ha * fmHa)
  const estimatedTimberValueEur = Math.round(totalTimberVolumeFm * priceFm)

  const advisories: string[] = []
  if (!hotMachineryPermitted)
    advisories.push(`Wildfire Danger Index WBI ${wbi}/5: halt chainsaw/harvester work and run thermal drone fire watch.`)
  if (spruceSwarm)
    advisories.push('Spruce bark-beetle (Borkenkaefer) swarming active: inspect pheromone traps and dispatch RGB/multispectral crown-browning drone pass.')
  if (advisories.length === 0)
    advisories.push(`Forestry stand stable (WBI ${wbi}/5, ~${totalTimberVolumeFm} Fm standing timber).`)

  return {
    parcelName: input.parcelName.trim().slice(0, 120),
    wildfireIndexWbi1To5: wbi,
    hotMachineryPermitted,
    barkBeetleSwarmingRisk,
    totalTimberVolumeFm,
    estimatedTimberValueEur,
    advisories,
  }
}
