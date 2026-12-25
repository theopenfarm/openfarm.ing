---
description: "How OFR-1 runs an owned, open-source autonomy stack with no per-hectare licences, and how it writes into the existing field and mission records."
---

# Robotics software stack

How `OFR-1` runs an entirely owned, open-source autonomy and perception stack
with zero per-hectare licences, and how it plugs straight into Open Farming's
existing `Field`, `Mission`, `Detection` and `TreatmentMap` records.

The same rule from the [aerial software stack](/build/software/) applies here:
**adopt the open-source robotics plumbing, own the agricultural judgement and
farm records.**

## End-to-end data and control flow

```
                       Open Farming Web & API (openfarm.ing)
                Field geometry + Signed TreatmentMap (GeoJSON/ISOXML)
                                        |
                       Authenticated HTTPS (farm-scoped token)
                                        v
+-----------------------------------------------------------------------------+
|  OFR-1 Jetson Orin NX 16 GB (Ubuntu 24.04 LTS + ROS 2 Jazzy Jalisco)        |
|                                                                             |
|  +---------------------------+     +-------------------------------------+  |
|  | ofr_platform_bridge       |     | ofr_coverage_planner                |  |
|  | - Verifies farm/field ID  |---->| - Fields2Cover headlands & swaths   |  |
|  |   & SHA-256 plan digest   |     | - Clips routes inside geofence      |  |
|  | - Buffers offline evidence|     | - Routes only to TreatmentMap zones |  |
|  +---------------------------+     +------------------+------------------+  |
|                                                       |                     |
|  +---------------------------+     +------------------v------------------+  |
|  | Localisation (Dual-EKF)   |     | Nav2 Behaviour Tree & Controllers   |  |
|  | - robot_localization      |---->| - SmacPlannerHybrid + MPPI / RPP    |  |
|  | - Dual-RTK + IMU + Odom   |     | - Livox Mid-360 3D voxel costmap    |  |
|  | - LiDAR SLAM fallback     |     | - OAK-D semantic person/weed guard  |  |
|  +---------------------------+     +------------------+------------------+  |
|                                                       |                     |
|  +---------------------------+     +------------------v------------------+  |
|  | ofr_perception (TensorRT) |     | ofr_toolhead_manager (CANopen)      |  |
|  | - Shared RF-DETR weed &   |---->| - Auto-IDs TH-SCOUT / TH-WEED / ... |  |
|  |   disease ONNX models     |     | - Loads footprint & speed ceiling   |  |
|  | - Logs timestamped finds  |     | - Drives gantry / probe / dock      |  |
|  +---------------------------+     +------------------+------------------+  |
+-----------------------------+-------------------------+---------------------+
                              |                         |
                 Ethernet (MAVROS2 / DDS)          CANopen (500 kbps)
                              v                         v
                 +-------------------------+  +----------------------+
                 | Pixhawk 6X (ArduRover)  |  | Motor Drives & BMS   |
                 | - Skid-steer mixer      |  | - 4x Wheel FOC/RPM   |
                 | - Backup geofence       |  | - Toolhead actuator  |
                 | - Manual RC takeover    |  | - 48V BMS telemetry  |
                 +------------+------------+  +----------+-----------+
                              |                          |
                              +------------+-------------+
                                           v
                       [ Pilz PNOZ Hardwired Safety Relay (PL d) ]
```

## What to adopt and what to build

