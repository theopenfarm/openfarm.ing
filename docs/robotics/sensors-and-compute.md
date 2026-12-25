---
description: "The perception, localisation, compute and radio hardware inside OFR-1, sized for dust, rain, bright sun and canopies where GNSS fails."
---

# Sensors and compute

The perception, localisation, compute and communications hardware inside the
`OFR-1 Core Spine`, sized for commercial pilot reliability in dust, rain,
bright summer sun and GNSS-denied canopies.

Unlike an aerial drone, a ground rover does not have to agonise over 200 grams
of extra mass. It has to survive vibration, mud splatter, electromagnetic
interference from 4 kW of brushless motors, and complete satellite dropouts
under orchard trees or inside steel glasshouses.

## Positioning and heading: why dual-antenna RTK is mandatory

Single-antenna GNSS can tell a rover where it is within 2 cm using RTK, but it
**cannot** measure heading while stationary or creeping at 0.3 m/s. Traditional
drones solve this with a magnetic compass. On a steel agricultural rover packed
with 48V motor phase currents, battery busbars and mechanical weeding frames,
a magnetometer drifts unpredictably and will steer the rover straight into a
crop row.

`OFR-1` eliminates the magnetic compass for primary yaw by using **dual-antenna
moving-baseline RTK GNSS**:

