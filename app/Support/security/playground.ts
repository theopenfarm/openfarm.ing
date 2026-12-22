import type { DeterrenceHistoryEntry, DeterrencePlan, DeterrenceSpecies, ProtectedSpeciesRule, QuietZoneSector } from './deterrence'
import type { AuthorizedPresenceRecord, FusionDecision, NightLaunchCompliance, SensorTriggerSignal, SiteWeatherSnapshot } from './fusion'
import type { SecurityMode } from './modes'
import type { IncidentEvidenceManifest, PrivacyMaskPolygon } from './privacy'
import type { SecurityMapPoint } from './securitymap'
import { planNonLethalResponse } from './deterrence'
import { fuseSecurityTriggers } from './fusion'
import { fillPlaceholders, translationsFor } from '../translations'
import { renderSecurityMessage, scenarioText, securityEnumLabel } from './messages'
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
    brief: 'At 03:20 hours, poultry barn exhaust airflow drops to zero as CO2 climbs past 2800 ppm. Barn life-support telemetry bypasses quiet hours, emails the farmer at once, passes an unanswered alarm on to the deputy and the control room, and sends OFR-1 inside the barn aisle.',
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

/** The briefing tour's stops in order; each stop's label and pitch are under `securityTour` in the translations. */
const BRIEFING_TOUR: readonly string[] = ['yard-intruder-diesel', 'wolf-lambing-paddock', 'fog-rover-fallback', 'barn-ventilation-life-support']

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

