---
description: "One rover core becomes five specialised farm machines by swapping the payload module in under five minutes."
---

# Modular toolheads (`OFR-Mount`)

One rover core becomes five specialised farm machines by swapping the payload
module in under five minutes.

The economics of agricultural robotics break when a €20,000 machine only works
three weeks a year. Mechanical weeding runs in spring; under-canopy disease and
soil checks run through summer; glasshouse and orchard scouting runs year round;
mobile drone support runs from pre-mowing dawn wildlife searches in April
through harvest. `OFR-Mount` lets one `OFR-1` core earn across the entire
calendar.

## The `OFR-Mount` universal quick-change interface

Every `OFR-1` chassis exposes three standardised mounting bays (front hitch,
under-belly straddle bay on `OFR-1W`, and top utility deck) using one identical
interface specification.

```
   +-------------------------------------------------------------------+
   |                   OFR-MOUNT UNIVERSAL INTERFACE                   |
   +---------------------------+---------------------------------------+
   | Mechanical                | 400 x 300 mm CNC 6061-T6 plate        |
   |                           | 2x 12 mm hardened alignment dowels    |
   |                           | 4x captive M10 stainless fasteners    |
   |                           | Static load rating: 120 kg / 400 Nm   |
   +---------------------------+---------------------------------------+
   | Power & Safety Interlock  | 1x Deutsch DTP04-4P (IP68)            |
   |                           |   Pin 1: +48V Switched (40 A max)     |
   |                           |   Pin 2: 48V Return (GND)             |
   |                           |   Pin 3: Hardware STO Channel 1       |
   |                           |   Pin 4: Hardware STO Channel 2       |
   +---------------------------+---------------------------------------+
   | Control & Auto-ID Bus     | 1x M12 A-coded 5-pin (IP67)           |
   |                           |   CANopen 500 kbps + 24V logic (3 A)  |
   +---------------------------+---------------------------------------+
   | High-Speed Sensor Data    | 1x M12 X-coded 8-pin (IP67)           |
   |                           |   Gigabit Ethernet + 802.3at PoE+     |
   +---------------------------+---------------------------------------+
```

### Automatic toolhead identification and safety interlock

1. **Mechanical lock**: The operator slides the toolhead onto the hardened
   alignment dowels and tightens the four captive M10 bolts.
2. **Power-off mate**: All three keyed connectors mate cleanly; the toolhead's
   48V rail remains **de-energised** until the safety relay is reset.
3. **CANopen handshake**: On boot, the rover queries CANopen nodes `0x30`
   through `0x3F`. The toolhead reports its hardware ID, firmware hash, physical
   bounding box (for Nav2 footprint expansion), maximum safe travel speed, and
   required power cap.
4. **Fail-closed default**: If no valid toolhead ID is detected (or if an
   unrecognised device is attached), the rover keeps the 48V toolhead contactor
   **open** and operates in bare-chassis safe mode only.
5. **Hardware STO inheritance**: Pressing any rover E-stop, triggering the
   wireless safety fob, or hitting a rover bumper immediately opens both the 48V
   toolhead power contactor and the dual-channel STO pins on `DTP04-4P`. No
   toolhead motor, blade, auger, or heater can remain energised during a rover
   E-stop.

---

## The five swappable toolheads

### 1. `TH-SCOUT`: Under-canopy scouting and ground-truth pod

Closes the gap between aerial indices and physical ground confirmation across
arable, permanent, protected and grassland operations.

