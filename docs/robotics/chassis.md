---
description: "How to build one sealed rolling platform that fits both 780 mm glasshouse alleys and 1,500 mm arable rows, instead of maintaining two robots."
---

# Chassis and powertrain

How to build one sealed, commercial-pilot-grade rolling platform that handles
both 780 mm glasshouse alleys and 1,500 mm arable straddle rows without
maintaining two different robots.

## Design principles

Agricultural ground robots fail mechanically far more often than they fail in
software. Mud packs into wheel hubs, pressure washers force water past cheap
gaskets, thermal soak cooks unvented electronics in July, and a rover that loses
power on a 15-degree vineyard slope without spring-applied brakes becomes a
200 kg runaway hazard.

Four structural rules govern `OFR-1`:

1. **One sealed electronics core ("The Spine")**: Every high-value component
   (battery, safety relay, compute, networking, motor controllers) sits inside
   one IP65 aluminium enclosure. Track width is changed by unbolting four
   outrigger suspension arms, never by rewiring the robot.
2. **Low ground pressure first**: Target under **45 kPa** static ground contact
   pressure so the rover never creates the [soil compaction](/features/soil-compaction)
   Open Farming exists to diagnose.
3. **Fail-safe brakes on power loss**: Electromagnetic brakes must be
   **spring-applied, electrically released**. Cutting 24V power immediately
   locks the wheels mechanically.
4. **LiFePO4 energy, never soft-pouch LiPo**: Ground vehicles do not have an
   aircraft's extreme mass penalty. Trading 8 kg of extra battery mass buys
   thermal stability, 3,000+ charge cycles and an 8 to 10 year pack life.

## The two bolt-on track configurations

Both configurations bolt directly to the four corner mounting bulkheads of the
identical `OFR-1 Core Spine` (680 mm long x 420 mm wide x 320 mm high).

| Specification | `OFR-1N` (Narrow / Alley) | `OFR-1W` (Wide / Straddle) |
|---|---|---|
| **Target segments** | Protected crops, vineyards, orchards, berry tunnels | Arable row crops, grassland, livestock, contractors (`TH-DOCK`) |
| **Overall width** | 780 mm (615 mm track + 165 mm tyres; fits 900 mm greenhouse doors and 1.2 m vine alleys) | Adjustable 1,250 to 1,500 mm (nominal 1,285 mm track + 215 mm tyres = 1,500 mm; straddles 45, 50 and 75 cm rows) |
| **Overall length** | 1,230 mm tyre-to-tyre (820 mm wheelbase + 406 mm OD tyres, excl. bumpers) | 1,440 mm tyre-to-tyre (980 mm wheelbase + 457 mm OD tyres, excl. bumpers) |
| **Under-belly ground clearance** | 380 mm (portal drop hubs or elevated spine) | 550 mm (straddles young maize, sugar beet, potatoes and cereals) |
| **Wheelbase** | 820 mm | 980 mm |
| **Curb mass (with 3.07 kWh pack)** | ~151 kg (95 kg spine + 4x 14 kg pods) | ~171 kg (115 kg spine + 4x 14 kg pods) |
| **Rated payload (incl. toolhead)** | 60 kg | 120 kg |
| **Max autonomous speed (ODD)** | 1.0 m/s (0.5 m/s in alleys / weeding) | 1.5 m/s (0.5 m/s in precision weeding) |
| **Continuous slope rating** | 20 deg dry / 15 deg wet (with 4-wheel fail-safe brakes) | 25 deg dry / 18 deg wet (derate CG when carrying `TH-DOCK`) |
| **Turning geometry** | 4WD skid-steer (optional front/rear Ackermann upgrade) | 4WD skid-steer (zero-radius headland turns; gentle curve mode on loose soil) |
| **Optional rail interface** | Bolt-on flanged guide rollers for 51 mm greenhouse heating pipes | Standard lugged turf/agricultural tyres |

```
    OFR-1N (Narrow, 780 mm)                 OFR-1W (Wide Straddle, 1250-1500 mm)

         +-----------+                                  +-----------+
         | IP65 Core |                                  | IP65 Core |
    [W]==|   Spine   |==[W]                    [W]======|   Spine   |======[W]
         | (380 mm   |                         |        | (550 mm   |        |
         | clearance)|                         |        | clearance)|        |
    [W]==|           |==[W]                    [W]======|           |======[W]
         +-----------+                                  +-----------+
        |<-- 780 mm -->|                      |<----- 1250 to 1500 mm ----->|
                                                      crop row passes under
```

### Why portal drop-legs matter on `OFR-1W`