- **Hardware**: 2x u-blox ZED-F9P receivers ([ArduSimple simpleRTK2B-F9P +
  Heading kit](https://www.ardusimple.com/product/simplertk2b-heading-basic-starter-kit/)
  or [Septentrio mosaic-H](https://www.septentrio.com) as a higher-budget
  single-board alternative) connected to two multiband L1/L2 helical or patch
  antennas mounted rigidly on the rover's top bulkhead with a **0.90 m
  baseline** (front-to-rear or left-to-right).
- **Performance**: ~1.5 cm horizontal position accuracy (RTK Fixed via SAPOS,
  Centipede RTK, or local base; see [Positioning](/build/positioning)) and
  **0.20 to 0.35 degrees true heading accuracy at zero velocity**, completely
  immune to magnetic interference.
- **Fallback under canopy and inside glasshouses**: Dual-antenna RTK is fused
  with four wheel encoders, an industrial IMU, and 3D LiDAR odometry in
  `robot_localization` so the rover continues tracking cleanly when trees or
  greenhouse glass block satellites.

## 360-degree perception and obstacle avoidance

No single sensor modality is reliable in every farm environment: cameras blind
in direct low sun or night dust, LiDAR sees dense tall weeds as solid walls,
and ultrasonic sensors have narrow range. `OFR-1` uses **layered multi-modal
sensing** to satisfy `ISO 18497`:

| Layer | Hardware | Role | Environmental strength | Indicative |
|---|---|---|---|---|
| **3D LiDAR (Primary)** | [Livox Mid-360](https://www.livoxtech.com/mid-360) (IP67, 360 x 59 deg FoV, 40 m range) | 360-deg obstacle detection, greenhouse/orchard SLAM, crop-row corridor tracking | Works day and night, IP67 washdown, low cost | €750 to €900 |
| **3D LiDAR (Upgrade)** | [Ouster OS0-32](https://ouster.com) or [Hesai XT16](https://www.hesaitech.com) | Higher angular density for dense orchard rows or faster transit | Industrial automotive-grade enclosure | €3,000 to €5,500 |
| **Front & rear RGB-D** | 2x [Luxonis OAK-D Pro W PoE](https://shop.luxonis.com) (IP67, active IR stereo, wide FoV, on-board VPU) | Semantic person/animal/crop-row classification, close-range depth, weed-vs-solid-obstacle disambiguation | Single PoE cable, built-in IR dot projector for dusk/night, offloads inference from Jetson | €700 to €900 (pair) |
| **Industrial IMU** | Pixhawk 6X triple-redundant IMUs + optional [Xsens MTi-3 / MTi-630](https://www.movella.com) | Pitch/roll slope guard, skid-steer yaw-rate damping, LiDAR motion deskewing | Temperature-calibrated, vibration-isolated | €0 (in PX6X) to €650 |
| **Close-range radar (Optional)** | 2x 77 GHz mmWave radar (front/rear, e.g. TI IWR6843 industrial IP67 module) | Penetrates heavy dust, fog, spray mist and dense foliage where optics struggle | Weather-immune safety backup | €400 to €800 |
| **Hardwired tactile bumpers** | Front & rear pressure-sensitive safety bumper strips (`ISO 13856-2`, e.g. [Mayser](https://www.mayser.com) or [ASO Safety](https://www.asosafety.com)) | Last-resort physical contact stop wired straight into the Pilz safety relay | Zero software dependency; cannot crash or freeze | €350 to €650 |

> Mount the Livox Mid-360 at the highest unobstructed point (typically on a quick-fold
> mast at 1.05 m on `OFR-1N` or at the forward bulkhead arch on `OFR-1W` when
> `TH-DOCK` occupies the top deck) so neither toolheads nor landing decks block
> the 360-degree scan plane.

## Split compute architecture

Never run high-level Linux perception, neural networks, web uploads and
deterministic low-level motor/safety control on one single computer. A kernel
panic, OOM kill or GPU driver hang must never leave a 175 kg rover coasting
across a yard.

`OFR-1` separates compute into **three isolated authority tiers**:

```
  Tier 1: High-Level Autonomy & Perception (Linux / ROS 2 Jazzy)
  Seeed reComputer Industrial J4012 (Jetson Orin NX 16 GB, ~100 TOPS)
  - Nav2 path planning, Fields2Cover, LiDAR SLAM, RF-DETR weed/person vision
  - Syncs TreatmentMaps & uploads evidence to openfarm.ing
  - Emits 10 Hz hardware watchdog pulse; NEVER trusted as safety stop
                       |
                       | Ethernet (MAVROS2 / micro-XRCE-DDS) + CANopen
                       v
  Tier 2: Real-Time Vehicle Controller (RTOS / ArduRover 4.6)
  Pixhawk 6X / Cube Orange+
  - Deterministic skid-steer mixing, dual-RTK heading, triple-IMU EKF
  - Independent hardware geofence & manual RC override takeover
  - Telemetry bridge (868 MHz + LTE)
                       |
                       | CANopen / PWM + Watchdog Interlock
                       v
  Tier 3: Hardwired Safety Layer (Zero Software / ISO 13849-1 PL d)
  Pilz PNOZ / SICK Safety Relay
  - 4x E-stop buttons + 868 MHz wireless safety fob + tactile bumpers
  - Physically breaks 48V contactor, motor STO, brakes & toolhead power
```

### Compute hardware selection

| Component | Recommended model | EU source | US source | Indicative |
|---|---|---|---|---|
| **Autonomy computer** | [Seeed reComputer Industrial J4012](https://www.seeedstudio.com/reComputer-Industrial-J4012-p-5684.html) (Jetson Orin NX 16 GB, fanless, -20 to 60 C, 2x GbE, 1x CAN, DIO, 12-24V input) | [Antratek](https://www.antratek.de), [Mouser EU](https://eu.mouser.com) | [Seeed Studio](https://www.seeedstudio.com), [DigiKey](https://www.digikey.com) | €1,050 to €1,350 |
| **NVMe storage** | 1 TB industrial TLC M.2 2280 NVMe (-40 to 85 C, e.g. Swissbit / ATP / Transcend industrial) | [Mouser EU](https://eu.mouser.com), [Reichelt](https://www.reichelt.de) | [DigiKey](https://www.digikey.com) | €120 to €200 |
| **Real-time controller** | [Holybro Pixhawk 6X](https://holybro.com/products/pixhawk-6x) (with Ethernet base) or [Cube Orange+](https://www.cubepilot.com) | [Drone Parts Center](https://www.drone-parts-center.com) | [GetFPV](https://www.getfpv.com) | €300 to €450 |
| **Industrial PoE+ switch** | 8-port unmanaged/managed industrial GbE PoE+ switch (44-57V DC input via dedicated isolated 48V DC-DC, DIN-rail, -40 to 75 C, e.g. Teltonika TSW200/TSW212 or Moxa EDS-P206A/P510) | [Antratek](https://www.antratek.de), [Reichelt](https://www.reichelt.de) | [DigiKey](https://www.digikey.com) | €220 to €380 |
| **Cellular / Wi-Fi router** | [Teltonika RUTX11](https://teltonika-networks.com/products/routers/rutx11) (dual-SIM LTE Cat 6 failover, external MIMO puck antenna on roof, WireGuard VPN) | [Teltonika EU resellers](https://teltonika-networks.com) | [SparkFun](https://www.sparkfun.com), [Teltonika US](https://teltonika-networks.com) | €220 to €320 |
| **Manual RC link (commissioning & loading)** | EU-compliant 2.4 GHz or 868 MHz ExpressLRS / FrSky industrial RC transmitter (CE/RED LBT firmware) | [Globe Flight](https://www.globe-flight.de) | [GetFPV](https://www.getfpv.com) | €150 to €280 |
| **Wireless safety E-stop** | Certified PL d / Cat. 3 EU 868 MHz safety remote (e.g. [Tyro Indus/Gemini](https://www.tyroremotes.com), [Tele Radio Tiger](https://www.tele-radio.com) or [Gross-Funk](https://www.gross-funk.de)) | Direct EU manufacturer | US regional 915 MHz variant | €650 to €1,100 |

> Do **not** confuse the manual RC driving transmitter with the wireless safety
> E-stop. A hobby RC receiver has no safety certification and fails silently.
> The manual RC drives the rover during trailer loading and Stage 2 yard tests;
> the certified wireless safety fob wires directly into the Pilz safety relay's
> dual-channel NC E-stop chain.

## Power budget and expected field runtime

Measured against the standard **3.07 kWh** 48V-class 16S LiFePO4 pack (51.2 V
nominal x 60 Ah = 3,072 Wh; extended pack 51.2 V x 100 Ah = 5,120 Wh) assuming
**85% usable battery energy** (keeping a 15% return-to-headland reserve) and
**90% powertrain/DC-DC conversion efficiency**, which delivers **2,349 Wh** net
at the load on the 3.07 kWh pack and **3,917 Wh** net on the 5.12 kWh pack:

| Operating profile | Compute & sensors | Traction motors | Toolhead | Total draw | Usable runtime (3.07 kWh) | Usable runtime (5.12 kWh) |
|---|---|---|---|---|---|---|
| Idle / parked / uploading | 85 W | 0 W (brakes locked) | 0 W | ~85 W | > 24 hr | > 40 hr |
| Flat scouting (`TH-SCOUT` / `TH-CANOPY`) | 85 W | 220 W | 50 W | ~355 W | ~6.6 hr | ~11.0 hr |
| Rolling pasture patrol (`TH-UTIL`) | 85 W | 340 W | 25 W | ~450 W | ~5.2 hr | ~8.7 hr |
| Active mechanical weeding (`TH-WEED`, 0.4 m/s) | 95 W | 260 W | 320 W | ~675 W | ~3.5 hr | ~5.8 hr |
| Mobile drone recharging (`TH-DOCK`, parked) | 85 W | 0 W | 500 W | ~585 W | 4 drone packs | 6 to 7 drone packs |

## Where this repository and processing box fit

Keep heavy offline jobs (orthomosaic stitching, dataset labelling and neural
network training) on the [ground processing box](/build/compute#processing),
not on the rover's Jetson. The Jetson Orin NX runs **quantised TensorRT / ONNX
inference only** (reusing the exact models described in
[Perception models](/build/software/perception)), while this web repository
remains the farm-scoped record layer for fields, missions, prescriptions and
verified evidence.
