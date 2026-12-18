import type { DeterrenceHistoryEntry, DeterrencePlan, DeterrenceSpecies, ProtectedSpeciesRule, QuietZoneSector } from './deterrence'
import type { AuthorizedPresenceRecord, FusionDecision, NightLaunchCompliance, SensorTriggerSignal, SiteWeatherSnapshot } from './fusion'
import type { SecurityMode } from './modes'
import type { IncidentEvidenceManifest, PrivacyMaskPolygon } from './privacy'
import type { SecurityMapPoint } from './securitymap'
import { planNonLethalResponse } from './deterrence'
import { fuseSecurityTriggers } from './fusion'
import { buildSecurityEvidenceManifest, computeZoneDigest, sha256Hex } from './privacy'
import { renderSecurityMap } from './securitymap'

/**
 * Deterministic Farm & Property Security Playground.
 *
 * Mirrors `/playground/herding`: every reading, fusion confidence, standoff
 * envelope, privacy-mask digest, and compliance check on the page is produced
 * by the exact production security modules (`fusion.ts`, `deterrence.ts`,
 * `privacy.ts`, `securitymap.ts`).
 */

export interface SecurityScenario {
  slug: string
  name: string
  category: 'intrusion' | 'predator' | 'asset_theft' | 'hazard' | 'resilience'
  brief: string
  mode: SecurityMode
  signals: SensorTriggerSignal[]
  presences: AuthorizedPresenceRecord[]
  weather: SiteWeatherSnapshot
  compliance: NightLaunchCompliance
  deterrenceSpecies?: DeterrenceSpecies
  quietZones: QuietZoneSector[]
  protectedRules: ProtectedSpeciesRule[]
  deterrenceHistory: DeterrenceHistoryEntry[]
  propertyBoundary: [number, number][]
  privacyMasks: PrivacyMaskPolygon[]
  points: SecurityMapPoint[]
  droneTrack?: [number, number][]
  roverTrack?: [number, number][]
  standoffRing?: { cx: number, cy: number, r: number, label: string }
  acousticCone?: { origin: [number, number], bearingDeg: number, spreadDeg: number, length: number }
}

const PROPERTY_RING: [number, number][] = [[0.14, 0.16], [0.86, 0.16], [0.86, 0.84], [0.14, 0.84]]
const STANDARD_MASKS: PrivacyMaskPolygon[] = [
  {
    label: 'Public road (masked)',
    kind: 'public_road',
    ring: [[0.03, 0.03], [0.97, 0.03], [0.97, 0.13], [0.03, 0.13]],
  },
  {
    label: 'Neighbour house (masked)',
    kind: 'neighbour_house',
    ring: [[0.88, 0.56], [0.98, 0.56], [0.98, 0.84], [0.88, 0.84]],
  },
]
const STANDARD_QUIET_ZONES: QuietZoneSector[] = [
  { label: 'East neighbour', bearingDeg: 115, halfWidthDeg: 30, distanceM: 280 },
]
const READY_COMPLIANCE: NightLaunchCompliance = {
  soraPermitValid: true,
  nightStrobeVerified: true,
  gdprSignageVerified: true,
  privacyMaskDigestValid: true,
}

