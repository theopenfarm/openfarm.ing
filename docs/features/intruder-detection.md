---
description: "Thermal perimeter sensors and docked verification flights watch gates, yards, fuel tanks and outlying sheds after dark without leaving the property line."
---

# Perimeter and intruder detection

**Implementation status:** This page describes the intended workflow and build requirements, not a qualified security service. See [current software and remaining gates](/features/#implementation-status) and the [capability roadmap](https://github.com/theopenfarm/openfarm.ing/issues/2) for normal operation, failure handling and required evidence.

> Know who is on the yard before morning

Thermal perimeter sensors and docked verification flights watch gates, machinery
yards, fuel tanks and outlying sheds after dark without leaving the property
line.

| | |
|---|---|
| Category | Detect |
| Slug | `intruder-detection` |
| Cadence | On demand from perimeter triggers after hours, or scheduled dusk-to-dawn yard and boundary checks |
| Payload | Radiometric thermal camera, low-light zoom RGB camera, fixed perimeter thermal triggers, RTK geofencing |
| Needs a visit first | Yes. A property-line boundary and GDPR privacy-masking survey, signage check and night aviation clearance come first |

![The perimeter and intruder detection page on openfarm.ing, with the Detect badge and a panel headed "What this costs today"](/screenshots/feature-intruder-detection.webp)

## The problem

GPS receivers, diesel, copper cable, livestock and stored harvests sit on open
rural yards miles from the nearest patrol. Motion floodlights trigger on every
fox and blowing branch until nobody checks the phone, while a single fixed
camera misses the back gate where a van actually pulls up.

## How it works

| Step | What happens |
|---|---|
| Watch | Thermal perimeter sensors at gates, fuel bays and yard entries detect people or vehicles entering outside working hours |
| Mask | Property-line geofences and hardware privacy masks clip every frame to the holding, keeping public roads and neighbouring houses out of the record |
| Verify | On a confirmed trigger, a docked drone lifts to an observation standoff inside the boundary to check the gate, yard or outlying shed without approaching anyone |
| Alert | An encrypted alert with timestamped thermal and optical evidence lands on your phone or with your contracted security service, with every clip retention-bounded |

## Non-negotiable boundaries

This capability is an **observation and alerting system**, never an autonomous
enforcement or confrontation system.

| Rule | What it enforces |
|---|---|
| Strict property-line geofence | Flight envelopes and sensor fields of view are hard-clipped to the holding's registered boundary |
| Hardware privacy masking | Public roads, footpaths and neighbouring homes are masked out at ingest before storage or alerting |
| Observe from standoff only | The aircraft holds an altitude and horizontal standoff; it never pursues, herds, illuminates directly into faces or confronts a person |
| Human escalation | Decisions to call police or dispatch a licensed security guard belong to a human recipient, never the aircraft |
| Short retention and audit trail | Clips expire automatically after a configured retention window (for example 72 hours unless locked for an active police report), and every access is logged |

## What you get

- Timestamped intrusion alert with clips
- Perimeter event log by gate and hour
- Privacy-masked evidence package for police or insurer
- Coverage and patrol audit trail

## What the dashboard measures

- Verified alerts versus dismissed triggers
- Seconds from gate trigger to confirmation clip
- Boundary compliance across every flight
- Retention-expired clips automatically purged

## Where it matters most

[Cooperatives and large estates](/use-cases/operators#cooperatives-and-large-estates),
[contractors](/use-cases/operators#agricultural-contractors),
[dairy and grazing](/use-cases/livestock#dairy-and-grazing-livestock),
[orchards](/use-cases/permanent#orchards),
[vineyards](/use-cases/permanent#vineyards),
[greenhouses](/use-cases/protected#greenhouses-and-polytunnels),
[winter wheat](/use-cases/arable#winter-wheat).

## Build it

Perimeter and intruder detection reuses the same docked night-ready thermal
airframe as [livestock and fence checks](/features/livestock-and-fences) and
[non-lethal protection](/features/non-lethal-protection), adding gate-mounted
thermal triggers, hardware privacy masks and encrypted alerting.

### Hardware

| Item | Why | EU source | US source | Indicative |
|---|---|---|---|---|
| Night-capable docked airframe | Thermal + low-light zoom payload plus green night strobe required under EU rules | [Airframe design requirements](/build/airframes) | Obtain a matched-build quote | Varies by endurance |
| Radiometric thermal camera | Detects warm vehicles and people in total darkness, fog and unlit yards | [InfiRay](https://www.infiray.com) module | [FLIR Boson](https://www.flir.com/products/boson/) | €900 to €4,000 |
| Low-light zoom RGB camera | Confirms gate state, vehicle presence and yard lighting from a high observation standoff | [SIYI](https://siyi.biz) / Sony Starvis gimbal | [B&H](https://www.bhphotovideo.com) | €350 to €1,500 |
| Fixed perimeter thermal or IR triggers | Watch main gates, fuel tanks and machinery bays continuously so the aircraft only launches on verified triggers | [Axis](https://www.axis.com), [Reolink](https://reolink.com) | [B&H](https://www.bhphotovideo.com) | €150 to €800 each |
| Weatherproof dock with UPS | Required for unattended dusk-to-dawn verification flights and power-cut resilience | See [docks](/build/docks) | | €2,000 DIY to €40,000 |
| Tamper-evident signage | Mandatory visible video-monitoring notices at every yard and gate entry | Local safety print supplier | Local safety print supplier | €20 to €60 |

### In-house software (implemented in OpenFarming)

| Component | Job | Replaces |
|---|---|---|
| Multi-sensor fusion engine (`app/Support/security/fusion.ts`) | Corroborates independent gate, thermal, mmWave radar, fence-energiser, RTK tamper, diesel ultrasonic, and fire-thermal triggers using noisy-OR fusion and tiered escalation (Tier 1 quiet log, Tier 2 alert, Tier 3 active dispatch) | Proprietary VMS per-camera licence |
| Authorized presence & delivery passes (`AuthorizedPresence`) | Matches worker BLE/phone beacons, family vehicles, and scheduled time-boxed delivery passes (such as 04:30 milk tankers) to suppress nuisance alarms cleanly | Manual alarm arming/disarming |
| Operating modes (`working_day`, `night_armed`, `harvest_rush`, `lambing_calving`, `away_holiday`) | Adapts arming sensitivity, acoustic caps, and night verification behaviour to the farm's real seasonal calendar | Static rigid alarm schedules |
| All-weather air + `OFR-1` ground fallback | Automatically hands verification off to the LiDAR-equipped `OFR-1` rover during dense fog, storm winds, or inside covered machinery sheds and hay barns | Weather-grounded single-mode patrol |
| Jamming, power-cut & heartbeat watchdog (`MonitorSecurityHeartbeats`) | Flags simultaneous mains-power loss and RF/cellular link loss as Critical Jamming while holding aerial launch to prevent spoofed off-boundary flight | Unmonitored single-SIM alarms |
| Geofence, GDPR privacy mask & Legal Hold vault (`app/Support/security/privacy.ts`) | Enforces property-line polygons, computes signed zone digests, exports SHA-256 chain-of-custody manifests for police/insurers, and purges expired clips automatically (`PurgeExpiredSecurityClips`) unless placed under Legal Hold | Cloud NVR subscription and manual redaction |
| Cooperative Rural Watch advisories | Emits privacy-stripped regional pattern alerts (no farm names, faces, plates, or coordinates) so neighbouring holdings can watch for the same theft vector | Fragmented WhatsApp rumours |
| Security Console & Deterministic Playground | Manage modes, sensors, passes, permits, Legal Holds, silent readiness drills, Island Mode snapshots, and Fleet Emergency Halt at [/dashboard/security](/dashboard/security), or inspect 12 live cyber-physical scenarios at [/playground/security](/playground/security) | Opaque vendor black-box controllers |
| Cyber-physical safety & resilience stack | GNSS anti-spoofing, NTRIP anchor checks, MAVLink v2 + Ed25519 mission signing, dock BMS thermal-runaway isolation, `ISO 18497` rover safety + air-ground deconfliction, barn life-support sub-minute escalation, silent duress PIN, a password or authenticator check before protected actions, and C2PA origin provenance | Unverified single-layer alarms |

### Legal constraints

- **Data protection (GDPR Art. 6(1)(f) and German BDSG §4) applies strictly.**
  Continuous or triggered monitoring of farmyards requires a documented
  legitimate interest, clear signage at every entrance naming the controller
  and retention period, technical masking of public roads and neighbouring
  properties, and a Data Protection Impact Assessment (DPIA / DSFA) where
  systematic monitoring of accessible areas takes place.
- **Aviation law applies to every launch.** Night flights require a green
  flashing anti-collision light, and unattended dock launches or flights near
  buildings require **Specific category** authorisation (SORA/PDRA) from the
  national aviation authority. Never fly over uninvolved people. See
  [Regulation](/build/regulation).
- **No autonomous enforcement.** In Germany, commercial guarding services are
  regulated under `GewO §34a`. Open Farming provides detection and evidence
  delivery to the holding's owner or a licensed third-party security provider;
  the aircraft never chases, blocks or confronts people.

### Cost efficiency

- **Reuse the daytime scouting fleet.** A farm already running an
  [autonomous drone network](/features/autonomous-network) for crop scouting or
  [livestock and fence checks](/features/livestock-and-fences) already owns the
  dock, RTK base and thermal airframe. Perimeter security uses the idle hours
  between dusk and dawn.
- **Start with gate triggers alone.** Fixed thermal sensors on the main yard
  gate and diesel tank stop false alarms immediately, before any night aviation
  authorisation is filed.
