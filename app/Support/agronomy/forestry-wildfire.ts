/**
 * Forestry & Agroforestry Bark-Beetle (Borkenkaefer / Ips typographus) Swarming,
 * Timber Volume (Festmeter) & Wildfire Danger Index (WBI 1-5) Guard.
 */

export const FOREST_SPECIES = ['spruce', 'pine', 'oak', 'beech'] as const

export interface ForestryWildfireInput {
  parcelName: string
  hectares: number
  dominantSpecies: typeof FOREST_SPECIES[number]
  standingVolumeFmPerHa?: number
  timberPriceEurPerFm?: number
  airTempMaxC: number
  relativeHumidityPct: number
  daysSinceRain: number
  accumulatedThermalSumAbove8C?: number
}

export interface ForestryWildfireVerdict {
  parcelName: string
  /** Null when a reading is missing or cannot be read. */
  wildfireIndexWbi1To5: 1 | 2 | 3 | 4 | 5 | null
  hotMachineryPermitted: boolean
  barkBeetleSwarmingRisk: 'not_assessed' | 'low' | 'swarming_active_scout_now'
  /** Standing volume, or null when the stand's volume per hectare was not given. */
  totalTimberVolumeFm: number | null
  /** Its value, or null without the volume and a timber price. */
  estimatedTimberValueEur: number | null
  advisories: string[]
}

export function evaluateForestryAndWildfire(input: ForestryWildfireInput): ForestryWildfireVerdict {
  const finite = (v: unknown) => typeof v === 'number' && Number.isFinite(v)
  const optionalOk = (v: unknown) => v === undefined || (finite(v) && (v as number) >= 0)
  const numericsOk = [
    input.hectares,
    input.airTempMaxC,
    input.relativeHumidityPct,
    input.daysSinceRain,
  ].every(finite) && input.hectares > 0
    && input.relativeHumidityPct >= 0 && input.relativeHumidityPct <= 100 && input.daysSinceRain >= 0
    && FOREST_SPECIES.includes(input.dominantSpecies)
    && optionalOk(input.standingVolumeFmPerHa) && optionalOk(input.timberPriceEurPerFm) && optionalOk(input.accumulatedThermalSumAbove8C)
  if (!numericsOk) {
    return {
      parcelName: input.parcelName.trim().slice(0, 120),
      wildfireIndexWbi1To5: null,
      hotMachineryPermitted: false,
      barkBeetleSwarmingRisk: 'not_assessed',
      totalTimberVolumeFm: null,
      estimatedTimberValueEur: null,
      advisories: ['Not assessed: the species, weather, area or a stand figure is missing or cannot be read. Keep hot machinery out until the fire danger is known.'],
    }
  }
  const ha = input.hectares

  // German DWD-style WBI 1-5 heuristic from max temp, RH, and dry spell days.
  const drynessScore = (input.airTempMaxC >= 28 ? 2 : input.airTempMaxC >= 22 ? 1 : 0)
    + (input.relativeHumidityPct <= 35 ? 2 : input.relativeHumidityPct <= 50 ? 1 : 0)
    + (input.daysSinceRain >= 12 ? 2 : input.daysSinceRain >= 5 ? 1 : 0)

  const wbi = Math.max(1, Math.min(5, Math.ceil((drynessScore + 1) * 0.85))) as 1 | 2 | 3 | 4 | 5
  const hotMachineryPermitted = wbi <= 3

  // Ips typographus spruce bark-beetle swarms at >= 16.5 C once thermal sum > 140 dd.
  // Without a thermal sum, a warm day in a spruce stand is treated as swarming: scouting is the safe answer.
  const spruceSwarm = input.dominantSpecies === 'spruce'
    && input.airTempMaxC >= 16.5
    && (input.accumulatedThermalSumAbove8C === undefined || input.accumulatedThermalSumAbove8C >= 140)
  const barkBeetleSwarmingRisk: ForestryWildfireVerdict['barkBeetleSwarmingRisk'] = spruceSwarm
    ? 'swarming_active_scout_now'
    : 'low'

  // Volume and value come from the stand's own figures, never a typical stand.
  const totalTimberVolumeFm = input.standingVolumeFmPerHa === undefined ? null : Math.round(ha * input.standingVolumeFmPerHa)
  const estimatedTimberValueEur = totalTimberVolumeFm === null || input.timberPriceEurPerFm === undefined
    ? null
    : Math.round(totalTimberVolumeFm * input.timberPriceEurPerFm)

  const advisories: string[] = []
  if (!hotMachineryPermitted)
    advisories.push(`Wildfire Danger Index WBI ${wbi}/5: halt chainsaw/harvester work and run thermal drone fire watch.`)
  if (spruceSwarm)
    advisories.push('Spruce bark-beetle (Borkenkaefer) swarming active: inspect pheromone traps and dispatch RGB/multispectral crown-browning drone pass.')
  if (advisories.length === 0)
    advisories.push(totalTimberVolumeFm === null
      ? `Forestry stand stable (WBI ${wbi}/5).`
      : `Forestry stand stable (WBI ${wbi}/5, ~${totalTimberVolumeFm} Fm standing timber).`)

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
