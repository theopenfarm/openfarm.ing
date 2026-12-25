---
description: "Power distribution, the hardwired safety-relay circuit, connector pinouts, the CANopen bus map and the Ethernet layout for assembling OFR-1."
---

# Wiring and pinouts

Complete electrical power distribution, hardwired safety-relay schematic,
connector pinouts, CANopen bus map and internal Ethernet topology for physical
assembly of `OFR-1`.

Follow `IEC 60204-1` wire colour and ferruling practice throughout: red/black
for 48V battery bus, dark blue / dark blue with white stripe for 24V DC control
rails, yellow/green strictly reserved for chassis protective earth bonding, and
insulated bootlace ferrules on every DIN-rail terminal.

## Main 48V, 24V, 12V and 5V power distribution

Power splits immediately downstream of the main Class-T fuse into two distinct
domains:

1. **Switched High-Power Actuator Bus (48V, up to 150 A)**: Feeds the four
   traction motor controllers and the `OFR-Mount` 48V toolhead rail. Controlled
   by dual series safety contactors (`K1A` / `K1B`) driven by the Pilz safety
   relay. Pressing any E-stop cuts this entire bus dead.
2. **Always-On Logic & Safety Bus (24V / 12V / 5V)**: Feeds the Pilz safety
   relay, wireless E-stop receiver, Jetson Orin NX, Pixhawk 6X, LiDAR, RTK
   receivers, PoE switch and LTE router so telemetry, diagnostics and logging
   stay alive during an E-stop event.

```
[48V 60Ah LiFePO4 Pack + CAN BMS]
   | (35 mm^2 / 2 AWG, Anderson SB175)
   v
[200A Class-T Main Fuse] ---> [Manual Rotary Isolator Switch (250A IP65)]
   |
   +--- (6 mm^2, 30A Fuse) ---> [Isolated DC-DC Converters (Always-On Logic)]
   |                               |
   |                               +--> [48V -> 48V 120W Isolated (MeanWell DDR-120C-48)]
   |                               |       +--> 3A Fuse  -> 8-Port Industrial PoE+ Switch (48V IEEE 802.3af/at)
   |                               |
   |                               +--> [48V -> 24V 240W Isolated (MeanWell DDR-240C-24)]
   |                               |       +--> 2A Fuse  -> Pilz PNOZ s4 Safety Relay
   |                               |       +--> 2A Fuse  -> 868 MHz Wireless Safety E-Stop Rx
   |                               |       +--> 5A Fuse  -> Seeed reComputer J4012 (Jetson)
   |                               |       +--> 3A Fuse  -> Livox Mid-360 + Teltonika RUTX11
   |                               |       +--> 5A Fuse  -> Safety-Switched Brake Coils (via K2)
   |                               |       +--> 3A Fuse  -> OFR-Mount M12 24V Logic Feed
   |                               |
   |                               +--> [48V -> 12V 120W Isolated (MeanWell DDR-120C-12)]
   |                               |       +--> 3A Fuse  -> Pixhawk 6X Power Module (PM02D)
   |                               |       +--> 2A Fuse  -> Dual ZED-F9P RTK + Status Beacon
   |                               |       +--> 5A Fuse  -> Auxiliary LED Strobe / Cooling Fan
   |                               |
   +--- (35 mm^2) ---> [Pre-Charge Circuit: 50 Ohm 50W + Timer Relay (1.5 s)]
   |                          | (prevents capacitor inrush welding K1A/K1B)
   v                          v
[Dual Safety Contactors K1A + K1B (TE Kilovac EV200 / Albright SW180, 24V coil)]
   | (energised ONLY when Pilz PNOZ s4 contacts 13-14 are closed)
   +--- (4 mm^2) ---> [58V Brake Chopper + 200W Dump Resistor (downhill regen clamp)]
   |
   +--- (10 mm^2, 60A MIDI Fuse) ---> [Motor Controller Left Pair (FL + RL)]
   +--- (10 mm^2, 60A MIDI Fuse) ---> [Motor Controller Right Pair (FR + RR)]
   +--- (4 mm^2, 25A MIDI Fuse)  ---> [Toolhead Contactor K3] ---> [OFR-Mount DTP04-4P +48V]
```

