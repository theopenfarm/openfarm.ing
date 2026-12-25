---
description: "A modular ground rover, OFR-1, that complements the aerial scouting platform and serves every farm segment from one standard core."
---

# Ground robotics (`OFR-1`)

A commercial-pilot-grade modular ground rover architecture that complements Open
Farming's aerial scouting platform and serves every farm segment from one
standardised core.

Aerial drones are fast eyes. Ground rovers are the hands that work where
aircraft cannot legally or physically go.

## Why ground robotics completes Open Farming

Open Farming's aerial pipeline turns scouting flights into prescription maps,
and it does so honestly within European law. Ground robotics removes the four
structural ceilings that aircraft hit on working farms:

| Ceiling on aerial drones | Why it happens | How `OFR-1` solves it |
|---|---|---|
| **Plant protection law (`Pflanzenschutzgesetz §18`)** | Aerial spraying of plant protection products is prohibited by default in Germany and most of the EU | Mechanical and thermal spot weeding on the ground avoids aerial application law entirely |
| **Aviation rules (EU 2019/947)** | Unattended launch and BVLOS require Specific-category SORA authorisations taking weeks to months | Ground vehicles sit under EU Machinery Regulation `(EU) 2023/1230` and `ISO 18497`, not EASA airspace law |
| **Endurance, weather and canopy** | Multirotors fly 20 to 40 minutes, ground in wind or rain, and cannot see beneath a closed canopy | 48V-class LiFePO4 delivers 3.5 to 6.6 hours (3.07 kWh) or 5.8 to 11.0 hours (5.12 kWh) in wind and rain, with under-canopy cameras and soil probes |
| **Route density and battery logistics** | Travel time and LiPo cycling dominate [cost per hectare](/build/costs#cost-per-hectare) | A mobile drone-carrier deck (`TH-DOCK`) recharges and launches scouting aircraft directly in the field |

The platform loop stays identical to the rest of Open Farming: **detect, map,
treat only the affected ground, and keep an auditable record of what happened.**
On the demonstration field, where aerial scouting isolates weeds to 4.71 of 24.6
hectares, a ground rover does not drive across 24.6 hectares. It drives straight
to the 62 mapped treatment zones and leaves the clean ground untouched.

## One core, two track kits, five toolheads

Maintaining separate bespoke robots for arable farms, vineyards, glasshouses,
pastures and contractors destroys unit economics through duplicated spares,
firmware and CE conformity files. `OFR-1` solves every Open Farming segment with
**one IP65 commercial-pilot core ("The Spine")**, **two bolt-on track kits**
sharing roughly 90% of the bill of materials, and **five swappable toolheads**
mounted on one standardised mechanical, power, data and safety interface
(`OFR-Mount`).

```
                       Open Farming Platform (openfarm.ing)
                 TreatmentMap (GeoJSON/ISOXML)  <-->  Evidence & Logs
                                      |
                         +------------+------------+
                         |  OFR-1 IP65 Core Spine  |
                         |  48V LiFePO4 (3.07 kWh) |
                         |  Pilz Safety (PL d)     |
                         |  Jetson Orin NX + PX6X  |
                         |  Dual-RTK + 3D LiDAR    |
                         +------------+------------+
                                      |
               +----------------------+----------------------+
               |                                             |
      +--------+--------+                           +--------+--------+
      | OFR-1N (Narrow) |                           |  OFR-1W (Wide)  |
      | 780 mm alley    |                           | 1250-1500 mm    |
      | Glasshouse /    |                           | Arable / Pasture|
      | Vineyard/Orchard|                           | Mobile Dock     |
      +--------+--------+                           +--------+--------+
               |                                             |
               +----------------------+----------------------+
                                      |
                  OFR-Mount (48V + GbE + CANopen + Dual STO)
                                      |
    +------------+------------+-------+-----+------------+------------+
    |            |            |             |            |            |
 TH-SCOUT     TH-WEED     TH-CANOPY      TH-DOCK      TH-UTIL
 Under-canopy Mechanical  Vertical mast  Mobile drone Fence patrol &
 & soil probe spot weeder & pollination  landing deck 80 kg utility
```

### Segment coverage matrix

| Open Farming segment | Chassis kit | Primary toolheads | Jobs covered |
|---|---|---|---|
| [Arable](/use-cases/arable) | `OFR-1W` | `TH-WEED`, `TH-SCOUT` | Mechanical spot weeding from aerial maps, soil compaction probing, under-canopy disease checks |
| [Permanent crops](/use-cases/permanent) | `OFR-1N` | `TH-CANOPY`, `TH-WEED`, `TH-SCOUT` | Under-vine/under-tree weeding, canopy vigour and disease scouting, frost and soil logging |
| [Protected crops](/use-cases/protected) | `OFR-1N` | `TH-CANOPY`, `TH-SCOUT` | Daily glasshouse/polytunnel scouting where drones struggle, airflow pollination, micro-climate mapping |
| [Grassland and livestock](/use-cases/livestock) | `OFR-1W` | `TH-UTIL`, `TH-DOCK`, `TH-SCOUT` | Fence-line patrol, electric-fence voltage checks, mobile drone base for dawn wildlife and herd checks |
| [Operators](/use-cases/operators) | `OFR-1W` / `OFR-1N` | `TH-DOCK`, `TH-WEED`, `TH-SCOUT` | Multi-farm drone recharging and relay, high-margin organic weeding service, ground-truth validation |

## Which configuration should I choose?

| Primary farm goal | Start with | Why |
|---|---|---|
| Prove aerial-to-ground workflow with lowest mechanical risk | `OFR-1W` + `TH-SCOUT` | Ground-truth under-canopy cameras and soil penetrometer without actuated hoeing |
| Eliminate herbicides on organic arable, sugar beet, maize, or vegetables | `OFR-1W` + `TH-WEED` | Follows aerial `TreatmentMap` polygons and mechanically weeds only affected patches |
| Scout glasshouses, polytunnels, or narrow vineyards year round | `OFR-1N` + `TH-CANOPY` | 780 mm alley fit with LiDAR corridor SLAM and ducted pollination airflow |
| Run multi-parcel drone scouting or daily pasture/fence patrols | `OFR-1W` + `TH-DOCK` / `TH-UTIL` | Recharges scouting batteries in the field and patrols fences and electric kV |

## Why commercial pilot grade from day one

The `OFR-1` target hardware budget is **€10,000 to €25,000** for lean pilot
builds (and up to ~€29,000 for fully loaded industrial `OFR-1W + TH-WEED`; see
[Costs and BOM](/robotics/costs-and-bom)). Building a €2,000 hobby rover first
looks cheaper on paper, but hobby frames, unsealed connectors, consumer LiPo
packs and software-only emergency stops fail on the first wet morning in clay
soil and cannot legally be operated around farm staff.

Designing to commercial pilot standards from the first rolling chassis means:

- **IP65 ingress protection** on the core electronics spine, motor drives,
  connectors (Deutsch DT/DTP and M12) and external sensors.
- **48V-class (51.2V nominal) LiFePO4 battery chemistry** with CAN BMS instead
  of volatile LiPo packs (3,000+ cycle life, thermal stability, 3.5 to 11 hours
  field runtime depending on pack size and load).
- **Hardwired ISO 13849-1 PL d / Category 3 safety chain** (four corner E-stops,
  EU 868 MHz wireless safety E-stop, tactile bumpers, Pilz/SICK safety relay,
  dual-channel Safe Torque Off, spring-applied fail-safe brakes). Software is
  never trusted as the primary stop mechanism.
- **Dual-antenna RTK GNSS plus 3D LiDAR** so navigation stays accurate next to
  steel implements and degrades cleanly to SLAM under dense canopies or inside
  glasshouses.
- **Conformity-ready documentation** aligned with EU Machinery Regulation
  `(EU) 2023/1230` (applying across the EU from 20 January 2027) and `ISO 18497`.

## Pages in this section

| Page | Covers |
|---|---|
| [Chassis and powertrain](/robotics/chassis) | IP65 spine, `OFR-1N` narrow and `OFR-1W` wide kits, 4WD hub/gearbox drive, fail-safe brakes, 48V LiFePO4 pack |
| [Modular toolheads](/robotics/toolheads) | `OFR-Mount` mechanical/electrical/STO interface and all five swappable toolheads |
| [Sensors and compute](/robotics/sensors-and-compute) | Dual-antenna RTK heading, 3D LiDAR, stereo RGB-D, Jetson Orin NX + Pixhawk 6X split compute, power budget |
| [Safety and regulation](/robotics/safety-and-regulation) | Hardwired PL d safety chain, ISO 18497 ODD, EU Machinery Regulation 2023/1230, RED/EMC, Battery Reg, StVZO |
| [Software stack](/robotics/software-stack) | ROS 2 Jazzy, Nav2, `Fields2Cover`, `robot_localization`, ArduRover bridge, Open Farming `TreatmentMap` sync |
| [Wiring and pinouts](/robotics/wiring-and-pinouts) | 48V/24V/12V/5V power schematic, Pilz safety relay terminals, Deutsch/M12 pinouts, CANopen and Ethernet maps |
| [Configs and bring-up](/robotics/configs-and-bringup) | Standalone downloadable ArduRover, EKF, Nav2, CANopen and URDF configs plus the 6-stage commissioning checklist |
| [Costs and BOM](/robotics/costs-and-bom) | Itemised commercial-pilot BOM with EU and US suppliers, toolhead deltas, running costs and per-hectare math |
| [Prototype roadmap](/robotics/roadmap) | 12-month phased execution plan from digital twin and bench safety proof to CE conformity and paid pilots |

## Implementation status and safety boundary

This section is a **complete hardware, electrical, software and regulatory
prototype specification** prepared for physical build and bring-up. Consistent
with Open Farming's [capability implementation status](/features/#implementation-status)
and [flight-stack boundaries](/build/software/flight-stack):

- `OFR-1` is **not** yet a field-qualified, EMC-tested or CE-marked machine.
- Simulation outputs, bench harness runs and configuration templates do not
  establish compliance with EU Machinery Regulation `(EU) 2023/1230` or
  `ISO 18497`.
- Every physical bring-up stage must be executed behind independent hardwired
  emergency stops, physical wheel chocks or jack stands during initial spin-up,
  and direct line-of-sight human supervision until formal risk-assessment and
  conformity gates are closed.
- Monetary figures in these pages are indicative 2026 planning allowances, not
  dated supplier quotes or qualified compatible bills of materials. Verify exact
  ratings, current pricing, tax, shipping and spares with suppliers before
  ordering.

## Open-source software licences to verify before integration

The table below lists reference upstream components used in the `OFR-1` software
and firmware blueprint. Confirm exact commit hashes, container layers and
commercial obligations for your shipped build before placing a machine on the
market.

| Component | Upstream licence | Role in `OFR-1` | Notes |
|---|---|---|---|
| [ROS 2 Jazzy Jalisco](https://docs.ros.org/en/jazzy/) | Apache-2.0 (core packages; check individual plugins) | Autonomy middleware, TF, diagnostics, lifecycle | LTS supported through May 2029; audit third-party package licences individually |
| [Nav2](https://github.com/ros-navigation/navigation2) | Apache-2.0 and BSD-3-Clause | Costmaps, path planning, behaviour trees, recovery | Keep plugin inventory for NOTICE attribution |
| [Fields2Cover](https://github.com/Fields2Cover/Fields2Cover) | BSD-3-Clause | Headland generation and agricultural swath coverage | Ideal for arable row turns and polygon coverage |
| [robot_localization](https://github.com/cra-ros-pkg/robot_localization) | BSD-3-Clause | Dual-EKF sensor fusion and `navsat_transform_node` | Fuses wheel odometry, IMU and dual-antenna RTK |
| [ros2_canopen](https://github.com/ros-industrial/ros2_canopen) | Apache-2.0 | CANopen master for traction drives, BMS and toolheads | Standard CiA 402 motor-drive profiles |
| [ArduPilot Rover (4.6.x)](https://github.com/ArduPilot/ardupilot) | GPL-3.0-or-later | Optional real-time drive, dual-RTK and RC/MAVLink bridge | Conveying firmware binaries requires GPL v3 source offer and notices; see [Build guide licences](/build/#licences-to-decide-before-you-write-integration-code) |
| [VESC Firmware](https://github.com/vedderb/vesc_fw) | GPL-3.0-or-later | Optional BLDC FOC motor-controller firmware | Same GPL v3 conveyance rules apply if distributing modified firmware; industrial CANopen drives (e.g. Roboteq) avoid firmware maintenance |
| [Livox SDK2](https://github.com/Livox-SDK/Livox-SDK2) | MIT | Driver for Livox Mid-360 3D LiDAR | Retain copyright and MIT notice |
| [DepthAI / Luxonis](https://github.com/luxonis/depthai-ros) | MIT | ROS 2 driver for OAK-D Pro W PoE stereo cameras | Check any pretrained model weights separately |
| [RF-DETR / OpenCV / GDAL](/build/#licences-to-decide-before-you-write-integration-code) | Apache-2.0 / MIT | Shared perception and prescription geometry pipeline | Reuse Open Farming's existing aerial perception licences without AGPL surprises |