- **Mounting bay**: Under-belly (`OFR-1W`) or front hitch (`OFR-1N`).
- **Hardware**:
  - Dual downward/oblique IP67 stereo RGB + NIR camera bar with synchronised
    5,000 K LED strobe illumination (eliminates canopy shadow noise).
  - Motorised vertical linear actuator (300 mm stroke, [Igus](https://www.igus.eu)
    drylin with load cell) driving a cone soil penetrometer (0 to 30 cm
    compaction profile in kPa) and an industrial SDI-12/RS485 soil moisture,
    temperature and electrical conductivity (EC) probe.
  - Mast-mounted SHT45 temperature/humidity sensor and leaf-wetness sensor.
- **How it assists Open Farming**:
  - Validates [early disease detection](/features/plant-disease-detection)
    beneath closed canopies where overhead drones only see the top leaves.
  - Provides physical penetrometer ground truth for
    [soil compaction](/features/soil-compaction) and calibrated moisture
    readings for [irrigation analysis](/features/irrigation-analysis).
  - Drives only to high-priority anomaly coordinates flagged by the latest
    aerial mission rather than sampling a blind grid.
- **Power draw**: 35 W continuous (180 W peak during 15-second soil insertion).
- **Indicative BOM**: €1,800 to €3,800.

---

### 2. `TH-WEED`: Vision-guided mechanical and spot-actuation weeder

Directly solves Open Farming's core commercial bottleneck: in Germany and most
of the EU, `Pflanzenschutzgesetz §18` prohibits aerial spraying by default,
meaning aerial weed scouting traditionally stops at a prescription map.
`TH-WEED` turns those exact prescription zones into **zero-herbicide mechanical
field action**.

- **Mounting bay**: Under-belly straddle bay (`OFR-1W`, 1,000 mm working width)
  or offset under-vine side arm (`OFR-1N`, 450 mm working width).
- **Hardware**:
  - Enclosed IP65 camera hood (diffused LED lighting + downward Luxonis OAK-D
    or industrial global-shutter RGB camera) detecting individual weed
    centroids at 1 to 2 mm/px.
  - 2-axis linear gantry (Igus drylin ZLW toothed-belt / leadscrew rails driven
    by IP65 NEMA-23 closed-loop stepper or brushless servos over CANopen).
  - Swappable end-effector:
    - **Mechanical rotary tine / in-row hoe** (default): uproots or cuts weeds
      at 15 to 30 mm soil depth; zero chemical approval required; ideal for
      organic arable, sugar beet, maize and vegetables.
    - **Hot-foam / thermal spot nozzle** (optional): chemical-free thermal
      weeding for under-vine strips and hard surfaces.
    - **Precision shielded micro-nozzle** (optional, regulated): only where
      local ground application rules, JKI equipment inspection and operator
      certification (`Sachkundenachweis`) are satisfied.
- **Workflow with Open Farming**:
  1. Aerial drone flies a 25 ha field in 30 minutes and generates a
     `TreatmentMap` isolating weeds to ~4.34 ha (62 patches).
  2. `OFR-1W` with `TH-WEED` loads the signed `TreatmentMap` GeoJSON, transits
     at 1.5 m/s between clean zones, drops to 0.3 to 0.5 m/s inside treatment
     polygons, and weeds plant by plant.
  3. Every treated weed coordinate and tool actuation event is written back as
     an auditable as-applied record.
- **Throughput**: 0.25 to 0.60 ha/hour inside active weed zones (which covers
  the 4.34 ha affected portion of a 25 ha demonstration field in roughly one
  working day on two battery swaps).
- **Power draw**: 250 to 450 W continuous while weeding.
- **Indicative BOM**: €4,200 to €7,800.

---

### 3. `TH-CANOPY`: Protected-crop, orchard and vineyard rig

Serves [glasshouses and protected crops](/use-cases/protected) and
[permanent crops](/use-cases/permanent) where overhead drones struggle with
glass roofs, structural wires, low ceilings and narrow vertical trellises.

- **Mounting bay**: Top deck of `OFR-1N` (780 mm narrow chassis).
- **Hardware**:
  - Telescoping anodised aluminium vertical sensor mast (0.4 m to 2.2 m height)
    carrying three oblique RGB/multispectral camera pods aimed sideways into the
    vine wall or tomato/pepper canopy.
  - Compact ducted brushless airflow blower bar with variable PWM speed for
    indoor [pollination support](/features/pollination-support) without
    propeller hazards around glasshouse workers.
  - Micro-climate vertical gradient array (temperature, humidity, PAR light and
    CO2 sensors at 0.5 m, 1.2 m and 2.0 m) to expose stagnant fungal micro-climates.
  - Optional bolt-on flanged wheel bogie kit for standard 51 mm Dutch/German
    glasshouse heating-pipe rails.
- **Navigation mode**: Switches automatically from RTK GNSS to **3D LiDAR
  corridor SLAM** (`Livox Mid-360`) inside steel-and-glass greenhouses where
  satellite signals fail.
- **Power draw**: 60 W scouting; 280 W with pollination airflow bar active.
- **Indicative BOM**: €1,500 to €3,500.

---

### 4. `TH-DOCK`: Mobile drone-carrier and field charging deck

Directly addresses the single largest operating-cost constraint identified in
[Costs](/build/costs#cost-per-hectare): **pilot travel time and battery
endurance across scattered parcels**.

- **Mounting bay**: Top deck of `OFR-1W` (wide chassis for landing stability).
- **Hardware**:
  - 900 x 900 mm weatherproof aluminium landing deck with collapsible wind-lip
    and motorised linear-actuator sliding cover (or open supervised deck for
    v1 pilot).
  - Multi-layer precision landing target matching [Docks](/build/docks#precision-landing):
    printed waterproof AprilTag + [IR-LOCK](https://irlock.com) beacon +
    mechanical V-rail centring guide with gold-plated spring charging contacts
    (or [Heisha](https://www.heishatech.com) / [WiBotic](https://www.wibotic.com)
    charging pad).
  - Isolated 48V-to-25.2V (6S) programmable smart charger drawing from the
    rover's 3.07 to 5.12 kWh LiFePO4 battery bank (recharges a 6S 16,000 mAh
    Class B drone battery **4 to 8 times in the field** before the rover itself
    needs a wall socket).
  - Local weather sensor (ultrasonic anemometer + rain sensor) and RTK NTRIP
    correction relay over the rover's Teltonika dual-SIM LTE router.
- **Regulatory boundary**: Unattended automated drone launch from a mobile dock
  still requires an EASA **Specific-category** operational authorisation
  (SORA); see [Regulation](/build/regulation#when-you-leave-the-open-category).
  In the Open category, `TH-DOCK` works immediately as a supervised mobile
  charging, transport and RTK base station that follows the field edge while the
  pilot monitors VLOS flights.
- **Power draw**: 30 W standby; 400 to 600 W during active drone charging.
- **Indicative BOM**: €2,400 to €5,200 (excluding the aircraft).

---

### 5. `TH-UTIL`: Grassland, fence patrol and farmyard utility carrier

Serves [grassland and livestock](/use-cases/livestock) and mixed holdings with
year-round daily utility.

- **Mounting bay**: Top deck and front hitch of `OFR-1W`.
- **Hardware**:
  - Removable 1,100 x 850 mm aluminium flatbed with fold-down sides and 80 kg
    tie-down capacity (mineral blocks, fence posts, tools, harvest crates).
  - Mast-mounted radiometric thermal + RGB camera pod for
    [livestock and fence checks](/features/livestock-and-fences) and
    [perimeter detection](/features/intruder-detection) along farm lanes.
  - Side-mounted non-contact electric-fence pulse detector (capacitive sensor
    on a breakaway fibreglass wand) that logs kV fence voltage along every
    10 metres of pasture perimeter and flags shorts to earth automatically.
- **Livestock welfare rule**: Just as with [automated herding](/features/automated-herding),
  the rover enforces a hard 0.8 m/s speed ceiling and mandatory stop-and-yield
  behaviour whenever animals approach within 4 metres. It never chases or
  pressures livestock.
- **Power draw**: 25 W sensors (drive power only).
- **Indicative BOM**: €1,200 to €2,800.

---

## Toolhead comparison summary

| Toolhead | Chassis fit | Primary segments | Mass | Peak power | Indicative BOM | First pilot priority |
|---|---|---|---|---|---|---|
| `TH-SCOUT` | `OFR-1N` / `OFR-1W` | All 5 segments | 18 kg | 180 W | €1,800 to €3,800 | **Phase 1** (lowest mechanical risk, validates platform loop) |
| `TH-WEED` | `OFR-1W` / `OFR-1N` | Arable, organic, permanent | 42 kg | 450 W | €4,200 to €7,800 | **Phase 2** (highest direct revenue per hectare) |
| `TH-CANOPY` | `OFR-1N` | Protected crops, permanent | 22 kg | 280 W | €1,500 to €3,500 | **Phase 2** (opens year-round greenhouse market) |
| `TH-DOCK` | `OFR-1W` | Operators, livestock, arable | 32 kg | 600 W | €2,400 to €5,200 | **Phase 3** (drone-rover fleet multiplier) |
| `TH-UTIL` | `OFR-1W` | Livestock, mixed holdings | 25 kg | 25 W | €1,200 to €2,800 | **Phase 3** (daily utility and fence monitoring) |