export const SECURITY_SCENARIOS: readonly SecurityScenario[] = [
  {
    slug: 'yard-intruder-diesel',
    name: '02:15 yard van & diesel siphon',
    category: 'asset_theft',
    brief: 'An unknown van enters the back gate at 02:15 while ultrasonic fuel-tank telemetry flags a sudden 18 L/min diesel drop. Multi-sensor fusion escalates to Tier 3 while the docked drone locks onto observation-only standoff (30 m / 35 m AGL) clipped strictly inside the property line.',
    mode: 'night_armed',
    signals: [
      { sensorName: 'Back gate contact', kind: 'gate_contact', zoneLabel: 'North yard gate', subject: 'unknown_vehicle', confidence: 0.91 },
      { sensorName: 'Yard thermal mast', kind: 'thermal_camera', zoneLabel: 'Fuel bay', subject: 'human', confidence: 0.94 },
      { sensorName: 'Diesel tank ultrasonic', kind: 'fuel_ultrasonic', zoneLabel: 'Fuel bay', subject: 'diesel_siphon_anomaly', confidence: 0.97, readingValue: -18, readingUnit: 'L/min' },
    ],
    presences: [],
    weather: { windSpeedMs: 4.2, rainMmH: 0, visibilityM: 5000, localHour: 2 },
    compliance: READY_COMPLIANCE,
    deterrenceSpecies: 'human',
    quietZones: STANDARD_QUIET_ZONES,
    protectedRules: [],
    deterrenceHistory: [],
    propertyBoundary: PROPERTY_RING,
    privacyMasks: STANDARD_MASKS,
    points: [
      { x: 0.34, y: 0.24, label: 'Back gate', kind: 'trigger' },
      { x: 0.44, y: 0.44, label: 'Diesel bay (van)', kind: 'threat' },
      { x: 0.22, y: 0.72, label: 'Dock + UPS', kind: 'dock' },
      { x: 0.56, y: 0.34, label: 'Drone (35 m AGL standoff)', kind: 'drone' },
      { x: 0.38, y: 0.58, label: 'OFR-1 rover', kind: 'rover' },
    ],
    droneTrack: [[0.22, 0.72], [0.52, 0.52], [0.56, 0.34]],
    roverTrack: [[0.22, 0.72], [0.30, 0.64], [0.38, 0.58]],
    standoffRing: { cx: 0.44, cy: 0.44, r: 0.14, label: '30 m observation-only standoff (GewO §34a)' },
  },
  {
    slug: 'wolf-lambing-paddock',
    name: 'Wolf approach near lambing ewes',
    category: 'predator',
    brief: 'A wolf tests the west paddock fence during lambing season. The farm guardian dog collar beacon corroborates the threat without being deterred, while Lambing Mode mutes loud acoustics and dispatches a quiet, varied-bearing visual cue from 35 m standoff.',
    mode: 'lambing_calving',
    signals: [
      { sensorName: 'West thermal fence cam', kind: 'thermal_camera', zoneLabel: 'Lambing paddock', subject: 'wolf', confidence: 0.89 },
      { sensorName: 'Kangal collar #1', kind: 'guardian_collar', zoneLabel: 'Lambing paddock', subject: 'guardian_dog', confidence: 0.92, matchedIdentifier: 'HSH-KANGAL-01' },
      { sensorName: 'Paddock acoustic node', kind: 'acoustic_node', zoneLabel: 'Lambing paddock', subject: 'wolf', confidence: 0.84 },
    ],
    presences: [
      { label: 'Boz (Kangal HSH)', kind: 'guardian_dog', identifier: 'HSH-KANGAL-01', gateScope: 'All gates' },
    ],
    weather: { windSpeedMs: 5.5, rainMmH: 0, visibilityM: 4000, localHour: 23 },
    compliance: READY_COMPLIANCE,
    deterrenceSpecies: 'wolf',
    quietZones: STANDARD_QUIET_ZONES,
    protectedRules: [
      { species: 'wolf', strictlyProtected: true, writtenPermitGranted: true },
    ],
    deterrenceHistory: [
      { species: 'wolf', cue: 'modulated_spotlight_sweep', approachBearingDeg: 270, departureSeconds: 18, departed: true },
    ],
    propertyBoundary: PROPERTY_RING,
    privacyMasks: STANDARD_MASKS,
    points: [
      { x: 0.21, y: 0.46, label: 'Wolf at fence', kind: 'threat' },
      { x: 0.34, y: 0.52, label: 'Kangal HSH (protected)', kind: 'guardian_dog' },
      { x: 0.55, y: 0.58, label: 'Lambing ewes', kind: 'sensor' },
      { x: 0.22, y: 0.72, label: 'Dock', kind: 'dock' },
      { x: 0.32, y: 0.35, label: 'Drone (quiet visual cue)', kind: 'drone' },
    ],
    droneTrack: [[0.22, 0.72], [0.28, 0.54], [0.32, 0.35]],
    standoffRing: { cx: 0.21, cy: 0.46, r: 0.13, label: '35 m zero-contact wolf standoff' },
  },
  {
    slug: 'boar-fence-breach',
    name: 'Wild boar sounder & electric fence drop',
    category: 'predator',
    brief: 'Electric fence loop voltage drops from 7.2 kV to 0.4 kV as wild boar push under the south hedge. Closed-loop anti-habituation selects a fresh approach bearing and shapes the directional acoustic cue away from the east neighbour during Nachtruhe.',
    mode: 'night_armed',
    signals: [
      { sensorName: 'South fence energiser', kind: 'fence_energiser', zoneLabel: 'South maize edge', subject: 'wild_boar', confidence: 0.93, readingValue: 0.4, readingUnit: 'kV' },
      { sensorName: 'South hedge thermal', kind: 'thermal_camera', zoneLabel: 'South maize edge', subject: 'wild_boar', confidence: 0.91 },
    ],
    presences: [],
    weather: { windSpeedMs: 4.0, rainMmH: 0, visibilityM: 5000, localHour: 1 },
    compliance: READY_COMPLIANCE,
    deterrenceSpecies: 'wild_boar',
    quietZones: STANDARD_QUIET_ZONES,
    protectedRules: [],
    deterrenceHistory: [
      { species: 'wild_boar', cue: 'modulated_spotlight_sweep', approachBearingDeg: 210, departureSeconds: 32, departed: true },
    ],
    propertyBoundary: PROPERTY_RING,
    privacyMasks: STANDARD_MASKS,
    points: [
      { x: 0.48, y: 0.76, label: 'Boar breach (0.4 kV)', kind: 'threat' },
      { x: 0.22, y: 0.72, label: 'Dock', kind: 'dock' },
      { x: 0.46, y: 0.62, label: 'Drone (58 dB inward)', kind: 'drone' },
    ],
    droneTrack: [[0.22, 0.72], [0.36, 0.66], [0.46, 0.62]],
    standoffRing: { cx: 0.48, cy: 0.76, r: 0.11, label: '25 m non-lethal boar standoff' },
    acousticCone: { origin: [0.46, 0.62], bearingDeg: 225, spreadDeg: 40, length: 0.22 },
  },
  {
    slug: 'authorized-milk-tanker',
    name: '04:45 milk tanker (delivery pass)',
    category: 'intrusion',
    brief: 'A dairy tanker arrives at the North Gate inside its scheduled 04:30-05:15 delivery pass window. Authorized-presence matching suppresses the alarm and drone launch, logging a clean diary entry without waking the farmer.',
    mode: 'night_armed',
    signals: [
      { sensorName: 'North gate contact', kind: 'gate_contact', zoneLabel: 'North yard gate', subject: 'vehicle', confidence: 0.96, matchedIdentifier: 'DAIRY-PASS-0445' },
      { sensorName: 'Gate ANPR + thermal', kind: 'thermal_camera', zoneLabel: 'North yard gate', subject: 'vehicle', confidence: 0.95, matchedIdentifier: 'DAIRY-PASS-0445' },
    ],
    presences: [
      {
        label: 'Molkerei tanker (scheduled 04:30-05:15)',
        kind: 'delivery_pass',
        identifier: 'DAIRY-PASS-0445',
        gateScope: 'North yard gate',
        validFrom: '2026-12-17T04:00:00.000Z',
        validUntil: '2026-12-17T05:30:00.000Z',
      },
    ],
    weather: { windSpeedMs: 3.0, rainMmH: 0, visibilityM: 5000, localHour: 4 },
    compliance: READY_COMPLIANCE,
    quietZones: STANDARD_QUIET_ZONES,
    protectedRules: [],
    deterrenceHistory: [],
    propertyBoundary: PROPERTY_RING,
    privacyMasks: STANDARD_MASKS,
    points: [
      { x: 0.34, y: 0.24, label: 'North gate (allowlisted)', kind: 'guardian_dog' },
      { x: 0.22, y: 0.72, label: 'Dock (stayed idle)', kind: 'dock' },
    ],
  },
  {
    slug: 'barn-hay-fire',
    name: 'Hay barn spontaneous-combustion hotspot',
    category: 'hazard',
    brief: 'A radiometric thermal node inside the hay barn flags a 74 C internal bale hotspot at 03:10 hours before ignition. Dual air/ground response sends OFR-1 into the covered barn aisle while the drone holds exterior thermal watch.',
    mode: 'night_armed',
    signals: [
      { sensorName: 'Hay barn radiometric thermal', kind: 'fire_thermal', zoneLabel: 'East hay barn', subject: 'hay_hotspot', confidence: 0.98, readingValue: 74, readingUnit: 'C', indoorOrCovered: true },
    ],
    presences: [],
    weather: { windSpeedMs: 3.5, rainMmH: 0, visibilityM: 5000, localHour: 3 },
    compliance: READY_COMPLIANCE,
    quietZones: STANDARD_QUIET_ZONES,
    protectedRules: [],
    deterrenceHistory: [],
    propertyBoundary: PROPERTY_RING,
    privacyMasks: STANDARD_MASKS,
    points: [
      { x: 0.68, y: 0.42, label: '74 C bale hotspot', kind: 'threat' },
      { x: 0.22, y: 0.72, label: 'Dock', kind: 'dock' },
      { x: 0.56, y: 0.48, label: 'OFR-1 inside barn aisle', kind: 'rover' },
      { x: 0.62, y: 0.28, label: 'Drone roof thermal watch', kind: 'drone' },
    ],
    droneTrack: [[0.22, 0.72], [0.46, 0.46], [0.62, 0.28]],
    roverTrack: [[0.22, 0.72], [0.42, 0.60], [0.56, 0.48]],
  },
  {
    slug: 'fog-rover-fallback',
    name: 'Dense fog RTK theft -> OFR-1 rover fallback',
    category: 'resilience',
    brief: 'A tamper tag triggers on a tractor RTK dome in 80 m freezing fog. Because low visibility grounds aerial flight, OpenFarming automatically dispatches the LiDAR-equipped OFR-1 ground rover to confirm the machinery bay.',
    mode: 'night_armed',
    signals: [
      { sensorName: 'StarFire RTK tamper tag', kind: 'rtk_tamper', zoneLabel: 'Machinery shed', subject: 'rtk_receiver_tamper', confidence: 0.96, indoorOrCovered: true },
      { sensorName: 'Shed mmWave radar', kind: 'seismic_radar', zoneLabel: 'Machinery shed', subject: 'human', confidence: 0.91, indoorOrCovered: true },
    ],
    presences: [],
    weather: { windSpeedMs: 2.0, rainMmH: 0, visibilityM: 80, localHour: 1 },
    compliance: READY_COMPLIANCE,
    deterrenceSpecies: 'human',
    quietZones: STANDARD_QUIET_ZONES,
    protectedRules: [],
    deterrenceHistory: [],
    propertyBoundary: PROPERTY_RING,
    privacyMasks: STANDARD_MASKS,
    points: [
      { x: 0.58, y: 0.64, label: 'RTK mount tamper', kind: 'threat' },
      { x: 0.22, y: 0.72, label: 'Dock (drone grounded: fog)', kind: 'dock' },
      { x: 0.44, y: 0.68, label: 'OFR-1 LiDAR fallback', kind: 'rover' },
    ],
    roverTrack: [[0.22, 0.72], [0.34, 0.70], [0.44, 0.68]],
    standoffRing: { cx: 0.58, cy: 0.64, r: 0.12, label: 'Controlled stop envelope (ISO 18497)' },
  },
  {
    slug: 'jammer-sabotage',
    name: 'Organised GSM/GNSS jammer & mains cut',
    category: 'resilience',
    brief: 'Exterior mains power drops and cellular links disappear simultaneously during night armed mode. The cloud heartbeat watchdog raises a Critical Jamming alert while aerial launch stays locked down to prevent spoofed off-boundary flight.',
    mode: 'away_holiday',
    signals: [
      { sensorName: 'Yard UPS monitor', kind: 'ups_power', zoneLabel: 'Main breaker + dock', subject: 'mains_power_loss', confidence: 0.99 },
      { sensorName: 'Edge heartbeat watchdog', kind: 'dock_tamper', zoneLabel: 'Main breaker + dock', subject: 'rf_or_cellular_jamming', confidence: 0.95 },
    ],
    presences: [],
    weather: { windSpeedMs: 6.0, rainMmH: 0, visibilityM: 5000, localHour: 2 },
    compliance: READY_COMPLIANCE,
    quietZones: STANDARD_QUIET_ZONES,
    protectedRules: [],
    deterrenceHistory: [],
    propertyBoundary: PROPERTY_RING,
    privacyMasks: STANDARD_MASKS,
    points: [
      { x: 0.22, y: 0.72, label: 'Dock on LiFePO4 UPS (held)', kind: 'threat' },
      { x: 0.34, y: 0.24, label: 'LoRaWAN out-of-band relay', kind: 'trigger' },
    ],
  },
  {
    slug: 'gnss-spoof-ntrip-drift',
    name: 'SDR GNSS spoof & NTRIP base drift',
    category: 'resilience',
    brief: 'Multi-constellation GNSS diverges 4.8 m/s from IMU and optical flow while an NTRIP caster drifts beyond 0.25 m. OpenFarming immediately holds aerial launch, inflates boundary margins, and protects the property geofence against off-farm drift.',
    mode: 'night_armed',
    signals: [
      { sensorName: 'Dock RTK & IMU watchdog', kind: 'dock_tamper', zoneLabel: 'North dock pad', subject: 'gnss_spoof_detected', confidence: 0.98, readingValue: 4.8, readingUnit: 'm/s' },
    ],
    presences: [],
    weather: { windSpeedMs: 3.0, rainMmH: 0, visibilityM: 5000, localHour: 2 },
    compliance: READY_COMPLIANCE,
    quietZones: STANDARD_QUIET_ZONES,
    protectedRules: [],
    deterrenceHistory: [],
    propertyBoundary: PROPERTY_RING,
    privacyMasks: STANDARD_MASKS,
    points: [
      { x: 0.22, y: 0.72, label: 'Dock (inertial/optical hold)', kind: 'threat' },
      { x: 0.44, y: 0.30, label: 'Inflated geofence margin', kind: 'sensor' },
    ],
  },
  {
    slug: 'dock-battery-thermal-runaway',
    name: 'Dock LiPo thermal-runaway precursor',
    category: 'hazard',
    brief: 'Inside the autonomous dock, a 6S flight pack shows 210 mV cell-delta drift, 2.6 C/min temperature rise, and 180 ppm VOC/H2 off-gas during night charging. The BMS opens the DC charging contactor, quarantines the battery serial, locks launch, and triggers Tier 3 fire escalation.',
    mode: 'night_armed',
    signals: [
      { sensorName: 'Dock BMS & VOC sensor', kind: 'battery_bms', zoneLabel: 'Dock cabinet #1', subject: 'dock_battery_thermal_runaway', confidence: 0.99, readingValue: 180, readingUnit: 'ppm H2' },
    ],
    presences: [],
    weather: { windSpeedMs: 2.5, rainMmH: 0, visibilityM: 5000, localHour: 3 },
    compliance: READY_COMPLIANCE,
    quietZones: STANDARD_QUIET_ZONES,
    protectedRules: [],
    deterrenceHistory: [],
    propertyBoundary: PROPERTY_RING,
    privacyMasks: STANDARD_MASKS,
    points: [
      { x: 0.22, y: 0.72, label: 'Dock BMS (contactor open)', kind: 'threat' },
      { x: 0.36, y: 0.64, label: 'OFR-1 exterior thermal check', kind: 'rover' },
    ],
  },
  {
    slug: 'rogue-drone-adsb-yield',
    name: 'Unauthorized scout drone overhead (passive)',
    category: 'intrusion',
    brief: 'The dock passive Remote ID and RF spectrum receiver flags an unregistered third-party drone loitering over the machinery yard at dusk. Following strict aviation law, OpenFarming logs the forensic Remote ID signature and alerts the farmer without active RF jamming or mid-air interception.',
    mode: 'night_armed',
    signals: [
      { sensorName: 'Dock passive Remote ID / RF', kind: 'rf_spectrum', zoneLabel: 'Machinery yard airspace', subject: 'rogue_drone_overhead', confidence: 0.93, readingValue: 65, readingUnit: 'm AGL' },
    ],
    presences: [],
    weather: { windSpeedMs: 4.5, rainMmH: 0, visibilityM: 5000, localHour: 21 },
    compliance: READY_COMPLIANCE,
    quietZones: STANDARD_QUIET_ZONES,
    protectedRules: [],
    deterrenceHistory: [],
    propertyBoundary: PROPERTY_RING,
    privacyMasks: STANDARD_MASKS,
    points: [
      { x: 0.52, y: 0.42, label: 'Rogue UAS (passive log)', kind: 'threat' },
      { x: 0.22, y: 0.72, label: 'Dock (farm aircraft held)', kind: 'dock' },
    ],
  },
  {
    slug: 'barn-ventilation-life-support',
    name: 'Barn ventilation & milk-tank power fault',
    category: 'hazard',
    brief: 'At 03:20 hours, poultry barn exhaust airflow drops to zero as CO2 climbs past 2800 ppm. Barn life-support telemetry bypasses quiet hours, fires the guaranteed-ACK escalation ladder (critical push -> SMS -> voice call -> backup), and sends OFR-1 inside the barn aisle.',
    mode: 'working_day',
    signals: [
      { sensorName: 'Barn ventilation & CO2 node', kind: 'barn_life_support', zoneLabel: 'South livestock barn', subject: 'barn_ventilation_failure', confidence: 0.99, readingValue: 2850, readingUnit: 'ppm CO2', indoorOrCovered: true },
    ],
    presences: [],
    weather: { windSpeedMs: 3.0, rainMmH: 0, visibilityM: 5000, localHour: 3 },
    compliance: READY_COMPLIANCE,
    quietZones: STANDARD_QUIET_ZONES,
    protectedRules: [],
    deterrenceHistory: [],
    propertyBoundary: PROPERTY_RING,
    privacyMasks: STANDARD_MASKS,
    points: [
      { x: 0.66, y: 0.56, label: 'Barn airflow fault (2850 ppm)', kind: 'threat' },
      { x: 0.22, y: 0.72, label: 'Dock', kind: 'dock' },
      { x: 0.50, y: 0.60, label: 'OFR-1 barn aisle check', kind: 'rover' },
    ],
    roverTrack: [[0.22, 0.72], [0.38, 0.66], [0.50, 0.60]],
  },
  {
    slug: 'chemical-bunker-breach',
    name: 'Chemical & fertiliser store forced entry',
    category: 'asset_theft',
    brief: 'The pesticide and ammonium-nitrate store reed contact opens at 01:40 without a dual-custody NFC/PIN unlock, corroborated by yard thermal motion. Immediate Tier 3 escalation notifies the farmer and VdS control room under EU Reg 2019/1148 precursor rules while the drone locks 30 m standoff.',
    mode: 'night_armed',
    signals: [
      { sensorName: 'Chemical bunker dual-custody door', kind: 'chemical_store', zoneLabel: 'Locked chemical store', subject: 'unauthorised_chemical_store_entry', confidence: 0.98 },
      { sensorName: 'Store corridor thermal', kind: 'thermal_camera', zoneLabel: 'Locked chemical store', subject: 'human', confidence: 0.92 },
    ],
    presences: [],
    weather: { windSpeedMs: 3.2, rainMmH: 0, visibilityM: 5000, localHour: 1 },
    compliance: READY_COMPLIANCE,
    deterrenceSpecies: 'human',
    quietZones: STANDARD_QUIET_ZONES,
    protectedRules: [],
    deterrenceHistory: [],
    propertyBoundary: PROPERTY_RING,
    privacyMasks: STANDARD_MASKS,
    points: [
      { x: 0.70, y: 0.34, label: 'Chemical bunker breach', kind: 'threat' },
      { x: 0.22, y: 0.72, label: 'Dock', kind: 'dock' },
      { x: 0.58, y: 0.28, label: 'Drone (35 m AGL standoff)', kind: 'drone' },
    ],
    droneTrack: [[0.22, 0.72], [0.44, 0.44], [0.58, 0.28]],
    standoffRing: { cx: 0.70, cy: 0.34, r: 0.13, label: '30 m observation-only standoff (GewO §34a)' },
  },
]

