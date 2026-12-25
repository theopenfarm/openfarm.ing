---
description: "Moving from aerial drones to autonomous ground robots trades aviation law for industrial machinery law."
---

# Safety and regulation

Moving from aerial drones to autonomous ground robots trades aviation law for
industrial machinery law. That trade removes two huge blockers (`Pflanzenschutzgesetz §18`
aerial spraying prohibitions and EASA BVLOS authorisations), while introducing
strict legal obligations around physical safety, CE conformity and workplace
risk.

**This page is engineering orientation, not legal advice.** Confirm the exact
conformity pathway, harmonised standards and national agricultural rules with a
Notified Body, an accredited EMC/safety test house, and your local authority
before placing any autonomous machine on the market or operating it commercially.

## Aviation law versus ground machinery law

| Regulatory topic | Aerial drone ([Regulation](/build/regulation)) | Ground rover (`OFR-1`) |
|---|---|---|
| **Primary EU framework** | EASA UAS `(EU) 2019/947` & `2019/945` | **EU Machinery Regulation `(EU) 2023/1230`** (mandatory across the EU from **20 January 2027**, replacing Directive `2006/42/EC`) |
| **Autonomous / unattended operation** | Leaves Open category; requires Specific-category SORA authorisation | Governed by `ISO 18497` (highly automated agricultural machines) and Annex III EHSRs of `(EU) 2023/1230` |
| **Mechanical weed control** | Not applicable from air | **Permitted without plant-protection spray restrictions** (mechanical hoeing/tines apply no regulated substance) |
| **Chemical plant protection** | Prohibited by default from air (`Pflanzenschutzgesetz §18`) | Permitted only if a ground spray toolhead passes ground equipment inspection (`Gerätekontrolle`), JKI listing and operator `Sachkundenachweis` |
| **Public road transit** | Airspace / UAS geographical zones | **Prohibited on public roads** (`StVZO` / vehicle type approval); move between fields on a road-legal trailer |
| **Mandatory liability cover** | Mandatory UAS third-party liability | Commercial machinery & farm-operator third-party liability insurance (confirm explicit autonomous-machinery cover in writing) |

## EU Machinery Regulation `(EU) 2023/1230`

Because `(EU) 2023/1230` applies fully from **20 January 2027**, every new
`OFR-1` commercial pilot should be designed directly against its Essential
Health and Safety Requirements (Annex III) rather than the outgoing 2006
directive:

- **Autonomous mobile machinery (Annex III, Section 3.2 & 3.3)**: Requires a
  defined supervisor function, safe movement within a bounded working zone,
  automatic obstacle and person detection, and safe stopping before collision.
- **Software safety and cybersecurity (Annex III, Section 1.1.9 & 1.2.1)**:
  Safety-related control systems must be protected against accidental or
  malicious corruption (signed firmware, locked boot/SSH, segmented internal
  network, no unauthenticated remote drive commands over LTE).
