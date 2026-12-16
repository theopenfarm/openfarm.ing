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

### In-house software

| Component | Job | Replaces |
|---|---|---|
| Perimeter trigger ingest | Filters gate sensor events by working-hours schedule and person/vehicle classifier so foxes and wind do not wake the farm | Proprietary VMS per-camera licence |
| Geofence & privacy mask pipeline | Enforces property-line flight polygons and clips/masks neighbouring ground and roads before clips are written | Manual redaction |
| Encrypted alert & evidence vault | Pushes signed alerts (push, SMS, email or webhook to a security control centre) with automatic TTL purge | Cloud NVR subscription |
| Access & retention audit log | Records who viewed or exported each clip and proves automatic deletion after expiry | Spreadsheet compliance logs |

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
