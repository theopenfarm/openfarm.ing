import type { SecurityMessage } from './messages'
import type { SecurityMode } from './modes'
import { civilHour } from '../herding/weather'
import { renderSecurityMessage, securityMessage } from './messages'
import { resolveSecurityMode } from './modes'

/**
 * Multi-sensor trigger fusion engine for farm and property security.
 *
 * Correlates fixed thermal cameras, gate contacts, electric-fence energisers,
 * ultrasonic diesel monitors, RTK/GPS tamper tags, copper continuity loops,
 * thermal fire sensors, herd alarm posture, and Livestock Guardian Dog beacons
 * so foxes and wind do not wake the farm while real intrusions, predators,
 * theft, fire, and jamming escalate cleanly.
 */

/** Every kind of sensor a holding can register, and so every kind a trigger may name. */
export const SENSOR_KINDS = [
  'thermal_camera',
  'gate_contact',
  'fence_energiser',
  'fuel_ultrasonic',
  'rtk_tamper',
  'copper_loop',
  'machinery_tracker',
  'chemical_store',
  'fire_thermal',
  'seismic_radar',
  'acoustic_node',
  'dock_tamper',
  'ups_power',
  'guardian_collar',
  'barn_life_support',
  'battery_bms',
  'wash_bay',
  'water_trough',
  'slurry_gas',
  'silo_thermal',
  'irrigation_valve',
  'adsb_flarm',
  'rf_spectrum',
  'camera_tamper',
] as const

export type SensorKind = typeof SENSOR_KINDS[number]

export type ThreatKind
  = | 'intruder'
    | 'predator'
    | 'theft_fuel'
    | 'theft_machinery'
    | 'theft_rtk'
    | 'theft_livestock'
    | 'fence_fault'
    | 'fire_hotspot'
    | 'biosecurity'
    | 'jamming'
    | 'power_cut'
    | 'vandalism'
    | 'barn_life_support'
    | 'battery_thermal_runaway'
    | 'rogue_drone'
    | 'gnss_spoof'
    | 'duress_coercion'
    | 'gate_stuck_open'
    | 'irrigation_sabotage'
    | 'chemical_breach'

export type VerificationPlatform = 'none' | 'fixed_only' | 'drone' | 'ofr1_rover' | 'dual_air_ground'

export interface SensorTriggerSignal {
  sensorId?: number
  sensorName: string
  kind: SensorKind
  zoneLabel: string
  /** Classified subject, e.g. 'human', 'unknown_vehicle', 'wolf', 'wild_boar', 'fox', 'hay_hotspot'. */
  subject?: string
  /** Detector confidence 0..1. */
  confidence: number
  /** Numeric reading, e.g. fuel drop L/min, fence kV, temperature C, headcount delta. */
  readingValue?: number
  readingUnit?: string
  /** True when the sensor is inside a covered barn, shed, or greenhouse aisle. */
  indoorOrCovered?: boolean
  /** Optional detected BLE/UWB/ANPR identifier for authorized-presence matching. */
  matchedIdentifier?: string
  /** Timestamp ISO string. */
  observedAt?: string
}

export interface AuthorizedPresenceRecord {
  id?: number
  label: string
  kind: 'staff_fob' | 'farm_vehicle' | 'guardian_dog' | 'delivery_pass' | 'contractor_pass'
  identifier: string
  gateScope?: string
  validFrom?: string | null
  validUntil?: string | null
  revokedAt?: string | null
}

export interface SiteWeatherSnapshot {
  windSpeedMs?: number
  rainMmH?: number
  visibilityM?: number
  localHour?: number
}

export interface NightLaunchCompliance {
  soraPermitValid: boolean
  nightStrobeVerified: boolean
  gdprSignageVerified: boolean
  privacyMaskDigestValid: boolean
}