- **Self-evolving / AI safety functions (Annex I & EU AI Act `(EU) 2024/1689`)**:
  Never place an opaque machine-learning model inside the primary safety-stop
  loop. Under the EU AI Act, AI safety components covered by Machinery
  Regulation Annex I are classified as **high-risk AI** (requiring 6-month
  automated decision logs, human oversight, and bias/risk governance; see
  [Regulatory compliance matrix](/guide/regulatory-compliance#4-strict-gdpr-eu-2016-679-amp-german-bdsg-compliance)).
  Keeping AI vision strictly as an *advisory* slow-down/avoidance layer while a
  deterministic LiDAR safety zone and hardwired ISO 13849-1 PL d bumper/E-stop
  chain guarantee the physical safety function keeps conformity tractable and
  auditable.
- **Technical File & CE Marking**: Before commercial placement, compile the
  complete Technical File: `ISO 12100` risk assessment, `SISTEMA` / PL d
  calculations, electrical schematics, EMC/RED test reports, software version
  records, operator manual in the destination language (e.g. German), and the
  EU Declaration of Conformity.

## `ISO 18497`: Operational Design Domain and perception zones

`ISO 18497` (Agricultural machinery and tractors - Safety of highly automated
agricultural machines) defines how an autonomous field machine behaves around
people, obstacles and parcel boundaries.

### Explicit Operational Design Domain (ODD) for `OFR-1`

The rover must refuse to arm autonomous mode (and execute a controlled stop if
already moving) whenever any ODD boundary is breached:

| ODD parameter | Hard limit (`OFR-1N`) | Hard limit (`OFR-1W`) | Enforced by |
|---|---|---|---|
| **Maximum autonomous speed** | 1.0 m/s transit; 0.5 m/s in alleys | 1.5 m/s transit; 0.5 m/s weeding | ArduRover parameter + Nav2 cap + drive firmware RPM ceiling |
| **Maximum operating slope** | 20 deg pitch / 15 deg roll | 25 deg pitch / 18 deg roll | Pixhawk triple-IMU tilt trip -> controlled brake lock |
| **Geofence buffer** | >= 1.5 m inside parcel / greenhouse wall | >= 2.0 m inside parcel boundary, ditches and roads | Independent ArduRover fence AND Nav2 keepout mask |
| **Visibility & weather** | Dry indoor or rain <= 15 mm/h; temp -5 to 40 C | Rain <= 15 mm/h; wind <= 15 m/s (<= 10 m/s with `TH-DOCK`); temp -5 to 40 C | BMS temp + local weather / operator pre-mission sign-off |
| **Human presence** | No uninvolved persons inside the active work zone | Same; posted field-edge warning signs | LiDAR/OAK-D stop zones + supervisor line-of-sight during pilot |

### Three-tier obstacle stop envelope

```
       +----------------------------------------------------------+
       |  4.0 m WARNING ZONE (LiDAR + OAK-D)                      |
       |  Speed capped to 0.4 m/s; amber beacon flashes fast      |
       |                                                          |
       |    +------------------------------------------------+    |
       |    |  1.5 m CONTROLLED STOP ZONE (LiDAR + Radar)    |    |
       |    |  Zero velocity command; brakes engage; wait    |    |
       |    |  for clear path or supervisor approval         |    |
       |    |                                                |    |
       |    |    +--------------------------------------+    |    |
       |    |    |  0.0 m HARDWIRED BUMPER / E-STOP     |    |    |
       |    |    |  Pilz relay trips -> STO + Brakes    |    |    |
       |    |    |  Requires manual physical reset      |    |    |
       |    |    +--------------------------------------+    |    |
       |    +------------------------------------------------+    |
       +----------------------------------------------------------+
```

## Hardwired `ISO 13849-1` (PL d, Category 3) safety architecture

**Rule zero: Linux, ROS 2, Nav2, Jetson, and ArduRover are never part of the
emergency stop path.** Every safety-critical stop runs through a dedicated,
redundant, dual-channel hardwired safety relay (such as a [Pilz PNOZ s4 / s5](https://www.pilz.com)
or [SICK Flexi Soft](https://www.sick.com)).

### Safety inputs (dual-channel normally closed, cross-fault monitored)

1. **Four corner mushroom E-stop buttons**: Red latching actuators on yellow
   shrouds (`ISO 13850`, IP65), reachable from every side of the rover.
2. **Certified wireless safety E-stop receiver**: EU 868 MHz PL d / Cat. 3
   receiver paired to the operator's belt fob (loss of RF link for > 500 ms
   opens both safety channels automatically).
3. **Front and rear tactile safety bumpers**: `ISO 13856-2` pressure-sensitive
   edges mounted across the full width of the chassis and protruding toolheads.
4. **Hardware compute watchdog**: External watchdog timer relay monitoring a
   10 Hz square-wave pulse from the Jetson / Pixhawk safety supervisor. If the
   pulse freezes high or low for > 250 ms, the watchdog opens the autonomous
   motion enable loop (while still allowing manual RC recovery if E-stops are
   clear).

### Safety outputs (fail-safe de-energised on trip)

When any safety input opens:

1. **Main 48V traction contactor opens** (mechanically disconnecting battery
   power from traction bus, with welded-contact mirror-contact monitoring back
   into the Pilz PNOZ s4 monitored reset feedback loop `S34`).
2. **Dual-channel Safe Torque Off (STO)** drops on every motor drive within
   < 20 ms.
3. **24V brake release coils de-energise**, causing the spring-applied
   electromagnetic brakes to lock the wheels mechanically.
4. **`OFR-Mount` toolhead 48V contactor and STO loop open**, cutting all power
   to weeding gantries, tines, blowers or dock actuators.
5. **No auto-restart**: Twisting out an E-stop button or clearing a bumper
   **never** restarts the rover. An operator must press the dedicated blue
   monitored **Safety Reset** button on the chassis (or execute a deliberate
   supervisor re-arm sequence) after physically inspecting the machine.

### Visual and audible signalling

- **Status beacon tower** (IP65, mounted at the top of the mast):
  - Solid green: Powered on, idle, brakes locked.
  - Flashing amber: Manual RC mode or warning zone active.
  - Flashing blue + 2-second pre-start warning chime: Autonomous mode armed and
    moving.
  - Solid red: Hardwired E-stop / safety fault tripped.
- **Acoustic pre-motion alert**: Mandatory 2-second audible tone (75 to 85 dB
  at 1 m, respecting local night-time `Nachtruhe` rules near residences) before
  the rover initiates autonomous motion or energises `TH-WEED`.

## Additional EU and German compliance regimes

| Regime | What it requires for `OFR-1` |
|---|---|
| **EMC Directive `2014/30/EU`** | 4 kW PWM motor drives radiate heavy broadband noise. Use shielded twisted motor phase cables terminated 360 degrees at EMC cable glands, common-mode ferrite chokes on every motor/battery feed, star grounding to the aluminium spine, and budget for an EMC pre-compliance scan before field deployment |
| **Radio Equipment Directive `2014/53/EU` (RED / BNetzA)** | All radios (Teltonika LTE, ExpressLRS 2.4 GHz / 868 MHz, wireless safety E-stop 868 MHz) must be CE-marked and locked to EU LBT / ERP power limits. Never operate US 915 MHz bands in the EU |
| **EU Battery Regulation `(EU) 2023/1542` & `UN 38.3`** | Source LiFePO4 cells or assembled packs with valid `UN 38.3` transport test summaries, maintain full BMS traceability, affix required capacity/disposal markings, and prepare for the **Digital Battery Passport** mandatory from **18 February 2027** for industrial packs > 2 kWh (both `OFR-1`'s 3.07 kWh and 5.12 kWh packs exceed this threshold) |
| **Occupational safety (`ArbSchG` / `DGUV` / `SVLFG`)** | Maintain a written farm workplace risk assessment (`Gefährdungsbeurteilung`), instruct every worker on the four E-stop locations and safe approach rules, post field-entrance signage during autonomous trials, and charge LiFePO4 packs in a ventilated, fire-segregated area |
| **Data protection (`GDPR` / `BDSG §4`)** | Apply the same privacy discipline as aerial scouting: record imagery inside parcel boundaries only, strip EXIF GPS metadata, auto-purge routine security clips at 72 hours (unless frozen under Legal Hold), blur or discard incidental people/vehicles on farm lanes, and post `BDSG §4(2)` entrance signage whenever `TH-UTIL` runs thermal/RGB patrols. See [Regulatory compliance matrix](/guide/regulatory-compliance) |

## Compliance records to keep from day one

| Record | Stored per |
|---|---|
| `ISO 12100` hazard register and risk reduction sign-off | Hardware revision (`OFR-1` + each toolhead) |
| Daily pre-deployment E-stop, wireless fob and bumper functional test | Operating day / shift |
| Geofence polygon checksum and ODD sign-off | Mission |
| Obstacle-stop, E-stop trip and tilt-trip event log | Event (immutable append-only log) |
| Battery cycle count, BMS cell-balance health and charger log | Battery cassette serial number |
| Maintenance log: brake pad/torque check, fastener torque, IP65 gasket check | Chassis serial number |
| Prescription input digest and ground as-applied / ground-truth record | Field and pass |

## Air-ground coordination

The rover's stops (E-stop, bumper, protective field, tilt cutoff, no-go areas)
belong to its hardwired `ISO 13849-1` safety relay and its own controller. The
server does not supervise them. What it checks, in
`app/Support/security/rover-safety.ts`, is the distance between a drone and the
rover at pre-flight:

- **3D air-ground deconfliction (`checkAirGroundDeconfliction`):** Enforces a dynamic `15 m` horizontal / `12 m` vertical exclusion cylinder around `OFR-1` during dual barn/yard security responses so drones never collide with the rover or blind LiDAR optics with rotor downwash.

See [Cyber-physical and hardware security](/guide/cyber-physical-security) and
[Farm and property security](/guide/farm-security) for the complete system.
