---
description: "A drone walks a mob from one grazing block to another on a route you approved, inside limits you set, and stops if it cannot do it calmly."
---

# Automated livestock herding

**Implementation status:** This page describes the intended workflow and build requirements, not a qualified field service. See [current software and remaining gates](/features/#implementation-status) and the [capability roadmap](https://github.com/theopenfarm/openfarm.ing/issues/17) for normal operation, failure handling and required evidence.

> Move the mob without the quad and the gate

A drone walks a mob between grazing blocks on your approved route, inside your
limits, and stops if pressure climbs.

| | |
|---|---|
| Category | Act |
| Slug | `automated-herding` |
| Cadence | Whenever the rotation is due, proposed overnight and authorised in the morning |
| Payload | Zoom RGB, radiometric thermal, directional speaker, RTK |
| Needs a visit first | Yes. A route survey and a licence check come first |

Watch it work on [the playground](https://openfarm.ing/playground/herding), where the same
controller that would fly the aircraft is run against a modelled paddock.

## The problem

Every rotational grazier's day has a move in it: fresh cover, a gate, a mob
that would rather stay. It is twenty minutes and two people on a good day, and
on a bad one it is an animal on a road at six in the morning after a fence has
gone down. The blocks furthest from the yard get moved late for the same reason
they get checked least.

## How it works

| Step | What happens |
|---|---|
| Plan | A route is drawn from the block the mob is on, through the gate, onto the block it is going to, with the ground it must be kept off marked |
| Authorise | You look at the route and say yes. That freezes the limits the move is flown under and opens a window it has to happen in |
| Drive | The aircraft works behind the mob at a set distance, climbing to take pressure off rather than pressing harder when they quicken |
| Answer for it | The record says how close it came, how fast they moved, how high it had to work and who was left behind |

## What you get

- An approved route per move
- Head count on arrival
- A straggler list, so somebody walks out to whoever stayed
- A welfare record per move
- A grazing rotation log

## What the dashboard measures

- Closest the aircraft came, against its standoff
- Fastest the mob moved, against its limit
- Minutes under pressure
- Animals left behind per move
- Moves stopped, and why

## Where it matters most

[Dairy and grazing](/use-cases/livestock#dairy-and-grazing-livestock),
[grassland](/use-cases/livestock#grassland-and-silage),
[cooperatives](/use-cases/operators#cooperatives-and-large-estates).

## Worked example (modelled holding)

On `Weidehof Sonnenau` (`app/Support/content/demo-livestock.ts`), three mobs
rotate across four surveyed paddocks (`Hausweide`, `Bachwiese`, `Hangkoppel`,
`Kuppe`):

- **Calm completion:** On 27 October 2026, `Schafherde` (118 ewes, `shy`
  profile, 31 m flight zone) moved from `Bachwiese` to `Kuppe` in 9 minutes
  with 0 ease-offs, peak distress `0.02`, and `78%` battery remaining.
- **Controlled safety stop:** On 24 November 2026, `Mutterkühe` (28 suckler
  cows with calves at foot) started from `Hangkoppel` to `Hausweide`, triggered
  4 ease-offs and `0.11` peak distress at minute 6, and **stopped cleanly**
  rather than forcing the cows through the gate.

### Live app and API surface

The complete herding lifecycle runs in the app today: `GET /api/herding`,
`POST /api/herding/preflight`, `POST /api/herding/plan`,
`POST /api/herding/{id}/{authorise,start,complete,reject,abort}`,
`GET /api/herding/{id}/{audit,welfare-report}`,
`GET /api/herding/moves/{id}/replay`, `GET /api/herding/{export,register-export}`,
and `POST /api/herding/{grazing-plan,thermal-welfare,tierschg-audit}`. See
[HTTP API](/guide/api#dashboard-amp-herding) and
[Regulatory compliance matrix](/guide/regulatory-compliance#3-strict-german-tierschg-amp-eu-animal-welfare-compliance).

## Build it

This is the only capability in the catalog that actively drives farmed livestock, and that
one fact decides the whole build. Everything else here scans ground or treats
it. Get a weed map wrong and you spray four hectares you did not need to. Get
this wrong and you have run somebody's in-calf heifers through a fence.

### Welfare law is the specification, not the caveat

In Germany §3 of the Tierschutzgesetz forbids driving an animal beyond its
capacity or causing it avoidable distress. Equivalent duties exist across the
EU and in the UK. "The software was careful" is not an answer to that, so the
limits have to be named, agreed to, recorded and answerable:

| Limit | What it is | Why it is that |
|---|---|---|
| Standoff | Slant range from the aircraft to the nearest animal | Slant, not ground distance, because that is what the animal experiences. 25 m works for cattle used to machinery; ewes with lambs need 40 |
| Mob speed | The pace above which they are no longer walking | A walk is about 1.2 m/s and a trot about 2.5. Driving stock at a trot costs condition, injures them on hard ground and separates lambs from ewes |
| Drive duration | How long a mob may be under pressure at all | Twenty minutes is a long way. Past it the move stops, finished or not |
| Altitude | A floor and a ceiling | The floor is where the mob starts reacting to the airframe rather than to the pressure. The ceiling is the Open category's 120 m, not the aircraft's |
| Distress | How much of the mob may be agitated | Read off individual animals, not the mob average. See below |

The envelope is copied onto the move record when a person authorises it, rather
than read from configuration when the aircraft launches. A settings change next
month must not be able to rewrite what somebody agreed to, and an audit a year
from now has to read the same figures they saw.

### Three phases, because a cron entry must not be able to fly this

A herding move is planned automatically, authorised by a person, and only then
flown, inside a window. The nightly job can propose and nothing else. There is
no code path from the scheduler to an aircraft over livestock.

An authorisation lapses if nothing acts on it. Somebody agreeing to a drone
working their stock at seven in the morning has not agreed to it happening at
dusk. A proposal lapses too, 20 hours after it was made, so one nobody
answered never holds back the next morning's. A way out of a threatened block
does not wait for that: it takes the place of a routine proposal still waiting
for an answer.

A drive waits for daylight. When one is authorised, and again when it starts,
the server works out from the block's position whether the sun is up. Leaving a
fire or a broken fence after dark is allowed, with a warning.

A drive never enters a block with an unresolved predator, fire, theft, fence
or gate incident. Leaving one is allowed, for a hazard or a broken fence only.
An incident nobody has placed on a block holds back ordinary moves; an
emergency move goes ahead with a warning to check the route.

### The controller is stockmanship, not path planning

Two ideas do nearly all the work, and both are older than drones.

The **flight zone** is the radius inside which an animal moves away from you and
outside which it ignores you. Pressure is applied by entering it and released by
leaving. The **point of balance** is why the pressure has to come from the side
you want them to leave: stock move away from pressure applied behind the
shoulder, so the aircraft belongs behind the mob relative to where it is going,
never above it and never in front.

Three consequences a naive implementation gets wrong:

- **Pushing harder does not make a mob move better.** Past a point it makes them
  run, and a running mob splits. The correct response to a mob that has speeded
  up is to back off, which reads backwards until you have watched it happen.
- **Height is the better pressure release.** Backing away horizontally gives up
  the point of balance and the mob stops walking. Climbing sheds pressure while
  holding station, and takes the rotor noise up with it. So the controller
  climbs first and gives ground only when climbing has not been enough. This is
  the one thing a drone can do that a drover cannot, and it is worth building
  the whole standoff rule in slant range to get it.
- **The mob is led by its slowest member.** Anchoring on the middle of the mob
  walks the front half away and leaves the back half standing, which is how you
  arrive two short.

### Read animals, not averages

A hundred head walking at a perfectly legal pace with one animal bolting inside
them averages out to a compliant move. The one animal is the one that goes
through a fence, and if it is a ewe it takes her lambs with it. By the time the
average crosses a threshold the mob is already running.

So every animal is scored on how it is moving, from three signals that are only
meaningful together:

| Signal | What it catches | Why not on its own |
|---|---|---|
| Speed relative to the mob | One animal at twice everybody else's pace | A mob trotting downhill together is not distress |
| Turn rate | An animal changing its mind: turning, checking, turning back | An animal standing still and looking around is fine |
| Moving away from the mob | The beginning of a split. Stock under threat bunch | An animal walking sideways is still with the mob |

Measure against the **median** of the mob, not the mean. The mean is dragged up
by exactly the animals you are looking for, so a mob with several of them
quietly raises its own bar and stops detecting any of them.

### Hardware

| Item | Why | EU source | US source | Indicative |
|---|---|---|---|---|
| Development airframe | A move plus transit and reserve must fit measured payload endurance | [Airframe design requirements](/build/airframes#class-b-parts-list) | Obtain a matched-build quote | No 35-minute configuration qualified here |
| Zoom RGB camera | Counting a mob at 60 m and reading a tag at 15 are different jobs | [Sony FCB block camera](https://pro.sony) modules | [B&H](https://www.bhphotovideo.com) | €600 to €2,500 |
| Thermal | Finds the animal in the hedge that the count says is missing | [InfiRay](https://www.infiray.com) module | [FLIR Boson](https://www.flir.com/products/boson/) | €900 to €4,000 |
| Directional speaker | A mob responds to sound at a distance where it would ignore an airframe, which is what buys the standoff | Horn driver plus amplifier, built in house | | €150 to €600 |
| LTE link | The abort has to reach the aircraft, and the record has to leave the field | [Teltonika RUTX11](https://teltonika-networks.com/products/routers/rutx11) | [SparkFun](https://www.sparkfun.com) | €150 to €250 |
| Integrated alternative | Zoom, thermal, RTK, speaker, dock support | [DJI Matrice 4T](https://enterprise.dji.com) via [Solectric](https://www.solectric.de) | [Advexure](https://advexure.com) | €9,000 to €15,000 |

The speaker earns its place more than anything else on that list. It is the
cheapest item and it is what lets the aircraft work at 25 m instead of 10.

### In-house software

| Stage | What we run | Licence | Replaces |
|---|---|---|---|
| Tracking | Detection and track association across frames, per animal | Apache-2.0 models | commercial livestock tracking |
| Distress | Speed against the mob median, turn rate, outward motion | own code | |
| Control | Standoff and altitude off the point of balance, weighted to the rearmost animal | this repo | |
| Envelope | Every limit checked each tick, with a grace period per limit | this repo | |
| Simulator | A modelled paddock the controller is regression tested in | this repo | |

The simulator is not a nice-to-have. A controller that cannot be replayed has
no business near livestock, so nothing in the control path may use a clock or a
random number: same seeds, same run, every time. It is published at
[the playground](https://openfarm.ing/playground/herding) precisely so the claim can be checked
rather than taken on trust, and one of the scenarios there is built for the
controller to fail.

### Cost efficiency

- **Visual line of sight first, dock second, beyond line of sight third.** The
  same order as [the livestock patrol](/features/livestock-and-fences), for the
  same reason: each step multiplies the regulatory cost.
- **Herding rides on the patrol's aircraft.** Same airframe, same zoom and
  thermal, one extra payload. If you have built for
  [livestock and fences](/features/livestock-and-fences), this is a speaker and
  software.
- **The gates are a one-off survey.** Route planning is cheap once somebody has
  walked the holding and recorded where the fences open and what the stock must
  be kept off. Gates are recorded on the fields page, by position, and until one
  joins two blocks no drive between them is planned.
- **Sell the record, not the labour saved.** The twenty minutes is real, but
  what a farmer is buying is a move that is answerable: what it did, against
  what it was allowed to do, on every mob, every time.
