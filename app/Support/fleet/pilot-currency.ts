import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * EASA Remote Pilot Currency, 90-Day Recency, Psychoactive/Alcohol Zero-Tolerance
 * (UAS.OPEN.060(2)(a) / LuftVO §4a), and Duty-Time Fatigue Guard
 * (UAS.SPEC.050(1)(d)-(e) & German ArbZG).
 */

export interface PilotCurrencyInput {
  pilotId: string
  operationCategory: 'open' | 'sts' | 'specific_sora'
  certificateExpiresAtIso: string
  /** Flights completed on this aircraft type within the last 90 days. */
  flightsLast90DaysOnType: number
  /** Total flight hours on this aircraft type within the last 90 days. */
  hoursLast90DaysOnType: number
  /** Mandatory emergency/abnormal procedure drill completed within the last 12 months. */
  lastEmergencyDrillDateIso: string
  /** Measured or declared blood alcohol concentration (promille). EASA & LuftVO §4a require strictly 0.0. */
  bloodAlcoholPromille: number
  /** True if impaired by psychoactive substances, fatigue, or illness (UAS.OPEN.060(2)(a)). */
  psychoactiveOrMedicalImpairment: boolean
  /** Duty hours worked in the preceding 24 hours (ArbZG §3 max 10 h). */
  dutyHoursLast24h: number
  /** Uninterrupted rest hours since previous duty period (ArbZG §5 min 11 h). */
  restHoursSinceLastDuty: number
  evaluatedAtIso?: string
}

export interface PilotCurrencyVerdict {
  standard: 'EASA-Pilot-Currency-v1'
  clearedToFly: boolean
  refresherFlightRequired: boolean
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  verdictSha256: string
}

export function evaluatePilotCurrency(input: PilotCurrencyInput): PilotCurrencyVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'Reg. (EU) 2019/947 UAS.OPEN.060(2)(a) & UAS.OPEN.070 (Fitness & 5-Year Validity)',
    'Reg. (EU) 2019/947 UAS.SPEC.050(1)(d)-(e) & AMC1 UAS.SPEC.050 (Currency & Recency)',
    'German LuftVO §4a (Zero-Tolerance Alcohol / Psychoactive Prohibition)',
    'German ArbZG §§ 3, 5 (Maximum Duty Hours & 11-Hour Rest)',
  ]

  const nowMs = input.evaluatedAtIso ? Date.parse(input.evaluatedAtIso) : Date.now()
  if (!Number.isFinite(nowMs))
    violations.push('Unreadable evaluation timestamp: pilot dispatch blocked fail-closed.')

  // 1. Alcohol & psychoactive / medical fitness (zero tolerance)
  if (!Number.isFinite(input.bloodAlcoholPromille) || input.bloodAlcoholPromille > 0) {
    violations.push(`UAS.OPEN.060(2)(a) / LuftVO §4a: zero-tolerance alcohol limit breached (${input.bloodAlcoholPromille} promille > 0.0). Pilot grounded.`)
  }
  if (input.psychoactiveOrMedicalImpairment) {
    violations.push('UAS.OPEN.060(2)(a): remote pilot declared psychoactive, medical, or acute fatigue impairment; flight prohibited.')
  }

  // 2. Duty & rest fatigue limits (ArbZG + AMC1 UAS.SPEC.050)
  if (input.dutyHoursLast24h > 10) {
    violations.push(`ArbZG §3 / UAS.SPEC.050: pilot duty hours (${input.dutyHoursLast24h} h) exceed 10.0 h daily maximum.`)
  }
  if (input.restHoursSinceLastDuty < 11) {
    violations.push(`ArbZG §5 / UAS.SPEC.050: pilot uninterrupted rest (${input.restHoursSinceLastDuty} h) is below the 11.0 h statutory minimum.`)
  }

  // 3. Certificate validity
  const certMs = Date.parse(input.certificateExpiresAtIso)
  if (!Number.isFinite(certMs) || certMs <= nowMs) {
    violations.push('UAS.OPEN.070 / UAS.SPEC.050: remote pilot competency certificate has expired.')
  }
  else if ((certMs - nowMs) / 86_400_000 <= 60) {
    warnings.push('Remote pilot competency certificate expires within 60 days; schedule renewal.')
  }

  // 4. Type recency & annual emergency procedure drill (Specific / STS)
  let refresherFlightRequired = false
  const minFlights90d = input.operationCategory === 'open' ? 1 : 3
  const minHours90d = input.operationCategory === 'open' ? 0.25 : 1.0
  if (input.flightsLast90DaysOnType < minFlights90d || input.hoursLast90DaysOnType < minHours90d) {
    refresherFlightRequired = true
    if (input.operationCategory !== 'open') {
      violations.push(`AMC1 UAS.SPEC.050(1)(d): pilot lacks 90-day currency on aircraft type (${input.flightsLast90DaysOnType} flights / ${input.hoursLast90DaysOnType} h; requires >= ${minFlights90d} flights and >= ${minHours90d} h). Complete a supervised refresher flight first.`)
    }
    else {
      warnings.push('Pilot has fewer than 1 flight / 15 min on type in the last 90 days; perform a manual proficiency check before mission.')
    }
  }

  const drillMs = Date.parse(input.lastEmergencyDrillDateIso)
  const daysSinceDrill = Number.isFinite(drillMs) ? (nowMs - drillMs) / 86_400_000 : Number.POSITIVE_INFINITY
  if (daysSinceDrill > 365 || daysSinceDrill < 0) {
    if (input.operationCategory !== 'open') {
      violations.push('UAS.SPEC.050 / SORA OSO #09: annual abnormal/emergency procedure refresher drill is overdue (> 365 days).')
    }
    else {
      warnings.push('Annual emergency/RTH drill is older than 12 months; review fail-safe procedures.')
    }
  }

  const core = {
    standard: 'EASA-Pilot-Currency-v1' as const,
    pilotId: input.pilotId.trim().slice(0, 64),
    operationCategory: input.operationCategory,
    clearedToFly: violations.length === 0,
    refresherFlightRequired,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    verdictSha256: sha256Hex(canonicalJson(core)),
  }
}
