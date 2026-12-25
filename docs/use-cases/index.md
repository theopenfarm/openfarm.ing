---
description: "Sixteen operations in five segments: what goes wrong on each crop, what the flight calendar looks like across a season, and which capabilities carry it."
---

# Use cases

A use case is deliberately not a feature list. It answers three questions a
grower asks before anything else: what goes wrong on this crop, what the flight
calendar looks like across a season, and which capabilities carry the weight.

Sixteen operations in five segments.

![The use case index on openfarm.ing: "The same platform, set up 16 different ways", with the arable segment and its crops](/screenshots/use-cases.webp)

| Segment | Covers | Operations |
|---|---|---|
| [Arable](/use-cases/arable) | Combinable crops and root crops, flown in stages across a long season | Winter wheat and barley, maize, oilseed rape, sugar beet, potatoes, organic farms |
| [Permanent crops](/use-cases/permanent) | Vines, trees and canes, where the same plants carry every decision forward | Vineyards, orchards, soft fruit and berries, hops |
| [Protected crops](/use-cases/protected) | Glass and plastic, where nothing is left to the weather | Glasshouses and protected crops |
| [Grassland and livestock](/use-cases/livestock) | Silage, grazing and the wildlife obligation that comes with a mower | Grassland and silage, dairy and grazing livestock |
| [Operators](/use-cases/operators) | Contractors, cooperatives and restoration projects running many holdings at once | Agricultural contractors, cooperatives and large estates, reforestation and land restoration |

## Which capabilities each operation leans on

Ordered as the content declares them: most load bearing first.

| Operation | Leans on |
|---|---|
| Winter wheat and barley | Disease, fertilisation, weed control, yield, compaction, field mapping, intruder detection, seeding, reporting, service, network, assistant |
| Maize | Weed control, yield, pest, bird deterrence, fertilisation, network, non-lethal protection, service, assistant |
| Oilseed rape | Pest, fertilisation, disease, yield, assistant |
| Sugar beet | Weed control, compaction, field mapping, fertilisation, disease, reporting |
| Potatoes | Disease, irrigation, yield, fertilisation, compaction, assistant, pest, non-lethal protection, intruder detection, reporting |
| Organic farms | Weed control, seeding, fertilisation, reporting, yield |
| Vineyards | Disease, frost, irrigation, field mapping, weed control, assistant, intruder detection, bird deterrence, non-lethal protection, service, reporting |
| Orchards | Frost, yield, disease, irrigation, bird deterrence, pollination, intruder detection, non-lethal protection, service, reporting |
| Soft fruit and berries | Yield, irrigation, bird deterrence, frost, pollination, pest, non-lethal protection, intruder detection |
| Hops | Disease, pest, fertilisation, yield, assistant, intruder detection |
| Glasshouses | Pollination, irrigation, disease, yield, assistant, intruder detection |
| Grassland and silage | Wildlife, field mapping, seeding, yield, livestock, herding, non-lethal protection |
| Dairy and grazing | Livestock, herding, non-lethal protection, intruder detection, wildlife, field mapping, network, seeding, reporting |
| Contractors | Service, wildlife, weed control, fertilisation, network, reporting, intruder detection, seeding |
| Cooperatives | Network, service, reporting, assistant, fertilisation, weed control, yield, intruder detection, pest, field mapping, wildlife, livestock, herding, non-lethal protection, compaction |
| Reforestation | Seeding, field mapping, yield, reporting, non-lethal protection |

Each operation's page carries its full season calendar, the challenge in the
grower's own terms, and the outcomes stated as measurements.

## The scale each one is set up for

| Operation | Typical |
|---|---|
| Winter wheat and barley | Blocks of 10 to 120 ha, flown as one route |
| Maize | Blocks of 5 to 80 ha, deterrence stations on the blocks under pressure |
| Oilseed rape | Blocks of 10 to 100 ha |
| Sugar beet | Blocks of 10 to 80 ha |
| Potatoes | Blocks of 5 to 60 ha, usually irrigated |
| Organic farms | Blocks of 5 to 100 ha |
| Vineyards | Parcels of 0.5 to 20 ha, including slopes machinery cannot work |
| Orchards | Blocks of 1 to 40 ha |
| Soft fruit and berries | Blocks of 0.5 to 15 ha, open field and tunnels |
| Hops | Yards of 2 to 50 ha |
| Glasshouses | Houses of 0.2 to 10 ha under glass or plastic |
| Grassland and silage | Fields of 2 to 40 ha, flown at dawn |
| Dairy and grazing | Platforms of 20 to 300 ha, docks placed by battery range |
| Contractors | Portfolios of 500 to 5,000 ha across many holdings |
| Cooperatives | 2,000 to 40,000 ha across scattered member blocks |
| Reforestation | Sites of 1 to 500 ha, including terrain with no vehicle access |

## Pairing aerial scouting with ground robotics

Where aerial drones hit weather, canopy, endurance or `Pflanzenschutzgesetz §18`
spraying limits, the modular [`OFR-1` ground rover](/robotics/) pairs directly
with the same field maps across all five segments: `OFR-1N` (780 mm narrow) for
glasshouses, vineyards and orchards, and `OFR-1W` (1,250 to 1,500 mm straddle)
for arable mechanical weeding, soil probing, pasture fence checks and mobile
drone charging. See [Modular toolheads](/robotics/toolheads) for the full
segment mapping.