export const DEFAULT_SECURITY_SCENARIO = SECURITY_SCENARIOS[0]!.slug

export interface SecurityPlaygroundOverrides {
  mode?: SecurityMode
  weather?: 'default' | 'calm' | 'fog' | 'storm'
  sora?: boolean
  deliveryPass?: boolean
}

export interface SecurityPlaygroundTour {
  currentIndex: number
  currentPitch: string
  prevSlug: string | null
  nextSlug: string | null
  stops: Array<{ slug: string, label: string, current: boolean }>
}

export interface SecurityPlaygroundRun {
  scenario: SecurityScenario
  activeMode: SecurityMode
  displayMode: string
  displayThreat: string
  displaySeverity: string
  displayPlatform: string
  displayCue: string
  signalsDisplay: Array<{
    sensorName: string
    kindLabel: string
    zoneLabel: string
    subjectLabel: string
    confidencePct: number
    readingText: string | null
  }>
  activeWeatherPreset: 'default' | 'calm' | 'fog' | 'storm'
  soraActive: boolean
  customized: boolean
  decision: FusionDecision
  deterrence: DeterrencePlan | null
  mapSvg: string
  zoneDigestSha256: string
  evidenceManifest: IncidentEvidenceManifest
  complianceChecks: Array<{ label: string, pass: boolean, detail: string }>
  auditJson: string
  tour: SecurityPlaygroundTour
  others: Array<{ slug: string, name: string, category: string, current: boolean }>
}

