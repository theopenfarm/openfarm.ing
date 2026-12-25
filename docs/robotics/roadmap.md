---
description: "A 12-month plan taking OFR-1 from digital twin and bench safety checks to CE-conformant pilot deployments, with hard exit gates between phases."
---

# Prototype roadmap

A 12-month phased execution plan taking `OFR-1` from digital twin and bench
safety verification to CE-conformant commercial pilot deployments, with hard
exit gates between every phase.

Follow the same capital discipline used in the [Build guide](/build/#the-build-order-that-works):
**retire the riskiest subsystem first, prove one working loop end to end, and
never fabricate five toolheads before the rolling core survives 100 hours in
real mud.**

## Phase summary

```
Month  1   2   3   4   5   6   7   8   9   10  11  12
       |---|-------|-----------|-----------|-----------|
       P0  Phase 1   Phase 2     Phase 3     Phase 4
       Sim Core +    TH-WEED +   TH-DOCK +   CE (2023/1230)
       &   TH-SCOUT  TH-CANOPY   TH-UTIL     & Paid Pilots
       Bench
```

| Phase | Duration | Primary deliverable | Hard exit gate (must pass before next phase) |
|---|---|---|---|
| **Phase 0: Digital Twin & Bench Safety** | Weeks 1 to 4 | CAD frozen for `OFR-1N`/`OFR-1W`, Gazebo/ROS 2 simulation against Open Farming's demo `TreatmentMap`, live bench safety-relay & motor-drive harness | Stage 0 bench smoke test signed off: all E-stop/wireless/bumper/watchdog trips drop STO & contactors in < 30 ms |
| **Phase 1: Rolling Core + `TH-SCOUT`** | Months 2 to 3 | Fabricated IP65 `OFR-1W` rolling chassis + `TH-SCOUT` pod running live under-canopy & soil-compaction scouting on a partner farm | Stages 1 to 4 commissioning passed; 50 operating hours with zero uncommanded motion; real ground-truth `Detection` bundle ingested into `openfarm.ing` |
| **Phase 2: Revenue Toolheads (`TH-WEED` & `TH-CANOPY`)** | Months 4 to 6 | Vision-guided mechanical weeding driven by aerial `TreatmentMap` polygons on arable/organic plots; `OFR-1N` + `TH-CANOPY` glasshouse/vineyard trial | Weed removal rate >= 80% on target patches with < 2% crop damage; `OFR-1N` completes 10 consecutive GNSS-denied SLAM glasshouse runs |
| **Phase 3: Drone-Rover Force Multiplier (`TH-DOCK` & `TH-UTIL`)** | Months 7 to 9 | Mobile drone landing/charging deck + pasture/fence patrol module tested in coordinated multi-field workflows | 20 consecutive supervised drone takeoffs, precision landings and 48V-to-6S field recharges from `TH-DOCK`; electric-fence voltage logging verified |
| **Phase 4: EU `2023/1230` Conformity & Commercial Pilots** | Months 10 to 12 | EMC/RED lab testing, formal `ISO 12100`/`18497` Technical File, EU Declaration of Conformity, CE marking, and 3 to 5 paid pilot deployments | Signed EU Declaration of Conformity under `(EU) 2023/1230`, documented MTBF > 100 hr, verified customer payback metrics |

---

## Detailed phase milestones

### Phase 0: Digital twin and bench safety proof (Weeks 1 to 4)

Do not order chassis sheet metal until the software loop and safety harness
work on the bench.

1. **Mechanical CAD & tolerance check**: Finalise 3D CAD for the
   `OFR-1 Core Spine`, `OFR-1N`/`OFR-1W` drop-leg kits and the `OFR-Mount`
   plate. Export exact URDF inertia tensors and sensor TF offsets into
   `ofr1.urdf.xacro`.
2. **Closed-loop simulation**: Boot ROS 2 Jazzy + Gazebo Harmonic + ArduRover
   SITL using the configs in [Configs and bring-up](/robotics/configs-and-bringup).
   Feed the deterministic 62-patch `TreatmentMap` from Open Farming's
   `/api/field-report` into `ofr_coverage_planner` and verify the simulated
   rover visits only the 4.71 ha of weed zones while honouring the parcel
   geofence.
3. **Live bench safety board**: Mount the Pilz PNOZ s4 relay, wireless 868 MHz
   safety receiver, pre-charge circuit, dual `K1A`/`K1B` contactors, one
   motor controller, one wheel drive with brake, Jetson J4012, and Pixhawk 6X
   on a DIN-rail test board. Pass every check in **Stage 0**.

### Phase 1: `OFR-1 Core` rolling chassis + `TH-SCOUT` (Months 2 to 3)

1. **Fabrication and assembly**: Order laser-cut/welded 5083 aluminium spine
   and `OFR-1W` legs; assemble IP65 Deutsch/M12 wiring harness per
   [Wiring and pinouts](/robotics/wiring-and-pinouts).
2. **Commissioning (Stages 1 to 4)**: Complete jack-stand spin-up, manual RC
   slope brake-hold, IP65 washdown test, dual-RTK heading verification (< 0.5
   deg), LiDAR SLAM handoff, and `ISO 18497` obstacle-stop validation.
3. **First partner-farm field trials**: Mount `TH-SCOUT` (lowest mechanical
   hazard of all five toolheads) and run supervised soil-compaction and
   under-canopy scouting runs linked to an aerial survey.
4. **Platform integration**: Verify end-to-end signed mission download and
   as-applied / ground-truth evidence upload to `openfarm.ing`.

### Phase 2: Actuated weeding (`TH-WEED`) and protected crops (`TH-CANOPY`) (Months 4 to 6)

1. **`TH-WEED` bench-to-field bring-up**: Test 2-axis Igus gantry speed,
   positioning accuracy (+/- 5 mm at 0.4 m/s forward speed) and immediate
   toolhead STO cutoff (`K3` drop) before entering a crop field.
2. **Shared perception training**: Capture 5,000+ high-resolution under-hood
   weed/crop frames from real German fields, label in CVAT, train the
   Apache-2.0 RF-DETR model on the [processing box](/build/compute#processing),
   and deploy INT8 TensorRT weights onto the Jetson Orin NX.
3. **Bolt-on `OFR-1N` conversion test**: Swap the four outrigger arms from
   `OFR-1W` to `OFR-1N` (target swap time < 2 hours), mount `TH-CANOPY`, and
   validate corridor SLAM inside a partner glasshouse or vineyard.

### Phase 3: Drone-rover fleet coordination (`TH-DOCK` & `TH-UTIL`) (Months 7 to 9)

1. **`TH-DOCK` integration**: Mount the 900 x 900 mm landing deck on `OFR-1W`,
   wire the 48V-to-6S programmable charger and IR-LOCK / AprilTag target, and
   run supervised Open-category VLOS launch/land/recharge cycles across
   adjacent parcels.
2. **Automated frame offload**: Validate local Wi-Fi offload of raw aerial
   imagery from the landed drone onto the rover's 1 TB NVMe so data transfers
   while the drone battery charges.
3. **`TH-UTIL` pasture trial**: Validate non-contact electric-fence voltage
   mapping and livestock stop-and-yield behaviour (4.0 m minimum standoff,
   0.8 m/s max speed).

### Phase 4: EU `2023/1230` conformity and commercial pilots (Months 10 to 12)

1. **EMC & RED laboratory testing**: Run pre-compliance and formal accredited
   radiated/conducted emissions testing (`EN ISO 14982` / `EN 61000-6-4` /
   `EN 61000-6-2`) to verify the 4 kW motor drives and radios pass EU limits.
2. **Formal safety file**: Complete the `ISO 12100` hazard register, `SISTEMA`
   PL d validation report for the Pilz/STO/brake chain, `ISO 18497` ODD test
   evidence, German & English operator manuals, and the signed EU Declaration
   of Conformity under `(EU) 2023/1230`.
3. **Paid pilot fleet**: Build 3 to 5 identical `OFR-1` units across partner
   arable, organic, vineyard and glasshouse holdings, measuring real
   cost-per-hectare, uptime, and service intervals against the assumptions in
   [Costs and BOM](/robotics/costs-and-bom).

---

## Top five failure modes to engineer against early

| Failure mode | How it shows up in the field | Engineering mitigation |
|---|---|---|
| **Sticky clay buildup** | Wet soil doubles tyre diameter, jams drop-legs and overheats motors | Mandatory 6 mm UHMW-PE tyre scrapers, >= 50 mm wheel-to-leg clearance, continuous motor NTC & current telemetry |
| **False LiDAR stops in tall crops/weeds** | Nav2 treats bending crop leaves as solid walls and halts every 2 metres | Tune `min_obstacle_height` per crop stage, fuse OAK-D semantic person/solid classification, and keep hardwired tactile bumpers as the infallible physical fallback |
| **Summer thermal soak inside IP65 spine** | Sealed dark enclosures exceed 65 C in July sun, throttling Jetson or tripping BMS | Powder-coat chassis light sage/white (never matte black), bond motor drives and DC-DCs thermally to the aluminium bottom plate, add internal air-recirculation fan |
| **RTK multipath near glasshouse aluminium or vineyard wires** | Position jumps 30 to 80 cm even while reporting float/fixed | Reject fixes above 4 cm covariance in `ekf_filter_node_map`, enforce velocity-innovation gating, and hand off proactively to Livox Mid-360 3D LiDAR SLAM inside structures |
| **Premature multi-toolhead scope creep** | Team builds 5 half-working toolheads while the base chassis still breaks | Freeze all Phase 2+ hardware spending until `OFR-1 Core + TH-SCOUT` completes 50 trouble-free field hours |
