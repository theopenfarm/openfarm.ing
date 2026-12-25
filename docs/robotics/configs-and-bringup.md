---
description: "Firmware parameters, ROS 2 Jazzy configuration, the URDF and the six-stage commissioning checklist that takes OFR-1 from bench harness to field."
---

# Configs and physical bring-up

Standalone firmware parameters, ROS 2 Jazzy configuration templates, URDF
description and the 6-stage hardware commissioning checklist required to take
`OFR-1` from a wired bench harness to supervised field operation.

## Downloadable configuration files

All five starter configuration files are bundled with this documentation and
can be copied straight into an `ofr1_bringup` ROS 2 workspace or loaded into
Mission Planner / QGroundControl:

| File | Purpose | Download |
|---|---|---|
| `ofr1_ardurover.param` | ArduRover 4.6 parameter profile (4WD skid-steer, dual-antenna RTK yaw, geofence, failsafes) | [/robotics/configs/ofr1_ardurover.param](/robotics/configs/ofr1_ardurover.param) |
| `ekf_dual_navsat.yaml` | ROS 2 Jazzy `robot_localization` dual-EKF + `navsat_transform_node` sensor fusion | [/robotics/configs/ekf_dual_navsat.yaml](/robotics/configs/ekf_dual_navsat.yaml) |
| `nav2_params.yaml` | ROS 2 Jazzy Nav2 planner, `RegulatedPurePursuitController`, Livox Mid-360 3D voxel costmap and ODD limits | [/robotics/configs/nav2_params.yaml](/robotics/configs/nav2_params.yaml) |
| `canopen_bus.yaml` | `ros2_canopen` master manifest for 4x wheel drives, 48V BMS, safety I/O and toolheads | [/robotics/configs/canopen_bus.yaml](/robotics/configs/canopen_bus.yaml) |
| `ofr1.urdf.xacro` | Parameterised TF tree supporting `narrow` / `wide` track kits and all five `OFR-Mount` toolheads | [/robotics/configs/ofr1.urdf.xacro](/robotics/configs/ofr1.urdf.xacro) |

> **Never flash a generic template onto a live machine without measuring your
> own physical dimensions.** Verify antenna baseline coordinates (`GPS_POS1_*`,
> `GPS_POS2_*`), wheel radius, track width, motor rotation signs and LiDAR
> mounting offsets during Stage 1 and Stage 3 before any autonomous trial.

---

## 1. ArduRover 4.6 starter parameters (`ofr1_ardurover.param`)

Key highlights of the reference parameter file:

- **4WD skid-steer mixing**: `FRAME_CLASS=1`, `FRAME_TYPE=0`, left drives on
  throttle-left (`73`), right drives on throttle-right (`74`).
- **Dual-antenna moving-baseline yaw (zero magnetometer dependency)**:
  `COMPASS_ENABLE=0`, `GPS_TYPE=17` (u-blox Moving Base), `GPS_TYPE2=18`
  (u-blox Moving Base Rover), `EK3_SRC1_YAW=2` (GPS heading).
- **Hard ODD velocity caps**: `CRUISE_SPEED=1.2`, `WP_SPEED=1.5`,
  `ATC_SPEED_MAX=1.5` (enforce `1.0` on `OFR-1N`).
- **Independent geofence and failsafes**: Polygon inclusion fence enabled
  (`FENCE_ENABLE=1`, `FENCE_ACTION=1` Hold), battery failsafe at 46.4V (low)
  and 44.8V (critical), GCS heartbeat timeout after **3.0 seconds** (`FS_TIMEOUT=3.0`).