const VALID_MODES = new Set<SecurityMode>(['working_day', 'night_armed', 'harvest_rush', 'lambing_calving', 'away_holiday'])

const BRIEFING_TOUR: ReadonlyArray<{ slug: string, label: string, pitch: string }> = [
  {
    slug: 'yard-intruder-diesel',
    label: '1. Diesel theft & GewO standoff',
    pitch: 'Multi-sensor gate + thermal + ultrasonic fuel drop escalates to Tier 3 while locking humans to 30 m observation-only standoff.',
  },
  {
    slug: 'wolf-lambing-paddock',
    label: '2. Wolf & guardian dog exclusion',
    pitch: 'Registered Kangal guardian dog collars corroborate threats without ever being deterred while Lambing Mode mutes loud acoustics.',
  },
  {
    slug: 'fog-rover-fallback',
    label: '3. Dense fog -> OFR-1 fallback',
    pitch: 'When 80 m freezing fog grounds aerial flight, OpenFarming automatically hands machinery-bay verification to the LiDAR OFR-1 rover.',
  },
  {
    slug: 'barn-ventilation-life-support',
    label: '4. Barn life-support escalation',
    pitch: '03:20 poultry barn ventilation failure bypasses quiet hours, firing the guaranteed-ACK ladder and dispatching OFR-1 inside the aisle.',
  },
]

export function parseSecurityPlaygroundOverrides(query: Record<string, unknown> | undefined): SecurityPlaygroundOverrides {
  if (!query)
    return {}
  const out: SecurityPlaygroundOverrides = {}
  const modeRaw = String(query.mode ?? '').trim() as SecurityMode
  if (VALID_MODES.has(modeRaw))
    out.mode = modeRaw
  const weatherRaw = String(query.weather ?? '').trim()
  if (weatherRaw === 'calm' || weatherRaw === 'fog' || weatherRaw === 'storm')
    out.weather = weatherRaw
  if (query.sora === '0' || query.sora === 'false')
    out.sora = false
  else if (query.sora === '1' || query.sora === 'true')
    out.sora = true
  if (query.pass === '0' || query.pass === 'false')
    out.deliveryPass = false
  return out
}

const FIXED_NOW = new Date('2026-12-17T04:45:00.000Z')

function safeInlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
}

export type SecurityLocale = 'en' | 'de' | 'nl'

