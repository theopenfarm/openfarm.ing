---
description: "Two separate bodies of law shape this platform, and confusing them is the most common mistake in drone agriculture marketing."
---

# Regulation

Two separate bodies of law shape this platform, and confusing them is the most
common mistake in drone agriculture marketing.

| Body | Governs | Decides |
|---|---|---|
| **Aviation law** | Flying the aircraft | Where, when, how high, how heavy, and whether a pilot must be watching |
| **Plant protection law** | Applying products | Whether anything may be sprayed from the air at all |

An aircraft can be perfectly legal to fly and still not permitted to spray.

**This page is orientation, not legal advice.** The rules change, they differ by
member state and by German federal state, and the authoritative sources are
EASA, your national aviation authority and the relevant plant protection
authority. Get your own position confirmed in writing before you sell a flight.

## Aviation: the EU framework

Regulation (EU) 2019/947 and 2019/945 apply across the EU and EEA. Three
categories:

| Category | Means | Typical for us |
|---|---|---|
| **Open** | Low risk, no authorisation needed, but strict limits | Most scouting flights, in visual line of sight, under 25 kg |
| **Specific** | Risk assessed and authorised, or a standard scenario | BVLOS, docks, automated launch, over 25 kg |
| **Certified** | Aircraft and operator certified like manned aviation | Not relevant here |

### Open category subcategories

| Subcategory | Aircraft | Where |
|---|---|---|
| A1 | Under 250 g, or C0/C1 class marked | Over people is limited, never over assemblies |
| A2 | C2 class marked, under 4 kg | Close to uninvolved people, with a horizontal distance |
| A3 | Under 25 kg | Far from people, buildings and infrastructure. **This is where most field work sits** |

A3 is the practical home of agricultural scouting: an open field, away from
people and structures (at least 150 m from residential, commercial, industrial,
or recreational areas). It requires online training and the A1/A3 test. Note
that **privately built (unclassed) aircraft above 250 g** are restricted to A3
in the Open category and cannot operate under A2, which requires a C2 class-marked
aircraft and an additional A2 certificate of competency.

### What always applies in the Open category

- Visual line of sight at all times, with an unaided view of the aircraft.
- Maximum 120 m above the surface, with terrain-following adjustments.
- Operator registration and the registration number displayed on the aircraft
  and loaded into the remote identification system.
- Direct Remote ID: mandatory since **1 January 2024** for C1, C2, C3, C5, and
  C6 class-marked aircraft and for **all Specific-category operations**. Only
  the 16-character public operator ID is broadcast; the 3-character private
  suffix (`-xxx`) must never be transmitted (`AMC1 Art. 14(6)`).
- No flying over assemblies of people.
- Airspace restrictions and geographical zones respected. In Germany these are
  published as UAS geographical zones and are the practical daily constraint
  near airfields, nature reserves and infrastructure.

### Night flight and noise

Permitted in the Open category with a **green flashing light** on the aircraft.
This matters directly: the
[wildlife search](/features/wildlife-rescue) happens before sunrise and the
whole capability depends on it. Near villages or neighbouring farmsteads, local
night-time noise rules (`Nachtruhe`, typically 22:00 to 06:00 under state
immission law) also constrain acoustic deterrents and low-altitude hovering;
keep acoustic cues directional, time-bounded, and logged.

### When you leave the Open category

Any of these puts the operation in the **Specific** category:

| Trigger | Capability affected |
|---|---|
| Beyond visual line of sight | [Livestock patrols](/features/livestock-and-fences), large area survey |
| Unattended or automated launch | [The autonomous network](/features/autonomous-network), [bird deterrence](/features/bird-deterrence), [non-lethal protection](/features/non-lethal-protection), [perimeter and intruder detection](/features/intruder-detection) |
| Aircraft over 25 kg | [Seeding](/features/drone-seeding), spraying |
| Over uninvolved people, or in a controlled zone | Varies |

The Specific category route is either a **standard scenario** (STS), where you
declare against a predefined scenario and use a class-marked aircraft, or an
**operational authorisation** based on a SORA risk assessment, granted by the
national authority. In Germany that is the Luftfahrt-Bundesamt.

Budget time, not just money. Preparing an authorisation is weeks of work and
the review takes longer. Fly the visual line of sight version first, prove the
product, and build the authorisation case with real operational data behind it.

### Insurance and mandatory occurrence reporting

Third-party liability insurance is **mandatory** for UAS operations in Germany
(`LuftVG §§ 37, 43` and `Reg. (EC) 785/2004`, minimum 750,000 SDR / `900,000 EUR`
for MTOM `< 500 kg`). Arrange it before the first flight, including flights you
are not charging for.

