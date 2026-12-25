---
description: "Twenty-one capabilities in three groups describe the intended jobs: what a route would collect, how often, the expected outputs and the readings to retain."
---

# Capabilities

Twenty-one capabilities in three groups describe the intended jobs: what a route
would collect, how often, the expected outputs and the readings to retain.
These are development workflows, not a list of field-qualified services.

![The capabilities index: every capability as the same loop pointed at a different problem, 21 of them grouped into Detect, Act and Operate](/screenshots/features.webp)

This screenshot predates the nineteenth, twentieth, and twenty-first capabilities and the implementation-status
notice. It records an earlier interface, not the current catalog or evidence of
available field services. The marketing catalog is at
[openfarm.ing/features](https://openfarm.ing/features); the current software
status and remaining work are listed below.

Every page follows the same shape, ending with **Build it**: the parts list
with EU and US sources, and the in-house software that replaces the per-hectare
licence. The [build guide](/build/) covers the parts that are common to all of
them.

## Implementation status

The app currently provides catalog, farm/field records, booking, scheduling and
modelled demonstrations. A scheduled `Mission` is a record, not dispatch or
flight completion. The demonstration field, its figures and the herding
playground remain modelled; they are not customer observations or field proof.

The owned [shared drone library](https://github.com/stacksjs/drone) provides
planning, bounded simulations and dataset primitives. Its runtime, sensor,
estimator, control, authority and mission paths are being developed in-house.
ArduPilot and PX4 are optional drivers, not required replacements for that
work. Physical integrations remain receive-only and retain an independent
flight controller and RC authority. See the [flight-stack boundary](/build/software/flight-stack).

The [all-capability roadmap](https://github.com/theopenfarm/openfarm.ing/issues/2)
tracks normal operation, loss/failure behavior, evidence and measurable
completion for every entry below. Shared [planning preview #37](https://github.com/stacksjs/drone/issues/37)
is the first integration slice: explicit declared farm/field scope and metric
configuration produce a plan, not measurements, authenticated ownership or an
operational Mission. [Synthetic collection preview #38](https://github.com/stacksjs/drone/issues/38)
is also implemented in the shared library, with retained raw datasets and explicit
synthetic outcomes. Neither preview establishes field coverage, crop
condition, disease diagnosis, treatment, physical flight or service availability.
Authenticated app integration and hardware/field qualification have their own gates.

| Capability | Current software (live in app & API today) and remaining hardware/field work | Roadmap |
|---|---|---|
| [Automated field mapping](/features/field-mapping) | Planning previews (`/api/agriculture/planning-preview`), survey evidence receipts (`/api/agriculture/survey-evidence/*`), GeoJSON/KML parcel import, and official aerials (`/api/aerials/*`) ship today. Physical orthophoto/DSM/DTM reconstruction and field accuracy remain to be qualified. | [#6](https://github.com/theopenfarm/openfarm.ing/issues/6) |
| [Flights as a service](/features/drone-service) | Booking, capability preferences, swarm routing (`/api/fleet/swarm-route`), EASA/SORA/pilot checks, black-box logbooks (`/api/fleet/blackbox`), contractor tickets, operator result ingest (`/api/operator/flights/*`), and flight replay ship today. Physical operator dispatch and automated processing-to-report pipelines remain pending. | [#7](https://github.com/theopenfarm/openfarm.ing/issues/7) |
| [Early disease detection](/features/plant-disease-detection) | Catalog, disease risk & spectral APIs (`/api/agronomy/{disease-risk,spectral,bbch-forecast,pome-fruit,viticulture,seed-potato,copper-cap,mycotoxin}`), and records ship today. Five-band field surveillance, registered change detection, and scout confirmation remain pending. | [#8](https://github.com/theopenfarm/openfarm.ing/issues/8) |
| [Automated pest monitoring](/features/pest-monitoring) | Catalog, pest/disease risk models (`/api/agronomy/{disease-risk,oilseed-rape,seed-potato,forestry}`), and detection triage ship today. Repeated aerial pest attribution and field-calibrated thresholds remain pending. | [#9](https://github.com/theopenfarm/openfarm.ing/issues/9) |
| [Yield forecasting](/features/yield-forecasting) | Catalog, harvest lot traceability (`/api/agronomy/lots`), crop-season margins (`/dashboard/seasons`), and grain grading (`/api/agronomy/grain-quality`) ship today. Deduplicated aerial crop counts, calibrated uncertainty, and harvest validation remain pending. | [#10](https://github.com/theopenfarm/openfarm.ing/issues/10) |
| [Wildlife detection before mowing](/features/wildlife-rescue) | Expiring zero-login volunteer rescue links (`/rescue/{token}`, `/api/wildlife/rescue-links`), GPX/KML downloads, fawn rescue/release confirmations, `TierSchG` Kitzrettung audits, and mowing corridor checks ship today. Physical thermal drone detection remains pending. | [#11](https://github.com/theopenfarm/openfarm.ing/issues/11) |
| [Livestock and fence checks](/features/livestock-and-fences) | Herd records, head-count discrepancy alerts (`/api/dashboard/herds/{id}/count`), `Wolfschutz` electric-fence audits (`/api/security/fence-energizer`), welfare & TAMG veterinary APIs, and `HI-Tier`/`VVVO` exports ship today. Automated aerial identity and fence-line vision remain pending. | [#12](https://github.com/theopenfarm/openfarm.ing/issues/12) |
| [Targeted weed control](/features/targeted-weed-control) | Deterministic demonstration field (`demo-field.ts`), signed ISOXML & zipped ESRI Shapefile exports (`/api/prescriptions/{fieldId}/isoxml`), `PflSchG`/spray-journal/buffer/HRAC/tank-mix/weather-window gates ship today. Field-qualified weed detectors and actual as-applied reconciliation remain pending. | [#13](https://github.com/theopenfarm/openfarm.ing/issues/13) |
| [Precision fertilisation](/features/precision-fertilisation) | Signed ISOXML/Shapefile exports, `DüV` nutrient balance, Nitrate Red Zones, slurry gate, VDLUFA soil lab, gypsum/lime, and fertigation APIs ship today. Multispectral crop-nutrient sensing and terminal as-applied feedback remain pending. | [#14](https://github.com/theopenfarm/openfarm.ing/issues/14) |
| [Soil compaction detection](/features/soil-compaction) | Terranimo-style subsoil compaction (`/api/agronomy/soil-compaction`), CTF tramlines, ABAG erosion, and tractor axle-ballast APIs ship today. Machine-traffic registration, repeated crop imagery, and ground penetrometer confirmation remain pending. | [#15](https://github.com/theopenfarm/openfarm.ing/issues/15) |
| [Perimeter and intruder detection](/features/intruder-detection) | Multi-sensor noisy-OR fusion (`/api/security/triggers`), 5 armed modes, authorized delivery passes, GDPR Legal Hold & SHA-256 chain-of-custody evidence vault, Art. 30 RoPA / `BDSG §4` signage, Island Mode, Emergency Halt, and 12-scenario playground ship today. Physical night Specific-category SORA qualification remains pending. | [#2](https://github.com/theopenfarm/openfarm.ing/issues/2) |
| [Drone seeding](/features/drone-seeding) | Variable-rate `TKG` seeding (`/api/agronomy/seeding-plan`), cover-crop biology, crop rotation (`GAEC 7`), and EU Plant Passport APIs ship today. Aerial hopper control, calibrated swaths, and establishment counts remain pending. | [#16](https://github.com/theopenfarm/openfarm.ing/issues/16) |
| [Automated livestock herding](/features/automated-herding) | Full 3-phase herding API (`/api/herding/{preflight,plan}`, `/{id}/{authorise,start,complete,reject,abort}`, `/audit`, `/welfare-report`, `/replay`), frozen welfare envelopes, `TierSchG` audits, and 27-scenario deterministic playground ship today. Real-world metric vehicle integration and physical welfare qualification remain pending. | [#17](https://github.com/theopenfarm/openfarm.ing/issues/17) |
| [Non-lethal protection](/features/non-lethal-protection) | Multi-sensor fusion, guardian-dog exclusion, anti-habituation cue/bearing rotation (`deterrence.ts`), `BNatSchG §44` protected-species locks, `Nachtruhe` acoustic shaping, `Wolfsriss` dossiers (`/api/security/predator-dossier/{id}`), and security playground ship today. Physical acoustic/spotlight payloads and local wildlife clearances remain pending. | [#2](https://github.com/theopenfarm/openfarm.ing/issues/2) |
| [Irrigation analysis](/features/irrigation-analysis) | FAO-56 water balance, CWSI assessment (`/api/agronomy/assess`), FAO-29 salinity, rainwater harvesting, TDR sensor calibration, flood hydrology, and water-abstraction permit quotas (`/api/agronomy/water-permits`) ship today. Radiometric canopy flights and field verification remain pending. | [#18](https://github.com/theopenfarm/openfarm.ing/issues/18) |
| [Frost protection](/features/frost-protection) | Orchard chill/frost countermeasure sizing (`/api/agronomy/orchard-frost`), radiation-frost inversion model (`/api/agronomy/assess`), sugar-beet clamp frost, and afternoon frost warning emails (`WarnFrostNights`) ship today. Crop-height sensor networks and aerial mixing validation remain pending. | [#19](https://github.com/theopenfarm/openfarm.ing/issues/19) |
| [Pollination support](/features/pollination-support) | Apiary Varroa/pollinator coordination (`/api/agronomy/apiary`), `BienSchV` B1-B4 lockouts, greenhouse VPD, soft-fruit tunnel microclimate, and `BienSeuchV` compliance APIs ship today. Indoor positioning, airflow actuation, and fruit-set trials remain pending. | [#20](https://github.com/theopenfarm/openfarm.ing/issues/20) |
| [Autonomous drone network](/features/autonomous-network) | 8-character drone pairing (`/dashboard/drone`, `/api/drones/*`), daily capability scheduling (`ScheduleCapabilityFlights`), 7-gate cyber-physical preflight (`/api/security/preflight`), off-grid solar dock modeling, battery-swap staging, Remote ID, RTK/U-Space checks, and Emergency Halt ship today. Physical dock hardware and SORA BVLOS launch qualification remain pending. | [#21](https://github.com/theopenfarm/openfarm.ing/issues/21) |
| [Autonomous bird deterrence](/features/bird-deterrence) | `BNatSchG §§ 39/44/45(7)` and EU Birds Directive legal gate (`/api/wildlife/bird-deterrence-check`) and catalog/scheduling records ship today. Flock detection, approved dispatch, speaker control, and damage evaluation remain pending. | [#22](https://github.com/theopenfarm/openfarm.ing/issues/22) |
| [Sustainability reporting](/features/sustainability-dashboard) | Sustainability dashboard (`/api/sustainability`), four-pillar EU Compliance Scorecard, signed Archive v2 (`/api/compliance/export`), GHG Scope 1/2/3, EUDR DDS, EU CRCF MRV, organic Bio-VO, GAP/GAEC, and biodiversity APIs ship today. Source-linked as-applied machine telemetry ingestion remains pending. | [#23](https://github.com/theopenfarm/openfarm.ing/issues/23) |
| [Field decision assistant](/features/field-assistant) | Cited deterministic morning briefing (`/api/agronomy/briefing`) and combined field-science bundle (`/api/agronomy/assess`) synthesizing spray, THI, disease, irrigation, and storage engines ship today. Automated field-outcome feedback loops remain pending. | [#24](https://github.com/theopenfarm/openfarm.ing/issues/24) |

The sections below describe intended workflows and payloads. Available software
and required completion evidence are distinguished in the table above.

## Detect

Sensing flights that find the problem while it is still small.

| Capability | Does | Normal cadence |
|---|---|---|
| [Early disease detection](/features/plant-disease-detection) | Multispectral imaging picks up stress and infection days before it is visible from the cab | Weekly through the main growth stages |
| [Automated pest monitoring](/features/pest-monitoring) | Regular flights check for pest damage and mark the affected areas | Every three to seven days in the risk window |
| [Irrigation analysis](/features/irrigation-analysis) | Thermal imaging exposes dry patches, leaks and uneven coverage | Fortnightly through the irrigation season |
| [Yield forecasting](/features/yield-forecasting) | Counts plants, fruit or ears and turns counts into a per-zone estimate | Establishment, then two or three times through fill |
| [Automated field mapping](/features/field-mapping) | One flight produces elevation, drainage, headlands and problem ground | Once per field, refreshed after drainage work |
| [Wildlife detection before mowing](/features/wildlife-rescue) | Thermal search for fawns, hares and ground nesting birds ahead of the mower | Every first cut |
| [Soil compaction detection](/features/soil-compaction) | Growth patterns over recorded machine traffic show where the soil has closed up | Once or twice per season, at peak biomass |
| [Perimeter and intruder detection](/features/intruder-detection) | Thermal perimeter triggers and docked verification flights watch yards, gates and fuel bays after dark inside the property line | On demand after hours, or dusk-to-dawn patrol |

## Act

Treatment that follows the map, so only the affected ground is touched.

| Capability | Does | Normal cadence |
|---|---|---|
| [Targeted weed control](/features/targeted-weed-control) | Finds weeds plant by plant, treats only the affected square metres | Two to four scouting flights per crop |
| [Precision fertilisation](/features/precision-fertilisation) | Works out which parts are under-supplied and builds a variable rate map | Before each split application |
| [Drone seeding](/features/drone-seeding) | Broadcasts seed onto ground too steep, wet or awkward for a machine | On demand |
| [Frost protection](/features/frost-protection) | Measures temperature across a block and maps the pockets that freeze first | Every clear night in the risk window |
| [Pollination support](/features/pollination-support) | Assists pollination indoors and where pollinator activity is short | Daily through flowering |
| [Autonomous bird deterrence](/features/bird-deterrence) | Clears birds on demand instead of a permanent noise source | Triggered by detection, not a timer |
| [Automated livestock herding](/features/automated-herding) | Walks a mob between grazing blocks on a route you approved | Whenever the rotation is due |
| [Non-lethal protection](/features/non-lethal-protection) | Deters predators, wild boar and flocks with varied acoustic, light and flight cues, strictly without harm | On demand or dusk-to-dawn patrol |

## Operate

The service, the fleet and the reporting that keep it running.

| Capability | Does | Normal cadence |
|---|---|---|
| [Flights as a service](/features/drone-service) | You book a schedule, we own the drones, the pilots and the paperwork | Set once per crop |
| [Autonomous drone network](/features/autonomous-network) | Drones launch from docks on their own schedule and dock again | Daily, weather permitting |
| [Livestock and fence checks](/features/livestock-and-fences) | Walks the fence line, counts the herd, flags animals that need a decision | Daily or twice daily in the grazing season |
| [Sustainability reporting](/features/sustainability-dashboard) | Flight, weather, soil and machine records become the figures buyers ask for | Continuous |
| [Field decision assistant](/features/field-assistant) | Reads every layer and answers in plain language: what, where, by when | After every flight |

## What flies what

Payloads, not aircraft. One airframe carries several of these; the payload is
what changes.

| Payload | Capabilities |
|---|---|
| High-resolution mapping RGB | Weed control, field mapping, yield forecasting, pest monitoring, compaction, bird deterrence |
| Zoom / reference RGB | Disease, irrigation, wildlife, pollination, livestock and fences, automated herding, intruder detection |
| Five band multispectral | Disease, fertilisation, pest monitoring, compaction, yield forecasting |
| Radiometric thermal | Irrigation, wildlife, frost, livestock, herding, non-lethal protection, perimeter and intruder detection |
| Fixed perimeter / block cameras | Bird deterrence, perimeter and intruder detection, non-lethal protection |
| Directional speaker and spotlight | Automated herding, non-lethal protection, bird deterrence (optional payload) |
| LiDAR | Field mapping on wooded or tall canopy blocks, canopy height for weed control |
| Hopper | Seeding |
| Airflow | Pollination |
| None | Sustainability reporting and the field assistant, which consume other capabilities' output |

Two capabilities declare no payload of their own. That is deliberate and worth
preserving: they reason over the record rather than adding a flight.

## Which one to start with

The first two shared-library slices are implemented. Start with their explicit
CLI declarations, then qualify the remaining app and hardware integrations:

1. [Planning preview #37](https://github.com/stacksjs/drone/issues/37), with explicit metric configuration and declared farm/field scope. A plan is not a flight or a measurement.
2. [Synthetic collection preview #38](https://github.com/stacksjs/drone/issues/38), retaining source hashes and simulation flags. Authenticated app integration remains separate.
3. [Authenticated app integration](https://github.com/theopenfarm/openfarm.ing/issues/3), with farm/field authorization and a pinned CLI. A scheduled app record does not dispatch an aircraft.
4. Actual collection and reconstruction, each with its own input integrity, calibration, accuracy and physical-operation gates.
5. The capability-specific normal, failure and evidence paths in the [roadmap](https://github.com/theopenfarm/openfarm.ing/issues/2), including ground confirmation where a measurement informs a treatment or an animal-welfare decision.

Do not scale a demonstration into field evidence or mark an operational record
completed because its planning or simulation step succeeded.