export interface FusionDecision {
  suppressed: boolean
  suppressionReason?: string
  threatKind: ThreatKind
  subject: string
  severity: 'low' | 'medium' | 'high' | 'critical'
  escalationTier: 1 | 2 | 3
  fusedConfidence: number
  verificationPlatform: VerificationPlatform
  platformReason: string
  corroboratingSensors: number
  suggestHerdContainment: boolean
  summary: string
  advisories: string[]
  /** The same sentences as key and values, for a page to show in its own language. */
  messages: {
    suppressionReason?: SecurityMessage
    platformReason: SecurityMessage
    summary: SecurityMessage
    advisories: SecurityMessage[]
  }
}

const PREDATOR_SUBJECTS = new Set(['wolf', 'wild_boar', 'fox', 'stray_dog', 'badger', 'lynx', 'raptor', 'corvid_flock'])
const BIOSECURITY_SUBJECTS = new Set(['wild_boar_pig_perimeter', 'wild_waterfowl_poultry', 'unlogged_biosecurity_vehicle'])
const CRITICAL_ALWAYS_KINDS = new Set<SensorKind>([
  'fire_thermal',
  'rtk_tamper',
  'fuel_ultrasonic',
  'copper_loop',
  'chemical_store',
  'dock_tamper',
  'ups_power',
  'fence_energiser',
  'barn_life_support',
  'battery_bms',
  'slurry_gas',
  'silo_thermal',
  'rf_spectrum',
  'camera_tamper',
])

function clamp01(value: number): number {
  if (!Number.isFinite(value))
    return 0
  return Math.max(0, Math.min(1, value))
}

function isPresenceActive(record: AuthorizedPresenceRecord, zoneLabel: string, now: Date): boolean {
  if (record.revokedAt)
    return false
  const nowMs = now.getTime()
  if (record.validFrom) {
    const start = new Date(record.validFrom).getTime()
    if (Number.isFinite(start) && nowMs < start)
      return false
  }
  if (record.validUntil) {
    const end = new Date(record.validUntil).getTime()
    if (Number.isFinite(end) && nowMs > end)
      return false
  }
  const scope = (record.gateScope ?? '').trim().toLowerCase()
  if (scope && scope !== 'all gates' && scope !== 'all' && scope !== zoneLabel.trim().toLowerCase())
    return false
  return true
}

function matchAuthorizedPresence(
  signals: readonly SensorTriggerSignal[],
  presences: readonly AuthorizedPresenceRecord[],
  now: Date,
): AuthorizedPresenceRecord | null {
  for (const signal of signals) {
    const token = signal.matchedIdentifier?.trim().toLowerCase()
    if (!token)
      continue
    for (const presence of presences) {
      if (presence.identifier.trim().toLowerCase() === token && isPresenceActive(presence, signal.zoneLabel, now))
        return presence
    }
  }
  return null
}