> **Pre-charge is non-negotiable**: Closing a 51.2V LiFePO4 battery directly
> onto uncharged motor-controller bulk capacitors generates a 600 A+ arc that
> welds contactor contacts shut in under 20 cycles. Always pre-charge through a
> 50 ohm / 50 W wirewound resistor for 1.5 seconds before closing `K1A`/`K1B`,
> and wire both contactors' normally-closed auxiliary mirror contacts in series
> with the Pilz `S34` monitored reset feedback loop so a welded contactor
> physically prevents reset. Feeding the 8-port PoE+ switch from its own
> isolated 48V DC-DC (`DDR-120C-48`) satisfies the 44-57 V DC IEEE 802.3at
> requirement and keeps the 24V logic converter comfortably within its 240 W
> rating.

## Hardwired safety relay schematic (Pilz PNOZ s4 / Category 3 PL d)

All safety-chain wiring uses shielded 2-pair 0.75 mm^2 cable with separate
routing from 48V motor phase leads.

```
                  +24V Logic (Fused 2A)                 0V Logic (GND)
                          |                                   |
                         [A1]   PILZ PNOZ s4 (750104)        [A2]
                          |                                   |
  Ch 1 (S11) ----+--------+                                   +----+---- Ch 2 (S21)
                 |                                                 |
         [E-Stop FL NC1]                                   [E-Stop FL NC2]
         [E-Stop FR NC1]                                   [E-Stop FR NC2]
         [E-Stop RL NC1]                                   [E-Stop RL NC2]
         [E-Stop RR NC1]                                   [E-Stop RR NC2]
         [Wireless Rx NO1]*                                [Wireless Rx NO2]*
         [Front Bumper NC1]                                [Front Bumper NC2]
         [Rear Bumper NC1]                                 [Rear Bumper NC2]
                 |                                                 |
  Ch 1 (S12) <---+                                                 +---> Ch 2 (S22)

  * Wireless safety E-stop relay outputs close ONLY when RF link is healthy
    and remote E-stop is released (fail-safe open on RF loss > 500 ms).

  Monitored Reset & Welded-Contactor Check:
  [S11] --> [Blue Manual Reset Pushbutton (NO)] --> [K1A Aux NC] --> [K1B Aux NC] --> [K3 Aux NC] --> [S34]

  Safety Relay Outputs (3x NO Safety Contacts + 1x Status Semiconductor Output):
  [13] ---+24V---> [14] ---> Main Traction Contactor Coils K1A + K1B (with flyback diodes)
  [23] ---+24V---> [24] ---> Motor Drive STO Ch1/Ch2 Enable + Brake Release Relay K2
  [33] ---+24V---> [34] ---> Toolhead Contactor K3 Coil + OFR-Mount DTP04-4P STO Ch1/Ch2
  [Y32] ------------------> Jetson Digital Input DI0 & Pixhawk AUX1 (via 24V->3.3V opto; HIGH = Safety OK)
```

### Hardware compute watchdog (autonomous enable gate)