const SECURITY_SCENARIO_I18N: Record<'de' | 'nl', Record<string, { name: string, brief: string }>> = {
  de: {
    'yard-intruder-diesel': {
      name: '02:15 Hof-Transporter & Dieseldiebstahl',
      brief: 'Hoftor-Radar, Wärmebild und Ultraschall-Tankabfall lösen Stufe 3 aus. Die Drohne dokumentiert im 30-m-Beobachtungsabstand nach GewO §34a ohne Verfolgung.',
    },
    'wolf-lambing-paddock': {
      name: 'Wolf nähert sich Lämmerweide',
      brief: 'Registrierte Herdenschutzhunde werden per Halsband-Transponder ausgespart, während der Lammzeit-Modus laute Akustik stumm schaltet und das Tierwohl wahrt.',
    },
    'boar-fence-breach': {
      name: 'Wildschweinrotte & Elektrozaun-Abfall',
      brief: 'Zaunspannung fällt ab und Wärmebild erkennt eine Rotte am Maisrand. Gerichtete nicht-letale Licht- und Schallreize lenken die Tiere vom Bestand ab.',
    },
    'authorized-milk-tanker': {
      name: '04:45 Milchtankwagen (Lieferpass)',
      brief: 'Ein gültiger digitaler Lieferpass unterdrückt den Alarm automatisch ohne Fehlalarm oder Drohnenstart, während der Hofzugang protokolliert bleibt.',
    },
    'barn-hay-fire': {
      name: 'Heuscheune Selbstentzündungs-Hotspot',
      brief: 'Radiometrische Thermik meldet einen überhitzten Heuballen frühzeitig und alarmiert Hofleitung sowie Feuerwehr vor offenem Brandausbruch.',
    },
    'fog-rover-fallback': {
      name: 'Dichter Nebel -> OFR-1 Bodenrover-Fallback',
      brief: 'Bei 80 m Gefriernebel bleibt die Drohne am Boden und übergibt die Hallenkontrolle automatisch an den LiDAR-gestützten OFR-1 Bodenrover.',
    },
    'jammer-sabotage': {
      name: 'Organisierter GSM/GNSS-Störsender & Stromausfall',
      brief: 'Gleichzeitiger Netzausfall und Funkstörung lösen den manipulationssicheren Offline-Eskalationspfad über redundante Kanäle aus.',
    },
    'gnss-spoof-ntrip-drift': {
      name: 'SDR-GNSS-Spoofing & NTRIP-Basisdrift',
      brief: 'Die Positions-Plausibilitätsprüfung erkennt verfälschte Satellitendaten sofort, sperrt autonome Flüge und schaltet auf lokale Sensorik um.',
    },
    'dock-battery-thermal-runaway': {
      name: 'Dock-LiPo Vorwarnung Überhitzung',
      brief: 'Zelltemperatur-Anstieg im Dock löst sofortige Trennung des Ladestroms, Entlüftung und Service-Alarm aus.',
    },
    'rogue-drone-adsb-yield': {
      name: 'Fremde Spähdrohne über dem Hof (passiv)',
      brief: 'Remote-ID und ADS-B erkennen ein fremdes Luftfahrzeug. Die eigene Drohne bleibt passiv am Boden und protokolliert nur Flugdaten.',
    },
    'barn-ventilation-life-support': {
      name: 'Stalllüftung & Milchtank-Stromausfall',
      brief: 'Kritischer Lüftungsausfall im Tierstall umgeht Ruhezeiten, startet die Quittierungs-Eskalationskette und entsendet OFR-1 zur Gangprüfung.',
    },
    'chemical-bunker-breach': {
      name: 'Einbruch in Pflanzenschutz- und Düngerlager',
      brief: 'Türkontakt ohne Zwei-Faktor-Freigabe plus Wärmebild löst sofort Stufe 3 nach EU-VO 2019/1148 aus bei striktem 30-m-Beobachtungsabstand.',
    },
  },
  nl: {
    'yard-intruder-diesel': {
      name: '02:15 erfbusje & dieseldiefstal',
      brief: 'Poortradar, warmtebeeld en ultrasone tankdaling escaleren naar niveau 3. De drone observeert op 30 m afstand zonder achtervolging.',
    },
    'wolf-lambing-paddock': {
      name: 'Wolf nadert lammerweide',
      brief: 'Geregistreerde kuddewaakhonden worden via hun halsband uitgesloten terwijl de lammerstand luide akoestiek dempt voor rust in de koppel.',
    },
    'boar-fence-breach': {
      name: 'Wilde zwijnen & rasterspanning weggevallen',
      brief: 'Spanningsval op het raster en warmtebeeld detecteren zwijnen aan de maïsrand. Gerichte niet-dodende signalen sturen ze weg.',
    },
    'authorized-milk-tanker': {
      name: '04:45 melktankwagen (leveringspas)',
      brief: 'Een geldige digitale leveringspas onderdrukt het alarm automatisch zonder vals alarm of dronestart, met volledige auditregistratie.',
    },
    'barn-hay-fire': {
      name: 'Hooischuur broeihaard-hotspot',
      brief: 'Radiometrische thermografie signaleert een broeiende baal vroegtijdig en alarmeert bedrijf en brandweer nog voor open vuur.',
    },
    'fog-rover-fallback': {
      name: 'Dichte mist -> OFR-1 grondrover-terugval',
      brief: 'Bij 80 m aanvriezende mist blijft de drone aan de grond en neemt de LiDAR OFR-1 grondrover de controle bij de loods automatisch over.',
    },
    'jammer-sabotage': {
      name: 'Georganiseerde GSM/GNSS-jammer & stroomuitval',
      brief: 'Gelijktijdige stroomuitval en signaalverstoring activeren het sabotagebestendige noodpad via redundante meldingen.',
    },
    'gnss-spoof-ntrip-drift': {
      name: 'SDR GNSS-spoofing & NTRIP-basisdrift',
      brief: 'Positiecontrole detecteert gemanipuleerde satellietsignalen direct, blokkeert autonome vlucht en schakelt over op lokale sensoren.',
    },
    'dock-battery-thermal-runaway': {
      name: 'Dock LiPo voorwaarschuwing oververhitting',
      brief: 'Oplopende celtemperatuur in het dock schakelt het laden onmiddellijk af en stuurt direct een veiligheidsmelding.',
    },
    'rogue-drone-adsb-yield': {
      name: 'Onbevoegde verkenningsdrone boven erf (passief)',
      brief: 'Remote-ID en ADS-B signaleren een vreemde drone. Het eigen toestel blijft passief aan de grond en logt alleen vluchtgegevens.',
    },
    'barn-ventilation-life-support': {
      name: 'Stalventilatie & melktank-stroomstoring',
      brief: 'Kritieke ventilatiestoring in de stal omzeilt stilte-uren, start de bevestigingsladder en stuurt OFR-1 de stal in.',
    },
    'chemical-bunker-breach': {
      name: 'Inbraak in gewasbeschermings- en kunstmestloods',
      brief: 'Deurcontact zonder dubbele ontgrendeling plus warmtebeeld escaleert direct naar niveau 3 onder EU-verordening 2019/1148 met 30 m observatieafstand.',
    },
  },
}

const SECURITY_TOUR_I18N: Record<'de' | 'nl', Record<string, { label: string, pitch: string }>> = {
  de: {
    'yard-intruder-diesel': {
      label: '1. Dieseldiebstahl & 30-m-Abstand',
      pitch: 'Tor-, Thermik- und Tank-Sensoren eskalieren auf Stufe 3 bei striktem 30-m-Beobachtungsabstand nach GewO §34a.',
    },
    'wolf-lambing-paddock': {
      label: '2. Wolf & Herdenschutzhund-Schutz',
      pitch: 'Registrierte Herdenschutzhund-Halsbänder bestätigen die Lage ohne je vergrämt zu werden, während Lammzeit-Ruhe aktiv ist.',
    },
    'fog-rover-fallback': {
      label: '3. Dichter Nebel -> OFR-1 Rover',
      pitch: 'Wenn 80 m Gefriernebel den Flug sperrt, übernimmt der LiDAR-Bodenrover OFR-1 die Kontrolle an der Maschinenhalle.',
    },
    'barn-ventilation-life-support': {
      label: '4. Stalllüftungs-Notfall',
      pitch: 'Ein Lüftungsausfall um 03:20 Uhr umgeht Ruhezeiten, startet die garantierte Quittierungskette und entsendet OFR-1.',
    },
  },
  nl: {
    'yard-intruder-diesel': {
      label: '1. Dieseldiefstal & 30 m afstand',
      pitch: 'Poort-, warmte- en tanksensoren escaleren naar niveau 3 terwijl mensen op 30 m observatieafstand blijven.',
    },
    'wolf-lambing-paddock': {
      label: '2. Wolf & kuddewaakhond-bescherming',
      pitch: 'Geregistreerde waakhondhalsbanden bevestigen meldingen zonder ooit afgeschrikt te worden terwijl lammerstand actief is.',
    },
    'fog-rover-fallback': {
      label: '3. Dichte mist -> OFR-1 rover',
      pitch: 'Wanneer 80 m mist vluchten blokkeert, neemt de LiDAR OFR-1 grondrover de controle bij de loods automatisch over.',
    },
    'barn-ventilation-life-support': {
      label: '4. Stalventilatie-noodmelding',
      pitch: 'Een ventilatiestoring om 03:20 omzeilt stilte-uren, activeert de bevestigingsladder en stuurt OFR-1 de stal in.',
    },
  },
}

