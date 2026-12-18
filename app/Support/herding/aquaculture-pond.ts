/**
 * Aquaculture & Farm-Pond (Teichwirtschaft) Dissolved Oxygen (DO) & Toxic NH3 Guard.
 *
 * Computes unionized toxic ammonia (NH3) fraction from Total Ammonia Nitrogen (TAN),
 * pH, and water temperature, and triggers emergency paddlewheel aeration when DO
 * drops below species survival floors (carp < 5.0 mg/L, trout < 6.5 mg/L).
 */

export interface AquaculturePondInput {
  pondName: string
  species: 'carp' | 'trout' | 'zander'
  waterTempC: number
  dissolvedOxygenMgL: number
  waterPh: number
  totalAmmoniaTanMgL: number
}

export interface AquaculturePondVerdict {
  pondName: string
  minSafeDoMgL: number
  unionizedNh3MgL: number
  status: 'healthy' | 'advisory' | 'emergency_aerate_now'
  emergencyAeratorRequired: boolean
  alerts: string[]
}

export function evaluateAquaculturePond(input: AquaculturePondInput): AquaculturePondVerdict {
  const validSpecies = input.species === 'carp' || input.species === 'trout' || input.species === 'zander'
  const tempC = Number(input.waterTempC)
  const ph = Number(input.waterPh)
  const rawTan = Number(input.totalAmmoniaTanMgL)
  const rawDo = Number(input.dissolvedOxygenMgL)
  const minSafeDoMgL = input.species === 'trout' ? 6.5 : input.species === 'zander' ? 5.5 : 5.0

  if (
    !validSpecies
    || !Number.isFinite(tempC) || tempC <= -273.15
    || !Number.isFinite(ph) || ph < 0 || ph > 14
    || !Number.isFinite(rawTan) || rawTan < 0
    || !Number.isFinite(rawDo) || rawDo < 0
  ) {
    return {
      pondName: input.pondName.trim().slice(0, 120),
      minSafeDoMgL,
      unionizedNh3MgL: 1,
      status: 'emergency_aerate_now',
      emergencyAeratorRequired: true,
      alerts: ['Fail-closed pond sensor alarm: invalid or non-finite DO, pH, TAN, or water temperature reading; engage backup aeration.'],
    }
  }

  const tan = Math.max(0, rawTan)
  const doMgL = Math.max(0, rawDo)

  // Emerson (1975) unionized NH3 fraction: f = 1 / (1 + 10^(pKa - pH)), pKa = 0.09018 + 2729.92 / (T + 273.15)
  const pKa = 0.09018 + 2729.92 / (tempC + 273.15)
  const nh3Fraction = 1 / (1 + 10 ** (pKa - ph))
  const unionizedNh3MgL = Number((tan * nh3Fraction).toFixed(4))

  const alerts: string[] = []
  let emergencyAeratorRequired = false
  let status: AquaculturePondVerdict['status'] = 'healthy'

  if (doMgL < minSafeDoMgL) {
    status = 'emergency_aerate_now'
    emergencyAeratorRequired = true
    alerts.push(`Hypoxia alert: DO ${doMgL} mg/L is below ${minSafeDoMgL} mg/L floor for ${input.species}; engage paddlewheel/oxygen diffusers immediately.`)
  }
  else if (doMgL < minSafeDoMgL + 1.0) {
    status = 'advisory'
    alerts.push(`Marginal dissolved oxygen (${doMgL} mg/L): pause evening feeding and prepare night aeration.`)
  }

  if (unionizedNh3MgL >= 0.05) {
    status = 'emergency_aerate_now'
    emergencyAeratorRequired = true
    alerts.push(`Toxic unionized NH3 (${unionizedNh3MgL} mg/L >= 0.05 mg/L at pH ${ph}, ${tempC} C): flush pond with fresh inflow and halt feeding.`)
  }
  else if (unionizedNh3MgL >= 0.02) {
    if (status === 'healthy')
      status = 'advisory'
    alerts.push(`Elevated unionized NH3 (${unionizedNh3MgL} mg/L): monitor pH swings closely.`)
  }

  if (input.species === 'trout' && tempC > 20) {
    status = 'emergency_aerate_now'
    emergencyAeratorRequired = true
    alerts.push(`Trout thermal stress (${tempC} C > 20 C): increase cold spring inflow.`)
  }

  if (alerts.length === 0)
    alerts.push(`Pond parameters optimal (DO ${doMgL} mg/L, NH3 ${unionizedNh3MgL} mg/L).`)

  return {
    pondName: input.pondName.trim().slice(0, 120),
    minSafeDoMgL,
    unionizedNh3MgL,
    status,
    emergencyAeratorRequired,
    alerts,
  }
}
