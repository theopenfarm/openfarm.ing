/**
 * German Duengeverordnung (DueV §6) Live Slurry / Manure Spreading Legal Gate.
 *
 * Evaluates autumn/winter blocking periods (Sperrfrist), the 1-hour bare-arable
 * incorporation mandate (Einarbeitungsfrist, in force since Feb 2025), strip-hose
 * / trailing-shoe / injection rules, frozen/snow-covered/waterlogged soil bans,
 * steep-slope waterway buffers (>= 10% slope), and ammonia volatilization risk.
 */

export type SlurryApplicationMethod = 'broadcast_splash_plate' | 'trailing_hose' | 'trailing_shoe' | 'direct_injection'
export type LandCoverKind = 'bare_arable' | 'growing_arable' | 'permanent_grassland'

export interface SlurrySpreadingInput {
  dateIso: string
  landCover: LandCoverKind
  applicationMethod: SlurryApplicationMethod
  plannedIncorporationMinutes?: number
  soilFrozen?: boolean
  snowCovered?: boolean
  waterlogged?: boolean
  slopePercent?: number
  distanceToWaterwayM?: number
  airTempC?: number
  windSpeedMs?: number
  nRateKgHa?: number
}

export interface SlurrySpreadingVerdict {
  permitted: boolean
  inBlockingPeriod: boolean
  incorporationDeadlineMinutes: number | null
  ammoniaLossRisk: 'low' | 'moderate' | 'high'
  blocks: string[]
  advisories: string[]
}