export function securityPlaygroundRun(
  slug: string,
  overrides: SecurityPlaygroundOverrides = {},
  locale: SecurityLocale = 'en',
): SecurityPlaygroundRun | null {
  const rawChosen = SECURITY_SCENARIOS.find(s => s.slug === slug)
  if (!rawChosen)
    return null
  const localizedCopy = locale === 'en' ? undefined : SECURITY_SCENARIO_I18N[locale][rawChosen.slug]
  const chosen: SecurityScenario = localizedCopy
    ? { ...rawChosen, name: localizedCopy.name, brief: localizedCopy.brief }
    : rawChosen

  const activeMode = overrides.mode ?? chosen.mode
  const activeWeatherPreset = overrides.weather ?? 'default'
  const effectiveWeather: SiteWeatherSnapshot = activeWeatherPreset === 'fog'
    ? { ...chosen.weather, visibilityM: 80, windSpeedMs: 2.0, rainMmH: 0 }
    : activeWeatherPreset === 'storm'
      ? { ...chosen.weather, windSpeedMs: 16.5, rainMmH: 14, visibilityM: 600 }
      : activeWeatherPreset === 'calm'
        ? { ...chosen.weather, windSpeedMs: 3.0, rainMmH: 0, visibilityM: 5000 }
        : chosen.weather

  const soraActive = overrides.sora ?? chosen.compliance.soraPermitValid
  const effectiveCompliance: NightLaunchCompliance = {
    ...chosen.compliance,
    soraPermitValid: soraActive,
  }
  const effectivePresences = overrides.deliveryPass === false
    ? chosen.presences.filter(p => p.kind !== 'delivery_pass')
    : chosen.presences
  const customized = Boolean(overrides.mode || overrides.weather || overrides.sora !== undefined || overrides.deliveryPass !== undefined)

  const decision = fuseSecurityTriggers({
    signals: chosen.signals,
    mode: activeMode,
    presences: effectivePresences,
    weather: effectiveWeather,
    compliance: effectiveCompliance,
    now: FIXED_NOW,
  })

  const deterrence = !decision.suppressed && chosen.deterrenceSpecies
    ? planNonLethalResponse({
        species: chosen.deterrenceSpecies,
        quietMaternityMode: activeMode === 'lambing_calving',
        localHour: effectiveWeather.localHour,
        windSpeedMs: effectiveWeather.windSpeedMs,
        windTowardDeg: 115,
        humanStandoffM: 30,
        humanStandoffAglM: 35,
        quietZones: chosen.quietZones,
        protectedRules: chosen.protectedRules,
        history: chosen.deterrenceHistory,
        month: 4,
      })
    : null

  const zoneDigestSha256 = computeZoneDigest({
    propertyBoundary: chosen.propertyBoundary,
    privacyMasks: chosen.privacyMasks,
    quietZones: chosen.quietZones,
  })

  const localizedMasks = chosen.privacyMasks.map((mask) => {
    if (locale === 'en')
      return mask
    const label = mask.kind === 'public_road'
      ? (locale === 'de' ? 'Öffentliche Straße (maskiert)' : 'Openbare weg (gemaskeerd)')
      : mask.kind === 'neighbour_house'
        ? (locale === 'de' ? 'Nachbarhaus (maskiert)' : 'Buurwoning (gemaskeerd)')
        : mask.label
    return { ...mask, label }
  })

  const localizedStandoffRing = chosen.standoffRing
    ? {
        ...chosen.standoffRing,
        label: locale === 'de'
          ? chosen.standoffRing.label
              .replace('observation-only standoff', 'Beobachtungsabstand')
              .replace('non-lethal standoff', 'Schutzabstand')
          : locale === 'nl'
            ? chosen.standoffRing.label
                .replace('observation-only standoff', 'observatieafstand')
                .replace('non-lethal standoff', 'veilige afstand')
            : chosen.standoffRing.label,
      }
    : undefined

  const mapSvg = renderSecurityMap({
    id: chosen.slug,
    title: `${chosen.name} (${locale === 'de' ? 'Taktische Hofsicherheitskarte' : locale === 'nl' ? 'Tactische erfbeveiligingskaart' : 'tactical property security map'})`,
    propertyBoundary: chosen.propertyBoundary,
    privacyMasks: localizedMasks,
    points: chosen.points,
    droneTrack: chosen.droneTrack,
    roverTrack: chosen.roverTrack,
    standoffRing: localizedStandoffRing,
    acousticCone: chosen.acousticCone,
  })

  const triggersText = JSON.stringify(chosen.signals)
  const evidenceManifest = buildSecurityEvidenceManifest(
    [
      { path: 'triggers.json', sha256: sha256Hex(triggersText), byteLength: Buffer.byteLength(triggersText, 'utf8'), contentType: 'application/json' },
      { path: 'zone-masks.json', sha256: zoneDigestSha256, byteLength: JSON.stringify(chosen.privacyMasks).length, contentType: 'application/json' },
    ],
    {
      scenario: chosen.slug,
      mode: chosen.mode,
      threatKind: decision.threatKind,
      escalationTier: decision.escalationTier,
      verificationPlatform: decision.verificationPlatform,
    },
    { now: FIXED_NOW },
  )

  const complianceChecks = locale === 'de'
    ? [
        {
          label: 'Grundstücks-Geofence & DSGVO-Privatsphärenmasken',
          pass: chosen.compliance.privacyMaskDigestValid && chosen.privacyMasks.length > 0,
          detail: `${chosen.privacyMasks.length} Straßen-/Nachbarmasken direkt bei Aufnahme beschnitten (Hash ${zoneDigestSha256.slice(0, 12)}...).`,
        },
        {
          label: 'Reine Beobachtung bei Personen (GewO §34a)',
          pass: !deterrence || deterrence.pursuitAllowed === false,
          detail: deterrence?.observationOnly
            ? `Festgelegt auf ${deterrence.minHorizontalStandoffM} m horizontal / ${deterrence.altitudeAglM} m AGL; keine Verfolgung oder Blendung.`
            : 'Ausschließlich nicht-letale Wildtier-Sensorik; keinerlei physischer Kontakt.',
        },
        {
          label: 'Nachtflug- & Hinweisschild-Prüfung (EASA / BDSG §4)',
          pass: effectiveCompliance.soraPermitValid && effectiveCompliance.nightStrobeVerified && effectiveCompliance.gdprSignageVerified,
          detail: effectiveCompliance.soraPermitValid
            ? 'SORA-Nachtgenehmigung, grünes Positionslicht und DSGVO-Eingangsschild verifiziert.'
            : 'SORA-Nachtgenehmigung im Was-wäre-wenn deaktiviert; Drohnenstart gesperrt und an OFR-1 Rover übergeben.',
        },
        {
          label: 'Manipulationssicheres Beweisketten-Manifest',
          pass: evidenceManifest.manifestSha256.length === 64,
          detail: `SHA-256-Manifest ${evidenceManifest.manifestSha256.slice(0, 16)}... bereit für Polizei-/Versicherungs-Legal-Hold.`,
        },
      ]
    : locale === 'nl'
      ? [
          {
            label: 'Erfgrens-geofence & AVG-privacymaskers',
            pass: chosen.compliance.privacyMaskDigestValid && chosen.privacyMasks.length > 0,
            detail: `${chosen.privacyMasks.length} weg-/buurmaskers direct bij opname gemaskeerd (hash ${zoneDigestSha256.slice(0, 12)}...).`,
          },
          {
            label: 'Alleen observatie bij personen (GewO §34a)',
            pass: !deterrence || deterrence.pursuitAllowed === false,
            detail: deterrence?.observationOnly
              ? `Begrensd op ${deterrence.minHorizontalStandoffM} m horizontaal / ${deterrence.altitudeAglM} m AGL; geen achtervolging of verblinding.`
              : 'Uitsluitend niet-dodelijke wild-signalen; nul fysiek contact.',
          },
          {
            label: 'Nachtvlucht- & bordjescontrole (EASA / AVG)',
            pass: effectiveCompliance.soraPermitValid && effectiveCompliance.nightStrobeVerified && effectiveCompliance.gdprSignageVerified,
            detail: effectiveCompliance.soraPermitValid
              ? 'SORA-nachtvergunning, groen nachtlicht en AVG-toegangsbord geverifieerd.'
              : 'SORA-nachtvergunning uitgeschakeld in scenario-test; luchtstart geblokkeerd en overgedragen aan OFR-1 rover.',
          },
          {
            label: 'Fraude-onbestendig bewijsketen-manifest',
            pass: evidenceManifest.manifestSha256.length === 64,
            detail: `SHA-256-manifest ${evidenceManifest.manifestSha256.slice(0, 16)}... gereed voor politie- of verzekerings-Legal Hold.`,
          },
        ]
      : [
          {
            label: 'Property-line geofence & GDPR privacy masks',
            pass: chosen.compliance.privacyMaskDigestValid && chosen.privacyMasks.length > 0,
            detail: `${chosen.privacyMasks.length} road/neighbour masks clipped at ingest (digest ${zoneDigestSha256.slice(0, 12)}...).`,
          },
          {
            label: 'Observation-only human boundary (GewO §34a)',
            pass: !deterrence || deterrence.pursuitAllowed === false,
            detail: deterrence?.observationOnly
              ? `Locked to ${deterrence.minHorizontalStandoffM} m horizontal / ${deterrence.altitudeAglM} m AGL; no pursuit or direct spotlight.`
              : 'Strictly non-lethal wildlife sensory cues only; zero physical contact.',
          },
          {
            label: 'Night aviation & signage gate (EASA / BDSG §4)',
            pass: effectiveCompliance.soraPermitValid && effectiveCompliance.nightStrobeVerified && effectiveCompliance.gdprSignageVerified,
            detail: effectiveCompliance.soraPermitValid
              ? 'Specific-category SORA permit, green night strobe, and entrance signage verified.'
              : 'SORA night permit disabled in What-If Lab; aerial launch blocked and diverted to OFR-1 rover.',
          },
          {
            label: 'Tamper-evident chain-of-custody manifest',
            pass: evidenceManifest.manifestSha256.length === 64,
            detail: `SHA-256 manifest ${evidenceManifest.manifestSha256.slice(0, 16)}... ready for police/insurer Legal Hold.`,
          },
        ]

  const tourIdx = BRIEFING_TOUR.findIndex(stop => stop.slug === chosen.slug)
  const tourDefaultPitch = locale === 'de'
    ? 'Folgen Sie dem 4-Stationen-Rundgang zu Diebstahlschutz, Herdenschutzhund-Aussparung, Nebel-Rover-Fallback und Stall-Notfall.'
    : locale === 'nl'
      ? 'Volg de 4-staps rondleiding langs diefstaldetectie, waakhondbescherming, mist-rover-terugval en stalnoodmeldingen.'
      : 'Walk the 4-stop briefing tour covering asset theft standoff, guardian-dog wolf protection, fog rover fallback, and barn life-support.'
  const localizedTourStops = BRIEFING_TOUR.map((stop) => {
    const loc = locale === 'en' ? undefined : SECURITY_TOUR_I18N[locale][stop.slug]
    return {
      slug: stop.slug,
      label: loc?.label ?? stop.label,
      pitch: loc?.pitch ?? stop.pitch,
      current: stop.slug === chosen.slug,
    }
  })
  const tour: SecurityPlaygroundTour = {
    currentIndex: tourIdx,
    currentPitch: tourIdx >= 0 ? localizedTourStops[tourIdx]!.pitch : tourDefaultPitch,
    prevSlug: tourIdx > 0 ? localizedTourStops[tourIdx - 1]!.slug : null,
    nextSlug: tourIdx >= 0
      ? (tourIdx + 1 < localizedTourStops.length ? localizedTourStops[tourIdx + 1]!.slug : null)
      : localizedTourStops[0]!.slug,
    stops: localizedTourStops.map(({ slug: s, label, current }) => ({ slug: s, label, current })),
  }

  const humanizeSecurityToken = (raw: string): string => {
    const map: Record<SecurityLocale, Record<string, string>> = {
      en: {
        working_day: 'Working day',
        night_armed: 'Night armed',
        harvest_rush: 'Harvest rush',
        lambing_calving: 'Lambing / calving',
        away_holiday: 'Away / holiday',
        theft_fuel: 'Fuel theft',
        theft_machinery: 'Machinery theft',
        theft_chemical: 'Chemical store breach',
        intrusion_human: 'Human intrusion',
        intrusion_vehicle: 'Vehicle intrusion',
        predator_wolf: 'Wolf predator',
        predator_boar: 'Wild boar',
        hazard_fire: 'Fire / thermal hotspot',
        hazard_battery: 'Battery thermal warning',
        hazard_life_support: 'Barn life-support fault',
        resilience_jamming: 'RF / GNSS jamming',
        resilience_spoofing: 'GNSS spoofing',
        airspace_unknown_drone: 'Unknown drone overhead',
        benign_authorized: 'Authorized presence',
        critical: 'Critical',
        high: 'High',
        medium: 'Medium',
        low: 'Low',
        info: 'Info',
        dual_air_ground: 'Drone + OFR-1 rover',
        aerial_drone: 'Aerial drone',
        ground_rover: 'OFR-1 ground rover',
        static_only: 'Static sensors only',
        none: 'No dispatch',
        observation_only_standoff: 'Observation-only orbit',
        modulated_spotlight_sweep: 'Modulated spotlight sweep',
        directional_acoustic_sweep: 'Directional acoustic sweep',
        visual_strobe_sweep: 'Visual strobe sweep',
        silent_thermal_shadow: 'Silent thermal hold',
        gate_contact: 'Gate contact',
        thermal_camera: 'Thermal camera',
        fuel_ultrasonic: 'Fuel ultrasonic',
        guardian_collar: 'Guardian dog collar',
        acoustic_node: 'Acoustic node',
        fence_energizer: 'Fence energizer',
        chemical_store: 'Chemical bunker door',
        barn_environment: 'Barn life-support sensor',
        rf_spectrum: 'RF spectrum guard',
        gnss_integrity: 'GNSS integrity monitor',
        dock_bms: 'Dock BMS thermal',
        radar_airspace: 'Passive airspace radar',
        unknown_vehicle: 'Unknown vehicle',
        human: 'Person',
        diesel_siphon_anomaly: 'Diesel siphon drop',
        wolf: 'Wolf',
        guardian_dog: 'Guardian dog',
        wild_boar: 'Wild boar',
        unauthorised_chemical_store_entry: 'Unauthorised door opening',
      },
      de: {
        working_day: 'Arbeitstag',
        night_armed: 'Nachtscharfschaltung',
        harvest_rush: 'Erntebetrieb',
        lambing_calving: 'Lamm- / Kalbezeit',
        away_holiday: 'Abwesenheit / Urlaub',
        theft_fuel: 'Dieseldiebstahl',
        theft_machinery: 'Maschinendiebstahl',
        theft_chemical: 'Einbruch Pflanzenschutzlager',
        intrusion_human: 'Personen-Eindringen',
        intrusion_vehicle: 'Fahrzeug-Eindringen',
        predator_wolf: 'Wolf-Annäherung',
        predator_boar: 'Wildschweinrotte',
        hazard_fire: 'Brand- / Hitze-Hotspot',
        hazard_battery: 'Akku-Überhitzung',
        hazard_life_support: 'Stall-Lebenserhaltung',
        resilience_jamming: 'Funk-/GNSS-Störung',
        resilience_spoofing: 'GNSS-Spoofing',
        airspace_unknown_drone: 'Fremde Drohne',
        benign_authorized: 'Freigegebener Besuch',
        critical: 'Kritisch',
        high: 'Hoch',
        medium: 'Mittel',
        low: 'Niedrig',
        info: 'Hinweis',
        dual_air_ground: 'Drohne + OFR-1 Rover',
        aerial_drone: 'Drohne',
        ground_rover: 'OFR-1 Bodenrover',
        static_only: 'Nur Hofsensoren',
        none: 'Kein Ausrücken',
        observation_only_standoff: 'Reine Beobachtungsbahn',
        modulated_spotlight_sweep: 'Modulierter Lichtkegel',
        directional_acoustic_sweep: 'Gerichtetes Akustiksignal',
        visual_strobe_sweep: 'Visuelles Blitzsignal',
        silent_thermal_shadow: 'Lautlose Thermik-Beobachtung',
        gate_contact: 'Torkontakt',
        thermal_camera: 'Wärmebildkamera',
        fuel_ultrasonic: 'Tank-Ultraschall',
        guardian_collar: 'Herdenschutzhund-Sender',
        acoustic_node: 'Akustik-Knoten',
        fence_energizer: 'Weidezaungerät',
        chemical_store: 'Lager-Sicherheitstür',
        barn_environment: 'Stall-Klima-Sensor',
        rf_spectrum: 'Funk-Spektrumwächter',
        gnss_integrity: 'GNSS-Integritätswächter',
        dock_bms: 'Dock-BMS-Sensorik',
        radar_airspace: 'Passives Luftraumradar',
        unknown_vehicle: 'Unbekanntes Fahrzeug',
        human: 'Person',
        diesel_siphon_anomaly: 'Diesel-Abpumpabfall',
        wolf: 'Wolf',
        guardian_dog: 'Herdenschutzhund',
        wild_boar: 'Wildschwein',
        unauthorised_chemical_store_entry: 'Unbefugte Türöffnung',
      },
      nl: {
        working_day: 'Werkdag',
        night_armed: 'Nachtbewaking',
        harvest_rush: 'Oogstdrukte',
        lambing_calving: 'Lammertijd / afkalven',
        away_holiday: 'Afwezig / vakantie',
        theft_fuel: 'Dieseldiefstal',
        theft_machinery: 'Machinediefstal',
        theft_chemical: 'Inbraak middelenopslag',
        intrusion_human: 'Persoon op erf',
        intrusion_vehicle: 'Onbekend voertuig',
        predator_wolf: 'Wolf nadert',
        predator_boar: 'Wilde zwijnen',
        hazard_fire: 'Brand- / broeihaard',
        hazard_battery: 'Accu-oververhitting',
        hazard_life_support: 'Stalventilatie-alarm',
        resilience_jamming: 'RF-/GNSS-storing',
        resilience_spoofing: 'GNSS-spoofing',
        airspace_unknown_drone: 'Onbekende drone',
        benign_authorized: 'Geautoriseerd bezoek',
        critical: 'Kritiek',
        high: 'Hoog',
        medium: 'Gemiddeld',
        low: 'Laag',
        info: 'Info',
        dual_air_ground: 'Drone + OFR-1 rover',
        aerial_drone: 'Drone',
        ground_rover: 'OFR-1 grondrover',
        static_only: 'Alleen vaste sensoren',
        none: 'Geen inzet',
        observation_only_standoff: 'Observatiebaan op afstand',
        modulated_spotlight_sweep: 'Gemoduleerde lichtbundel',
        directional_acoustic_sweep: 'Gericht geluidssignaal',
        visual_strobe_sweep: 'Visueel flitssignaal',
        silent_thermal_shadow: 'Stille thermische observatie',
        gate_contact: 'Poortcontact',
        thermal_camera: 'Warmtebeeldcamera',
        fuel_ultrasonic: 'Tank-ultrasoon',
        guardian_collar: 'Waakhond-halsband',
        acoustic_node: 'Akoestische sensor',
        fence_energizer: 'Schrikdraadapparaat',
        chemical_store: 'Opslagdeur-sensor',
        barn_environment: 'Stalklimaat-sensor',
        rf_spectrum: 'RF-spectrumwacht',
        gnss_integrity: 'GNSS-integriteit',
        dock_bms: 'Dock-BMS-thermiek',
        radar_airspace: 'Passieve luchtruimradar',
        unknown_vehicle: 'Onbekend voertuig',
        human: 'Persoon',
        diesel_siphon_anomaly: 'Diesel-afpompdaling',
        wolf: 'Wolf',
        guardian_dog: 'Waakhond',
        wild_boar: 'Wild zwijn',
        unauthorised_chemical_store_entry: 'Ongeoorloofde deuropening',
      },
    }
    const key = String(raw ?? '').trim().toLowerCase()
    return map[locale][key] ?? key.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
  }

  return {
    scenario: chosen,
    activeMode,
    displayMode: humanizeSecurityToken(activeMode),
    displayThreat: humanizeSecurityToken(decision.threatKind),
    displaySeverity: humanizeSecurityToken(decision.severity),
    displayPlatform: humanizeSecurityToken(decision.verificationPlatform),
    displayCue: deterrence ? humanizeSecurityToken(String(deterrence.selectedCue ?? '')) : '',
    signalsDisplay: chosen.signals.map(sig => ({
      sensorName: sig.sensorName,
      kindLabel: humanizeSecurityToken(sig.kind),
      zoneLabel: sig.zoneLabel,
      subjectLabel: humanizeSecurityToken(String(sig.subject ?? '')),
      confidencePct: Math.round(sig.confidence * 100),
      readingText: sig.readingValue !== undefined ? `${sig.readingValue} ${sig.readingUnit ?? ''}`.trim() : null,
    })),
    activeWeatherPreset,
    soraActive,
    customized,
    decision,
    deterrence,
    mapSvg,
    zoneDigestSha256,
    evidenceManifest,
    complianceChecks,
    auditJson: safeInlineJson({ scenario: chosen.slug, mode: activeMode, weather: activeWeatherPreset, soraActive, decision, deterrence, evidenceManifest }),
    tour,
    others: SECURITY_SCENARIOS.map((item) => {
      const loc = locale === 'en' ? undefined : SECURITY_SCENARIO_I18N[locale][item.slug]
      return {
        slug: item.slug,
        name: loc?.name ?? item.name,
        category: item.category,
        current: item.slug === chosen.slug,
      }
    }),
  }
}
