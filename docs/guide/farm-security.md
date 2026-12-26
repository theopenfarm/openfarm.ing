---
description: "How docked drones, OFR-1 rovers and thermal perimeter sensors become a privacy-first, legally bounded farm protection layer."
---

# Farm and property security

Open Farming's Property Security System turns the same docked drones, `OFR-1`
ground rovers, and thermal perimeter sensors used for daytime agronomy into a
privacy-first, legally bounded farm protection layer. It covers intrusion
verification, rural asset theft (RTK domes, diesel, copper, machinery,
livestock), non-lethal predator deterrence, spontaneous hay-barn fire detection,
barn life-support failures, and jamming resilience.

> **Interactive simulator:** Inspect all 12 deterministic scenarios running live
> through the production fusion, standoff, and compliance engines at
> [openfarm.ing/playground/security](https://openfarm.ing/playground/security).
> Manage a holding's armed modes, delivery passes, SORA/GDPR permits, Legal
> Holds, readiness drills, and Fleet Emergency Halt at `/dashboard/security`.

## Architecture overview

```
  Perimeter, Asset & Barn Sensors (24 kinds: thermal, gate, fence kV,
  diesel ultrasonic, RTK tamper, copper loop, hay fire, barn CO2/airflow,
  dock BMS, chemical store, wash bay, guardian-dog collars, passive RF)
                                |
                                v
  +-------------------------------------------------------------------+
  |  Multi-Sensor Fusion Engine  (app/Support/security/fusion.ts)     |
  |  - Authorized presence & delivery-pass suppression                |
  |  - Livestock Guardian Dog (HSH) exclusion & corroboration         |
  |  - Noisy-OR probability fusion + multi-modality bonus             |
  |  - Weather / indoor / permit platform routing (Drone / OFR-1)     |
  +-------------------------------------------------------------------+
          |                       |                        |
          v                       v                        v
  Observation-Only        Non-Lethal Wildlife      GDPR Evidence Vault
  Human Standoff          Deterrence               & Resilience Stack
  (GewO sec. 34a)         (deterrence.ts)          (privacy.ts / resilience.ts)
  - >= 30 m / 35 m AGL    - Cue & bearing rotate   - Hardware masks + digest
  - Zero pursuit          - Nachtruhe dB shaping   - 72 h TTL auto-purge
  - Human escalation      - Protected-species gate - Legal Hold + SHA-256 chain
```

## Context-aware farm operating modes

Static residential alarm schedules fail on working farms: a combine returning at
23:30 during harvest is normal, whereas an unknown van at the diesel bay at
02:15 is not, and lambing paddocks require quiet predator protection. Five
presets in `app/Support/security/modes.ts` govern arming sensitivity:

| Mode | Yard motion | Critical assets (fire, RTK, fuel, barn, chem, fence) | Maternity quiet cues | Auto-escalate Tier 3 |
|---|---|---|---|---|
| `working_day` | Suppressed (silent diary) | Always armed | No | Critical life-safety/fire only |
| `night_armed` | Active perimeter fusion | Always armed | No | Yes |
| `harvest_rush` | Allows after-hours allowlisted harvest traffic | Always armed | No | Yes |
| `lambing_calving` | Active perimeter fusion | Always armed | Yes (0 dB acoustics; visual cues only) | Yes |
| `away_holiday` | Heightened sensitivity + randomized patrols | Always armed | No | Yes |

## Multi-sensor fusion and threat taxonomy

A single motion floodlight or lone camera blob produces false alarms on foxes
and wind-blown branches until nobody checks alerts. `fuseSecurityTriggers()`
correlates independent sensor modalities with noisy-OR fusion:

- **Single low-confidence trigger** on a non-critical sensor stays **Tier 1** (silent diary review; never wakes the farmer or launches an aircraft).
- **Corroborated multi-sensor trigger** (e.g., gate contact + yard thermal + ultrasonic fuel drop) receives a multi-modality corroboration bonus and escalates to **Tier 2** (an alert to the farmer) or **Tier 3** (the most urgent). A critical incident nobody answers goes on to the deputy and the control room, see [below](#who-is-told).
- **Life-safety and catastrophic hazards** (`fire_hotspot`, `barn_life_support`, `battery_thermal_runaway`, `duress_coercion`, `chemical_breach`) bypass quiet hours and go straight to **Tier 3** even from `working_day`.
- **The same alarm again** (same threat, subject, zone and field) within 15 minutes is counted on the incident already open, so a fence fault that reports every minute raises one incident, not sixty. After an hour, or when it gets more serious, it is raised afresh.

### Supported sensor and threat categories

| Domain | Sensor kinds (`SecuritySensor.kind`) | Threat kinds (`SecurityIncident.threat_kind`) | Verification platform |
|---|---|---|---|
| Yard & perimeter | `thermal_camera`, `gate_contact`, `seismic_radar`, `acoustic_node`, `camera_tamper` | `intruder`, `vandalism`, `gate_stuck_open` | Drone (30 m standoff) or `OFR-1` in fog/wind |
| Rural asset theft | `fuel_ultrasonic`, `rtk_tamper`, `copper_loop`, `machinery_tracker`, `chemical_store` | `theft_fuel`, `theft_rtk`, `theft_machinery`, `chemical_breach` | Dual air+ground or drone standoff |
| Predators & stock | `fence_energiser`, `guardian_collar`, `thermal_camera`, `acoustic_node` | `predator`, `fence_fault`, `theft_livestock` | Drone non-lethal cues + herd containment suggestion |
| Fire hazards | `fire_thermal`, `silo_thermal` | `fire_hotspot` | Dual air+ground (`OFR-1` inside barn aisle + drone roof watch) |
| Barn life-support | `barn_life_support`, `slurry_gas`, `water_trough` | `barn_life_support` | `OFR-1` ground rover inside barn aisle (`ofr1_rover`) |
| Biosecurity & irrigation | `wash_bay`, `irrigation_valve` | `biosecurity`, `irrigation_sabotage` | Fixed + drone span inspection |
| Cyber-physical & airspace | `battery_bms`, `dock_tamper`, `ups_power`, `rf_spectrum`, `adsb_flarm` | `battery_thermal_runaway`, `jamming`, `gnss_spoof`, `power_cut`, `rogue_drone`, `duress_coercion` | Aerial held (`fixed_only` + out-of-band alert) |

## Authorized presence, delivery passes, and guardian dogs

False alarms erode trust faster than missed alerts. The `AuthorizedPresence`
model lets a holding allowlist known people, vehicles, and working animals:

- **Scheduled delivery passes (`delivery_pass`):** Issue time-boxed, gate-scoped passes for recurring early-morning visits (such as a 04:30-05:15 milk tanker). Matching triggers suppress alarms and drone launches while recording a clean diary entry.
- **Staff beacons, farm vehicles, and contractor passes (`staff_fob`, `farm_vehicle`, `contractor_pass`):** Allow harvest traffic and scheduled vets without disarming critical assets.
- **Livestock Guardian Dog (HSH) protection (`guardian_dog`):** Registered guardian dogs (Kangal, Pyrenäenberghund, Maremmano) wearing a collar beacon are never deterred. When a guardian dog alerts alongside a perimeter thermal or acoustic predator trigger, the system treats the dog's alert as corroboration while locking deterrent cues clear of the dog.

## Non-negotiable legal and ethical boundaries

### 1. Humans: observation-only standoff (`GewO §34a`)

In `app/Support/security/deterrence.ts`, any encounter classified as `human` is
hard-locked in software:

- `observationOnly: true`, `pursuitAllowed: false`, `spotlightAllowed: false`, `maxSpeakerSplDb: 0`.
- Hard minimum standoff floor: **30 m horizontal** and **35 m AGL** (inflated automatically by `3x hAcc` if positioning degrades).
- Flight paths and camera fields of view are hard-clipped inside the holding's registered property boundary.
- Escalation to police or a licensed security guard belongs strictly to a human operator or contracted VdS control room.

### 2. Wildlife and predators: strictly non-lethal (`BNatSchG` & `Nachtruhe`)

- **Zero physical contact:** No projectiles, chemical agents, or dive maneuvers.
- **Closed-loop anti-habituation:** Rotates sensory cues (`modulated_spotlight_sweep`, `directional_bioacoustic`, `varied_bearing_presence`, `low_freq_rotor_pulse`) and approach bearings based on historical departure times so predators and wild boar do not habituate.
- **Protected-species gate:** Strictly protected species under German `BNatSchG §44` and EU Habitats Directive Annex IV are hard-bounded in `deterrence.ts`: `raptor` is always locked to `standoff_observation_only` (0 dB, zero spotlight, zero pursuit) unconditionally, while `wolf` defaults to `standoff_observation_only` unless an explicit written regional permit is recorded in `SecurityPermit`.
- **Neighbour acoustic shaping (`Nachtruhe`):** Between 22:00 and 06:00, directional speaker headings avoid registered residential `quiet_zones` sectors and apply wind-aware dB reductions.

### 3. Privacy-by-design and GDPR (`Art. 6(1)(f)` & `BDSG §4`)

- **Property-line privacy masks:** Public roads, footpaths, and neighbouring homes are stored as `privacy_masks` polygons on `PerimeterZone`, hashed into a signed `zoneDigestSha256`, and masked out before storage.
- **Automatic retention purge:** `PurgeExpiredSecurityClips` runs hourly (`app/Scheduler.ts`), erasing raw trigger payloads and media references past `retention_expires_at` (default 72 hours, maximum 168 h routine ceiling per DSK `BDSG §4` guidance) and writing a SHA-256 deletion receipt onto the audit chain.
- **Legal Hold & tamper-evident export:** Operators can freeze any incident under **Legal Hold** with a police or insurer case reference, exempting it from automatic purge, and export a signed SHA-256 chain-of-custody manifest (`GET /api/security/incidents/{id}/evidence`).
- **GDPR Operational Governance (`Art. 6-38`, `Art. 44-49`, `Art. 88` & `BDSG §§ 4, 26, 38`):** Holdings can export their SHA-256 sealed **Art. 30 Record of Processing Activities (RoPA)** (`GET /api/security/gdpr/ropa`), generate live multi-lingual **`BDSG §4(2)` layered entrance signage** (`GET /api/security/gdpr/signage`), evaluate mandatory **Art. 35/36 DPIAs** (`POST /api/security/gdpr/dpia`), run **Art. 6(1)(f) 3-step Legitimate Interest Assessments** (`POST /api/security/gdpr/lia`), check **German `BDSG §38` / Art. 37 DPO designation & conflict-of-interest rules** (`POST /api/security/gdpr/dpo-check`), audit **`BDSG §26` / `BetrVG §87` employee privacy** (`POST /api/security/gdpr/employee-privacy`), audit **Art. 28 AVVs & Chapter V international transfers** (`POST /api/security/gdpr/transfer-audit`), log and track **Art. 33/34 72-hour personal data breaches** (`GET/POST /api/security/gdpr/breaches`), and manage **Art. 15-22 DSAR 1-month SLAs and Art. 18 processing restrictions** (`GET/POST /api/security/gdpr/dsar`). See the [Regulatory compliance matrix](/guide/regulatory-compliance).

## Operational resilience and human-factor controls

- **Fleet-Wide Emergency Halt (`POST /api/emergency/halt`):** Instant, zero-friction kill switch (explicitly exempted from step-up authentication) that atomically aborts active herding moves, cancels scheduled flights, pauses active capabilities, and logs an immutable halt event.
- **Step-up confirmation (`app/Support/step-up.ts`, `POST /api/auth/confirm`):** Ending `away_holiday`, releasing a Legal Hold, exporting evidence, changing the disarm PINs, giving somebody access to the holding, creating or rotating an API key and showing the control room's signing secret need the password, or the authenticator or a recovery code when two-factor sign-in is on, given in this session within the last 5 minutes. Signing in counts; refreshing a token does not. The console asks on `/account/confirm`; an API client gets `403` with `step_up_required`. An account that only ever signed in with Google or Apple sets a password once through the forgot-password mail. Arming and the emergency halt never ask.
- **Disarm and duress PINs (`POST /api/security/pins`, `POST /api/security/duress-check`):** The owner sets a disarm PIN and, if wanted, a duress PIN in the security console, after confirming who they are. Both are stored as scrypt hashes, and nothing on site says whether a duress PIN exists. Either PIN switches the holding to `working_day` with the same answer, in the same time and with the same audit entry; the duress PIN also raises a Tier 3 `duress_coercion` incident under Legal Hold. For 72 hours every action that takes an incident id answers as if that incident did not exist, and the account export leaves it out, so an export made in that time is not complete. After that the owner can export its evidence with the number from the off-site alert. Five wrong PINs lock the keypad for 15 minutes.
- **Offline "Island Mode" Edge Sync (`GET /api/security/island-snapshot`):** Exports a signed 24-hour snapshot of the active mode, delivery passes, and privacy mask digest so the local edge hub survives severed fiber and jammed LTE.
- **Weekly Silent Readiness & Chaos Drill (`RunSecurityReadinessDrill`):** Runs every Sunday at 03:00 (and on demand via `POST /api/security/readiness-drill`) to audit dock UPS reserve, dual-SIM/LoRaWAN failover, electric fence baseline voltage, privacy-mask digest, SORA permit expiry (`< 30 days` warning), and TPM2/OTA integrity without waking neighbours.

## Who is told

An alert that needs a person is delivered to the owner of the holding (in-app inbox, email, and any registered browser Web Push or mobile push devices, subject to per-category channel preferences), in the language chosen under Alerts & connections or, without one, the language they signed up in. That covers critical and high incidents, power cuts, sensors that went offline, an emergency halt, an overdue lone worker, a head count finding fewer animals than expected (`herd.animals_missing`, unless the owner recorded the count themselves), and a herd move that was aborted or never reported back.

| Step | When | Channel |
|---|---|---|
| Owner | At once. During quiet hours or a temporary snooze only urgent alerts are sent: critical incidents, intruders, power cuts, emergency halts, overdue lone workers, missing animals (`herd.animals_missing`), and herd drives. The rest waits until quiet hours or snooze ends | In-app inbox, email, and Web/mobile push (configurable per category on `/dashboard/notifications`) |
| Deputy | When nobody has answered a critical incident, an overdue lone worker or a silent herd drive within the delay you set (1 to 60 minutes, 5 by default) | Email |
| Control room | After a further 30 to 600 seconds (90 by default), or at the deputy's turn when there is no deputy | Signed HTTPS webhook |

Three more operational email families go to the owner only, with no deputy and no webhook:

- **Daily compliance and upkeep summary (`RunWave9ComplianceWatchdog` & `CheckSecurityExpiries`):** Lists expiring night flight permits (30 days ahead, 7 days ahead, and on expiry), weak sensor batteries, water allowances at 80, 95, and 100%, old device keys, unreadable treatment dates, broken audit trails, overdue or <= 24 h 72-hour EASA occurrence reports, overdue or <= 24 h GDPR Art. 33/34 breach deadlines, and overdue or <= 5-day GDPR Art. 12(3) DSAR deadlines. Each item is emailed once per escalation stage.
- **Hourly drone watch (`WatchDrones`):** Emails the owner when a connected drone goes offline, waits on a human action, or has aviation papers expiring within 14 days.
- **Afternoon frost warnings (`WarnFrostNights`):** Sent from March to May on fields with frost protection on or requested when the coming night may freeze; sent during quiet hours too.

## Example: signed edge trigger ingest (`POST /api/security/triggers`)

Edge hubs sign multi-sensor payloads using a per-holding key derived from
`SECURITY_EDGE_WEBHOOK_SECRET` via
`HMAC-SHA256(secret, "openfarm.ing:edge:farm:<farm_id>")` and sign
`${timestamp}.${rawBody}` (or authenticate with an `edge:ingest` scoped API key):

```bash
TS=$(date +%s)
BODY='{"farm_id":1,"triggers":[{"sensor_id":"gate-north-01","kind":"gate_contact","threat_kind":"intruder","subject":"human","confidence":0.86,"zone":"yard-north"},{"sensor_id":"therm-yard-02","kind":"thermal_camera","threat_kind":"intruder","subject":"human","confidence":0.91,"zone":"yard-north"}]}'
FARM_KEY=$(printf 'openfarm.ing:edge:farm:1' | openssl dgst -sha256 -hmac "$SECURITY_EDGE_WEBHOOK_SECRET" -hex | awk '{print $2}')
SIG=$(printf '%s.%s' "$TS" "$BODY" | openssl dgst -sha256 -hmac "$FARM_KEY" -hex | awk '{print $2}')

curl -X POST https://openfarm.ing/api/security/triggers \
  -H "Content-Type: application/json" \
  -H "X-OpenFarming-Timestamp: $TS" \
  -H "X-OpenFarming-Signature: v1=$SIG" \
  -H "Idempotency-Key: trig-yard-20260418-0215" \
  -d "$BODY"
```

Because two independent sensor modalities corroborate (`gate_contact` +
`thermal_camera`), `fuseSecurityTriggers()` adds the multi-modality bonus,
raises a Tier 3 incident, locks human standoff to `>= 30 m` horizontal /
`>= 35 m` AGL (`observationOnly: true`, `0 dB`), and replays the same response
safely if the hub retries with the same `Idempotency-Key`.

- **No SMS or voice calls.** Open Farming has no telephony provider. A deputy's phone number is stored for people to call and is never contacted by the system, so the deputy needs an email address to be alerted. Signed-in holding members can opt into browser Web Push (RFC 8292 VAPID) and native mobile push (Expo, FCM, APNs) alongside the in-app inbox on `/dashboard/notifications`.
- **Answering stops it.** Any response to the incident, a check-in by the worker or a report from the drive ends the escalation. Placing a legal hold does not. Each step is taken once and logged on the incident.
- **Nothing is lost in an outage.** Alerts wait in a stored outbox. `DeliverAlerts` sends them every minute and repeats a refused one up to nine more times over about nine hours. An alert counts as delivered only once the mail provider or the receiver has accepted it.
- **Silent coercion alarm.** A duress code alerts the deputy, the control room and the holding's webhooks. It is never shown on the console, its live stream, the in-app inbox, push devices or the audit list, and it is not emailed to the owner, whose mailbox may be watched. The alert that leaves the holding carries the incident's number: after 72 hours the owner can open and close it under that number (`/dashboard/security` never lists it, nor does `GET /api/security-incidents`). A holding with none of the three has nobody to alert, and the integrations page and the PIN form say so.

`/dashboard/integrations` lists which of these channels a holding really has.

## Deterministic Security Playground (12 scenarios)

Every scenario at `/playground/security/<slug>` runs the exact production modules (`fusion.ts`, `deterrence.ts`, `privacy.ts`, `securitymap.ts`) with deterministic outputs:

| Slug | Category | What it proves |
|---|---|---|
| `yard-intruder-diesel` | `asset_theft` | Multi-sensor gate + thermal + diesel siphon -> Tier 3 + 30 m observation-only standoff |
| `wolf-lambing-paddock` | `predator` | Guardian dog collar corroboration without deterring the dog + quiet Lambing Mode visual cue |
| `boar-fence-breach` | `predator` | Electric fence 0.4 kV drop + anti-habituation bearing rotation + `Nachtruhe` neighbour cone |
| `authorized-milk-tanker` | `intrusion` | Scheduled 04:30-05:15 delivery pass suppresses alarm and keeps dock idle |
| `barn-hay-fire` | `hazard` | 74 C internal hay bale hotspot -> dual `OFR-1` barn aisle + exterior drone roof watch |
| `fog-rover-fallback` | `resilience` | RTK dome tamper in 80 m freezing fog -> automatic `OFR-1` LiDAR rover handoff |
| `jammer-sabotage` | `resilience` | Mains power loss + cellular drop -> Critical Jamming alert with aerial launch held |
| `gnss-spoof-ntrip-drift` | `resilience` | SDR GNSS vs. IMU divergence + NTRIP drift -> inertial/optical hold and margin inflation |
| `dock-battery-thermal-runaway` | `hazard` | 6S LiPo cell delta + VOC/H2 gas -> charger contactor open + battery serial quarantine |
| `rogue-drone-adsb-yield` | `intrusion` | Unauthorized third-party scout drone -> passive legal Remote ID log, farm fleet held |
| `barn-ventilation-life-support` | `hazard` | 03:20 poultry barn CO2 / airflow failure -> bypasses quiet hours, alerts at once + `OFR-1` |
| `chemical-bunker-breach` | `asset_theft` | Forced chemical/ammonium-nitrate store entry -> Tier 3 precursor escalation + 30 m standoff |

## Related pages

- [Regulatory compliance matrix](/guide/regulatory-compliance)
- [Cyber-physical and hardware security](/guide/cyber-physical-security)
- [Perimeter and intruder detection](/features/intruder-detection)
- [Non-lethal protection](/features/non-lethal-protection)
- [HTTP API reference](/guide/api)
- [The farmer console](/guide/dashboard)
