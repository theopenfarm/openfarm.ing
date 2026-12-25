---
description: "Itemised commercial-pilot bill of materials (€10,000 to €25,000 target envelope), EU and US suppliers, annual running costs, and unit-economics math for OFR-1."
---

# Robotics costs and BOM

Itemised commercial-pilot bill of materials (`€10,000` to `€25,000` target
envelope), EU and US suppliers, annual running costs, and unit-economics math
for `OFR-1`.

Every monetary range below is an **unverified indicative 2026 planning
allowance** in euro (US dollar figures are broadly similar), excluding VAT,
freight, assembly labour and spares. Confirm current pricing, lead times,
regional certifications and mechanical compatibility with suppliers before
ordering. See [Suppliers](/build/suppliers) for the complete vendor directory.

## `OFR-1 Core` commercial pilot BOM (base autonomous rover)

This is the shared IP65 rolling core ("The Spine" + 4WD propulsion + 48V
LiFePO4 pack + Pilz PL d safety chain + Jetson Orin NX + Pixhawk 6X + dual-RTK
+ 3D LiDAR + stereo RGB-D + LTE) before adding a specific toolhead.

| Subsystem | Item | Example / spec | EU source | US source | Indicative |
|---|---|---|---|---|---|
| **Chassis & IP65 enclosure** | Welded 5083 aluminium spine tub, drop-legs, EPDM seals, Gore vent, A4 fasteners, mud scrapers | Custom laser-cut & CNC fabricated | [Fractory](https://fractory.com), [Rittal](https://www.rittal.com) | [SendCutSend](https://sendcutsend.com), [McMaster-Carr](https://www.mcmaster.com) | €1,400 to €2,400 |
| **Propulsion & brakes (x4)** | 4x 48V 750-1000 W IP65 BLDC planetary gearmotors with encoders and 24V spring-applied fail-safe brakes | [Nanotec](https://www.nanotec.com), [Oriental Motor](https://www.orientalmotor.com) or AGV wheel pods | Manufacturer EU / [Antratek](https://www.antratek.de) | Manufacturer US / [RobotShop](https://www.robotshop.com) | €2,400 to €4,000 |
| **Motor controllers** | 2x dual-channel 48V CANopen drives with native STO (or 4x VESC 75/100) + 58V brake chopper | [Roboteq FBLG2360T](https://www.roboteq.com) | [Roboteq EU](https://www.roboteq.com) / distributors | [Roboteq US](https://www.roboteq.com) | €1,400 to €2,200 |
| **Wheels & hubs (x4)** | 4x agricultural chevron/turf tyres (16x6.50-8 or 18x8.50-8), hubs and foam fill | Low ground pressure < 45 kPa | Agricultural tyre dealer / [Blickle](https://www.blickle.com) | [McMaster-Carr](https://www.mcmaster.com) | €350 to €600 |
| **48V LiFePO4 battery + BMS + charger** | 51.2V 60 Ah (3.07 kWh) Grade-A LFP cassette, CAN BMS, UN 38.3 cells, 20A IP65 charger | [REC BMS](https://www.rec-bms.com) / [Orion BMS](https://www.orionbms.com) / [Victron](https://www.victronenergy.com) | [NKON](https://www.nkon.nl), [Victron EU](https://www.victronenergy.com) | [Battery Hookup](https://batteryhookup.com), [Victron US](https://www.victronenergy.com) | €1,400 to €2,100 |
| **Hardwired safety chain (PL d)** | Pilz PNOZ s4 safety relay, 4x IP65 E-stops, 2x 48V main contactors, K3 toolhead contactor, pre-charge, front/rear ISO 13856-2 bumpers, beacon + chime | [Pilz](https://www.pilz.com), [Mayser](https://www.mayser.com), TE Kilovac | [Mouser EU](https://eu.mouser.com), [Reichelt](https://www.reichelt.de), Pilz DE | [DigiKey](https://www.digikey.com), Pilz US | €1,050 to €1,650 |
| **Wireless safety E-stop** | Certified PL d / Cat. 3 EU 868 MHz safety remote fob + receiver | [Tyro](https://www.tyroremotes.com) / [Tele Radio](https://www.tele-radio.com) | Manufacturer EU | Regional 915 MHz distributor | €650 to €1,100 |
| **Autonomy compute + NVMe** | [Seeed reComputer Industrial J4012](https://www.seeedstudio.com/reComputer-Industrial-J4012-p-5684.html) (Jetson Orin NX 16 GB, fanless) + 1 TB industrial NVMe | -20 to 60 C industrial carrier | [Antratek](https://www.antratek.de), [Mouser EU](https://eu.mouser.com) | [Seeed Studio](https://www.seeedstudio.com), [DigiKey](https://www.digikey.com) | €1,150 to €1,550 |
| **Real-time controller + RC** | [Pixhawk 6X](https://holybro.com/products/pixhawk-6x) (Ethernet base) + ExpressLRS EU RC + RFD868x telemetry | ArduRover 4.6 bridge | [Drone Parts Center](https://www.drone-parts-center.com), [Globe Flight](https://www.globe-flight.de) | [GetFPV](https://www.getfpv.com) | €650 to €950 |
| **Dual-antenna RTK GNSS** | 2x u-blox ZED-F9P heading kit + 2x IP67 L1/L2 antennas + ground planes | [ArduSimple simpleRTK2B Heading](https://www.ardusimple.com) | [ArduSimple](https://www.ardusimple.com) (ES) | [SparkFun](https://www.sparkfun.com) | €550 to €750 |
| **3D LiDAR** | [Livox Mid-360](https://www.livoxtech.com/mid-360) (IP67, 360 x 59 deg) | Primary obstacle & SLAM sensor | [Drone Parts Center](https://www.drone-parts-center.com) | [RobotShop](https://www.robotshop.com) | €750 to €900 |
| **Stereo RGB-D cameras (x2)** | 2x [Luxonis OAK-D Pro W PoE](https://shop.luxonis.com) (IP67, active IR) | Front and rear semantic perception | [Luxonis](https://shop.luxonis.com) / [Antratek](https://www.antratek.de) | [Luxonis](https://shop.luxonis.com) | €700 to €900 |
| **Networking & DC-DC power** | [Teltonika RUTX11](https://teltonika-networks.com), 8-port industrial PoE+ switch (48V), MeanWell DDR-240C-24, DDR-120C-48 & DDR-120C-12, antenna | Dual-SIM LTE + isolated 48V/24V/12V rails | [Antratek](https://www.antratek.de), [Reichelt](https://www.reichelt.de) | [DigiKey](https://www.digikey.com), [SparkFun](https://www.sparkfun.com) | €700 to €1,050 |
| **Harness, Deutsch/M12 & `OFR-Mount`** | Deutsch DTP/DT bulkheads, M12 A/X-coded connectors, shielded phase/CAN cables, ferrites, CNC `OFR-Mount` plates | IP67/IP68 complete harness | [Mouser EU](https://eu.mouser.com), [Conrad](https://www.conrad.de) | [DigiKey](https://www.digikey.com), [McMaster-Carr](https://www.mcmaster.com) | €600 to €1,000 |
| **`OFR-1 Core` Total (Option A)** | **Base commercial-pilot autonomous rover (gearmotors + Roboteq STO)** | | | | **€13,750 to €21,150** |

> Choosing **Option B** geared hub motors (€1,400 to €2,400) + 4x VESC 75/100
> controllers (€900 to €1,500, behind the same Pilz dual-contactor safety chain)
> trims **€1,500 to €2,300** off the core total, bringing a lean commercial-pilot
> core to **€12,250 to €18,850**.

## Bolt-on track kit and toolhead budgets

| Module | What it adds | Indicative BOM |
|---|---|---|
| **Second track kit (`OFR-1N` <-> `OFR-1W`)** | Alternate welded drop-leg arms, wide/narrow axle beams and pipe-rail rollers | €600 to €1,400 |
| **`TH-SCOUT`** | Under-canopy RGB/NIR strobe bar, Igus linear actuator, cone penetrometer + load cell, SDI-12 moisture/EC probe, SHT45 mast | €1,800 to €3,800 |
| **`TH-WEED`** | Enclosed LED vision hood, downward camera, 2-axis Igus linear gantry, IP65 closed-loop drives, rotary mechanical hoe/tine | €4,200 to €7,800 |
| **`TH-CANOPY`** | 2.2 m vertical mast, 3x oblique camera pods, micro-climate gradient sensors, ducted pollination airflow bar | €1,500 to €3,500 |
| **`TH-DOCK`** | 900 x 900 mm landing deck, AprilTag + IR-LOCK beacon, mechanical V-rails, 48V-to-6S smart charger, weather sensor (excl. drone) | €2,400 to €5,200 |
| **`TH-UTIL`** | 80 kg flatbed deck, thermal/RGB patrol mast, non-contact electric-fence voltage probe | €1,200 to €2,800 |

### Complete pilot package examples

Every row sums the exact core BOM above plus the toolhead BOM, shown for both
**Standard Option A** (planetary gearmotors + Roboteq STO) and **Lean Option B**
(geared hub motors + VESC 75/100):

| Pilot package | Target customer | Option A (Standard Core + Toolhead) | Option B (Lean Core + Toolhead) |
|---|---|---|---|
| Package 1: Ground-Truth Scout (`OFR-1W` + `TH-SCOUT`) | Arable, mixed farms, pilot validation | **€15,550 to €24,950** | **€14,050 to €22,650** |
| Package 2: Greenhouse & Vineyard Bot (`OFR-1N` + `TH-CANOPY`) | Glasshouses, polytunnels, vineyards, orchards | **€15,250 to €24,650** | **€13,750 to €22,350** |
| Package 3: Zero-Herbicide Spot Weeder (`OFR-1W` + `TH-WEED`) | Organic arable, sugar beet, maize, vegetables | **€17,950 to €28,950** | **€16,450 to €26,650** |
| Package 4: Mobile Drone-Rover Team (`OFR-1W` + `TH-DOCK`) | Contractors, cooperatives, grazing holdings | **€16,150 to €26,350** (excl. drone) | **€14,650 to €24,050** (excl. drone) |

## Non-BOM pilot budget lines (do not leave these out)

Teams regularly budget only the rover parts and get blindsided by transport,
spares and compliance costs:

| Non-BOM line | Indicative allowance | Why it is mandatory |
|---|---|---|
| **Road-legal flatbed trailer + ramps** | €2,500 to €4,500 | `OFR-1` is not `StVZO` public-road legal; must be trailered between farms |
| **Field spare-parts kit** | €1,200 to €2,200 | 1x spare wheel drive/tyre, 1x spare motor drive, fuses, Deutsch/M12 crimp kit, spare weeding tines |
| **EMC pre-compliance scan** | €2,000 to €5,000 | Verifies 4 kW motor PWM emissions before formal lab testing |
| **CE / `(EU) 2023/1230` conformity review** | €3,000 to €10,000 | External safety review of `ISO 12100` risk file and PL d `SISTEMA` verification before commercial sale |

## Annual running costs and unit economics

Compared against aerial multirotors in [Costs](/build/costs#running-costs-per-year),
a ground rover has dramatically lower battery depreciation (LiFePO4 lasts
3,000+ cycles instead of 150 to 250 cycles for drone LiPos):

| Annual running line (operating ~800 hr / season) | Indicative annual cost |
|---|---|
| Electricity (~470 to 635 kWh/yr at 0.50-0.675 kW avg draw, 85% charger eff., €0.30/kWh) | €140 to €190 |
| LiFePO4 battery amortisation (8-year life) | €250 |
| Wear parts: tyres, mud scrapers, weeding tines, bearings, seals | €600 to €1,400 |
| RTK corrections (SAPOS / Centipede) + dual-SIM LTE | €300 to €900 |
| Machinery third-party liability insurance | €600 to €1,500 |
| Software licences (ROS 2, Nav2, `Fields2Cover`, Open Farming stack) | **€0** |
| Total annual running cost (excl. operator labour) | **€1,890 to €4,240** |

### Why targeted weeding pays back first

Take an organic vegetable or sugar beet farm paying **€450 to €1,200 per
hectare** for seasonal hand hoeing:

- Amortised capital on a **€22,000** `OFR-1W + TH-WEED` rig over 4 years:
  `€5,500/yr`.
- Annual running cost (midpoint): `~€3,100/yr`.
- Supervision fraction (one farmhand tending 2 rovers across loading, battery
  swaps and checks, ~25% FTE): `~€12,000/yr`.
- **Total annual cost**: `~€20,600/yr`.

At 60 to 120 treated hectares per season (which, paired with Open Farming's
aerial maps isolating weeds to ~20% of total farm area, services
**300 to 600 gross farm hectares**), direct weeding cost lands at
**€172 to €343 per treated hectare** (or **€34 to €69 per gross farmed hectare**),
paying back the hardware in one to two seasons while eliminating herbicide and manual labour
bottlenecks.