The Jetson Orin NX toggles digital output `DO0` at **10 Hz** while
`ofr_safety_watchdog` verifies healthy Nav2, LiDAR, EKF, and BMS status. That
10 Hz pulse feeds an external DIN-rail retriggerable watchdog relay (e.g.
[Macromatic](https://www.macromatic.com) / [Tele Haase](https://www.tele-online.com)
or dedicated STM32 safety monitor) with a **250 ms timeout**:

- If the Jetson freezes, crashes, or stops toggling `DO0`, the watchdog opens
  the autonomous motion-enable interlock within 250 ms, commanding Pixhawk 6X
  to drop autonomous drive torque and engage brakes immediately.
- Manual RC recovery remains possible only if all hardwired Pilz E-stops and
  bumpers are clear and the operator holds the dead-man switch on the RC
  transmitter.

## External bulkhead connector and pinout schedule

Every external penetration in the `OFR-1 Core Spine` uses keyed industrial
connectors so no cable can ever be mis-mated in the dark or in mud.

### 1. Battery cassette power and BMS

| Connector | Spec | Pin | Signal | Wire gauge |
|---|---|---|---|---|
| **Anderson SB175 (Grey, 48V keyed)** | 175 A, IP65 boot | `+` | +48V Battery Main | 35 mm^2 (2 AWG) Red |
| | | `-` | 48V Battery GND | 35 mm^2 (2 AWG) Black |
| **Deutsch DT04-4P (IP68)** | BMS Telemetry | 1 | CAN_H (500 kbps) | 0.5 mm^2 Yellow |
| | | 2 | CAN_L (500 kbps) | 0.5 mm^2 Green |
| | | 3 | BMS Pre-Charge / Charge-OK | 0.5 mm^2 Blue |
| | | 4 | CAN Shield / Signal GND | 0.5 mm^2 Black |

### 2. Wheel drive pods (4x identical ports: FL, FR, RL, RR)

| Connector | Spec | Pin | Signal | Wire gauge |
|---|---|---|---|---|
| **Deutsch DTP04-4P (IP68)** | Motor Phase + PE | 1 | BLDC Phase U | 6 mm^2 (10 AWG) |
| | | 2 | BLDC Phase V | 6 mm^2 (10 AWG) |
| | | 3 | BLDC Phase W | 6 mm^2 (10 AWG) |
| | | 4 | Shield Drain / Motor Case PE | 4 mm^2 Green/Yellow |
| **M12 A-coded 8-pin Female (IP67)** | Encoder, Brake, Temp | 1 | +24V Fail-Safe Brake Coil | 0.75 mm^2 Brown |
| | | 2 | 0V Brake Return | 0.75 mm^2 White |
| | | 3 | +5V Encoder Power | 0.34 mm^2 Red |
| | | 4 | GND Encoder Return | 0.34 mm^2 Black |
| | | 5 | Encoder Ch A / Hall A | 0.34 mm^2 Blue |
| | | 6 | Encoder Ch B / Hall B | 0.34 mm^2 Pink |
| | | 7 | Encoder Index / Hall C | 0.34 mm^2 Grey |
| | | 8 | Motor Winding NTC Thermistor | 0.34 mm^2 Yellow |

### 3. `OFR-Mount` universal toolhead interface (3 connectors)

| Connector | Spec | Pin | Signal | Notes |
|---|---|---|---|---|
| **Deutsch DTP04-4P (IP68, Size 12)** | Switched 48V + STO | 1 | +48V Switched (25 A max, fused 25 A) | Cut by `K3` when E-stop trips or unrecognised ID (covers `TH-DOCK` 12.5 A / `TH-WEED` 9.4 A peak; payloads > 25 A require a separate Anderson SB50 or Deutsch DTHD Size 8 feed) |
| | | 2 | 48V Power Return (GND) | 4 mm^2 (12 AWG, Size 12 contact rating) |
| | | 3 | Hardware STO Channel 1 (+24V) | Drops to 0V on any Pilz trip |
| | | 4 | Hardware STO Channel 2 (+24V) | Dual-channel redundant STO |
| **M12 A-coded 5-pin Female (IP67)** | CANopen + Auto-ID | 1 | CAN Shield | Connected to spine earth at one end only |
| | | 2 | +24V Logic (3 A fused) | Always-on so toolhead can advertise CANopen ID before 48V enables |
| | | 3 | 0V Logic GND | |
| | | 4 | CAN_H (500 kbps) | Twisted pair, 120 ohm bus |
| | | 5 | CAN_L (500 kbps) | Twisted pair |
| **M12 X-coded 8-pin Female (IP67)** | Gigabit Ethernet + PoE+ | 1-8 | Standard TIA-568B GbE / 802.3at PoE+ | Connects directly to Port 6 of the 8-port internal PoE+ switch |

## CANopen bus topology and node ID allocation

Run one shielded twisted-pair CANopen backbone at **500 kbps** (`ISO 11898-2`)
with physical **120 ohm termination resistors** at the two extreme bus ends
(Jetson `can0` end and the `OFR-Mount` toolhead stub, with a removable 120 ohm
M12 termination plug fitted whenever no toolhead is attached).

| Node ID (Hex) | Device | Heartbeat rate | Timeout action |
|---|---|---|---|
| `0x01` | 48V LiFePO4 Smart BMS | 500 ms | Soft stop if SoC < 15% or temp fault; alert supervisor |
| `0x11` | Traction Drive: Front-Left (or Left Dual Ch 1) | 100 ms | Immediate zero-velocity command + brake lock on loss |
| `0x12` | Traction Drive: Front-Right (or Right Dual Ch 1) | 100 ms | Immediate zero-velocity command + brake lock on loss |
| `0x13` | Traction Drive: Rear-Left (or Left Dual Ch 2) | 100 ms | Immediate zero-velocity command + brake lock on loss |
| `0x14` | Traction Drive: Rear-Right (or Right Dual Ch 2) | 100 ms | Immediate zero-velocity command + brake lock on loss |
| `0x20` | Safety Telemetry Monitor / I/O Expander | 100 ms | Logs E-stop source, contactor state, beacon state |
| `0x31` | Toolhead: `TH-SCOUT` | 250 ms | Loads scout footprint & penetrometer controller |
| `0x32` | Toolhead: `TH-WEED` | 250 ms | Loads 0.5 m/s weeding speed cap & 2-axis gantry |
| `0x33` | Toolhead: `TH-CANOPY` | 250 ms | Loads narrow-corridor SLAM mode & blower PWM |
| `0x34` | Toolhead: `TH-DOCK` | 250 ms | Loads stationary-launch brake interlock & 48V-to-6S charger |
| `0x35` | Toolhead: `TH-UTIL` | 250 ms | Loads utility flatbed & electric-fence voltage reader |

## Internal Ethernet and PoE+ network plan (`10.42.0.0/24` & `10.42.1.0/24`)

Use static IPv4 reservations on two non-overlapping subnets: `10.42.0.0/24` on
the 8-port industrial PoE+ switch (Ports 1 to 6 used, Ports 7 to 8 spare) and a
dedicated point-to-point `10.42.1.0/24` subnet on Jetson `eth1` for the Livox
Mid-360 so dual NICs on Linux never share the same `/24` prefix or suffer ARP
flux.

| IP Address | Device | Switch port / NIC | PoE | Purpose |
|---|---|---|---|---|
| `10.42.0.1/24` | Teltonika RUTX11 Router | Switch Port 1 | No (24V DC) | Dual-SIM LTE WAN, NTRIP RTK corrections, local Wi-Fi AP, WireGuard VPN |
| `10.42.0.10/24` | Seeed reComputer J4012 (`eth0`) | Switch Port 2 | No (24V DC) | Primary ROS 2 Jazzy autonomy & perception host |
| `10.42.0.11/24` | Holybro Pixhawk 6X (`ETH`) | Switch Port 3 | No (5V PM) | MAVROS2 / micro-XRCE-DDS low-latency Ethernet link |
| `10.42.0.21/24` | Front Luxonis OAK-D Pro W PoE | Switch Port 4 (PoE+) | 802.3af | Forward stereo depth & obstacle/crop-row perception |
| `10.42.0.22/24` | Rear Luxonis OAK-D Pro W PoE | Switch Port 5 (PoE+) | 802.3af | Rear obstacle protection during headland reversing |
| `10.42.0.30/24` | Active `OFR-Mount` Toolhead | Switch Port 6 -> External M12 X-coded | 802.3at | Downward weed camera (`TH-WEED`), canopy cameras, or dock computer |
| `10.42.1.1/24` | Seeed reComputer J4012 (`eth1`) | Direct NIC (`GbE LAN 1`) | No | Dedicated LiDAR interface on separate subnet |
| `10.42.1.20/24` | Livox Mid-360 3D LiDAR | Direct to J4012 `eth1` | No (24V DC) | Dedicated 3D point-cloud UDP stream (zero switch contention) |

## Controller port and pinout maps

### Holybro Pixhawk 6X port map

| Pixhawk 6X Port | Connected device | Protocol / baud | Notes |
|---|---|---|---|
| `POWER1` / `POWER2` | Redundant PM02D / isolated 12V-to-5V BEC | I2C / Smart battery | Powered from always-on 12V rail |
| `GPS1` | Primary `simpleRTK2B-F9P` (Rear / Moving Base) | UART, 115200 / 230400 | Receives NTRIP RTCM3 corrections; outputs RTCM3 moving-baseline to `GPS2` |
| `GPS2` | Secondary `simpleRTK2B-F9P` (Front / Rover) | UART, 115200 / 230400 | Computes dual-antenna moving-baseline yaw (`RELPOSNED`) |
| `ETH` | Internal GbE Switch (`10.42.0.11`) | 100BASE-TX Ethernet | MAVLink UDP to Jetson `10.42.0.10:14540` |
| `CAN1` | Traction Drive CAN interface (if using UAVCAN/DroneCAN drives) | 500 kbps / 1 Mbps | Optional when drives are directly commanded by Pixhawk instead of Jetson |
| `TELEM1` | EU 868 MHz RFD868x Telemetry Radio | UART, 57600 | Backup direct telemetry to ground-station tablet when LTE is absent |
| `RCIN` | EU 2.4 GHz / 868 MHz ExpressLRS Receiver | CRSF / SBUS | Commissioning & trailer loading manual override |
| `AUX1` (Input) | Pilz `Y32` Safety-OK feedback (via 24V-to-3.3V optocoupler) | Digital IN | Tells ArduRover immediately when hardwired E-stop is active |
| `MAIN1-4` | Backup PWM / throttle-steering outputs (if non-CAN drives used) | PWM 50 Hz / DShot | Unused when Roboteq CANopen mode is active |

### Seeed reComputer Industrial J4012 (Jetson Orin NX) port map

| J4012 Port | Connected device | Signal | Notes |
|---|---|---|---|
| `DC IN (12-24V)` | Fused 24V always-on logic rail (5 A) | 24V DC | Screw terminal with strain relief |
| `GbE LAN 0` | Internal 8-port PoE+ Switch (`10.42.0.10/24`) | 1000BASE-T | Pixhawk MAVLink, OAK-D cameras, LTE router, Toolhead Ethernet |
| `GbE LAN 1` | Livox Mid-360 (`10.42.1.20/24`, host `10.42.1.1/24`) | 1000BASE-T | Dedicated point-to-point subnet for zero-drop LiDAR packets |
| `CAN0` | `OFR-1` CANopen Backbone | 500 kbps isolated CAN | Motor drives (`0x11-14`), BMS (`0x01`), Safety I/O (`0x20`), Toolheads (`0x31-35`) |
| `DI0` | Pilz PNOZ `Y32` Safety-OK (24V opto-isolated input) | 24V Digital IN | HIGH = safety loop closed; LOW = E-stop active (triggers Nav2 cancel) |
| `DI1` | Manual / Autonomous Key-Switch selector | 24V Digital IN | Hardware mode switch on chassis panel |
| `DO0` | External Hardware Watchdog Relay pulse input | 24V Digital OUT (10 Hz) | Freezes -> autonomous motion interlock drops within 250 ms |
| `DO1` | Status Beacon Tower (Blue Autonomous LED + Pre-Start Chime) | 24V Digital OUT | Triggered 2.0 s prior to autonomous motion start |
| `RS485` | Optional `TH-SCOUT` SDI-12 / Modbus soil probe bridge | RS485 half-duplex | When not routed over toolhead CANopen |