- **Command authority mux (Pixhawk vs. Jetson CANopen)**: During Stage 1 and 2
  commissioning (Manual/RC position on chassis key-switch `DI1`), Pixhawk
  mixes RC throttle/steering (`SERVO1_FUNCTION=73`, `SERVO3_FUNCTION=74`) and
  relays velocity targets to the drives while `ros2_canopen` holds autonomous
  torque commands off. In Autonomous mode, Jetson `CAN0` commands the four
  Roboteq CiA 402 nodes (`0x11` to `0x14`) directly while Pixhawk remains the
  independent geofence, EKF/RTK, and manual RC override supervisor (flipping
  RC out of neutral or switching `DI1` to Manual revokes Jetson velocity
  commands immediately).

Excerpt of key parameters (download the complete file at
[/robotics/configs/ofr1_ardurover.param](/robotics/configs/ofr1_ardurover.param)
for `MOT_SLEWRATE`, `ATC_STR_RAT_*`, `COMPASS_USE*`, `EK3_IMU_MASK`,
`BATT_MONITOR`, `BATT_CAPACITY`, `BRD_SAFETY_DEFLT`, and `ARMING_CHECK`):

```ini
# OFR-1 Commercial Pilot - ArduRover 4.6 Reference Parameters
# Verify antenna offsets, wheel direction and voltage dividers on bench before arming.

FRAME_CLASS,1
FRAME_TYPE,0

# Skid-steer outputs (mapped to CAN/PWM bridge or Roboteq mixer)
SERVO1_FUNCTION,73
SERVO3_FUNCTION,74
MOT_THST_EXPO,0.20
ATC_STR_RAT_MAX,45.0
ATC_SPEED_MAX,1.5
CRUISE_SPEED,1.2
CRUISE_THROTTLE,45
WP_SPEED,1.5
WP_RADIUS,0.35

# Dual-antenna RTK GNSS moving-baseline yaw (0.90 m front-to-rear baseline)
COMPASS_ENABLE,0
GPS_TYPE,17
GPS_TYPE2,18
GPS_AUTO_CONFIG,1
GPS_RATE_MS,100
GPS_RATE_MS2,100
GPS_POS1_X,-0.45
GPS_POS1_Y,0.00
GPS_POS1_Z,-0.46
GPS_POS2_X,0.45
GPS_POS2_Y,0.00
GPS_POS2_Z,-0.46

# EKF3: Fuse dual-GPS yaw instead of compass
EK3_ENABLE,1
EK3_SRC1_POSXY,3
EK3_SRC1_VELXY,3
EK3_SRC1_POSZ,1
EK3_SRC1_YAW,2

# Ethernet MAVLink to Jetson Orin NX (10.42.0.10:14540)
NET_ENABLE,1
NET_DHCP,0
NET_IPADDR0,10
NET_IPADDR1,42
NET_IPADDR2,0
NET_IPADDR3,11
NET_NETMASK,24
NET_P1_TYPE,2
NET_P1_PROTOCOL,2
NET_P1_IP0,10
NET_P1_IP1,42
NET_P1_IP2,0
NET_P1_IP3,10
NET_P1_PORT,14540

# Hard ODD Geofence (1 = Hold on breach)
FENCE_ENABLE,1
FENCE_TYPE,4
FENCE_ACTION,1
FENCE_MARGIN,2.0

# 16S LiFePO4 Battery Failsafes (51.2V nominal)
BATT_LOW_VOLT,46.4
BATT_CRT_VOLT,44.8
BATT_FS_LOW_ACT,1
BATT_FS_CRT_ACT,1

# RC & GCS Failsafes (Hold on link loss during autonomous supervision)
FS_ACTION,1
FS_GCS_ENABLE,1
FS_THR_ENABLE,1
FS_TIMEOUT,3.0
```

---

## 2. Dual-EKF localisation (`ekf_dual_navsat.yaml`)

Separates continuous local odometry (`odom -> base_footprint`) from global RTK
alignment (`map -> odom`) so brief GNSS drops under trees never inject steps
into the local obstacle controller. See the full file at
[/robotics/configs/ekf_dual_navsat.yaml](/robotics/configs/ekf_dual_navsat.yaml).

Key design points:

- `ekf_filter_node_odom` runs at 50 Hz on `/wheel_odom` (`vx`, zero-lateral
  `vy` clamp, `vyaw`) plus `/imu/data` (`roll`, `pitch`, `vroll`, `vpitch`,
  `vyaw`, `ax`, `ay`).
- `ekf_filter_node_map` runs at 20 Hz adding `/odometry/gps` from
  `navsat_transform_node` (which converts dual-antenna RTK fixes + true heading
  into UTM local coordinates matching Open Farming's `TreatmentMap` CRS) and
  `/imu/data_rtk_yaw` (dual-antenna moving-baseline true heading fused onto
  IMU yaw).
- `use_odometry_yaw: false` in `navsat_transform_node` so true North comes from
  the dual-antenna RTK heading topic rather than wheel drift.

### Required ROS 2 launch remappings

`robot_localization` publishes on `/odometry/filtered` by default for both EKF
instances, whereas `nav2_params.yaml` subscribes to `/odometry/local`. Remap
each node in `ofr1.launch.py` and invoke `xacro` with your active `variant` and
`toolhead`:

```python
from launch import LaunchDescription
from launch.substitutions import Command, LaunchConfiguration
from launch_ros.actions import Node

def generate_launch_description():
    variant = LaunchConfiguration('variant', default='wide')
    toolhead = LaunchConfiguration('toolhead', default='none')
    return LaunchDescription([
        Node(
            package='robot_state_publisher',
            executable='robot_state_publisher',
            parameters=[{'robot_description': Command(['xacro ', '/opt/ofr/configs/ofr1.urdf.xacro', ' variant:=', variant, ' toolhead:=', toolhead])}],
        ),
        Node(
            package='robot_localization',
            executable='ekf_node',
            name='ekf_filter_node_odom',
            parameters=['/opt/ofr/configs/ekf_dual_navsat.yaml'],
            remappings=[('odometry/filtered', '/odometry/local')],
        ),
        Node(
            package='robot_localization',
            executable='ekf_node',
            name='ekf_filter_node_map',
            parameters=['/opt/ofr/configs/ekf_dual_navsat.yaml'],
            remappings=[('odometry/filtered', '/odometry/global')],
        ),
        Node(
            package='robot_localization',
            executable='navsat_transform_node',
            name='navsat_transform_node',
            parameters=['/opt/ofr/configs/ekf_dual_navsat.yaml'],
            remappings=[('odometry/filtered', '/odometry/global'), ('imu', '/imu/data_rtk_yaw'), ('gps/fix', '/gps/fix')],
        ),
    ])
```

---

## 3. Nav2 agricultural profile (`nav2_params.yaml`)

Full downloadable file: [/robotics/configs/nav2_params.yaml](/robotics/configs/nav2_params.yaml).

Key differences from indoor warehouse Nav2 defaults:

- **Footprint switching**: `ofr_toolhead_manager` publishes the active polygon
  to `/local_costmap/footprint` and `/global_costmap/footprint` on boot
  (`0.80 x 1.25 m` padded for `OFR-1N`, `1.46 x 1.54 m` default padded for
  `OFR-1W` to clear its `1.44 x 1.50 m` tyres, expanded when `TH-WEED` or front
  hitch implements are attached).
- **3D Voxel Layer for Livox Mid-360**: Filters out ground returns below
  `min_obstacle_height: 0.18 m` (adjusted per crop stage) while flagging any
  solid person, post, tree trunk or boulder up to `2.2 m`.
- **No blind spin recovery**: Removes `Spin` recovery behaviours over standing
  crops so a blocked rover pauses and alerts the supervisor rather than tearing
  out crop rows trying to turn in place.
- **Conservative velocities (`velocity_smoother`)**: `max_velocity: [1.5, 0.0, 0.6]`
  (`OFR-1W`; override to `[1.0, 0.0, 0.6]` for `OFR-1N`) and
  `max_accel: [0.5, 0.0, 0.6]`, paired with `RegulatedPurePursuitController`.

---

## 4. CANopen bus and URDF frames

- **`canopen_bus.yaml`** ([download](/robotics/configs/canopen_bus.yaml)):
  Defines the `ros2_canopen` master on `can0` at 500 kbps, maps the four wheel
  drives (`0x11` to `0x14`) as CiA 402 velocity-mode devices with 100 ms
  heartbeat guard, polls BMS node `0x01`, and reserves dynamic toolhead nodes
  `0x31` to `0x35`.
- **`ofr1.urdf.xacro`** ([download](/robotics/configs/ofr1.urdf.xacro)):
  Generates the full TF tree (`base_footprint -> base_link -> lidar_link /
  gps_rear_link / gps_front_link / oak_front_link / oak_rear_link /
  toolhead_front_hitch_link / toolhead_belly_mount_link /
  toolhead_top_mount_link`) parameterised by `variant:=narrow|wide` and
  `toolhead:=none|scout|weed|canopy|dock|util` (conditionally attaching the
  selected toolhead's collision box and inertial mass).

---

## 5. Systemd services and hardware watchdog

Run the autonomy stack and 10 Hz safety watchdog as managed `systemd` units on
the Jetson Orin NX so power-on brings the rover up deterministically in under
35 seconds:

```ini
# /etc/systemd/system/ofr1-safety-watchdog.service
[Unit]
Description=OFR-1 10 Hz Hardware Safety Watchdog & E-Stop Monitor
After=network-online.target can0.service
Wants=network-online.target

[Service]
Type=simple
User=ofr
ExecStart=/opt/ofr/bin/ofr_safety_watchdog --gpio-out DO0 --gpio-estop-in DI0 --hz 10
Restart=always
RestartSec=1
Nice=-10

[Install]
WantedBy=multi-user.target
```

```ini
# /etc/systemd/system/ofr1-bringup.service
[Unit]
Description=OFR-1 ROS 2 Jazzy Autonomy & Toolhead Stack
After=ofr1-safety-watchdog.service
Requires=ofr1-safety-watchdog.service

[Service]
Type=simple
User=ofr
Environment="ROS_DOMAIN_ID=42"
Environment="RMW_IMPLEMENTATION=rmw_cyclonedds_cpp"
ExecStart=/bin/bash -c "source /opt/ros/jazzy/setup.bash && source /opt/ofr/ws/install/setup.bash && ros2 launch ofr1_bringup ofr1.launch.py variant:=wide"
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
```

---

## 6. Six-stage physical bring-up and commissioning checklist

Do not skip stages or advance until every pass criterion in the current stage
is signed off and logged against the rover's serial number.

### Stage 0: Bench electrical and safety-chain smoke test (motors disconnected)

- [ ] Verify continuity of chassis protective earth bond (< 0.1 ohm between
      spine tub, suspension legs, motor cases and battery bulkhead).
- [ ] Verify 48V, 24V, 12V and 5V rails against short circuits with a
      current-limited bench supply before connecting the 48V LiFePO4 pack.
- [ ] Verify pre-charge resistor charges motor-controller bus capacitors to > 90%
      of battery voltage within 1.5 s before `K1A`/`K1B` close.
- [ ] Press **every** E-stop input one by one (all 4 corner buttons, wireless
      868 MHz safety fob, RF power-off link loss on the fob, front tactile
      bumper, rear tactile bumper) and verify with a multimeter that:
      - `K1A`, `K1B` and `K3` drop out within < 30 ms.
      - Motor drive STO pins drop to 0V.
      - Brake release rail drops to 0V.
      - Releasing the E-stop does **not** re-energise the system until the blue
        manual Safety Reset button is pressed.
- [ ] Stop `ofr1-safety-watchdog.service` and confirm the hardware watchdog
      relay drops the autonomous enable loop within 250 ms.

### Stage 1: Jack-stand drive and brake test (all 4 wheels off ground)

- [ ] Place chassis securely on rated steel jack stands with all four wheels
      spinning freely and personnel clear of wheel arcs.
- [ ] Verify CANopen heartbeat for BMS (`0x01`) and all four drives
      (`0x11-0x14`).
- [ ] Command +0.2 m/s forward via manual RC and confirm all four wheels rotate
      forward; verify left/right skid-steer yaw sign matches ROS 2 REP-103
      (counter-clockwise positive).
- [ ] Verify encoder counts per wheel revolution against physical wheel turns
      and confirm `/wheel_odom` linear velocity matches wheel RPM within 2%.
- [ ] While wheels are spinning at 0.8 m/s equivalent, press the wireless E-stop
      fob and verify immediate STO cutoff and mechanical brake lock.

### Stage 2: Manual RC yard, slope and IP65 test

- [ ] Drive on flat gravel/grass under manual RC only (speed cap 1.5 m/s);
      check steering responsiveness, mud scraper clearance and abnormal bearing
      noise.
- [ ] Perform **slope brake-hold test**: drive onto a 15-degree (then 20-degree)
      dry test ramp, trigger E-stop while stationary and while descending at
      0.5 m/s, and confirm zero roll/creep after braking.
- [ ] Run a 30-minute continuous medium-load thermal soak; log motor-winding
      NTC, motor-drive heatsink, BMS cell max temp, and Jetson CPU/GPU temp
      (all must remain at least 15 C below rated limits).
- [ ] Perform an IP65 hose-spray washdown test (powered down with dry paper
      moisture indicators placed inside the spine) and confirm zero ingress.

### Stage 3: Localisation, RTK heading and SLAM calibration

- [ ] Place rover outdoors with clear sky view; confirm `GPS1` receives NTRIP
      RTCM3 corrections and achieves `RTK_FIXED` (< 2 cm horizontal accuracy).
- [ ] Verify dual-antenna moving-baseline yaw converges within 30 seconds and
      agrees with a surveyed two-point line within **< 0.5 degrees**.
- [ ] Drive a 50 m figure-eight loop; verify `ekf_filter_node_map` trajectory closes within
      5 cm and shows no jumps when toggling RTK corrections off for 30 seconds.
- [ ] Drive from open yard into a covered barn or glasshouse bay and verify
      smooth automatic handoff from `navsat_transform_node` to Livox Mid-360
      3D LiDAR SLAM.

### Stage 4: Supervised autonomous navigation and ISO 18497 obstacle stops

- [ ] Load a surveyed test parcel geofence with a 2.0 m internal buffer; verify
      the rover refuses to arm if placed outside the fence and halts cleanly
      before breaching the boundary.
- [ ] Execute an automated 4-lane headland coverage route at 1.0 m/s; verify
      cross-track error stays within **< 5 cm RMS** on dry ground.
- [ ] Execute **ISO 18497 obstacle stop verification**: place a standard
      high-visibility test cylinder / mannequin in the rover's path at 0.5 m/s,
      1.0 m/s and 1.5 m/s; verify warning slowdown at 4.0 m and complete
      controlled stop at >= 1.5 m across 10 consecutive runs.
- [ ] Verify bumper contact stop at creep speed (0.3 m/s) trips the Pilz safety
      relay immediately without damage.

### Stage 5: Toolhead interlock and Open Farming closed-loop run

- [ ] Mount `TH-SCOUT` (and later `TH-WEED` / `TH-DOCK`); verify automatic
      CANopen node discovery (`0x31`-`0x35`), automatic Nav2 footprint update,
      and that detaching CAN leaves the `OFR-Mount` 48V rail dead.
- [ ] Verify that pressing any rover E-stop immediately cuts `TH-WEED` gantry
      and tine motion via `K3` and dual-channel STO.
- [ ] Pull a signed `TreatmentMap` GeoJSON from `openfarm.ing`, verify SHA-256
      digest matching, execute a dry-run field pass over marked test patches,
      and verify the uploaded as-applied / ground-truth evidence bundle appears
      under the owning farm with `simulated: false`.