Under `Reg. (EU) 376/2014` Art. 4 and `Reg. (EU) 2019/947` Art. 19(2), serious
UAS occurrences (injury, manned aircraft near-miss/AIRPROX, flyaway, C2/FTS
loss, or battery thermal runaway) must be reported to the national aviation
authority (LBA / ECCAIRS 2) within **72 hours**. Open Farming tracks these
deadlines via `GET/POST /api/fleet/occurrences` and validates full operation
compliance (category, pilot age & 5-year competency, Direct Remote ID,
`LuftVO §21h` setbacks, and insurance floor) at
`POST /api/fleet/easa-operation-check`.

## Plant protection: why the drone does not spray

In Germany, the Pflanzenschutzgesetz prohibits aerial application of plant
protection products by default. §18 sets out that prohibition and the narrow
exemption route (steep-slope vineyards or forestry crowns, unexpired state
authority derogation, and at least **48 hours** advance notification under
`§18(3)`). The most prominent case where exemptions are granted is
**steep vineyard terrain**, where ground machinery cannot work safely, which is
precisely the terrain in [the vineyard use case](/use-cases/permanent#vineyards).

Four statutory duties apply to every professional plant-protection pass (enforced
at `POST /api/agronomy/pflschg-gate`):

1. **The default deliverable is a prescription map**, loaded into a machine
   that is already permitted to treat the field. That is how
   [targeted weed control](/features/targeted-weed-control) and
   [precision fertilisation](/features/precision-fertilisation) are built.
2. **Operator competence and equipment inspection:** Applicators require a valid
   `Sachkundenachweis` (`PflSchG §9`) plus a documented 4-hour continuing
   education certificate (`Fortbildung`, `§9(4)`) every **3 years**. Application
   equipment requires a valid periodic inspection sticker (`Gerätekontrolle`,
   `PflSchG §16` / `PflSchGerätV`) every **6 half-years (3 years)** and
   JKI-listed drift-reducing nozzles matching product `NT`/`NW` label conditions.
3. **Authorisation, protected areas, and sealed surfaces:** Products must hold
   an active BVL authorisation (or valid `PflSchG §12(5)` 18-month
   `Aufbrauchfrist` where not revoked for health/environmental reasons).
   Spraying sealed or non-agricultural surfaces (`PflSchG §12(2)`) and
   designated nature/water protection areas (`PflSchAnwV §4`) is prohibited
   without explicit written exemption.
4. **Electronic spray records (`Reg. (EU) 2023/564`):** Since 1 January 2026
   records must include EPPO crop codes, BVL registration numbers, FLIK/parcel
   locations, BBCH stages, and start times for time-restricted passes; from
   1 January 2027 electronic machine-readable recording is mandatory within
   **30 days** of application. Do not buy a spray aircraft speculatively; buy
   it against a named customer with a specific exemption and recognised
   equipment.

Fertiliser is a different regime from plant protection, and **seed is neither**.
[Drone seeding](/features/drone-seeding) is not restricted by §18. Aviation
rules still apply in full, and a loaded hopper aircraft is usually over 25 kg.

## Fertiliser, and the cap you must encode

The Düngeverordnung sets nitrogen application limits and documentation duties,
with tighter limits in nitrate-designated areas. Variable rate application
moves nitrogen **within** a field's total; it does not raise the total.

Encode it as a hard constraint on the prescription optimiser, not as a warning.
See [Prescriptions](/build/software/prescriptions#legal-constraints-to-encode).

## Wildlife and nature protection

| Topic | Position |
|---|---|
| Fawn searches before mowing | The duty to take reasonable precautions before mowing sits with whoever runs the mower. A drone search with a coverage record is evidence that it was discharged |
| Handling animals | Coordinate with the hunting tenant. Rules on approaching and handling wildlife apply, and a found fawn is handled without human scent |
| Livestock welfare (`Tierschutzgesetz` §3) | Driving livestock must never cause avoidable pain, suffering, or injury, nor force animals beyond their physiological capacity. For [automated herding](/features/automated-herding), enforce hard standoff, speed, distress, and drive-duration ceilings with human authorisation before launch |
| Bird deterrence | Protected species may not be harmed. Permitted deterrent methods, breeding seasons and required consents vary by German federal state |
| Non-lethal predator and wildlife protection | Strictly non-lethal cues only (directional sound, light, varied approach) with a hard minimum standoff and zero physical contact. Protected species (such as wolves) are governed by federal and state nature protection law; obtain written local clearance before deploying automated or assisted deterrence |
| Flying over habitat | Nature reserves are frequently UAS geographical zones, and separate nature protection rules can restrict flying during breeding seasons. Relevant to [restoration work](/use-cases/operators#reforestation-and-land-restoration) |

## Radio spectrum, battery transport, and occupational safety

- **Radio compliance (`EU RED 2014/53/EU` / `BNetzA`):** Command, telemetry, and
  video links must use EU-compliant frequencies and transmit power limits
  (2.4 GHz `<= 20 dBm`, 5.8 GHz / 868 MHz `<= 14 dBm`, 868 MHz `<= 1%` duty
  cycle, CE-marked modules). Never run US FCC 915 MHz or high-power settings in
  the EU. Verify radio links and lithium battery compliance (`ADR UN 3480/3481`,
  `UN 38.3`, `P911` damaged-pack containment, and `Reg. (EU) 2023/1542` Art. 77
  Digital Battery Passport > 2 kWh from 18 Feb 2027) via
  `POST /api/fleet/red-battery-check`.
- **Pilot currency & SORA OSO readiness:** Verify 90-day pilot type currency,
  zero-tolerance alcohol (`LuftVO §4a`), and `ArbZG` rest at
  `POST /api/fleet/pilot-currency`, and SORA 2.5 OSO #01-#24 robustness at
  `POST /api/fleet/sora-oso-check`.
- **Occupational safety (`ArbSchG` / `DGUV` / `TRGS 510`):** Commercial
  operators and farm staff working around automated docks, LiPo charging
  stations, chemical stores (`POST /api/agronomy/ppp-storage-check`), and
  hopper aircraft must maintain documented risk assessments, battery
  fire-containment procedures, and emergency stop protocols.

Germany has run federal support programmes for fawn rescue drones. The terms
change year to year, so check the current programme before you build a purchase
on it.

## Data protection

Aerial imagery is personal data whenever people, vehicles or private property
are identifiable in it.

| Practice | Why |
|---|---|
| Fly the field, not the farmyard | The simplest way to avoid the question |
| Clip published imagery to the field boundary | A stitch always overflies the edges, and the neighbour's ground is not yours to publish. The [field map](/guide/field-map#imagery-and-why-bounds-matter) does exactly this |
| State retention in the contract | How long raw frames are kept, and what is deleted |
| Name the processor | If any processing runs on somebody else's infrastructure, say so |
| Blur or discard incidental capture | People and vehicles caught in transit frames |
| Mask perimeter security cameras (GDPR Art. 6(1)(f) / BDSG §4) | For [perimeter and intruder detection](/features/intruder-detection), mask public roads and neighbours in hardware, post clear entrance signage, enforce short automatic clip retention, and never pursue or confront people |

## The compliance record to keep from day one

Because an authority, an insurer or a customer's auditor will ask, and because
it is far cheaper to record than to reconstruct.

| Record | Kept per | Statutory retention floor |
|---|---|---|
| Operator registration and pilot competences | Operator, pilot | Validity period (5 yr EASA competency) |
| Insurance certificate | Operator | Active policy + claims window |
| Airspace and zone check, with the result | Flight | 3 years (with flight log) |
| Landowner and neighbour consent | Site | Active consent period |
| Preflight checklist, timestamped | Flight | 3 years (with flight log) |
| Flight log, including aborts and weather calls | Flight | **3 years** (`UAS.SPEC.050(1)(g)`) |
| Maintenance log, hours, battery cycles | Airframe, battery | **3 years** (life of airframe) |
| Incident / occurrence reports | Incident | **3 years** (`Reg. (EU) 376/2014`) |
| Search coverage proof (`Kitzrettung`) | Wildlife flight | **3 years after year-end** (`TierSchG` / `BGB §195`) |
| Plant-protection spray journal | Field, pass | **3 years after year-end** (`PflSchG §11` / `(EU) 2023/564`) |
| Fertiliser prescription and as-applied record | Field, pass | **7 years after year-end** (`DüV §10(4)`) |

Most of that already has a home in this repository's
[flight record](/guide/architecture#the-domain-model). Extending it is
cheaper than a spreadsheet somebody maintains by hand. For the complete
statute-to-engine compliance matrix across EU aviation, plant protection,
German `TierSchG`, and GDPR/BDSG (including Art. 30 RoPA, Art. 33 72-hour
breach tracking, Art. 35 DPIA, and Art. 15-22 DSAR workflows), see the
[Regulatory compliance matrix](/guide/regulatory-compliance).

## Ground robotics and machinery law

Autonomous ground vehicles are governed by industrial machinery law rather than
EASA aviation law: EU Machinery Regulation `(EU) 2023/1230` (applying from 20
January 2027), `ISO 18497` for highly automated agricultural machines,
`ISO 13849-1` hardwired safety chains, and `StVZO` road-transport rules. See
[Robotics safety and regulation](/robotics/safety-and-regulation) for the
complete ground-vehicle framework.

## Non-EU operations

The structure differs but the shape repeats: an operator registration, a pilot
qualification, a visual line of sight default, an exception process for BVLOS
and automated operation, and a separate regime governing aerial application of
pesticides. In the United States the aviation half is Part 107 with waivers,
and aerial application requires its own certification. Check the specifics for
each market before selling into it.
