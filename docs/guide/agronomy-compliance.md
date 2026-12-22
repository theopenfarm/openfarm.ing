---
description: "Open Farming pairs autonomous scouting and targeted treatment with deterministic compliance engines modeled on German and European agricultural law."
---

# Precision Agronomy & EU Farm Compliance

Open Farming pairs autonomous scouting and targeted treatment with deterministic compliance engines modeled on German and European agricultural law. Every engine runs server-side with zero external dependencies. Eighteen of the calculators can be tried at [/playground/agronomy](/playground/agronomy): the visitor's conditions go in as set, every other figure is an example shown on the card, and sunset is worked out from the date for the middle of Germany (51° N, 10° E).

## Delta-T spray microclimate (`POST /api/agronomy/weather-window`)

Wet-bulb depression (`Delta-T = T_dry - T_wet`, computed via Stull's empirical wet-bulb formula) determines whether fine spray droplets reach the target leaf or evaporate/drift off-target:

| Delta-T band | Verdict | Operational guidance |
|---|---|---|
| `< 2.0 C` | `inversion_drift_risk` (blocked) | High humidity or thermal inversion layer suspends droplets; delay application |
| `2.0 - 8.0 C` | `optimal` (permitted) | Ideal droplet survival and minimal off-target drift |
| `8.0 - 10.0 C` | `marginal_evaporation` (permitted with caution) | Use coarse anti-drift nozzles and lower boom/flight height |
| `> 10.0 C` | `prohibited_evaporation` (blocked) | Rapid evaporation causes poor coverage and vapor drift |

Send `airTempC` and `relativeHumidityPercent` measured on site, or the field's `latitude` and `longitude`. With a `beeClass` the answer adds the pollinator check below, and then also requires `cropFloweringOrHoneydew`, `floweringWeedsInField`, `localHour24`, `tankMixContainsPyrethroid`, `tankMixContainsAzoleFungicide` and `tankMixContainsOtherInsecticide`.

### One set of spray limits

The Delta-T window, the weather window used by the copilot and live field weather, and the inversion check (`POST /api/agronomy/thermal-inversion`) hold a pass to the same limits, kept in `app/Support/agronomy/spray-limits.ts`. They are the app's own working limits, not a statute; the product label and local rules can be stricter.

| Reading | Spraying is blocked |
|---|---|
| Delta-T | below `2 C` or above `10 C` (caution above `8 C`) |
| Air temperature | above `25 C` |
| Relative humidity | below `35 %` or above `90 %` |
| Wind | above `5 m/s` |
| Gusts | above `7 m/s` |

The three checks once had different limits, so `12 C` at `88 %` humidity passed the inversion check and failed the other two. Where they differed, the stricter limit now applies to all of them: the weather window gained the upper Delta-T limit, and the Delta-T and inversion checks gained the temperature and humidity limits. Each check judges only the readings it is given, so the Delta-T window says nothing about wind. Readings are compared as measured and rounded only for display: a Delta-T of `1.96 C` is blocked. The weather window also stays closed when nobody says whether there is an inversion.

Live field-centroid weather is fetched from Open-Meteo, which picks the best model for the position (DWD ICON in Germany, with visibility from another model because ICON has none), behind a sliding-window circuit breaker with a 15-minute cache. When it cannot be reached, the page shows sample figures marked as not live, every flight and spray window stays closed, and frost risk reads `not_assessed`.

## Pollinator protection (`Bienenschutzverordnung` `B1` / `B2` / `B4`)

- **`B1` (bee-hazardous):** Hard-blocked whenever flowering crops, honeydew stands, or flowering weeds are present in the parcel.
- **`B2` (evening restriction):** Blocked during daytime foraging hours on flowering stands; permitted strictly after daily bee flight ends (post-sunset until 23:00 local time). Send `sunsetHourLocal24`, or `isAfterEveningBeeFlight: true` once somebody has seen bee flight end; without either the pass stays blocked, because the sun is still up at 21:00 in June.
- **`B4` (non-hazardous to bees):** Permitted in any compliant weather window at registered rates.

## Statutory 3-year Spray Journal (`PflSchG §11 Spritzbuch`)

`GET /api/compliance/spray-journal` (JSON or `?format=csv`) exports legally required plant-protection logs (`Datum`, `Schlag`, `Kultur`, `Mittel`, `BVL-Zulassungsnr`, `Aufwandmenge`, `Anwender-Sachkundenachweis`, `Wind`, `Delta-T`, `Gewässerabstand`, `B-Einstufung`, and 3-year `retainUntil` dates) sealed with a SHA-256 digest (`X-Journal-Sha256`) and DDE formula-injection protection.

Since 1 January 2026 a record also names the crop by its EPPO code, the approval number, the type of use and the place, as the area aid application names it (`FLIK`) or by coordinates, plus the growth stage where the approval limits it (Annex to Implementing Regulation (EU) 2023/564). From 1 January 2027 German records have to be electronic and machine-readable.

A spray made without a drone map, such as a tractor pass, starts as a waiting period on the sustainability page. The same page then lists it until its details are added, and the export marks it `details not confirmed` rather than leaving it out.

## Multi-sortie tank-mix & battery mission splitter (`POST /api/agronomy/mission-split`)

Splits large prescriptions (`> 10 ha`) into realistic multi-sortie plans that strictly honor payload tank capacity (L), aircraft battery endurance, and a mandatory `>= 25%` return-to-dock battery reserve. Requires `treatedHectares`, `applicationRateLPerHa`, `tankCapacityL`, `batteryEnduranceMinutes`, `coverageRateHaPerMin` and `returnMinutes`; none of them is assumed. The ground time between sorties is 5 minutes unless `refillTurnaroundMinutes` says otherwise, and the plan shows it.

## Off-grid solar & LiFePO4 dock autonomy (`POST /api/fleet/dock-energy`)

Models 48-hour battery state-of-charge combining solar array Wp, expected sun hours, winter battery-heater load (`< 5 C`), always-on LTE/camera draw, and planned drone recharges. When projected reserve falls below 40% SoC or 30 hours of autonomy, Open Farming automatically flags `throttleNonCriticalFlights: true` to guarantee uninterrupted night-watch security power. Requires `batteryCapacityWh`, `currentSocPercent`, `solarArrayWattsPeak`, `expectedSunHoursNext48h`, `baseLoadWatts`, `ambientTempC`, `plannedDroneCharges48h` and `energyPerDroneChargeWh`.

## Livestock compliance: `Wolfsriss` dossier & `HI-Tier` / `VVVO` pasture register

- **`GET /api/security/predator-dossier/{incidentId}`:** Compiles a signed SHA-256 state compensation dossier (`DE-Wolfsriss-Dossier-v1`) linking the tamper-evident `SecurityIncident` chain, the electric fence voltage recorded within the hour before the incident (against the `4.0 kV` wolf-deterrent baseline, or `null` when no energiser reported), the Legal Hold case reference, and the livestock counts the farmer sends (`species`, `head_before`, `head_affected`). Only an incident with a predator can be compiled.
- **`GET /api/herding/register-export`:** Exports completed rotational grazing moves and herd inventories as CSV/JSON ready for German/EU `HI-Tier` / `VVVO` pasture registers (`Bestandsregister`) and organic grazing logs (`Bio-Weidejournal`).

## HRAC herbicide resistance guard (`POST /api/agronomy/resistance-check`)

Tracks historical HRAC Mode-of-Action groups (`1`, `2`, `3`, `5`, `12`, `15`, `23`) per parcel across seasons and flags consecutive single-MoA applications on high-resistance weeds (`Alopecurus myosuroides` / blackgrass, ryegrass, `Apera`), proposing safe rotation groups. Requires `proposedHracGroup` (the HRAC number, not the old letter), `targetWeed`, `history` and the `seasonYear` the pass is for: the streak counts back from the season before it, so a run that ended years ago or a season without the group breaks it, and a second pass of the same group in one season is flagged as `alreadyUsedThisSeason`. `history` must be sent; when it is empty the risk is `not_assessed`.

## Farm-gate nutrient balance (`POST /api/agronomy/nutrient-balance`)

Computes the year's nitrogen (kg N/ha) and phosphate (kg P2O5/ha) balance (`Stoffstrombilanz`) from mineral fertiliser, organic manure, legume fixation and harvest off-take, and checks organic manure against the `170 kg N/ha` ceiling of the EU Nitrates Directive. Requires `seasonYear`, `arableHectares` and all seven nutrient flows, `0` where there was none. `threeYearNitrogenBalanceKgHa` is `null` unless `priorTwoYearsNitrogenBalanceKgHa` holds both earlier years. The ledger certifies no compliance with the `StoffBilV`: that regulation, with its ceiling of 175 kg N/ha over three years, was repealed on 8 July 2025 (BGBl. 2025 I Nr. 155).

## BBCH 00-99 growth-stage & GDD forecaster (`POST /api/agronomy/bbch-forecast`)

Models crop phenology from accumulated Growing Degree Days for winter wheat, oilseed rape, maize, and orchards, automatically triggering `floweringBeeLockActive: true` during BBCH 61-69 so `BienSchV` pollinator gates engage before any treatment flight. Requires `crop` and `accumulatedGdd`; an unknown crop or an unreadable sum returns 422.

## Waterway & neighbor drift buffers (`POST /api/agronomy/buffer-check`)

Computes the shortest distance from the parcel's edge to each mapped waterway (`10 m`), organic neighbor (`10 m`), residential zone (`20 m`) and nature reserve (`20 m`), returning required zero-rate buffer strips and anti-drift nozzle classes (`50%`, `75%`, `90%`). Give each feature its shape as a GeoJSON `geometry`: a `LineString` for a stream or ditch, a `Polygon` for a pond, reserve or neighbouring parcel, or a `Point`. The whole shape is measured, and a feature that crosses or overlaps the parcel is at `0 m`. A feature given only as `coordinates` is measured as that one point, which for a waterway is rarely its nearest stretch, so the answer is then `compliant: null` unless that point is already too close. An empty `sensitiveFeatures` list is not assessed either: it does not show that nothing is there.

## Disease & pest infection models (`POST /api/agronomy/disease-risk`)

Deterministic risk scoring (`low`, `moderate`, `high_scout_now`) for Winter Wheat `Septoria tritici`, flowering `Fusarium graminearum` (BBCH 61-69), Potato `Phytophthora infestans` Late Blight, and Oilseed Rape Pollen Beetle (`Rapsglanzkäfer`, BBCH 50-59). Needs `crop`, `bbchStage`, `avgTempC`, `relativeHumidityPercent`, `rainfall48hMm` and `leafWetnessHours48h`.

## FAO-56 water balance (`POST /api/agronomy/water-balance`)

Computes Hargreaves reference evapotranspiration (`ET0`), crop coefficient (`Kc`), 7-day net deficit, projected plant-available soil water (`nFK` %), and days until moisture stress. Requires `crop`, `bbchStage`, `tMinC`, `tMaxC`, `effectiveRainfallMm7d`, `soilAvailableWaterCapacityMm` and `currentSoilWaterPercentNfk`. Without `extraterrestrialRadiationMmDay` it works with the midsummer maximum (`radiationSource`), which overstates demand at other times of the year rather than understating it.

## Farm finance: Gross margin (`Deckungsbeitrag`) & GAP `Öko-Regelungen`

- **`POST /api/agronomy/gross-margin`:** Side-by-side EUR/ha profitability comparison of Conventional Blanket vs. Open Farming Spot-Targeted management, including chemical savings, fuel-pass savings, and own-dock break-even hectares. Every price and cost is required, and so are the share still treated (`targetedAreaShare`), the service cost and the expected yield change: they decide the gain, so none is assumed.
- **`POST /api/agronomy/gap-subsidy`:** Estimate of German `Öko-Regelungen` payments (`ÖR 1a`, `ÖR 2`, `ÖR 3`, `ÖR 4`, `ÖR 6`) for one `applicationYear`. The amounts are the final ones announced in the Bundesanzeiger for 2023 to 2026; a year without announced amounts is refused. `ÖR 1a` pays fallow arable land from 0.1 ha up to 8 % of the arable land, with no minimum share (`GAPDZV` annex 5). Whether a holding meets the conditions of a measure is not checked; `conditionsNotChecked` says so.

## PHI/REI Spray Lockouts, Soil Lab, Spectral Indices & Lot Traceability

- **Pre-Harvest (`Wartezeit` / PHI) & Re-Entry (`Wiederbetretungsfrist` / REI) Lockouts (`GET/POST /api/agronomy/phi-rei`):** Persists statutory EU Reg. (EC) 1107/2009 / `PflSchG` spray intervals per parcel in SQLite. Recording one needs `fieldId`, `productName` and the label's `reiHours`, `grazingBanDays` and `phiDays`. A check needs `field_id` and `activity` (`human_scout`, `livestock_graze` or `harvest`), because each clears at a different time. Herding preflight (`POST /api/herding/preflight`) automatically blocks grazing/herding onto REI- or grazing-locked parcels, and harvest lots refuse `cleared_for_sale` status while PHI is active.
- **Livestock Thermal Welfare (`POST /api/herding/thermal-welfare`):** Computes NRC/NOAA cattle & small-ruminant Temperature-Humidity Index (`THI`) and lamb wind chill, blocking non-emergency herding above the same `THI` limit as the drive gate (76 for a `calm` mob, 74 for a `standard` one, 72 for a `shy` one, for dairy cows, and when `temperament` is left out) and sizing extra drinking-water demand. Needs `species`, `ambientTempC`, `relativeHumidityPct`, `windSpeedMs` and `solarLoad`; the herd's total water also needs `headCount`.
- **VDLUFA Soil Lab & Liming (`POST /api/agronomy/soil-lab`):** Classifies `P2O5`, `K2O`, and `Mg` into German VDLUFA `Gehaltsklassen A-E`, applies the phosphate cap of `DüV § 3 (6)` (no more than the crop removes above 20 mg `P2O5` per 100 g), recommends no mineral P on Class E, and computes texture-specific `CaO` liming rates. Phosphate and potash doses need the crop's removal (`expectedRemovalP2o5KgHa`, `expectedRemovalK2oKgHa`); without it only the class is given.
- **Multispectral Indices & Sentinel-2 Priority Queue (`POST /api/agronomy/spectral`):** Computes `NDVI`, `NDRE`, `NDWI`, `EVI`, and `SAVI` per parcel zone and ranks abrupt inter-pass drops for urgent drone dispatch. Send `zones` with `zoneId`, `fieldName`, `areaHectares` and the `red`, `redEdge` and `nir` reflectance (0 to 1). `EVI` needs a measured `blue` band and `NDWI` a measured `swir` band; without one the index is `null`, never estimated from another band.
- **`Wildschaden` & Hail Claim Dossier (`POST /api/agronomy/damage-claim`):** Calculates net EUR crop loss from drone-measured damaged polygons, tracks Germany's strict 7-day statutory `BJagdG §34` reporting deadline (for insured damage, the four days policies usually allow: check your own policy), and seals the dossier with SHA-256. Requires `farmName`, `fieldName`, `crop`, `cause`, `discoveredAtIso`, `expectedYieldTonnesHa`, `marketPriceEurPerTonne` and `polygons`; an unreadable or future discovery date, or an area without a valid size and severity, returns 422 rather than being replaced. `savedHarvestCostEurPerHa` is needed when an area is a total loss (severity 90 % or more).
- **EU EC 178/2002 Seed-to-Silo Lot Traceability (`GET/POST /api/agronomy/lots`):** Hash-chained harvest, silo-intake, quality-lab, and buyer-delivery ledger with automatic PHI verification.
- **Morning Briefing (`POST /api/agronomy/briefing`):** Synthesizes cited operational guidance from the safety, spray, THI, disease, irrigation and storage engines, each worked out only from the readings sent. A `fieldId` must belong to the holding; without one, lockouts are not checked. Disease risk needs `crop` (winter wheat, potato or winter rapeseed), `bbchStage`, temperature, humidity, `rainfall48hMm` and `leafWetnessHours48h`, and leads with the pathogen most at risk. Soil water needs `tMinC`, `tMaxC`, `effectiveRainfallMm7d`, `soilAvailableWaterCapacityMm` and `currentSoilWaterPercentNfk`. An item whose readings are missing says it was not assessed, and the briefing is then never all clear.

## Veterinary Withdrawals, Grazing, Seeding, Tank-Mix, Water Quotas & EUDR

- **Veterinary Medicine & Antibiotic Withdrawal (`GET/POST /api/herding/veterinary`):** Persists German `TAMG` / EU Reg. 2019/6 veterinary treatment records (`Abgabebeleg`), blocks milk-tank release (`Wartezeit Milch`) and slaughter dispatch (`Wartezeit Fleisch`) while withdrawal is active, and computes 6-month antibiotic therapy frequency (`Therapiehaeufigkeit`).
- **Rotational Grazing & Stocking Density (`POST /api/herding/grazing-plan`):** Computes available paddock grazing days from dry-matter cover, `GVE/ha`, `DueV` 170 kg N/ha compliance, and optimal next-paddock move dates.
- **Variable-Rate `TKG` Seeding (`POST /api/agronomy/seeding-plan`):** Calculates exact `kg/ha`, multi-zone soil adjustments, seed bag count, and EUR cost from target plants/m^2, thousand-grain weight, germination %, purity % and field emergence loss, all of which must be given. `zoneMultipliers` must share out 100 % of the field; without them the whole field gets the base rate. Bags need `bagSizeKg` and the cost needs `seedPriceEurPerKg`; without them those figures are `null`.
- **Tank-Mix `WALES` & JKI Nozzles (`POST /api/agronomy/tank-mix`):** Flags incompatible mixtures (such as copper + mineral oil or low-pH sulfonylurea hydrolysis), prescribes water conditioning (AMS / citric acid), emits `WALES` mixing order, and selects JKI 50/75/90% anti-drift nozzles. `beeClassOfMix` rates insecticide mixes by the same rules as the bee protection check. Every product needs its `formulation`, `chemicalFamily`, `ratePerHa` and `unit`. The mix is `compatible` only when all of them are known; a product whose family is `other` is outside the rules, so a mix with one is held back for a jar test.
- **Water Abstraction Permit Quota (`GET/POST /api/agronomy/water-permits`):** Persists seasonal `m^3` irrigation withdrawals against the holding's `Wasserrechtliche Erlaubnis` ceiling, alerting at 80%/95% and blocking above 100% with RFC 9457 `application/problem+json`.
- **EU EUDR 2023/1115 DDS & Soil Carbon (`POST /api/agronomy/eudr-carbon`):** Emits SHA-256 sealed deforestation-free geolocation due-diligence statements and regenerative SOC sequestration estimates, with the same planning rates per hectare as the season's carbon summary. A plot above 4 ha needs `polygonCoordinates`, except for cattle, and a boundary must lie at the stated position and enclose the stated area (within 10 %). Wood from a forest passes only with `forestDegradedAfter2020: false`. `parcelIssues` gives the reason for each parcel held back. The statement rests on the land use you state: it does not check the country, its laws (Art. 3 (b)) or satellite evidence. A credit value needs `carbonPriceEurPerTonne`.
- **Orchard & Vineyard Chill/Frost Protection (`POST /api/agronomy/orchard-frost`):** Tracks `< 7.2 C` winter chill hours and sizes spring frost countermeasures (drone inversion mixing, overhead frost sprinklers in `mm/h` & `m^3`, or paraffin candles/ha).

## Slurry Spreading (`DüV`), Crop Rotation (`GAEC 7`), Grain Drying, Silage & Dairy Bulk-Tank

- **Slurry Spreading Gate (`POST /api/agronomy/slurry-gate`):** Checks one pass of slurry or liquid digestate against `DüV` sections 5, 6 and 13a (wording checked on gesetze-im-internet.de on 22 December 2026). Requires `dateIso`, `landCover`, `applicationMethod`, `nRateKgHa`, `slopePercent`, `distanceToWaterwayM`, `nitratePollutedArea`, `soilFrozen`, `snowCovered` and `waterlogged`. Arable land also needs `crop` and `lastMainCropHarvestDateIso`, because it is closed from harvest until 31 January; the autumn exceptions need `sowingDateIso`, `ammoniumNRateKgHa` and `autumnNitrogenNeedDocumented`, and red areas ask for more. A fact the date or field calls for that is not there is listed in `missingFacts`, and `permitted` stays `false`. It covers the closed periods on arable land and grassland, the 60 kg total N / 30 kg ammonium N autumn cap on arable land, 80 kg on grassland from 1 September (60 kg in red areas), one-hour incorporation, strip application or injection, and the distances to water by slope. `notAssessed` lists what it leaves out: the fertiliser requirement, the 170 kg holding ceiling, and state rules.
- **Multi-Year Crop Rotation & `GAEC 7` Guard (`POST /api/agronomy/crop-rotation`):** Checks a field's crop history for oilseed rape clubroot (`Kohlhernie`), sugar-beet cyst nematode, potato carryover and wheat-after-maize *Fusarium* risk, and against the field rule of `GAEC 7` (`GLÖZ 7`, `GAPKondV` section 18): at least two main crops in three years. Requires `previousCropsOldestFirst` and `proposedNextCrop`. With fewer than two years of history `gaec7Compliant` is `null`, and with too few years for the break interval `phytosanitaryStatus` is `not_assessed`. The same crop twice without a catch crop is also `null`: it depends on whether the main crop changes on 33 % of the holding's arable land.
- **Grain Drying & Psychrometric `EMC` Aeration (`POST /api/agronomy/grain-drying`):** Computes wet-to-dry shrinkage (`Trocknungsschwund`), thermal drying kWh, and ambient aeration safety (blocking aeration at 80 % humidity or when the air would re-wet the grain). Requires `crop`, `wetTonnes` and `initialMoisturePct`. The cost is `null` without `energyPriceEurPerKwh`, and aeration is not assessed without `ambientTempC` and `ambientRhPct`. Wheat moisture comes from the same equation as the silo aeration check.
- **Silage Clamp (`Fahrsilo`) & Biogas Yield (`POST /api/agronomy/silage-biogas`):** Checks compaction density (`>= 220 kg DM/m^3`), weekly feed-out face advance (`>= 1.5 m/wk` winter, `>= 2.5 m/wk` summer), and biogas `CH4` Nm^3 + CHP electrical kWh output. The KTBL methane yields are per tonne of organic dry matter (oDM), so the estimate uses the organic share from the lab report (`organicDmPct`), or KTBL's typical share for the substrate (95 % maize and whole crop, 90 % grass) and says which.
- **Cold-Chain Dairy Bulk-Tank Pickup Gate (`POST /api/herding/dairy-tank`):** Verifies EU Reg. 853/2004 `SCC`/`TBC` ceilings, freezing point (wash-water detection), storage temperature (`<= 8 C` when collected daily, `<= 6 C` when not or when `dailyCollection` is not given; none for milk processed within 2 h of milking, `processedWithinTwoHours`), and active TAMG veterinary milk withdrawal locks before clearing dairy tanker pickup. The ceilings hold for the rolling averages `somaticCellAverage3MonthsPerMl` and `plateCountAverage2MonthsPerMl`; one high sample alone is a warning. A breached average stops the milk unless `limitBreachNotifiedAtIso` shows that the three months to correct it are still running.

## Greenhouse CEA, Apiary, Organic Bio-VO, Hofladen Recall, Drainage, TMR & Parametric Insurance

- **Greenhouse / CEA `VPD` & Botrytis Guard (`POST /api/agronomy/greenhouse-vpd`):** Computes leaf-to-air Vapor Pressure Deficit (`VPD kPa`), Botrytis dew-point margin (`< 1.5 C`), and `CO2` dosing vs. roof-vent efficiency. Requires `airTempC`, `leafTempC` (measured: on a clear night a leaf is colder than the air), `relativeHumidityPct`, `co2Ppm` and `roofVentOpenPct`; the limits are the same for every `crop`.
- **Apiary `Varroa` & Pollinator Coordination (`POST /api/agronomy/apiary`):** Evaluates daily Varroa mite drop, organic formic/oxalic acid windows, and 48-hour advance beekeeper (`Imker`) spray notices. Requires `hiveCount`, `naturalMiteDropPerDay`, `monthNumber` and `nearbySprayScheduledWithin48h`. A planned spray without `sprayBeeClass` is treated as `B1`, and `pollinationRevenueEur` is `null` without `pollinationFeeEurPerHive`.
- **EU Organic Certification (`EU Bio-VO 2018/848`) & `FiBL` Audit (`POST /api/agronomy/organic-audit`):** Rates each crop as `organic`, `in_conversion` or `conventional` by the months of conversion before the date that decides: 24 before the sowing of an `arable` crop or the first use of `perennial_forage`, 36 before the harvest of a `perennial_orchard`. Months are whole calendar months (a period started on 1 March 2024 completes on 1 March 2026). It also blocks non-organic synthetic substances, and checks conventional-neighbor drift buffers. Requires `crops` (each with `crop`, `kind` and the `sowingDateIso` or `harvestDateIso` that decides), `conversionStartIso`, `conventionalNeighborBufferM`, `proposedInputSubstances` (an empty list when none are planned) and `parallelConventionalSameCrop`.
- **Farm-Shop (`Hofladen`) `LMIV` 14-Allergen & Lot Recall (`POST /api/agronomy/hofladen-recall`):** Builds EU Reg. 1169/2011 allergen-emphasized labels with `MHD` dates and 1-click SHA-256 recall manifests. Requires `mode`. A `label` needs `productName`, `producerName`, `lotCode`, `packedAtIso`, `shelfLifeDays`, `ingredients`, `allergens` and `netWeightGrams`. It recognises the 14 allergens in German, English and Dutch ingredient names: one that is found and not declared is listed in `undeclaredAllergens`, a declared one is always kept (`allergensWithoutIngredient` lists those no ingredient names, so you can name the ingredient that carries them), and an ingredient it does not know is listed in `ingredientsToReview` until a person sends it back in `reviewedIngredients`. `lmivCompliant` stays `false` until both lists are empty and `allergenReviewConfirmed` is `true`. A `recall` needs `lotCode`, `reason` and `orders`.
- **Tile-Drainage Nitrate (`EU 50 mg/L`) & Controlled Weir (`POST /api/agronomy/drainage-nitrate`):** Evaluates subsurface nitrate leaching, autumn `Nmin` catch-crop need, and weir retention. Requires `drainageNitrateMgPerL`, `autumnResidualNminKgHa`, `soilMoistureDeficitMm`, `catchCropEstablished` and `controlledWeirInstalled`.
- **Precision `TMR` Feed Ration & Enteric `CH4` (`POST /api/herding/feed-ration`):** Checks `SARA` acidosis (`NDF < 28%`), protein excess, `g CH4 / kg ECM`, and 3-NOP (`Bovaer`) CO2e savings.
- **Parametric Weather-Index Insurance (`POST /api/agronomy/parametric-insurance`):** Computes drought-deficit and flowering heat-day payout triggers sealed with SHA-256. Requires `policyNumber`, `insuredHectares`, `sumInsuredEurPerHa`, `seasonalRainMm`, `baseline30YrRainMm` and `floweringHeatDaysAbove32C`. The drought trigger is a deficit of 35 % or more, compared before rounding, so 34.96 % does not pay.

## Soil Erosion (`ABAG`), Forestry, Viticulture, Aquaculture, Fertigation & Strip Trials

- **Soil Erosion (`ABAG` / `RUSLE`) & `GAEC 5` (`POST /api/agronomy/soil-erosion`):** Computes annual soil loss (`t/ha/yr`) and enforces the `KWasser1` / `KWasser2` ploughing rules of GAPKondV sec. 16. Requires `slopePercent`, `slopeLengthM` and `tillageMode`. The field's class is the `designatedErosionClass` the state assigned when given, otherwise estimated from slope, `rainfallErosivityR` and `soilErodibilityK` for ploughed bare soil, so it does not change with the tillage weighed; without R and K a field under 9 % slope has no class, and ploughing it is held. Ploughing is barred from 1 December to 15 February (on `KWasser1` unless across the slope; send `monthNumber`, and `dayOfMonth` in February; without them it is held), and on `KWasser2` outside that window it needs `immediateSowing` and never precedes a `wideRowCrop`, which must be answered.
- **Forestry Bark-Beetle & Wildfire (`WBI 1-5`) (`POST /api/agronomy/forestry`):** Evaluates spruce `Borkenkaefer` swarming, standing timber (`Fm`) value, and halts hot machinery at `WBI >= 4`. Requires `hectares`, `dominantSpecies`, `airTempMaxC`, `relativeHumidityPct` and `daysSinceRain`. Timber volume and value are `null` unless `standingVolumeFmPerHa` (and `timberPriceEurPerFm`) are sent; without `accumulatedThermalSumAbove8C` a warm spruce stand is treated as swarming.
- **Viticulture `°Oechsle` & `Peronospora` (`POST /api/agronomy/viticulture`):** Classifies German Prädikatswein harvest readiness and downy-mildew infection windows. Requires `mustWeightOechsle`, `titratableAcidityGL`, `rainfall24hMm`, `nightMinTempC` and `leafWetnessHours`.
- **Aquaculture Farm Pond Guard (`POST /api/herding/aquaculture`):** Computes dissolved oxygen survival floors and toxic unionized `NH3` from `TAN`, pH, and temperature.
- **Livestock Transport Welfare (`EU Reg. 1/2005`) (`POST /api/herding/transport-check`):** Enforces floor area (`m^2/head`; for pigs the German TierSchTrV table, or 235 kg/m^2 when `crossBorder`), journey duration, and `> 30 C` heat transport bans.
- **On-Farm Strip-Trial Paired t-Test (`POST /api/agronomy/strip-trial`) & Drip Fertigation (`POST /api/agronomy/fertigation`):** Computes `p < 0.05` yield significance + net EUR/ha ROI and enforces Tank A/B calcium-phosphate/sulfate separation. The trial requires `cropPriceEurPerDt`, `extraTreatmentCostEurHa` and at least two `pairs` of strips. Fertigation requires `targetEcMsCm`, `sourceWaterEcMsCm`, `dripLinePh`, `singleStockTankMode` and `salts`; a salt it does not know is refused, never cleared.

## What the calculators need

The agronomy calculators on this page answer only from the figures they are sent. A deciding input that is missing or cannot be read returns `422` with `missingFields` and `invalidFields`, never an answer built on a sample value. The [OpenAPI document](/api-docs) lists what each one requires. Names of parcels, lots and silos are optional.

## Wave 13: Soil Compaction, Compost/Biochar, Cold Storage, Seed Passport, Flood Hydrology & Salinity

- **Soil Compaction & Axle-Load Trafficability (`POST /api/agronomy/soil-compaction`):** Models Terranimo-style topsoil contact pressure and 35 cm subsoil stress vs. soil precompression strength (`kPa`), recommending max CTIS tire pressure (`bar`) and blocking heavy machinery on saturated clay/loam.
- **BioAbfV Compost Hygienization & EBC Biochar Carbon (`POST /api/agronomy/compost-biochar`):** Verifies C:N balance, German BioAbfV thermophilic hygienization (`>= 55 C` for 14 d, `>= 60 C` for 6 d or `>= 65 C` for 3 d), and EBC/Puro.earth durable CO2e removal (`H/Corg < 0.7`).
- **Potato & Root-Crop CA Cold-Storage Monitor (`POST /api/agronomy/cold-storage`):** Guards processing potatoes against cold-induced sweetening / acrylamide risk (`<= 0.5 C/day` cooling ramp; a store that is still cooling is not reported for being above its band), CO2 blackheart (`> 3000 ppm`), dew-point condensation rot, and sprout-suppression cadence.
- **EU Plant Passport (`Pflanzenpass`) & Seed Purity (`POST /api/agronomy/seed-passport`):** Validates EU Reg. 2016/2031 Part A-D fields, `Z-Saatgut` vs. `Nachbau` declarations, Pure Live Seed (PLS) seeding rates, and quarantine pest holds. Any finding in `quarantinePestFlags` holds the lot; an empty list says the inspection found none.
- **Flash-Flood SCS-CN Runoff & Paddock Evacuation (`POST /api/agronomy/flood-hydrology`):** Computes USDA SCS Curve-Number runoff (`mm` and `m^3`), levee breach ETA, polder pump readiness, and lowland `HerdMove` evacuation advisories.
- **FAO-29 Irrigation Salinity & Emitter Fouling (`POST /api/agronomy/irrigation-salinity`):** Computes Sodium Adsorption Ratio (`SAR`), soil infiltration hazard against `ECw`, required Leaching Fraction (`LF`), and drip-emitter iron/carbonate clogging risk.

## Wave 14: Scope 3 Decarbonization, Cold-Chain MKT, Mycotoxins, IPM Weeds, Cover Crops & Hedging

- **GHG Protocol Scope 1/2/3 & HVO100 Fleet Decarbonization (`POST /api/agronomy/decarbonization-scope3`):** Computes farm-gate carbon intensity (`kg CO2e/t` grain or `kg CO2e/kg FPCM` milk), IPCC Tier 1 synthetic N2O, HVO100 diesel replacement savings, and dairy/brewery sustainability bonuses.
- **EN 12830 Reefer Cold-Chain Excursion & Arrhenius MKT (`POST /api/agronomy/cold-chain`):** Evaluates raw milk (`<= 6 C`), meat by its class in Reg. 853/2004 (carcasses `<= 7 C`, poultry and meat preparations `<= 4 C`, offal `<= 3 C`, minced meat `<= 2 C`), frozen produce (`<= -18 C`), and berry/asparagus cold-chain logs for Mean Kinetic Temperature (`MKT`), degree-minute excursions, and HACCP lot quarantine.
- **Grain Mycotoxin (DON/ZEA/OTA) & Ergot EU 2023/915 Guard (`POST /api/agronomy/mycotoxin`):** Scores Fusarium head blight risk from flowering rainfall and maize residue, checks assays against tightened EU Reg. 2023/915 ceilings, and flags optical sorting or feed diversion. Until DON, ZEA, OTA and ergot are all measured, compliance is `null` and the lot is `hold_and_sample`; `missingAssays` names what is left.
- **IPM Economic Weed-Damage Threshold (`POST /api/agronomy/weed-threshold`):** Applies the Cousens hyperbolic yield-loss model (`Schadensschwelle`) to compare camera-guided mechanical hoeing and drone spot-spraying against broadcast herbicides and resistance pressure.
- **Cover-Crop Biological N-Fixation & EU GAEC 6 (`POST /api/agronomy/cover-crop`):** Estimates legume N-fixation, winter nitrate catch uptake, EU GAEC 6 soil-cover duration (`15 Nov - 15 Jan`), frost-kill probability, and earthworm soil-biology health.
- **MATIF/Euronext Forward-Contract & Basis Risk (`POST /api/agronomy/grain-hedging`):** Evaluates regional basis vs. break-even cost, blocks pre-harvest over-hedging above 65% to avoid drought washout penalties, and sizes margin-call liquidity buffers.

## Wave 15: Hops Trellis, Sugar-Beet Clamps, Rainwater, CSA Farm-Boxes & Land Valuation

- **Hops Trellis Wind-Load & Downy Mildew (`POST /api/agronomy/hops-trellis`):** Computes wet-canopy storm wind-load safety factor for hop gardens (`Hopfengarten`), `Pseudoperonospora humuli` risk, and vertical air-blast sprayer drift buffers.
- **Sugar-Beet Clamp (`Ruebenmiete`) Frost & Tare Logistics (`POST /api/agronomy/sugar-beet`):** Models sucrose respiration loss, TopTex fleece frost deployment (`<= -2 C`), Cercospora thresholds, and clean-beet factory truckloads.
- **Rainwater Harvesting & Cistern Retention (`POST /api/agronomy/rainwater-harvest`):** Sizes roof catchment yield (`m^3`), first-flush diverters (`L`), drought autonomy days, and potable water savings.
- **Direct-Marketing CSA (`SoLaWi`) Farm-Box Logistics (`POST /api/agronomy/csa-farmbox`):** Balances subscriber share allocations against weekly harvest kg, cold-pack thermal autonomy, and per-box unit margin.
- **Agricultural Land Valuation (`Bodenpunkte`) & `Pachtobergrenze` (`POST /api/agronomy/land-valuation`):** Combines German soil-quality index (`Ackerzahl`), regional `Bodenrichtwert`, and contribution margin to compute fair land value and sustainable lease ceilings.

## Wave 16: CTF Tramlines, Biogas Fermenter, Wood-Chip Biomass, Regiomat Vending, Plastics & EU CRCF

- **Controlled-Traffic Farming (CTF) Alignment (`POST /api/agronomy/ctf-tramline`):** Verifies working-width multiples across combine, drill, and sprayer to preserve up to 85% permanently uncompacted soil.
- **Biogas Digester (`Fermenter`) FOS/TAC & Desulfurization (`POST /api/agronomy/biogas-fermenter`):** Tracks FOS/TAC acidosis crash ratios (`>= 0.60`), mesophilic/thermophilic stability, cleaned H2S (`<= 200 ppm`), and gasholder flare triggers.
- **Wood-Chip Biomass (`ISO 17225-4`) & Fire Guard (`POST /api/agronomy/woodchip-biomass`):** Grades A1/A2/B1 batches, computes `kWh/Srm` and heating-oil savings, and alerts on pile self-heating (`>= 55 C` / `>= 70 C`).
- **Unstaffed Farm-Shop Vending (`POST /api/agronomy/farm-vending`):** Triggers EU food-safety automatic door-lock above `7 C`, verifies German `JuSchG` alcohol age-gates, and flags restock/cash variance.
- **ERDE Plastics Recycling & EU CRCF MRV (`POST /api/agronomy/plastics-recycling`, `POST /api/agronomy/crcf-mrv`):** Guards against `EN 17033` / LDPE microplastic shedding and audits EU CRCF (Reg. 2024/3012) QU.A.L.ITY criteria with permanence buffer pools. Biochar needs `centuriesOfStorageDemonstrated`.

## Wave 17: Gypsum/Lime, Soft-Fruit Tunnels, Manure Separation, Biodiversity & Farm Succession

- **Subsoil Gypsum & Lime Prescription (`POST /api/agronomy/gypsum-lime`):** Detects subsoil aluminum toxicity (`pH < 5.0`) and sodicity dispersion (`ESP > 6%`), prescribing `CaSO4`, dolomite, or `CaO` (`kg/ha`).
- **Soft-Fruit Polytunnel Microclimate (`POST /api/agronomy/soft-fruit-tunnel`):** Flags pollen-sterility heat spikes (`> 28 C`), overnight `Botrytis` humidity risk, and picker-crew staffing.
- **Manure Solid-Liquid Separation (`POST /api/agronomy/manure-separator`):** Partitions slurry/digestate into exportable P-rich solid cake and N-rich liquid, cutting tanker trips and meeting German `DueV` phosphorus caps.
- **Farmland Biodiversity & `BNatSchG §39` (`POST /api/agronomy/biodiversity`):** Enforces the 1 March - 30 September ban on coppicing and removing hedges, the year-round removal ban for holdings with CAP payments (`GAPKondV §19`, assumed unless `capPaymentRecipient` is `false`), CAP `OZ 1a` ecological share, and pollinator corridor connectivity.
- **Farm Succession (`Hofübergabe`) DSCR Stress Test (`POST /api/agronomy/succession-dscr`):** Evaluates baseline and `-20%` EBITDA / `+200 bps` rate-shock DSCR, `Altenteil` annuity affordability, and bankable capex headroom.

## Wave 18 Soil Probes, Orchard Streif Index, Seed Potato, Grain Grading & Nozzle Calibration

- **TDR / Capacitance Soil-Moisture Calibration (`POST /api/agronomy/soil-sensor-cal`):** Applies the Topp dielectric equation with texture and bulk-EC salinity offsets, flags frozen, air-gapped, or stuck probes, and computes Plant-Available Water (`PAW %`).
- **Pome-Fruit Streif Ripeness, Bitter-Pit & Mills Scab (`POST /api/agronomy/pome-fruit`):** Computes the European Streif Index (`0.08-0.14` long-term CA cold-storage harvest window), `(K+Mg)/Ca` bitter-pit (`Stippe`) risk, and `Venturia inaequalis` (Mills Table) apple scab warnings.
- **Seed-Potato Aphid Vector & `SaatkartoffelV` Guard (`POST /api/agronomy/seed-potato`):** Tracks yellow-trap `Myzus persicae` pressure, category `S`/`SE`/`E`/`A` isolation floors (`100-500 m`), and haulm-desiccation deadlines to prevent `PVY` downgrade.
- **Milling Wheat Baking-Grade Classifier (`POST /api/agronomy/grain-quality`):** Classifies German `E`/`A`/`B`/`C`/`Feed` wheat lots by protein, Hagberg Falling Number (`< 220 s` sprout damage), Zeleny sedimentation, and hectoliter weight, computing drying deductions and net `EUR/t` lot value.
- **Boom Sprayer Nozzle Calibration (`POST /api/fleet/nozzle-calibration`):** Compares measured flow (`L/min`) against ISO nominal rate at operating pressure (`bar`), enforces the German JKI `+/-10%` wear tolerance, and calculates swath Coefficient of Variation (`CV% <= 10%`).

## Wave 19 Thermal Inversions, Tile Drainage, Asparagus, Winterraps, BienenschutzV & DueV §12 Storage

- **Radiation Thermal-Inversion & Delta-T Spray Lockout (`POST /api/agronomy/thermal-inversion`):** Evaluates vertical temperature gradient (`T_10m - T_2m`) to block spraying during surface inversions and holds Delta-T, temperature, humidity and wind to the [shared spray limits](#one-set-of-spray-limits).
- **Subsurface Tile-Drainage Maintenance (`POST /api/agronomy/tile-drainage`):** Scores ferrous iron (`Fe2+`) ochre-clogging risk, flags blocked lateral drains from outlet flow lag, recommends low-pressure jet-flushing, and plans controlled-drainage weir settings.
- **Asparagus (`Spargel`) Ridge Foil & `Johanni` Cutoff (`POST /api/agronomy/asparagus-ridge`):** Tracks ridge core temperature (`18-22 C` optimal), triggers black-to-white foil flips above `24 C`, evaluates `Stemphylium` fungal risk, and enforces the German `Johanni` (June 24) harvest cutoff.
- **Winter Oilseed Rape (`Winterraps`) Autumn Guard (`POST /api/agronomy/oilseed-rape`):** Audits pre-winter rosette readiness (`8-12` leaves, root collar `>= 8 mm`, epicotyl `< 2 cm`), yellow-pan `Rapserdfloh` flea-beetle counts (`>= 50`/3 weeks), and `Phoma lingam` growth-regulator timing.
- **German `Bienenschutzverordnung` (`B1`-`B4`) Pollinator Lockout (`POST /api/agronomy/bee-protection`):** Enforces `B1` flowering bans, `B2` evening-only bee-flight windows (until 23:00), and tank-mix escalation to `B1` or `B2` (pyrethroid + azole fungicide, two insecticides). During daily bee flight a `B1` or `B2` product within 60 m of a hive needs `beekeeperConsent`; `hiveDistanceM` is required. Whether the crop flowers, weeds flower or aphid honeydew is present must all be stated.
- **`DueV §12` Slurry & Digestate Storage Capacity (`POST /api/agronomy/slurry-storage`):** Calculates monthly slurry, wash-water, and open-lagoon rainwater accumulation against German `6-month` / `9-month` statutory reserves and `>= 20 cm` freeboard safety margins. The tank wall height is required, because it decides how much volume the freeboard takes.

## Wave 20 EU Copper Caps, Grain Silo CO2 Aeration & Phytobac Wash-Pads

- **EU Copper Fungicide 7-Year Rolling Cap (`POST /api/agronomy/copper-cap`):** Tracks metallic copper (`kg Cu/ha`) across vineyards, orchards, hops, and potatoes against EU Reg. 2018/1981 (`28 kg/ha over 7 years` / `4 kg/ha/yr`, `3 kg/ha/yr` Bioland/Demeter) and topsoil `Cu` precaution levels (`>= 40 mg/kg`). In Germany, and when `country` is left out, the yearly limit is 3 kg/ha (hops 4).
- **Grain Silo Headspace `CO2` Early Spoilage & Aeration Controller (`POST /api/agronomy/silo-co2`):** Detects mold and insect respiration (`>= 600 ppm` watch, `>= 1500 ppm` outbreak) ahead of temperature cables and gates cooling aeration fans by ambient dew point to prevent condensation re-wetting.
- **Sprayer Wash-Pad (`Phytobac` / `Biobed`) Zero-Discharge `WHG` Guard (`POST /api/agronomy/washpad`):** Sizes biological rinsate evaporation beds (`~1 m^3 per 1,000 L/yr`), validates `25-35%` substrate moisture, enforces storm-drain isolation, and checks `1:10` in-field technical rinsing.