function classifyThreat(signals: readonly SensorTriggerSignal[]): { threatKind: ThreatKind, subject: string } {
  const kinds = new Set(signals.map(s => s.kind))
  const subjects = signals.map(s => String(s.subject ?? '').trim().toLowerCase()).filter(Boolean)

  if (kinds.has('fire_thermal') || subjects.some(s => s.includes('fire') || s.includes('hotspot') || s.includes('smoke')))
    return { threatKind: 'fire_hotspot', subject: subjects.find(s => s.includes('hotspot') || s.includes('fire')) || 'thermal_hotspot' }

  if (subjects.some(s => s.includes('jamming') || s.includes('rf_noise') || s.includes('comms_loss')))
    return { threatKind: 'jamming', subject: 'rf_or_cellular_jamming' }

  if (kinds.has('ups_power') && !kinds.has('thermal_camera') && !kinds.has('gate_contact'))
    return { threatKind: 'power_cut', subject: 'mains_power_loss' }

  if (kinds.has('battery_bms'))
    return { threatKind: 'battery_thermal_runaway', subject: subjects[0] || 'dock_battery_thermal_runaway' }

  // Slurry gas kills whoever walks into it. Called a fire, it would send people in to look.
  if (kinds.has('slurry_gas'))
    return { threatKind: 'barn_life_support', subject: subjects[0] || 'slurry_h2s_spike' }

  if (kinds.has('barn_life_support'))
    return { threatKind: 'barn_life_support', subject: subjects[0] || 'barn_ventilation_or_cooling_fault' }

  if (kinds.has('silo_thermal'))
    return { threatKind: 'fire_hotspot', subject: subjects[0] || 'grain_silo_heating' }

  if (kinds.has('water_trough'))
    return { threatKind: 'barn_life_support', subject: subjects[0] || 'water_trough_failure' }

  if (kinds.has('wash_bay'))
    return { threatKind: 'biosecurity', subject: subjects[0] || 'wash_bay_bypass' }

  if (kinds.has('irrigation_valve'))
    return { threatKind: 'irrigation_sabotage', subject: subjects[0] || 'unauthorized_irrigation_valve_or_pressure_drop' }

  if (kinds.has('camera_tamper'))
    return { threatKind: 'vandalism', subject: subjects[0] || 'camera_blinding_or_occlusion' }

  if (kinds.has('rf_spectrum') || subjects.some(s => s.includes('rogue_drone')))
    return { threatKind: 'rogue_drone', subject: subjects[0] || 'unauthorized_third_party_uas' }

  if (subjects.some(s => s.includes('gnss_spoof')))
    return { threatKind: 'gnss_spoof', subject: 'gnss_spoof_or_ntrip_drift' }

  if (subjects.some(s => s.includes('duress')))
    return { threatKind: 'duress_coercion', subject: 'silent_duress_disarm' }

  if (subjects.some(s => s.includes('gate_stuck')))
    return { threatKind: 'gate_stuck_open', subject: 'gate_failed_to_close_after_passage' }

  if (kinds.has('rtk_tamper'))
    return { threatKind: 'theft_rtk', subject: 'rtk_receiver_tamper' }

  if (kinds.has('fuel_ultrasonic'))
    return { threatKind: 'theft_fuel', subject: 'diesel_siphon_anomaly' }

  if (kinds.has('copper_loop'))
    return { threatKind: 'vandalism', subject: 'copper_or_inverter_cut' }

  if (kinds.has('machinery_tracker'))
    return { threatKind: 'theft_machinery', subject: subjects[0] || 'unauthorized_machinery_movement' }

  const bioMatch = subjects.find(s => BIOSECURITY_SUBJECTS.has(s))
  if (bioMatch)
    return { threatKind: 'biosecurity', subject: bioMatch }

  // Livestock rustling correlation: trailer/vehicle at pasture gate + fence drop or headcount loss.
  const hasVehicle = subjects.some(s => s.includes('vehicle') || s.includes('trailer') || s.includes('van') || s.includes('lorry'))
  if (hasVehicle && (kinds.has('fence_energiser') || subjects.some(s => s.includes('headcount_drop') || s.includes('livestock'))))
    return { threatKind: 'theft_livestock', subject: 'suspected_livestock_rustling' }

  const predator = subjects.find(s => PREDATOR_SUBJECTS.has(s))
  if (predator)
    return { threatKind: 'predator', subject: predator }

  if (kinds.has('fence_energiser'))
    return { threatKind: 'fence_fault', subject: subjects[0] || 'electric_fence_voltage_drop' }

  if (kinds.has('chemical_store'))
    return { threatKind: 'chemical_breach', subject: subjects[0] || 'chemical_or_fertiliser_store_entry' }

  if (kinds.has('dock_tamper'))
    return { threatKind: 'intruder', subject: 'dock_tamper' }

  return {
    threatKind: 'intruder',
    subject: subjects[0] || (hasVehicle ? 'unknown_vehicle' : 'unidentified_person'),
  }
}