function berlinMonthDay(date: Date): { month: number, day: number, isoDate: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Berlin',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const y = parts.find(p => p.type === 'year')?.value ?? '2026'
  const m = Number(parts.find(p => p.type === 'month')?.value ?? (date.getUTCMonth() + 1))
  const d = Number(parts.find(p => p.type === 'day')?.value ?? date.getUTCDate())
  return { month: m, day: d, isoDate: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` }
}

function isInSperrfrist(date: Date, landCover: LandCoverKind): boolean {
  const { month: m } = berlinMonthDay(date)
  if (landCover === 'permanent_grassland') {
    // Nov 1 through Jan 31 (Europe/Berlin local date)
    return m === 11 || m === 12 || m === 1
  }
  // Arable land: Oct 1 through Jan 31 (simplified core DueV §6(8) window, Europe/Berlin local date)
  return m >= 10 || m === 1
}

const VALID_LAND_COVERS: readonly LandCoverKind[] = ['bare_arable', 'growing_arable', 'permanent_grassland']
const VALID_METHODS: readonly SlurryApplicationMethod[] = ['broadcast_splash_plate', 'trailing_hose', 'trailing_shoe', 'direct_injection']

export function evaluateSlurrySpreadingGate(input: SlurrySpreadingInput): SlurrySpreadingVerdict {
  const blocks: string[] = []
  const advisories: string[] = []
  const parsedDateMs = Date.parse(input.dateIso)
  const validDate = Number.isFinite(parsedDateMs)
  const validCover = VALID_LAND_COVERS.includes(input.landCover)
  const validMethod = VALID_METHODS.includes(input.applicationMethod)

  if (!validDate)
    blocks.push('Invalid dateIso: DueV §6 Sperrfrist cannot be verified.')
  if (!validCover)
    blocks.push(`Unrecognized landCover "${String(input.landCover)}": spreading blocked.`)
  if (!validMethod)
    blocks.push(`Unrecognized applicationMethod "${String(input.applicationMethod)}": spreading blocked.`)

  const dt = validDate ? new Date(parsedDateMs) : new Date()
  const { month: berlinMonth, isoDate: localDate } = berlinMonthDay(dt)
  const inBlockingPeriod = validDate && validCover ? isInSperrfrist(dt, input.landCover) : true

  if (validDate && validCover && inBlockingPeriod)
    blocks.push(`DueV §6(8) Sperrfrist active on ${localDate} for ${input.landCover.replace(/_/g, ' ')}.`)

  // DueV §6(9) autumn N cap (post-harvest arable Aug 1 - Sep 30): max 30 kg NH4-N/ha or 60 kg total N/ha.
  if (input.nRateKgHa !== undefined) {
    const nRate = Number(input.nRateKgHa)
    if (!Number.isFinite(nRate) || nRate < 0) {
      blocks.push('Invalid non-finite or negative nRateKgHa telemetry.')
    }
    else if (validDate && validCover && input.landCover !== 'permanent_grassland' && (berlinMonth === 8 || berlinMonth === 9)) {
      if (nRate > 60)
        blocks.push(`DueV §6(9): Autumn arable slurry application (${nRate} kg total N/ha) exceeds statutory 60 kg total N/ha (30 kg NH4-N/ha) cap.`)
      else if (nRate > 30)
        advisories.push(`DueV §6(9): Autumn arable rate ${nRate} kg total N/ha is within 60 kg total N/ha; verify NH4-N fraction stays <= 30 kg/ha and crop has documented autumn N demand.`)
    }
  }

  if (input.soilFrozen)
    blocks.push('DueV §5(1): Spreading on frozen soil is prohibited (runoff risk).')
  if (input.snowCovered)
    blocks.push('DueV §5(1): Spreading on snow-covered ground is prohibited.')
  if (input.waterlogged)
    blocks.push('DueV §5(1): Spreading on waterlogged/saturated soil is prohibited.')

  // Since 2025, splash-plate broadcast is prohibited on growing arable and grassland; strip-hose/injection required.
  if (input.applicationMethod === 'broadcast_splash_plate' && input.landCover !== 'bare_arable')
    blocks.push('DueV §6(3): Low-emission band spreading (Schleppschlauch/Schleppschuh) or injection is mandatory on growing crops and grassland.')

  // Mandatory 1-hour incorporation on bare arable land (effective Feb 2025) unless direct injection used.
  const incorporationDeadlineMinutes = input.landCover === 'bare_arable' && input.applicationMethod !== 'direct_injection' ? 60 : null
  if (incorporationDeadlineMinutes !== null) {
    if (
      input.plannedIncorporationMinutes === undefined
      || !Number.isFinite(input.plannedIncorporationMinutes)
      || input.plannedIncorporationMinutes < 0
      || input.plannedIncorporationMinutes > incorporationDeadlineMinutes
    ) {
      blocks.push(`DueV §6(1): Bare-arable slurry requires documented incorporation within 60 minutes (planned: ${input.plannedIncorporationMinutes ?? 'omitted'} min).`)
    }
  }

  const rawSlope = Number(input.slopePercent ?? 0)
  const rawWaterDist = Number(input.distanceToWaterwayM ?? 50)
  if (!Number.isFinite(rawSlope) || rawSlope < 0 || !Number.isFinite(rawWaterDist) || rawWaterDist < 0) {
    blocks.push('Invalid non-finite slopePercent or distanceToWaterwayM telemetry.')
  }
  else {
    const slope = rawSlope
    const waterDist = rawWaterDist
    if (slope >= 10 && waterDist < 10)
      blocks.push(`DueV §5(3): Slope ${slope}% >= 10% requires >= 10 m zero-application waterway buffer (current: ${waterDist} m).`)
    else if (waterDist < 4)
      blocks.push(`DueV §5(2): Minimum 4 m waterway buffer violated (current: ${waterDist} m).`)
  }

  const tempC = input.airTempC !== undefined ? Number(input.airTempC) : 12
  const windMs = input.windSpeedMs !== undefined ? Number(input.windSpeedMs) : 3
  if (!Number.isFinite(tempC) || !Number.isFinite(windMs) || windMs < 0) {
    blocks.push('Invalid non-finite airTempC or negative windSpeedMs telemetry.')
  }
  let ammoniaLossRisk: SlurrySpreadingVerdict['ammoniaLossRisk'] = 'low'
  if (!Number.isFinite(tempC) || !Number.isFinite(windMs) || windMs < 0) {
    ammoniaLossRisk = 'high'
  }
  else if (input.applicationMethod !== 'direct_injection' && (tempC >= 20 || windMs >= 6)) {
    ammoniaLossRisk = 'high'
    advisories.push(`High NH3 volatilization risk (${tempC} C, wind ${windMs} m/s): shift spreading to cool evening or use direct injection.`)
  }
  else if (tempC >= 15 || windMs >= 4.5) {
    ammoniaLossRisk = 'moderate'
    advisories.push('Moderate ammonia loss conditions: keep boom low and incorporate immediately if on bare soil.')
  }
  else {
    advisories.push('Low ammonia volatilization conditions.')
  }

  return {
    permitted: blocks.length === 0,
    inBlockingPeriod,
    incorporationDeadlineMinutes,
    ammoniaLossRisk,
    blocks,
    advisories,
  }
}