Mounting wheel motors directly on the side of the central spine limits clearance
to half the wheel diameter (~200 mm), which drags across cereal and sugar beet
canopies. `OFR-1W` uses bolted aluminium drop-leg portals (laser-cut and welded
5083/6061-T6 plate or CNC billet arms via [Fractory](https://fractory.com) or
[SendCutSend](https://sendcutsend.com)) that elevate the core spine to **550 mm**
above the soil surface while keeping the battery centre of gravity low inside
the lower half of the spine.

## Core spine enclosure and IP65 sealing

| Element | Specification | Rationale |
|---|---|---|
| **Main tub** | 4 mm welded 5083 marine-grade aluminium (powder-coated) or IP66 industrial cabinet ([Rittal](https://www.rittal.com) / [Fibox](https://www.fibox.com)) inside a tubular roll-cage frame | Resists fertiliser corrosion, rock strikes and washdown |
| **Top service hatch** | Bolted 4 mm aluminium lid with continuous closed-cell EPDM perimeter gasket and quarter-turn compression latches | Tool-free field inspection of fuses, BMS and compute LEDs |
| **Pressure equalisation** | [Gore](https://www.gore.com) / [Amphenol](https://www.amphenol.com) IP67 hydrophobic breather vent (M12 thread) | Prevents condensation suction when a warm enclosure hits cold morning rain |
| **Bulkhead entries** | Zero raw cable holes; every pass-through uses Deutsch DT/DTP bulkhead receptacles, M12 bulkhead sockets or IP68 nickel-plated brass cable glands | Washdown-safe and allows swapping a damaged wheel pod in 10 minutes |
| **Thermal dissipation** | Motor drives and DC-DC converters bolted with thermal pads directly to the 4 mm aluminium bottom/side bulkhead (acting as a passive heat sink) plus internal circulation fan | Keeps electronics below 60 C in 38 C summer sun without breaching IP65 |
| **Fasteners** | A4 (316) stainless steel with Nord-Lock wedge washers on suspension and drive mounts | Agricultural vibration loosens standard nyloc nuts within 50 operating hours |

## 4WD propulsion, controllers and fail-safe brakes

Independent four-wheel drive eliminates central differentials, mechanical drive
shafts and transfer cases, freeing the entire under-belly for `TH-WEED` and
`TH-SCOUT` toolheads.

### Wheel drive units (4x per rover)

Two proven commercial-pilot drive architectures fit the `OFR-1` envelope:

| Option | Architecture | Pros | Cons | Indicative (set of 4) |
|---|---|---|---|---|
| **Option A (Recommended)** | 48V 750 W to 1,000 W IP65 BLDC servo/gearmotor with 20:1 to 30:1 planetary gearbox, optical/magnetic encoder and integrated 24V spring-applied brake (e.g. [Oriental Motor BLV-R](https://www.orientalmotor.com), [Nanotec](https://www.nanotec.com), [Dunkermotoren BG75](https://www.dunkermotoren.com) or industrial AGV wheel drive pods) | High low-speed torque in mud and on 20 deg slopes; integrated fail-safe brake; clean IP65 washdown; standard shaft mount for agricultural hubs | Higher unit cost than bare hub motors; requires gearbox grease inspection | €2,400 to €4,000 |
| **Option B (Budget alternative)** | 48V 800 W to 1,000 W IP65 geared brushless hub motors (10-inch / 12-inch agricultural tyre hubs) paired with external electromagnetic axle brakes | Compact, fewer parts in the drop-leg | External brake packaging is harder to seal against mud; hub bearings wear faster in clay | €1,400 to €2,400 |

Target wheel torque at the tyre patch: **80 to 120 Nm peak per wheel** (320 to
480 Nm combined across 4WD), with a continuous cruising speed of **1.5 m/s**
(5.4 km/h) on 406 to 457 mm outer-diameter tyres (**63 to 71 RPM** at the wheel hub).

### Motor controllers (CANopen + STO)

| Option | Model | STO Support | Protocol | Indicative (for 4 wheels) |
|---|---|---|---|---|
| **Industrial dual-channel (Recommended)** | 2x [Roboteq FBLG2360T](https://www.roboteq.com) or 2x [Roboteq SBLG2360T](https://www.roboteq.com) (each drives 2x 48V BLDC wheels) | Native dual-channel SIL 2 / PL d STO inputs | CANopen (CiA 402), RS232, USB | €1,400 to €2,200 |
| **Open-firmware alternative** | 4x [VESC 75/100](https://trampaboards.com) or [ODrive Pro](https://odriverobotics.com) inside the IP65 spine | No native certified STO; **must** sit downstream of a dual-channel Pilz-controlled 48V main safety contactor | CAN / UAVCAN / CANopen | €900 to €1,500 |

> Always configure current limits and regeneration clamping conservatively.
> Braking down a 20-degree slope with a full 48V LiFePO4 battery can push bus
> voltage above 60V and trip the BMS over-voltage cutoff, suddenly dropping
> regenerative braking. Install a **58V brake chopper resistor (200 W)** on the
> 48V bus so downhill energy dissipates safely as heat whenever the battery is
> near 100% state of charge.

### Tyres and suspension

- **Tyres**: 16x6.50-8 (406 mm OD, 165 mm wide) for `OFR-1N` or 18x8.50-8
  (457 mm OD, 215 mm wide) chevron/turf lug tyres for `OFR-1W`, run at 0.8 to
  1.2 bar (or polyurethane foam-filled for puncture immunity in thorns and
  pruning debris).
- **Articulation**: A passive **rocker-bogie or central pivot-beam rear axle**
  (+/- 12 deg roll articulation) keeps all four tyres planted over ruts, furrows
  and headland mounds without needing fragile active hydraulic suspension.
- **Mud scrapers**: Bolt replaceable 6 mm UHMW-PE scraper blades 10 mm behind
  each tyre. Wet German loam will double tyre weight and jam drop-legs in
  100 metres without scrapers.

**Worked ground-pressure check (`OFR-1W` at maximum payload):**
`171 kg` curb + `120 kg` rated payload = `291 kg` (`2,855 N`). On four
`18x8.50-8` tyres inflated to 0.9 bar, each tyre puts roughly `0.022 m²`
(`215 mm x ~105 mm` flattened patch) on loam (`0.088 m²` total). Static ground
pressure is `2,855 N / 0.088 m² = 32.4 kPa`, well under the `45 kPa` topsoil
compaction ceiling (compare against 120 to 200 kPa under a loaded tractor axle).

## 48V LiFePO4 battery system

| Parameter | Base pack (`OFR-1`) | Extended pack (`TH-DOCK` / heavy weeding) |
|---|---|---|
| **Chemistry** | LiFePO4 (LFP), 16S prismatic Grade-A cells (e.g. EVE LF60 / LF105) | LiFePO4 (LFP), 16S prismatic cells |
| **Nominal voltage** | 51.2 V (operating window 44.8 V to 57.6 V) | 51.2 V |
| **Capacity / energy** | 60 Ah / **3.07 kWh** | 100 Ah / **5.12 kWh** |
| **Pack mass** | ~28 kg (removable cassette with twin carry handles) | ~44 kg (two 50 Ah parallel cassettes, 22 kg each for single-person lift) |
| **BMS** | Industrial CANopen/CAN BMS (e.g. [Orion Jr. 2](https://www.orionbms.com), [REC Active BMS](https://www.rec-bms.com) or [Victron Lynx Smart BMS](https://www.victronenergy.com)) | Same |
| **Protections** | Cell over/under-voltage, over-current, short-circuit, **0 C low-temp charge lock**, 60 C discharge cutoff | Same |
| **Cycle life** | > 3,000 cycles to 80% DoD (~8 to 10 seasons) | > 3,000 cycles |
| **Charger** | 58.4 V, 20 A IP65 fanless charger (~3 hr full charge from standard 230 V / 16 A farm socket) | 58.4 V, 30 A IP65 charger (~3.5 hr full charge) |

> Keep individual swappable battery cassettes under **25 kg** if operators will
> lift them by hand in the field (`DGUV` ergonomic handling limits). Splitting a
> 5.12 kWh bank into two 2.56 kWh cassettes keeps every swap a safe one-person
> job.

## Transport and site logistics

Because `OFR-1` is an off-road autonomous field machine, it is **not** licensed
to drive on public roads (`StVZO`). Budget for field transport from day one:

- **Trailer**: Standard 750 kg unbraked or 1,300 kg braked flatbed trailer
  (minimum internal deck 2,500 x 1,600 mm to accommodate `OFR-1W` plus two
  toolhead crates and loading ramps).
- **Ramps**: Folding aluminium ramps rated for >= 400 kg per pair with maximum
  18-degree loading angle (driven onto the trailer via manual RC controller in
  creep mode at 0.3 m/s, never autonomously).
- **Tie-downs**: Four welded M12 forged lashing rings integrated directly into
  the main chassis bulkheads, rated to 1,000 daN each (never strap across sensor
  masts or toolhead gantries).