function chooseVerificationPlatform(
  signals: readonly SensorTriggerSignal[],
  threatKind: ThreatKind,
  weather: SiteWeatherSnapshot | undefined,
  compliance: NightLaunchCompliance | undefined,
  isNight: boolean,
): { platform: VerificationPlatform, reason: SecurityMessage, advisories: SecurityMessage[] } {
  const advisories: SecurityMessage[] = []
  const indoor = signals.some(s => s.indoorOrCovered)
  const highWind = (weather?.windSpeedMs ?? 0) > 12
  const heavyRain = (weather?.rainMmH ?? 0) > 10
  const lowVis = weather?.visibilityM != null && weather.visibilityM < 200
  const droneWeatherBlocked = highWind || heavyRain || lowVis

  if (threatKind === 'power_cut') {
    return {
      platform: 'fixed_only',
      reason: securityMessage('reasonPowerCut'),
      advisories,
    }
  }

  if (threatKind === 'jamming' || threatKind === 'gnss_spoof' || threatKind === 'battery_thermal_runaway') {
    advisories.push(securityMessage(threatKind === 'battery_thermal_runaway' ? 'advisoryBatteryRunaway' : 'advisoryJamming'))
    return {
      platform: 'fixed_only',
      reason: securityMessage(threatKind === 'battery_thermal_runaway' ? 'reasonBatteryRunaway' : 'reasonJamming'),
      advisories,
    }
  }

  if (threatKind === 'rogue_drone') {
    advisories.push(securityMessage('advisoryCounterUas'))
    return {
      platform: 'fixed_only',
      reason: securityMessage('reasonRogueDrone'),
      advisories,
    }
  }

  if (threatKind === 'barn_life_support') {
    advisories.push(securityMessage('advisoryLifeSupport'))
    return {
      platform: 'ofr1_rover',
      reason: securityMessage('reasonBarnLifeSupport'),
      advisories,
    }
  }

  const complianceReady = !compliance || (
    compliance.privacyMaskDigestValid
    && compliance.gdprSignageVerified
    && (!isNight || (compliance.soraPermitValid && compliance.nightStrobeVerified))
  )

  if (!complianceReady) {
    advisories.push(securityMessage('advisoryPermitGate'))
    return {
      platform: 'ofr1_rover',
      reason: securityMessage('reasonPermitGate'),
      advisories,
    }
  }

  if (droneWeatherBlocked) {
    const cause = { phrase: highWind ? 'causeHighWind' : heavyRain ? 'causeHeavyRain' : 'causeDenseFog' } as const
    advisories.push(securityMessage('advisoryWeatherGrounded', { cause }))
    return {
      platform: 'ofr1_rover',
      reason: securityMessage('reasonWeatherFallback', { cause }),
      advisories,
    }
  }

  if (indoor) {
    return {
      platform: 'dual_air_ground',
      reason: securityMessage('reasonIndoor'),
      advisories,
    }
  }

  if (threatKind === 'fire_hotspot' || threatKind === 'theft_livestock' || threatKind === 'theft_rtk' || threatKind === 'theft_fuel') {
    return {
      platform: 'dual_air_ground',
      reason: securityMessage('reasonPriorityAsset'),
      advisories,
    }
  }

  return {
    platform: 'drone',
    reason: securityMessage('reasonDefaultDrone'),
    advisories,
  }
}

type DecisionFigures = Omit<FusionDecision, 'suppressionReason' | 'platformReason' | 'summary' | 'advisories' | 'messages'>

/** A decision whose sentences are written once, as messages, and in English from them. */
function decision(figures: DecisionFigures, messages: FusionDecision['messages']): FusionDecision {
  return {
    ...figures,
    ...(messages.suppressionReason ? { suppressionReason: renderSecurityMessage(messages.suppressionReason) } : {}),
    platformReason: renderSecurityMessage(messages.platformReason),
    summary: renderSecurityMessage(messages.summary),
    advisories: messages.advisories.map(message => renderSecurityMessage(message)),
    messages,
  }
}

/** Zone, sensor and pass names as the farm recorded them; a page may show the demonstration scenarios' translation. */
function farmData(...names: string[]): { data: string[] } {
  return { data: names }
}

/**
 * Fuse one or more correlated perimeter/asset triggers into a single actionable
 * security decision with false-alarm suppression and platform selection.
 */
