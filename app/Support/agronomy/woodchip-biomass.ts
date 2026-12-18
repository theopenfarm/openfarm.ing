/**
 * Farm Wood-Chip Biomass Heating Value (ISO 17225-4), Pile Self-Heating Fire Guard
 * & Heating-Oil Displacement Calculator.
 */

export interface WoodchipBiomassInput {
  speciesGroup: 'spruce_softwood' | 'beech_oak_hardwood'
  moisturePct: number
  ashPct: number
  bulkVolumeSrm: number // Schuettraummeter
  pileCoreTempC: number
  heatingOilEurPerLiter?: number
}

export interface WoodchipBiomassEvaluation {
  iso17225Grade: 'A1' | 'A2' | 'B1' | 'below_standard'
  lowerHeatingValueKwhPerKg: number
  energyKwhPerSrm: number
  totalStoredEnergyMwh: number
  heatingOilEquivalentLiters: number
  estimatedOilSavingsEur: number
  selfHeatingFireRisk: 'safe' | 'mold_warning' | 'spontaneous_combustion_risk'
  alerts: string[]
}

export function evaluateWoodchipBiomass(input: WoodchipBiomassInput): WoodchipBiomassEvaluation {
  const alerts: string[] = []
  const oilPrice = input.heatingOilEurPerLiter !== undefined ? Number(input.heatingOilEurPerLiter) : 1.05
  const validSpecies = input.speciesGroup === 'spruce_softwood' || input.speciesGroup === 'beech_oak_hardwood'
  const numericsOk = validSpecies
    && typeof input.moisturePct === 'number' && Number.isFinite(input.moisturePct) && input.moisturePct >= 0 && input.moisturePct <= 100
    && typeof input.ashPct === 'number' && Number.isFinite(input.ashPct) && input.ashPct >= 0 && input.ashPct <= 100
    && typeof input.bulkVolumeSrm === 'number' && Number.isFinite(input.bulkVolumeSrm) && input.bulkVolumeSrm >= 0
    && typeof input.pileCoreTempC === 'number' && Number.isFinite(input.pileCoreTempC)
    && Number.isFinite(oilPrice) && oilPrice >= 0
  if (!numericsOk) {
    return {
      iso17225Grade: 'below_standard',
      lowerHeatingValueKwhPerKg: 0,
      energyKwhPerSrm: 0,
      totalStoredEnergyMwh: 0,
      heatingOilEquivalentLiters: 0,
      estimatedOilSavingsEur: 0,
      selfHeatingFireRisk: 'spontaneous_combustion_risk',
      alerts: ['Fail-closed woodchip bunker alarm: invalid speciesGroup or out-of-range/non-finite moisture, ash, volume, oil price, or core temperature telemetry.'],
    }
  }
  const w = Math.max(5, Math.min(65, input.moisturePct)) / 100
  // Dry wood LHV ~5.2 kWh/kg softwood, 5.0 kWh/kg hardwood; latent heat of water 0.68 kWh/kg
  const dryLhv = input.speciesGroup === 'spruce_softwood' ? 5.2 : 5.0
  const lowerHeatingValueKwhPerKg = Number(Math.max(1.0, dryLhv * (1 - w) - 0.68 * w).toFixed(2))

  // Dry bulk density kg/Srm (~155 softwood, ~220 hardwood)
  const dryKgPerSrm = input.speciesGroup === 'spruce_softwood' ? 155 : 220
  const wetKgPerSrm = dryKgPerSrm / Math.max(0.35, 1 - w)
  const energyKwhPerSrm = Math.round(wetKgPerSrm * lowerHeatingValueKwhPerKg)
  const totalStoredEnergyMwh = Number(((energyKwhPerSrm * Math.max(0, input.bulkVolumeSrm)) / 1000).toFixed(2))

  // 1 L heating oil ~= 10 kWh
  const heatingOilEquivalentLiters = Math.round(totalStoredEnergyMwh * 100)
  const estimatedOilSavingsEur = Number((heatingOilEquivalentLiters * oilPrice).toFixed(2))

  let iso17225Grade: WoodchipBiomassEvaluation['iso17225Grade'] = 'below_standard'
  if (input.moisturePct <= 25 && input.ashPct <= 1.0) iso17225Grade = 'A1'
  else if (input.moisturePct <= 35 && input.ashPct <= 1.5) iso17225Grade = 'A2'
  else if (input.moisturePct <= 45 && input.ashPct <= 3.0) iso17225Grade = 'B1'
  else alerts.push(`Wood-chip batch (moisture ${input.moisturePct}%, ash ${input.ashPct}%) fails ISO 17225-4 B1 threshold; dry further before boiler feed.`)

  let selfHeatingFireRisk: WoodchipBiomassEvaluation['selfHeatingFireRisk'] = 'safe'
  if (input.pileCoreTempC >= 70) {
    selfHeatingFireRisk = 'spontaneous_combustion_risk'
    alerts.push(`Critical wood-chip pile core temperature (${input.pileCoreTempC} C >= 70 C): spread pile immediately and standby fire hose.`)
  }
  else if (input.pileCoreTempC >= 55) {
    selfHeatingFireRisk = 'mold_warning'
    alerts.push(`Elevated pile core temperature (${input.pileCoreTempC} C): biological self-heating and Aspergillus mold spore hazard; ventilate bunker.`)
  }

  return {
    iso17225Grade,
    lowerHeatingValueKwhPerKg,
    energyKwhPerSrm,
    totalStoredEnergyMwh,
    heatingOilEquivalentLiters,
    estimatedOilSavingsEur,
    selfHeatingFireRisk,
    alerts,
  }
}
