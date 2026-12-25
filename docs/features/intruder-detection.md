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
| Mask | Property-line geofences, hardware privacy masks, and DSGVO / BDSG section 4 signage clip every frame to the holding, keeping public roads and neighbouring houses out of the record |
| Verify | Under EASA Specific-category night BVLOS authorisation, a docked drone lifts on a confirmed trigger to an observation standoff inside the boundary to check the gate, yard or outlying shed without approaching anyone. Human detections are strictly observe-and-alert only and never trigger deterrence cues |
| Alert | You are emailed straight away. If nobody answers a critical alarm, your deputy and your contracted security service are told next. The time-stamped evidence waits in the console, and every clip has a deletion date |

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
[hops](/use-cases/permanent#hops),
[potatoes](/use-cases/arable#potatoes),
[soft fruit and berries](/use-cases/permanent#soft-fruit-and-berries),
[glasshouses and protected crops](/use-cases/protected#glasshouses-and-protected-crops),
[winter wheat and barley](/use-cases/arable#winter-wheat-and-barley).

## Worked example (modelled holding)

On the seeded `Weidehof Sonnenau` demonstration holding
(`app/Support/content/demo-livestock.ts`), the `Hofzufahrt` yard gate opened at
`21:43:30 UTC` on 12 December 2026 during `night_armed` mode. The verification
flight held observation-only standoff inside the boundary, logged a medium
`Person at the gate` finding (confidence `0.86`) showing a walker passing by
who left the gate unlatched, and closed the incident at `22:05 UTC` once the
gate was shut, with zero deterrence cues emitted and automatic 72-hour clip
expiry scheduled.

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
| Weatherproof dock with UPS | Required for unattended dusk-to-dawn verification flights and power-cut resilience | See [docks](/build/docks) | | €2,000 to €6,000 DIY; €15,000 to €40,000 turnkey |
| Tamper-evident signage | Mandatory visible video-monitoring notices at every yard and gate entry | Local safety print supplier | Local safety print supplier | €20 to €60 |

### In-house software (implemented in OpenFarming)

| Component | Job | Replaces |
|---|---|---|
| Multi-sensor fusion engine (`app/Support/security/fusion.ts`) | Corroborates independent gate, thermal, mmWave radar, fence-energiser, RTK tamper, diesel ultrasonic, and fire-thermal triggers using noisy-OR fusion and tiered escalation (Tier 1 quiet log, Tier 2 alert, Tier 3 active dispatch) | Proprietary VMS per-camera licence |
| Authorized presence & delivery passes (`AuthorizedPresence`) | Matches worker BLE/phone beacons, family vehicles, and scheduled time-boxed delivery passes (such as 04:30 milk tankers) to suppress nuisance alarms cleanly | Manual alarm arming/disarming |
| Operating modes (`working_day`, `night_armed`, `harvest_rush`, `lambing_calving`, `away_holiday`) | Adapts arming sensitivity, acoustic caps, and night verification behaviour to the farm's real seasonal calendar | Static rigid alarm schedules |
| All-weather air + [`OFR-1`](/robotics/) ground fallback | Automatically hands verification off to the LiDAR-equipped [`OFR-1`](/robotics/) rover during dense fog, storm winds, or inside covered machinery sheds and hay barns | Weather-grounded single-mode patrol |
| Jamming, power-cut & heartbeat watchdog (`MonitorSecurityHeartbeats`) | Flags simultaneous mains-power loss and RF/cellular link loss as Critical Jamming while holding aerial launch to prevent spoofed off-boundary flight | Unmonitored single-SIM alarms |
| Geofence, GDPR privacy mask & Legal Hold vault (`app/Support/security/privacy.ts`) | Enforces property-line polygons, computes signed zone digests, exports SHA-256 chain-of-custody manifests for police/insurers, and purges expired clips automatically (`PurgeExpiredSecurityClips`) unless placed under Legal Hold | Cloud NVR subscription and manual redaction |
| Security Console & Deterministic Playground | Manage modes, sensors, passes, permits, Legal Holds, silent readiness drills, Island Mode snapshots, and Fleet Emergency Halt at [openfarm.ing/dashboard/security](https://openfarm.ing/dashboard/security), or inspect 12 live cyber-physical scenarios at [openfarm.ing/playground/security](https://openfarm.ing/playground/security) | Opaque vendor black-box controllers |
| Cyber-physical safety & resilience stack | GNSS anti-spoofing, NTRIP anchor checks, dock BMS thermal-runaway checks, air-ground deconfliction, barn life-support alarms that ignore quiet hours, silent duress PIN, and a password or authenticator check before protected actions | Unverified single-layer alarms |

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

## Related guides

- [Farm and property security](/guide/farm-security)
- [Cyber-physical and hardware security](/guide/cyber-physical-security)
- [Regulatory compliance matrix](/guide/regulatory-compliance)
- [HTTP API (`/api/security/*`)](/guide/api#farm-and-property-security)
- [Ground robotics (`OFR-1`)](/robotics/)