export function fuseSecurityTriggers(input: {
  signals: readonly SensorTriggerSignal[]
  mode?: SecurityMode | string
  presences?: readonly AuthorizedPresenceRecord[]
  weather?: SiteWeatherSnapshot
  compliance?: NightLaunchCompliance
  now?: Date
}): FusionDecision {
  const now = input.now ?? new Date()
  const policy = resolveSecurityMode(input.mode)
  const signals = input.signals.length > 0
    ? input.signals
    : [{ sensorName: 'Unknown sensor', kind: 'thermal_camera' as const, zoneLabel: 'Yard', confidence: 0 }]

  const presences = input.presences ?? []
  const { threatKind, subject } = classifyThreat(signals)
  const hasCriticalAssetTrigger = signals.some(s => CRITICAL_ALWAYS_KINDS.has(s.kind))

  // Check guardian-dog collar presence: never deter our own Livestock Guardian
  // Dogs, and if another predator signal is also present, count the dog's alert
  // as corroboration instead of suppressing the predator!
  const guardianSignalOnly = signals.every(s => s.kind === 'guardian_collar' || s.subject === 'guardian_dog')
  const matchedPresence = matchAuthorizedPresence(signals, presences, now)

  if (guardianSignalOnly || (matchedPresence?.kind === 'guardian_dog' && threatKind !== 'predator')) {
    const label = matchedPresence?.label ? farmData(matchedPresence.label) : { phrase: 'collarBeacon' as const }
    return decision({
      suppressed: true,
      threatKind: 'predator',
      subject: 'guardian_dog',
      severity: 'low',
      escalationTier: 1,
      fusedConfidence: 0.99,
      verificationPlatform: 'none',
      corroboratingSensors: signals.length,
      suggestHerdContainment: false,
    }, {
      suppressionReason: securityMessage('suppressedGuardianDog', { label }),
      platformReason: securityMessage('reasonGuardianDog'),
      summary: securityMessage('summaryGuardianDog', { label }),
      advisories: [],
    })
  }

  // Authorized staff fob, farm vehicle, or active time-window delivery pass.
  if (matchedPresence && !hasCriticalAssetTrigger && threatKind !== 'fire_hotspot' && threatKind !== 'predator') {
    const allowedInMode = matchedPresence.kind === 'delivery_pass'
      || matchedPresence.kind === 'contractor_pass'
      || matchedPresence.kind === 'staff_fob'
      || (matchedPresence.kind === 'farm_vehicle' && (policy.allowAfterHoursHarvestTraffic || policy.id !== 'away_holiday'))

    if (allowedInMode) {
      return decision({
        suppressed: true,
        threatKind,
        subject,
        severity: 'low',
        escalationTier: 1,
        fusedConfidence: 0.98,
        verificationPlatform: 'none',
        corroboratingSensors: signals.length,
        suggestHerdContainment: false,
      }, {
        suppressionReason: securityMessage('suppressedAuthorized', { kind: { enum: 'presenceKind', value: matchedPresence.kind }, label: farmData(matchedPresence.label) }),
        platformReason: securityMessage('reasonAllowlisted'),
        summary: securityMessage('summaryAuthorizedArrival', { label: farmData(matchedPresence.label), zone: farmData(signals[0]!.zoneLabel) }),
        advisories: [],
      })
    }
  }

  // Working-day routine yard motion suppression.
  if (policy.suppressYardMotion && !hasCriticalAssetTrigger && threatKind === 'intruder') {
    const mode = { enum: 'securityMode', value: policy.id } as const
    return decision({
      suppressed: true,
      threatKind,
      subject,
      severity: 'low',
      escalationTier: 1,
      fusedConfidence: clamp01(Math.max(...signals.map(s => s.confidence))),
      verificationPlatform: 'fixed_only',
      corroboratingSensors: signals.length,
      suggestHerdContainment: false,
    }, {
      suppressionReason: securityMessage('suppressedWorkingDay', { mode }),
      platformReason: securityMessage('reasonRoutineDaytime'),
      summary: securityMessage('summaryDaytimeMotion', { zone: farmData(signals[0]!.zoneLabel), mode }),
      advisories: [],
    })
  }

  // Noisy-OR probability fusion across distinct sensors.
  const distinctSensors = new Set(signals.map(s => `${s.kind}:${s.sensorName}`)).size
  let complement = 1
  for (const signal of signals)
    complement *= (1 - clamp01(signal.confidence))
  let fusedConfidence = Number((1 - complement).toFixed(3))

  // Corroboration bonus when 2+ independent modalities agree (e.g. gate + thermal + acoustic).
  const distinctModalities = new Set(signals.map(s => s.kind)).size
  if (distinctModalities >= 2)
    fusedConfidence = Math.min(0.995, Number((fusedConfidence + 0.06).toFixed(3)))

  // Single low-confidence camera blip (fox/branch) stays silent Tier 1.
  const lowConfidenceNoise = distinctModalities === 1
    && !hasCriticalAssetTrigger
    && fusedConfidence < policy.wakeConfidenceThreshold

  const criticalThreat = threatKind === 'fire_hotspot'
    || threatKind === 'barn_life_support'
    || threatKind === 'battery_thermal_runaway'
    || threatKind === 'duress_coercion'
    || threatKind === 'gnss_spoof'
    || threatKind === 'chemical_breach'
    || threatKind === 'theft_livestock'
    || threatKind === 'theft_rtk'
    || threatKind === 'theft_fuel'
    || threatKind === 'theft_machinery'
    || threatKind === 'jamming'
    || (threatKind === 'predator' && (subject === 'wolf' || policy.id === 'lambing_calving'))

  const severity: FusionDecision['severity'] = lowConfidenceNoise
    ? 'low'
    : criticalThreat
      ? 'critical'
      : (distinctModalities >= 2 || threatKind === 'intruder' || threatKind === 'fence_fault' || threatKind === 'biosecurity' || threatKind === 'rogue_drone' || threatKind === 'gate_stuck_open' || threatKind === 'irrigation_sabotage')
          ? 'high'
          : 'medium'

  const alwaysBypassQuietTier3 = threatKind === 'barn_life_support'
    || threatKind === 'battery_thermal_runaway'
    || threatKind === 'fire_hotspot'
    || threatKind === 'duress_coercion'
    || threatKind === 'chemical_breach'

  const escalationTier: 1 | 2 | 3 = lowConfidenceNoise
    ? 1
    : (alwaysBypassQuietTier3 || (severity === 'critical' && policy.autoEscalateUnacknowledged))
        ? 3
        : 2

  const hour = input.weather?.localHour ?? civilHour(now)
  const isNight = hour >= 20 || hour < 6
  const platformPick = lowConfidenceNoise
    ? { platform: 'fixed_only' as const, reason: securityMessage('reasonLowConfidence'), advisories: [] as SecurityMessage[] }
    : chooseVerificationPlatform(signals, threatKind, input.weather, input.compliance, isNight)

  const suggestHerdContainment = threatKind === 'fence_fault' || threatKind === 'theft_livestock'
  const zone = farmData(signals[0]!.zoneLabel)
  const sensors = farmData(...[...new Set(signals.map(s => s.sensorName))].slice(0, 3))
  const subjectLabel = { enum: 'securitySubject', value: subject } as const

  const summary = lowConfidenceNoise
    ? securityMessage('summaryLowConfidence', { subject: subjectLabel, zone, sensors })
    : securityMessage(distinctModalities === 1 ? 'summaryConfirmedOne' : 'summaryConfirmedOther', {
        severity: { enum: 'incidentSeverity', value: severity },
        threat: { enum: 'threatKind', value: threatKind },
        subject: subjectLabel,
        zone,
        count: distinctModalities,
        sensors,
      })

  return decision({
    suppressed: false,
    threatKind,
    subject,
    severity,
    escalationTier,
    fusedConfidence,
    verificationPlatform: platformPick.platform,
    corroboratingSensors: distinctSensors,
    suggestHerdContainment,
  }, {
    platformReason: platformPick.reason,
    summary,
    advisories: platformPick.advisories,
  })
}
