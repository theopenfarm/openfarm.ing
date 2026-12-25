---
description: "Thermal sensors and varied acoustic, light and flight cues deter predators, wild boar and flocks without lethal force or physical contact."
---

# Non-lethal protection

**Implementation status:** This page describes the intended workflow and build requirements, not a qualified field service. See [current software and remaining gates](/features/#implementation-status) and the [capability roadmap](https://github.com/theopenfarm/openfarm.ing/issues/2) for normal operation, failure handling and required evidence.

> Protect stock and crops without harm

Thermal sensors and varied acoustic, light and flight cues deter predators, wild
boar and flocks without lethal force or physical contact.

| | |
|---|---|
| Category | Act |
| Slug | `non-lethal-protection` |
| Cadence | On demand from perimeter detection, or scheduled dusk-to-dawn patrol during high-risk windows |
| Payload | Radiometric thermal camera, directional acoustic speaker, high-output deterrent spotlight, RTK |
| Needs a visit first | Yes. A perimeter survey and local wildlife and aviation clearance come first |

## The problem

Outlying pastures and ripening blocks face night-time predator approaches, wild
boar rooting and persistent wildlife pressure. Static scarecrows, floodlights
and gas cannons stop working within days once animals habituate, while lethal
control is illegal for protected species and unwanted on working farms.

## How it works

| Step | What happens |
|---|---|
| Detect | Thermal perimeter cameras or scheduled night patrols spot warm intrusions at the fence line or crop edge |
| Verify | On-board classification and optional operator confirmation separate predators or raiding wildlife from livestock and passers-by |
| Deter | The aircraft approaches along a varied path and uses directional sound and spotlight cues inside a strict standoff boundary, with zero physical contact. Wildlife deterrence never operates against people |
| Log | Every alert, flight path, acoustic cue and outcome is recorded for EASA Specific-category night BVLOS, BNatSchG section 44 species-protection limits, and insurance audits |

## Non-negotiable boundaries

This capability is **strictly non-lethal**. The aircraft carries no weapons, no
projectiles, no chemical deterrents and no contact hardware.

| Rule | What it enforces |
|---|---|
| Zero contact | A hard minimum standoff distance is enforced in flight software; the aircraft never dives at or touches an animal |
| Sensory cues only | Deterrence uses directional audio, modulated light and varied aerial presence |
| Anti-habituation | Approach bearing, altitude band and cue pattern vary across events so animals do not tune it out |
| Protected-species compliance | Species and breeding-season rules are configured per site before any automated or assisted launch |
| Full audit trail | Every launch records trigger evidence, GPS track, standoff maintained, cue used and departure confirmation |

## What you get

- Intrusion pressure map by block and hour
- Timestamped deterrence log
- Thermal confirmation clips
- Compliance and audit trail

## What the dashboard measures

- Verified intrusions per week
- Response time from detection to deterrence
- Minimum standoff maintained
- Repeat visits per block over time

## Where it matters most

[Dairy and grazing](/use-cases/livestock#dairy-and-grazing-livestock),
[grassland](/use-cases/livestock#grassland-and-silage),
[maize](/use-cases/arable#maize),
[potatoes](/use-cases/arable#potatoes),
[vineyards](/use-cases/permanent#vineyards),
[orchards](/use-cases/permanent#orchards),
[soft fruit and berries](/use-cases/permanent#soft-fruit-and-berries),
[cooperatives](/use-cases/operators#cooperatives-and-large-estates),
[reforestation](/use-cases/operators#reforestation-and-land-restoration).

## Build it

Non-lethal protection shares almost its entire hardware stack with
[livestock and fence checks](/features/livestock-and-fences) and
[automated livestock herding](/features/automated-herding): the same night-ready
thermal airframe, the same directional speaker, plus a controllable spotlight
and perimeter trigger cameras.

### Hardware

| Item | Why | EU source | US source | Indicative |
|---|---|---|---|---|
| Night-capable airframe | Thermal payload plus green night strobe required by EU Open/Specific rules | [Airframe design requirements](/build/airframes) | Obtain a matched-build quote | Varies by endurance |
| Radiometric thermal camera | Detects warm bodies in total darkness and separates stock from perimeter approaches | [InfiRay](https://www.infiray.com) module | [FLIR Boson](https://www.flir.com/products/boson/) | €900 to €4,000 |
| Directional acoustic speaker | Projects varied deterrent audio toward the perimeter without waking the whole valley | Horn driver plus amplifier, built in house | | €150 to €600 |
| High-output spotlight | Visual deterrent and visual confirmation alongside thermal | Gimbal-mounted LED spot | | €120 to €450 |
| Perimeter thermal or IR cameras | Trigger flights only when an intrusion is actually present | [Reolink](https://reolink.com), [Axis](https://www.axis.com) | [B&H](https://www.bhphotovideo.com) | €150 to €600 each |
| Dock with weather station | Required for unattended dusk-to-dawn response | See [docks](/build/docks) | | €2,000 to €6,000 DIY; €15,000 to €40,000 turnkey |

### In-house software (implemented in OpenFarming)

| Component | Role |
|---|---|
| Multi-sensor perimeter & fence fusion (`app/Support/security/fusion.ts`) | Combines fence-energiser voltage drops, thermal detections, acoustic nodes, and guardian-dog collar telemetry to suppress noise and avoid false alarms on farm animals |
| Livestock Guardian Dog (HSH) awareness | Recognizes registered farm guardian dogs (`guardian_collar`), treats their alerts as predator corroboration, and never triggers deterrent cues against working dogs |
| Closed-loop anti-habituation planner (`app/Support/security/deterrence.ts`) | Rotates approach bearing and sensory cues (modulated spotlight, directional acoustic burst, varied presence) based on logged departure outcomes while enforcing hard standoff floors |
| Lambing & Nachtruhe acoustic shaping | Mutes loud acoustics in `lambing_calving` mode, steers directional cones away from neighbour quiet-zone sectors, and applies wind-aware dB reductions between 22:00 and 06:00 |
| Protected-species & seasonal guardrails | Blocks active deterrence on strictly protected species (such as wolves under `BNatSchG`) unless an explicit written regional permit is recorded, and applies spring breeding-season caps |
| Security Console & Playground | Inspect and simulate wolf, wild boar, hay-barn fire, fog rover fallback, and delivery-pass scenarios at [openfarm.ing/playground/security](https://openfarm.ing/playground/security) and manage live holding rules at [openfarm.ing/dashboard/security](https://openfarm.ing/dashboard/security) |

### Legal constraints

- **Nature and species protection law applies first.** Protected predators
  (including wolves in Germany and the EU) are governed by strict federal and
  state protection laws. Non-lethal scaring may require explicit local
  permission or follow regional herd-protection guidelines. Confirm in writing
  before deploying.
- **Night operations** require a green flashing anti-collision light under EU
  rules, and unattended dock launch requires **Specific category**
  authorisation. See [Regulation](/build/regulation).
- **Privacy and neighbours.** Clip perimeter camera fields of view to the farm
  boundary, keep acoustic cues directional and time-bounded, and log every
  activation.

### Cost efficiency

- **Reuse the livestock patrol airframe.** If a holding already runs
  [livestock and fence checks](/features/livestock-and-fences) or
  [automated herding](/features/automated-herding), adding non-lethal protection
  is primarily a spotlight payload, perimeter triggers and software rules.
- **Perimeter sensing pays for itself first.** Even before an aircraft launches,
  thermal perimeter alerts with timestamps tell a grazier which fence corner and
  which hour carry the risk.

## Related guides

- [Farm and property security](/guide/farm-security)
- [Regulatory compliance matrix](/guide/regulatory-compliance)
- [HTTP API (`/api/security/*` & predator dossier)](/guide/api#farm-and-property-security)
- [Ground robotics (`OFR-1` + `TH-UTIL`)](/robotics/toolheads)