| Layer | Adopt (open source) | Build (in-house Open Farming) |
|---|---|---|
| **Operating system & middleware** | Ubuntu 24.04 LTS + ROS 2 Jazzy Jalisco (LTS to 2029) | Deterministic Docker/systemd deployment image, read-only rootfs / overlayfs option, signed OTA updates |
| **Coverage & headland planning** | [Fields2Cover](https://github.com/Fields2Cover/Fields2Cover) (BSD-3-Clause) | `TreatmentMap` polygon-to-patch router: transit fast across clean ground, slow to 0.4 m/s inside flagged weed/scout zones |
| **Navigation & obstacle avoidance** | [Nav2](https://github.com/ros-navigation/navigation2) (`SmacPlannerHybrid`, `RegulatedPurePursuitController` default in `nav2_params.yaml`, optional MPPI) | Agricultural behaviour tree (pause-and-wait on livestock/humans, crop-row soft costmap tuning, no blind spin-in-place recovery over crops) |
| **Localisation & SLAM** | `robot_localization` (dual-EKF + `navsat_transform_node`), `FAST-LIO2` / `SLAM Toolbox` | Seamless RTK-to-LiDAR-SLAM handoff manager when driving from open field into a glasshouse or dense orchard |
| **Low-level motion & RC bridge** | [ArduPilot Rover 4.6](https://ardupilot.org/rover/) + `MAVROS2` / `micro-XRCE-DDS` + `ros2_canopen` | `ofr_safety_watchdog` (10 Hz hardware heartbeat + BMS/tilt/geofence aggregator) |
| **Perception** | ONNX Runtime / TensorRT, OpenCV, `depthai-ros`, `livox_ros_driver2`, Apache-2.0 RF-DETR | Shared crop/weed/disease training sets linking aerial detections and under-canopy rover ground truth |
| **Platform & fleet records** | This repository (`openfarm.ing`) | `ofr_platform_bridge` syncing signed plans, ground-truth `Detection` rows and verified as-applied logs |

## Localisation strategy: open field and GNSS-denied canopies

`OFR-1` runs a **dual-EKF architecture** via `robot_localization`:

1. **Local EKF (`odom -> base_footprint`)**: Runs at 50 Hz fusing
   **4-wheel encoder odometry** and the **calibrated IMU** (angular velocity and linear
   acceleration). It is strictly continuous (never jumps when satellites drop)
   and feeds Nav2's local obstacle controller via `/odometry/local`.
2. **Global EKF (`map -> odom`)**: Runs at 20 Hz fusing local odometry with
   `navsat_transform_node` (consuming **dual-antenna RTK GNSS** lat/lon/heading)
   so global waypoints align to 2 cm with aerial orthomosaics and `TreatmentMap`
   polygons.
3. **Canopy / glasshouse fallback (`GNSS-denied mode`)**: When RTK quality drops
   below `RTK_FIXED` (or `TH-CANOPY` reports an indoor glasshouse mission), the
   localisation supervisor switches the `map -> odom` source from
   `navsat_transform_node` to **Livox Mid-360 3D LiDAR SLAM** (`FAST-LIO2`
   localised against a prior greenhouse/orchard point-cloud map). The Nav2
   controller never sees a coordinate jump.

## Consuming Open Farming `TreatmentMap` prescriptions

`OFR-1` uses the exact same data contract already established in
[Architecture](/guide/architecture#the-domain-model) and
[Flight stack](/build/software/flight-stack):

1. **Authenticated download**: `ofr_platform_bridge` authenticates with a
   farm-scoped operator token (never accepting an arbitrary `farm_id`) and
   fetches the approved mission bundle containing:
   - Authoritative metric parcel boundary (EPSG:25832 / local UTM) and hard
     exclusion zones (ditches, poles, headlands).
   - The `TreatmentMap` GeoJSON / ISOXML prescription polygons produced by the
     aerial scouting pass.
   - The bundle's **SHA-256 digest** and `field_id` / `farm_id` revision.
2. **Pre-arm verification**: Before autonomous mode can be armed, the rover
   verifies the SHA-256 digest, checks that its current RTK position sits
   inside the declared parcel boundary, verifies that the mounted CANopen
   toolhead matches the mission type (for example `TH-WEED` for a weed
   prescription), and checks battery SoC against the estimated route energy.
3. **Offline-first execution**: Rural fields frequently lose LTE. Once the
   signed mission bundle is verified locally on the Jetson's industrial NVMe,
   the rover executes the entire field offline without needing a live cloud
   connection.
4. **Immutable evidence upload**: Every ground-truth sample (`TH-SCOUT`), every
   weed actuation coordinate (`TH-WEED`), every obstacle/E-stop event, and the
   full RTK as-applied track are written to an append-only local SQLite / MCAP
   rosbag with per-file SHA-256 hashes. When LTE or farmyard Wi-Fi returns,
   `ofr_platform_bridge` uploads the bundle back to `openfarm.ing` with explicit
   `source: 'rover'` and `simulated: false` provenance flags.

> Just as in [Flight stack](/build/software/flight-stack#operator-and-failure-records),
> simulation runs (Gazebo / SITL) must always carry `simulated: true` and are
> never permitted to promote into customer operational records or billing
> totals.

## Drone-rover coordination protocol (`TH-DOCK`)

When `OFR-1W` mounts the `TH-DOCK` mobile charging deck, a lightweight local
state machine coordinates the rover and the scouting aircraft over the rover's
local Wi-Fi / 868 MHz link:

| State | Rover action | Aircraft / supervisor check | Failure fallback |
|---|---|---|---|
| `TRANSITING` | Rover drives to the next headland staging point | Aircraft stowed and mechanically latched on deck | Obstacles pause rover; aircraft stays locked |
| `STAGED` | Rover locks electromagnetic brakes; verifies pitch/roll < 4 deg and local wind < 10 m/s | Supervisor (VLOS Open category) or SORA automation clears launch | If slope > 4 deg, rover nudges up to 5 m to level ground, else aborts and alerts |
| `FLIGHT_ACTIVE` | Rover remains **100% stationary** with brakes locked, AprilTag illuminated, IR-LOCK beacon active, RTK relay streaming | Aircraft flies scouting grid and returns to rover's live RTK deck coordinates | If rover loses brakes or E-stop trips, deck beacon switches to abort pattern; aircraft diverts to backup ground pad |
| `DOCKED_CHARGING` | Mechanical V-rails centre aircraft; 48V-to-6S charger tops flight pack; raw frames offload over local Wi-Fi to rover NVMe | BMS monitors both rover pack (> 25% reserve) and aircraft pack temp | Over-temp cuts charging contactor immediately and logs incident |

## Telemetry, logging and remote diagnostics

- **Bag format**: Record all diagnostics, safety relay states, BMS telemetry,
  RTK fix status, and downsampled sensor summaries in **MCAP** (`ros2 bag`
  default in Jazzy) rotated every 10 minutes onto the 1 TB industrial NVMe.
- **Live field inspection**: Connect a rugged tablet over the Teltonika
  RUTX11 local Wi-Fi AP or WireGuard VPN to [Foxglove Studio](https://foxglove.dev)
  (using `foxglove_bridge`) for real-time 3D LiDAR, camera, costmap, EKF and
  BMS visibility during commissioning and field pilots.
- **No unauthenticated remote driving**: LTE/VPN links expose **read-only
  telemetry, mission sync and remote pause/stop** only. Manual driving is
  restricted strictly to local line-of-sight RC or tethered pendant control.