export function securityPlaygroundRun(
  slug: string,
  overrides: SecurityPlaygroundOverrides = {},
  locale: SecurityLocale = 'en',
): SecurityPlaygroundRun | null {
  const rawChosen = SECURITY_SCENARIOS.find(s => s.slug === slug)
  if (!rawChosen)
    return null
  const t = translationsFor(locale)
  const scenarioCopy = translationsFor(locale).securityScenarios as Record<string, { name: string, brief: string } | undefined>
  const localizedCopy = scenarioCopy[rawChosen.slug]
  const chosen: SecurityScenario = localizedCopy
    ? { ...rawChosen, name: localizedCopy.name, brief: localizedCopy.brief }
    : rawChosen
  const text = (recorded: string) => scenarioText(recorded, locale)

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

  const localizedMasks = chosen.privacyMasks.map(mask => ({ ...mask, label: text(mask.label) }))
  const localizedStandoffRing = chosen.standoffRing
    ? { ...chosen.standoffRing, label: text(chosen.standoffRing.label) }
    : undefined

  const mapSvg = renderSecurityMap({
    id: chosen.slug,
    title: fillPlaceholders(t.securityPlayground.mapTitle, { name: chosen.name }, locale),
    propertyBoundary: chosen.propertyBoundary,
    privacyMasks: localizedMasks,
    points: chosen.points.map(point => ({ ...point, label: text(point.label) })),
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

  const complianceChecks = [
    {
      label: t.securityPlayground.checkMasksLabel,
      pass: chosen.compliance.privacyMaskDigestValid && chosen.privacyMasks.length > 0,
      detail: fillPlaceholders(t.securityPlayground.checkMasksDetail, { count: chosen.privacyMasks.length, digest: zoneDigestSha256.slice(0, 12) }, locale),
    },
    {
      label: t.securityPlayground.checkHumanLabel,
      pass: !deterrence || deterrence.pursuitAllowed === false,
      detail: deterrence?.observationOnly
        ? fillPlaceholders(t.securityPlayground.checkHumanLocked, { horizontal: deterrence.minHorizontalStandoffM, agl: deterrence.altitudeAglM }, locale)
        : t.securityPlayground.checkHumanWildlife,
    },
    {
      label: t.securityPlayground.checkNightLabel,
      pass: effectiveCompliance.soraPermitValid && effectiveCompliance.nightStrobeVerified && effectiveCompliance.gdprSignageVerified,
      detail: effectiveCompliance.soraPermitValid ? t.securityPlayground.checkNightReady : t.securityPlayground.checkNightBlocked,
    },
    {
      label: t.securityPlayground.checkManifestLabel,
      pass: evidenceManifest.manifestSha256.length === 64,
      detail: fillPlaceholders(t.securityPlayground.checkManifestDetail, { digest: evidenceManifest.manifestSha256.slice(0, 16) }, locale),
    },
  ]

  const tourIdx = BRIEFING_TOUR.indexOf(chosen.slug)
  const tourDefaultPitch = t.securityPlayground.tourDefaultPitch
  const tourCopy = translationsFor(locale).securityTour as Record<string, { label: string, pitch: string }>
  const localizedTourStops = BRIEFING_TOUR.map(slug => ({
    slug,
    label: tourCopy[slug]!.label,
    pitch: tourCopy[slug]!.pitch,
    current: slug === chosen.slug,
  }))
  const tour: SecurityPlaygroundTour = {
    currentIndex: tourIdx,
    currentPitch: tourIdx >= 0 ? localizedTourStops[tourIdx]!.pitch : tourDefaultPitch,
    prevSlug: tourIdx > 0 ? localizedTourStops[tourIdx - 1]!.slug : null,
    nextSlug: tourIdx >= 0
      ? (tourIdx + 1 < localizedTourStops.length ? localizedTourStops[tourIdx + 1]!.slug : null)
      : localizedTourStops[0]!.slug,
    stops: localizedTourStops.map(({ slug: s, label, current }) => ({ slug: s, label, current })),
  }

  // The decision and plan as the engine wrote them, in this page's language.
  const localizedDecision: FusionDecision = {
    ...decision,
    ...(decision.messages.suppressionReason ? { suppressionReason: renderSecurityMessage(decision.messages.suppressionReason, locale) } : {}),
    platformReason: renderSecurityMessage(decision.messages.platformReason, locale),
    summary: renderSecurityMessage(decision.messages.summary, locale),
    advisories: decision.messages.advisories.map(message => renderSecurityMessage(message, locale)),
  }
  const localizedDeterrence = deterrence
    ? { ...deterrence, complianceNotes: deterrence.complianceNoteMessages.map(message => renderSecurityMessage(message, locale)) }
    : null

  return {
    scenario: chosen,
    activeMode,
    displayMode: securityEnumLabel('securityMode', activeMode, locale),
    displayThreat: securityEnumLabel('threatKind', decision.threatKind, locale),
    displaySeverity: securityEnumLabel('incidentSeverity', decision.severity, locale),
    displayPlatform: securityEnumLabel('verificationPlatform', decision.verificationPlatform, locale),
    displayCue: deterrence ? securityEnumLabel('deterrentCue', deterrence.selectedCue, locale) : '',
    signalsDisplay: chosen.signals.map(sig => ({
      sensorName: text(sig.sensorName),
      kindLabel: securityEnumLabel('sensorKind', sig.kind, locale),
      zoneLabel: text(sig.zoneLabel),
      subjectLabel: sig.subject ? securityEnumLabel('securitySubject', String(sig.subject), locale) : '',
      confidencePct: Math.round(sig.confidence * 100),
      readingText: sig.readingValue !== undefined ? `${sig.readingValue} ${sig.readingUnit ?? ''}`.trim() : null,
    })),
    activeWeatherPreset,
    soraActive,
    customized,
    decision: localizedDecision,
    deterrence: localizedDeterrence,
    mapSvg,
    zoneDigestSha256,
    evidenceManifest,
    complianceChecks,
    auditJson: safeInlineJson({ scenario: chosen.slug, mode: activeMode, weather: activeWeatherPreset, soraActive, decision, deterrence, evidenceManifest }),
    tour,
    others: SECURITY_SCENARIOS.map((item) => {
      const loc = scenarioCopy[item.slug]
      return {
        slug: item.slug,
        name: loc?.name ?? item.name,
        category: item.category,
        current: item.slug === chosen.slug,
      }
    }),
  }
}
