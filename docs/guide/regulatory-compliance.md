---
description: "Complete statutory traceability matrix for Open Farming across strict EU aviation, plant-protection, German TierSchG animal welfare, and GDPR/BDSG standards."
---

# EU Aviation, Plant-Protection, TierSchG & GDPR Compliance Matrix

Open Farming encodes strict European Union and German statutory requirements as
deterministic, fail-closed server-side gates, tamper-evident SQLite ledgers, and
cryptographically sealed audit records. Every gate fails closed when a deciding
reading, certificate, or permit is missing, expired, or unreadable.

**This guide documents the software controls and statutory references implemented
in the platform. It is engineering documentation, not legal advice.** Always
confirm operational authorisations, state-level derogations, and local DPO
sign-off with the competent authority (LBA, BVL, state plant-protection office,
Veterinäramt, or state data-protection supervisory authority).

## 1. Strict EU Aviation Compliance

Governing law: Implementing Regulation `(EU) 2019/947` (UAS operations),
Delegated Regulation `(EU) 2019/945` (UAS class marks C0 to C6 and Direct
Remote ID), Implementing Regulation `(EU) 2021/664` (U-Space), Regulation
`(EU) No 376/2014` (72-hour mandatory occurrence reporting), German `LuftVO §21h`
(UAS geographical zones), `LuftVG §§ 37, 43` and Regulation `(EC) 785/2004`
(mandatory aviation liability insurance), and German `TA Lärm` (community noise).

### Aviation control matrix

| Legal requirement | Statutory citation | Enforcing engine | Endpoint | Fail-closed rule |
|---|---|---|---|---|
| Open A1/A2/A3 vs. Specific (STS-01/STS-02/SORA 2.5) classification | `(EU) 2019/947` Art. 4-6, 12 | `app/Support/fleet/easa-operations.ts` | `POST /api/fleet/easa-operation-check` | Blocks > 25 kg, BVLOS, automated dock, > 120 m AGL, or payload drop without unexpired Specific authorisation / STS / LUC; blocks assemblies of people unconditionally |
| Class-mark MTOM & Direct Remote ID / Geo-Awareness mandate | `(EU) 2019/945` Annex, `2019/947` Art. 14 | `easa-operations.ts`, `remote-id.ts` | `POST /api/fleet/easa-operation-check`, `POST /api/fleet/remote-id` | Mandatory since 1 Jan 2024 for C1, C2, C3, C5, C6 and all Specific operations; verifies Luhn mod 36 operator checksum and blocks broadcast of the 3-character private `-xxx` suffix (`AMC1 Art. 14(6)`) |
| Remote pilot minimum age & 5-year competency validity | `(EU) 2019/947` Art. 8-9, `UAS.OPEN.070` | `easa-operations.ts`, `maintenance.ts` | `POST /api/fleet/easa-operation-check`, `GET /api/fleet/summary` | Enforces minimum age 16, required certificate tier (`A1_A3`, `A2`, `STS_01`, `STS_02`, `SPECIFIC_SORA`), and unexpired 5-year certificate date (warns <= 60 days) |
| Night anti-collision green flashing light | `(EU) 2019/947` `UAS.OPEN.060(2)(g)` | `airspace.ts`, `easa-operations.ts` | `POST /api/security/preflight`, `POST /api/fleet/easa-operation-check` | Hard-blocks night launch unless green flashing light is verified active |
| U-Space ED-269 geographical zones & temporal applicability | `(EU) 2021/664` Art. 6, EUROCAE ED-269 | `uspace-ed269.ts`, `airspace.ts` | `POST /api/security/uspace-check`, `POST /api/security/preflight` | Evaluates `PROHIBITED`, `REQ_AUTHORISATION`, `CONDITIONAL` polygons/circles, temporal `applicability` (`startDateTime`/`endDateTime`, fail-closed if unreadable), 60-minute NOTAM freshness cap, and active U-Space flight authorisation ID |
| German UAS geographical zone distances | `LuftVO §21h(3)` Nr. 1, 5-7, 10, 11 | `easa-operations.ts` | `POST /api/fleet/easa-operation-check` | Enforces 1500 m airfield clearance, 100 m hospital/emergency setback, 100 m highway/rail/waterway setback (with 1:1 lateral rule > 10 m), nature reserve exemption, and residential property consent. The three distances and both area answers are required, a consent once the area calls for it |
| Cooperative ADS-B / FLARM DAA & lightning grounding | `SERA.3201`, `(EU) 2019/947` | `airspace.ts` | `POST /api/security/preflight` | Immediate descend/yield for manned traffic `< 3 km` / `< 300 m AGL` (unknown altitude treated as low); VLOS minimum 1500 m visibility; lightning `<= 15 km` grounds fleet and isolates dock AC surge relay |
| Mandatory third-party aviation liability insurance | `LuftVG §37(1)(a)`, `§43`, `(EC) 785/2004` | `maintenance.ts`, `easa-operations.ts` | `GET /api/fleet/summary`, `POST /api/fleet/easa-operation-check` | Blocks missing or expired policy and cover below 750,000 SDR (`900,000 EUR` floor for MTOM `< 500 kg`) |
| Mandatory 72-hour aviation occurrence reporting & live dispatch grounding | `(EU) 376/2014` Art. 4, `2019/947` Art. 19(2) | `easa-occurrence.ts`, `dispatch.ts` | `GET/POST /api/fleet/occurrences` | Persists SHA-256 occurrence log, computes 72-hour ECCAIRS 2 / LBA deadline, flags overdue filings, blocks autonomous drone dispatch while grounding holds remain open until inspector evidence release |
| SORA 2.5 OSO #01-#24, ERP & Step #9 containment readiness | `(EU) 2019/947` Art. 11, `AMC1 Art. 11` | `sora-oso.ts` | `POST /api/fleet/sora-oso-check` | Verifies required robustness (`none`/`low`/`medium`/`high`) across OSO pillars and ERP for SAIL I-VI and requires independent FTS for enhanced containment |
| Remote pilot 90-day currency, zero-tolerance alcohol & fatigue | `UAS.OPEN.060(2)(a)`, `UAS.SPEC.050(1)(d)-(e)`, `LuftVO §4a`, `ArbZG` | `pilot-currency.ts` | `POST /api/fleet/pilot-currency` | Enforces `0.0` promille alcohol / zero psychoactive impairment, <= 10 h duty / >= 11 h rest, 90-day type recency (>= 3 flights / 1 h for Specific/STS), and annual abnormal/emergency drill |
| EU Radio Spectrum (`RED`) & ADR / Battery Passport (`2023/1542`) | `Dir. 2014/53/EU`, `BNetzA`, `ADR UN 3480/3481`, `Reg. (EU) 2023/1542` | `red-battery-compliance.ts` | `POST /api/fleet/red-battery-check` | Hard-blocks US FCC 915 MHz, enforces EU EIRP/duty caps (2.4 GHz <= 20 dBm, 5.8/868 MHz <= 14 dBm, 868 <= 1%, asked for on every 868 MHz link), UN 38.3 test summaries, ADR P911 damaged-pack containment, Class 9 rules > 100 Wh, and Digital Battery Passport > 2 kWh (mandatory 18 Feb 2027) |
| U-Space 4D flight conformance & DAR evacuation | `Implementing Reg. (EU) 2021/664` Art. 4, 8, 10, 11 | `uspace-conformance.ts` | `POST /api/fleet/uspace-conformance` | Enforces immediate evacuation on Dynamic Airspace Reconfiguration (`DAR`), 4D horizontal (`<= 30 m`) / vertical (`<= 10 m`) / time-window conformance, NetRID heartbeat (`<= 15 s`), and USSP traffic feed freshness (`<= 30 s`) |
| LUC Safety Management System, Operations Manual & annual ERP drill | `(EU) 2019/947` Part C (`UAS.LUC.010-080`), `AMC1 UAS.SPEC.030/050`, `(EU) 2019/945` | `easa-luc-om.ts` | `POST /api/fleet/luc-om-audit` | Verifies Accountable Manager & independent Safety Manager, annual Operations Manual review, 5-scenario ERP & annual drill, pre-flight site survey, crew briefing, EU DoC, unapproved modification lock, external pilot OM sign-off, and >= 3-year logbook retention |
| Cross-border Specific operations, third-country operators & EU insurance | `(EU) 2019/947` Art. 12(4), 13, 41, `(EC) 785/2004` Art. 7, `LuftVG §37`, `LuftVZO §102` | `easa-crossborder.ts` | `POST /api/fleet/crossborder-check` | Blocks cross-border SORA without host NAA written Art. 13 confirmation & updated local mitigations, STS without Art. 12(4) host copy, unregistered third-country operators (`Art. 41`), cover < 900,000 EUR, excluded commercial aerial work, or missing on-site proof |
| Specific STS-01/STS-02 & PDRA-S01/S02/G01/G02/G03 conformity | `(EU) 2019/947` Appendix 1, `AMC2-AMC7 Art. 11` | `easa-pdra-sts.ts` | `POST /api/fleet/pdra-sts-check` | Enforces exact class-mark (`C5`/`C6`), MTOM (`<= 25 kg`), dimension (`<= 3 m`), altitude (`30`/`120`/`150 m`), BVLOS distance (`1`/`2 km`), FTS/geo-caging, controlled/rural ground area, and NAA declaration vs. authorisation rules |
| German CTR `DFS` clearance, `LuftVO §21h(3)` & landowner consent | `LuftVO §§ 21, 21h(3)`, `LuftVG §25`, `BGB §905` | `easa-airspace-permits.ts` | `POST /api/fleet/airspace-permit-check` | Blocks takeoff without written landowner consent, active police/fire/rescue scenes `< 100 m`, CTR flights exceeding the 50 m AGL / 1.5 km DFS general clearance, residential sensor overflights `< 100 m`, SEVESO/energy facilities, and transport corridors violating the 1:1 rule |
| Continuing airworthiness (`CAMP`), Life-Limited Parts & AD/SB hold | `(EU) 2019/947` `AMC1 UAS.SPEC.050(1)(f)`, SORA OSO #03 | `easa-maintenance-camp.ts` | `POST /api/fleet/camp-maintenance-check` | Hard-blocks expired Life-Limited Parts (hours/cycles/calendar), overdue mandatory AD/SB directives, flight-critical repairs lacking dual-inspection sign-off or Functional Check Flight, and overdue corrosive-payload corrosion checks |
| Operational weather, rotor icing, density altitude & Kp GNSS storm | `(EU) 2019/947` `UAS.OPEN.060`, SORA OSO #23/#24, `SERA.5005` | `easa-weather-icing-notam.ts` | `POST /api/fleet/weather-icing-check` | Hard-blocks rotor-icing conditions (`OAT <= 4 C` & spread `<= 3 C` without de-icing), gusts above AFM limit, `< 20%` hover thrust margin at high density altitude, `Kp >= 6` geomagnetic storms on RTK/BVLOS, and civil-twilight transitions lacking night clearance |
| LiPo battery storage & charging fire safety (`VdS 3103` / `DGUV`) | `VdS 3103`, `DGUV Info 205-041`, `GefStoffV`, `ArbStättV` | `easa-battery-charging-fire.ts` | `POST /api/fleet/battery-charging-safety` | Enforces `F90`/Type 90 fire compartment at `>= 100 kWh`, `>= 2.5 m` separation from hay/straw/fuel, blocks `< 0 C` lithium-plating charging and unattended overnight wooden-barn charging, and requires smoke/thermal alarm, extinguisher, and outdoor quarantine drum |
| SORA 2.5 Contingency Volume, Ground Risk Buffer (`GRB`) & Geo-Caging | `(EU) 2019/947` Art. 11, SORA 2.5 Step #9 & Annex B/C | `easa-geo-caging-grb.ts` | `POST /api/fleet/geo-caging-grb-check` | Computes stopping/reaction Contingency Volume and `1:1` / ballistic / parachute-drift GRB minimums, requires FTS activation inside Contingency Volume, and verifies Operational Volume + GRB stay clear of roads and uninvolved persons |
| Sealed flight logbook & inspector grounding release | `(EU) 2019/947` `AMC1 UAS.SPEC.050` | `flight-blackbox.ts`, `maintenance.ts` | `GET/POST /api/fleet/blackbox` | Keeps per-flight SHA-256 records for >= 3 years; grounds on voltage sag, thermal asymmetry, or RMS vibration until named inspector records verification evidence |
| Community noise attenuation & resting hours | German `TA Lärm` 6.1, 6.5, 6.6 | `noise-budget.ts` | `POST /api/fleet/noise-budget` | Enforces day/night dB(A) limits by village zone, `+6 dB` resting-hour surcharge, and short-term peak caps |

## 2. Strict Plant-Protection Compliance

Governing law: Regulation `(EC) 1107/2009` (authorisations, Art. 28/46 use-up
periods, Art. 67 records), Directive `2009/128/EC` (Sustainable Use Directive
and Art. 14 Integrated Pest Management), Implementing Regulation `(EU) 2023/564`
(expanded record content from 1 January 2026 and mandatory electronic
machine-readable format with 30-day transfer deadline from 1 January 2027),
German `Pflanzenschutzgesetz` (`PflSchG §§ 3, 9, 11, 12, 16, 18`),
`PflSchAnwV §§ 4, 4a`, `PflSchGerätV`, `Bienenschutzverordnung` (`BienSchV`),
and `Düngeverordnung` (`DüV`).

### Plant-protection control matrix

| Legal requirement | Statutory citation | Enforcing engine | Endpoint | Fail-closed rule |
|---|---|---|---|---|
| Operator `Sachkundenachweis` & 3-year `Fortbildung` | `PflSchG §9(1)`, `§9(4)` | `pflschg-gate.ts` | `POST /api/agronomy/pflschg-gate` | Blocks missing card ID or overdue 3-year 4-hour continuing-education certificate (warns <= 90 days) |
| Sprayer periodic inspection (`Gerätekontrolle`) | `PflSchG §16`, `PflSchGerätV §3` | `pflschg-gate.ts`, `nozzle-calibration.ts` | `POST /api/agronomy/pflschg-gate`, `POST /api/fleet/nozzle-calibration` | Blocks expired 6-semester (3-year) inspection sticker and nozzle wear > +/-10% or swath CV > 10% |
| BVL authorisation & 18-month `Aufbrauchfrist` | `(EC) 1107/2009` Art. 28/46, `PflSchG §12(5)` | `pflschg-gate.ts` | `POST /api/agronomy/pflschg-gate` | Validates `XXXXXX-XX` BVL format; blocks expired authorisations outside statutory 18-month use-up period and gives zero grace period on immediate health/environmental revocations |
| BVL `Auflagen` (`NT`, `NW`, `NW701/706`, `NW800`, `NG`, `SB`) | `PflSchG §12`, `PflSchAnwV §4a`, `GefStoffV` | `pflschg-gate.ts`, `prescriptions.ts`, `buffer-zones.ts` | `POST /api/agronomy/pflschg-gate`, `POST /api/security/prescriptions/verify`, `POST /api/agronomy/buffer-check` | Enforces JKI 50/75/90% nozzle class, >= 10 m waterway buffer (>= 5 m with permanent green strip), 20 m vegetated runoff strip on > 2% slopes, NW800 tile-drainage ban, NG groundwater ban, and SB operator PPE |
| Integrated Pest Management (IPM) threshold duty | `Dir. 2009/128/EC` Art. 14 / Annex III, `PflSchG §3` | `pflschg-gate.ts`, `weed-threshold.ts`, `resistance-guard.ts` | `POST /api/agronomy/pflschg-gate`, `POST /api/agronomy/weed-threshold`, `POST /api/agronomy/resistance-check` | Blocks chemical passes without verified scouting/economic damage threshold and checks HRAC resistance streaks |
| Sealed / non-agricultural surfaces & protected areas | `PflSchG §12(2)`, `PflSchAnwV §4` | `pflschg-gate.ts`, `prescriptions.ts` | `POST /api/agronomy/pflschg-gate`, `POST /api/security/prescriptions/verify` | Hard-blocks yards, roads, paths, NSG, Nationalparke, FFH, and WSG Zone I/II without written authority exemption |
| Aerial spraying prohibition & steep-slope derogation | `PflSchG §18(1)-(3)` | `pflschg-gate.ts`, `prescriptions.ts` | `POST /api/agronomy/pflschg-gate`, `POST /api/security/prescriptions/verify` | Prohibits aerial PPP by default; permits only with unexpired state derogation, qualifying terrain (`steep_vineyard` or `forestry_crown`), and >= 48 h advance notification |
| Pollinator protection (`B1`-`B4` & tank-mix synergism) | `BienSchV §2`, BVL `NB6611`-`NB6641` | `bee-protection-b1b4.ts`, `tank-mix.ts` | `POST /api/agronomy/bee-protection`, `POST /api/agronomy/tank-mix` | Blocks B1 on flowering/honeydew stands, enforces post-sunset until 23:00 on B2, escalates pyrethroid+azole / dual-insecticide mixes, and enforces 60 m hive consent |
| Microclimate drift & inversion lockouts | `PflSchG §3` Gute Fachliche Praxis | `spray-limits.ts`, `spray-compliance.ts`, `thermal-inversion-spray.ts` | `POST /api/agronomy/weather-window`, `POST /api/agronomy/thermal-inversion` | Shared unrounded limits: Delta-T 2 to 10 C, temp <= 25 C, RH 35 to 90%, wind <= 5 m/s, gusts <= 7 m/s, no surface inversion |
| Electronic Spray Journal & 30-day transfer deadline | `PflSchG §11`, `(EC) 1107/2009` Art. 67, `(EU) 2023/564` | `spray-compliance.ts`, `applications.ts` | `GET/POST /api/compliance/spray-journal` | Enforces 3-year year-end retention, EPPO crop & target organism codes, BVL number, FLIK/coords, type of use (`surface_treatment`, `seed_treatment`, `indoor_storage`), BBCH, B2 start time, total product quantity/unit, and flags electronic recording lag > 30 days (`lateElectronicEntries`) |
| PPP chemical store, WHG bunding, EN 1717 air gap & disposal | `TRGS 510`, `GefStoffV §8`, `WHG`, `PflSchG §§ 9, 12(5)`, `DIN EN 1717` | `ppp-storage.ts` | `POST /api/agronomy/ppp-storage-check` | Enforces locked `Sachkunde`-only access, original containers only, food/feed separation, sealed floor drains, >= 10% total / 100% largest container bund (100% in WSG), >= 5 C frost protection, current SDS, zero expired active stock, EN 1717 Cat. 5 fill air gap, and PAMIRA triple-rinse |
| EU/DE active-substance bans, glyphosate `§3b` & BVL `NT` matrix | `PflSchAnwV §§ 1-4, §3b`, `(EC) 1107/2009`, `BVL NT101-NT109` | `pflschanwv-substance.ts` | `POST /api/agronomy/substance-ban-check` | Hard-blocks banned EU/DE active substances, enforces German glyphosate pre-harvest desiccation / WSG / NSG / routine broadcast bans, and checks BVL NT101-NT109 terrestrial hedge/margin drift nozzle & 5 m zero-spray bands |
| BVL `NW605-642` water-body matrix & treated-seed Heubach dust | `BVL NW605-642`, `NW701/706`, `NH677-NH681`, `PflSchAnwV §4a` | `drift-water-matrix.ts` | `POST /api/agronomy/drift-water-matrix` | Resolves exact JKI nozzle-class aquatic buffer distances against the 10 m / 5 m statutory floor, checks 20 m slope runoff strips, requires JKI >= 90% pneumatic planter dust deflectors, enforces Heubach abrasion `<= 0.75 g/100k seeds`, and blocks treated-seed sowing above `5.0 m/s` wind |
| Integrated Pest Management (8 principles), FRAC/IRAC/HRAC & PPE | `PflSchG §3(1)`, `Dir. 2009/128/EC` Annex III, `EN 15695` Cat. 4, `BVL SB/SS/SF` | `ipm-compliance.ts` | `POST /api/agronomy/ipm-check` | Verifies preventive cultural measures, scouting, `Schadschwelle` economic threshold, non-chemical evaluation, blocks consecutive identical FRAC/IRAC/HRAC MoA applications, checks operator PPE & Cat. 4 cab filtration, and enforces worker re-entry notices |
| PPP `Indikationszulassung`, `Aufbrauchfrist`, Art. 53, `GP`-number & Organic | `PflSchG §§ 12, 22(2), 46`, `(EC) 1107/2009` Art. 46/53, `(EU) 2018/848`, `2021/1165` | `ppp-authorisation.ts` | `POST /api/agronomy/ppp-authorisation-check` | Blocks crop/target indication mismatches lacking `§22(2)` permit, expired `Aufbrauchfrist` or 0-day hazard revocations, expired 120-day Art. 53 derogations, parallel imports lacking BVL `GP`-number, and non-Annex-I inputs on certified organic parcels |
| EU MRL residues, baby-food `0.01 mg/kg` cap & `RASFF` Art. 19 withdrawal | `(EC) 396/2005` Art. 18, `(EC) 178/2002` Art. 18-19, `(EU) 2016/127` | `mrl-residue-compliance.ts` | `POST /api/agronomy/mrl-residue-check` | Blocks produce exceeding EU MRL or default `0.01 mg/kg` LOQ for unauthorised actives and baby-food contracts, flags `> 100%` ARfD for mandatory Art. 19 RASFF withdrawal, and enforces one-step-back/forward traceability |
| German `DüV §13a` Nitrate Red Zones (`Rote Gebiete`) & `Sperrfrist` | `DüV §§ 4, 5, 6(8), 13a(2)` | `duev-red-zone-compliance.ts` | `POST /api/agronomy/duev-red-zone-check` | Enforces mandatory `-20%` N demand deduction, parcel-level `170 kg N/ha` organic cap, manure lab analysis, annual `Nmin`, catch crops before spring crops, frozen/snow/waterlogged soil bans, slope waterway buffers, and winter `Sperrfristen` |
| Hazardous PPP disposal (`AVV 02 01 08*`), `PAMIRA` & `WHG` rinsate | `PflSchG §12(5)`, `KrWG §28`, `AVV 02 01 08*`, `WHG §§ 32, 48` | `ppp-disposal-and-empties.ts` | `POST /api/agronomy/ppp-disposal-check` | Enforces physical quarantine & certified hazardous-waste receipts for expired/revoked PPP, `PAMIRA` triple-rinse empty-container return (banning burning/municipal trash), and 1:10 in-field rinsate dilution or closed `Phytobac` (blocking yard/ditch discharge) |
| EU CAP 2023-2027 `GLÖZ` / `GAEC` 1-8 cross-compliance conditionality | `Reg. (EU) 2021/2115` Annex III, `GAPKondG`, `GAPKondV` | `gaec-cap-conditionality.ts` | `POST /api/agronomy/gaec-cap-check` | Checks permanent grassland (`GLÖZ 1`), peatland drainage (`GLÖZ 2`), `>= 3 m` waterway buffer (`GLÖZ 4`), `KWasser1/2` winter ploughing ban (`GLÖZ 5`), `>= 80%` winter soil cover (`GLÖZ 6`), crop rotation (`GLÖZ 7`), and landscape/hedge protection (`GLÖZ 8`) |
| EU Plant Passports, quarantine pests, `Nachbau` & `BNatSchG §40` biocontrol | `Reg. (EU) 2016/2031` Art. 14/69/79, `SaatG`, `SortG §10a`, `BNatSchG §40` | `seed-and-biocontrol-compliance.ts` | `POST /api/agronomy/seed-biocontrol-check` | Verifies 3-year EU Plant Passport archiving, immediate `Pflanzenschutzdienst` reporting & halt on quarantine pests, bans hybrid farm-saved seed (`Nachbau`), and blocks non-indigenous biocontrol release without `§40` permit |
| Drinking-Water Protection Areas (`WSG` Zones I, II, III & `SchALVO`) | `German WHG §§ 51, 52`, State `WSG-VO`, `SchALVO` | `water-protection-wsg-check.ts` | `POST /api/agronomy/wsg-protection-check` | Hard-blocks all agriculture in Zone I (`Fassungsbereich`), slurry/grazing/field-edge clamps in Zone II, and `W-Auflage` / `NG` groundwater-restricted PPPs in Zones II-III, while flagging `> 45 kg/ha` autumn residual nitrate |
| Pre-harvest (`PHI`) & re-entry (`REI`) lockouts | `(EC) 1107/2009`, `PflSchG` | `phi-rei-lockout.ts` | `GET/POST /api/agronomy/phi-rei` | Blocks human scouting during REI, livestock herding during grazing ban, and harvest lot sale clearance during PHI |

## 3. Strict German `TierSchG` & EU Animal Welfare Compliance

Governing law: German Animal Welfare Act (`Tierschutzgesetz - TierSchG §§ 1, 2,
3, 5, 11, 17`), Farm Animal Keeping Ordinance (`TierSchNutztV §§ 3-11, 16-19`),
Animal Transport Ordinance (`TierSchTrV §§ 9-10`), EU Council Regulation
`(EC) 1/2005` (livestock transport), Directives `98/58/EC`, `2007/43/EC`
(broilers), and `2008/120/EC` (swine), German `TierHaltKennzG`, Federal Hunting
Act (`BJagdG §§ 1, 23`), Federal Nature Conservation Act (`BNatSchG §44`), and
Veterinary Medicinal Products Act (`TAMG` / `(EU) 2019/6`).

### `TierSchG` and wildlife welfare control matrix

| Legal requirement | Statutory citation | Enforcing engine | Endpoint | Fail-closed rule |
|---|---|---|---|---|
| Keeper `Sachkunde`, daily inspection, sick pen & barn backup alarms | `TierSchG §2`, `TierSchNutztV §§ 3(4), 4` | `tierschg-compliance.ts` | `POST /api/herding/tierschg-audit` | Blocks missing keeper competence, missed daily physical inspection, missing sick pen/vet protocol, or untested alarm/backup power in mechanically ventilated barns |
| Prohibition on electric prods, pain-inducing devices & overexertion | `TierSchG §3 Nr. 1, 1b, 11` | `tierschg-compliance.ts`, `envelope.ts`, `distress.ts`, `welfare-report.ts` | `POST /api/herding/tierschg-audit`, `POST /api/herding/preflight`, `GET /api/herding/{id}/welfare-report` | Hard-blocks electric prods (`Elektrotreiber`) and shock collars; enforces species/life-stage standoff, speed, acoustic SPL, THI heat ceiling, cumulative stress budget, and mandatory human authorisation + live abort |
| Anaesthesia & analgesia for painful interventions | `TierSchG §5(1)`, `§5(3) Nr. 1a` | `tierschg-compliance.ts` | `POST /api/herding/tierschg-audit` | Hard-blocks piglet castration (banned without anaesthesia since 1 Jan 2021), dehorning, or docking without verified anaesthesia and post-operative analgesia |
| Commercial third-party animal-handling permit | `TierSchG §11` | `tierschg-compliance.ts` | `POST /api/herding/tierschg-audit` | Blocks commercial third-party herding/handling without a valid, unexpired `Veterinäramt` §11 permit |
| Calf housing & permanent tethering bans | `TierSchNutztV §§ 6, 9, 10, 11`, `TierSchG §2` | `tierschg-compliance.ts`, `calf-colostrum.ts` | `POST /api/herding/tierschg-audit`, `POST /api/herding/calf-colostrum` | Blocks individual pens > 8 weeks, floor below 1.5/1.7/1.8 m^2, lack of visual/tactile contact, missing roughage/iron from day 8, and year-round permanent tethering |
| Pre-mowing fawn rescue (`Kitzrettung`) due diligence & release | `TierSchG §§ 1, 17`, `BJagdG §§ 1, 23` | `kitzrettung.ts` | `POST /api/wildlife/kitzrettung-audit`, `POST /api/wildlife/rescue-links` | Enforces <= 4-hour thermal-search-to-mowing freshness window (`reSearchRequired` if stale), >= 95% coverage, 0 unresolved hotspots, `Jagdpächter` notification, scent-free handling, inside-out mowing guidance, and post-mowing basket release <= 4 h; emits SHA-256 `TierSchG-Kitzrettung-Proof-v1` |
| Strictly protected predators & wildlife deterrence | `BNatSchG §44(1) Nr. 2`, Habitats Dir. Annex IV | `deterrence.ts` | `POST /api/security/triggers` | Locks `raptor` to `standoff_observation_only` (0 dB, no spotlight, no pursuit) unconditionally, and locks `wolf` to `standoff_observation_only` unless an explicit written regional permit is recorded; enforces breeding-season locks and `Nachtruhe` acoustic shaping |
| Species-specific barn & transport welfare | `EU Reg. 1/2005`, `TierSchTrV`, `2007/43/EC`, `2008/120/EC`, `TAMG` | `livestock-transport.ts`, `poultry-welfare.ts`, `swine-welfare.ts`, `veterinary-withdrawal.ts` | `POST /api/herding/transport-check`, `/poultry-welfare`, `/swine-welfare`, `GET/POST /api/herding/veterinary` | Enforces floor density, heat/cold bans, 28-day DE calf transport minimum, 4.5 h slaughter heat cap, NH3/CO2/H2S limits, ASF locks, and 5-year TAMG withdrawal records |
| Dairy & beef cattle barn/pasture welfare & `Kuhtrainer` ban | `TierSchG §§ 2, 3 Nr. 11`, `BMEL Leitlinien Rinderhaltung` | `cattle-welfare.ts` | `POST /api/herding/cattle-welfare` | Enforces >= 1:1 cubicle-to-cow ratio, deep-straw calving boxes >= 10 m^2, <= 20 cows/trough, mandatory pasture shade (>= 25 C) / winter shelter (<= 0 C), hard ban on `Kuhtrainer` electric cow trainers, and > 10% lameness intervention |
| Non-ambulatory transport ban, emergency slaughter & euthanasia | `Reg. (EC) 1099/2009`, `Reg. 1/2005`, `Reg. 853/2004`, `TierSchG §§ 4, 4a` | `emergency-slaughter.ts` | `POST /api/herding/emergency-slaughter-check` | Hard-blocks live transport of non-ambulatory ("downer") animals; enforces `Sachkundenachweis Schlachten/Töten`, effective stunning + immediate backup stunner, unconsciousness check before bleeding, and food-chain emergency slaughter ante-mortem vet cert + TAMG clearance + <= 2 h transit |
| Wild bird deterrence & nesting/SPA habitat protection | `BNatSchG §§ 39(5), 44(1), 45(7)`, `EU Birds Dir. 2009/147/EC` | `bird-deterrence-compliance.ts` | `POST /api/wildlife/bird-deterrence-check` | Hard-blocks lethal/capture methods, strictly protected bird groups (raptors, cranes, storks, ground-nesters) without `§45(7)` derogation, active nesting disturbance, SPA/wetland deterrence without consent, pyrotechnics in 1 Mar-30 Sep breeding window, and night acoustics < 500 m from dwellings |
| Sow farrowing pens, 5-day crate limit & tail-docking ban | `TierSchNutztV §§ 24, 28, 30`, `Dir. 2008/120/EC`, `TierSchG §6` | `sow-farrowing-welfare.ts` | `POST /api/herding/sow-welfare` | Enforces `>= 6.5 m^2` free-farrowing pens, `<= 5 days` crate confinement, abolished mating crates (`>= 5.0 m^2/sow` group), `>= 28 d` weaning (21 d dedicated rearing), nest-building material, and strict ban on routine tail-docking without annual `Tierhaltererklärung` + risk remediation |
| Mutilation/chick-culling bans, calf §11 & 7-day HIT traceability | `TierSchG §§ 4c, 5, 6`, `TierSchNutztV §11`, `ViehVerkV §§ 27, 29, 32`, `(EU) 2016/429` | `livestock-mutilation-and-traceability.ts` | `POST /api/herding/mutilation-traceability-check` | Hard-blocks male chick culling (`§4c`), hen beak trimming, unanaesthetised piglet castration/calf disbudding/lamb docking; enforces calf day-1 water, day-8 roughage, `>= 6.0 mmol/L` haemoglobin, 7-day ear-tagging & HIT-Datenbank reporting, and current `Bestandsregister` |
| Livestock transport fitness, `TierSchTrV §10` & thermal ceiling | `Reg. (EC) 1/2005` Annex I & Art. 17(2), `TierSchTrV §10` | `livestock-transport-fitness.ts`, `livestock-transport.ts` | `POST /api/herding/transport-fitness-check` | Blocks unfit/late-gestation (`>= 90%`) / `< 7 d` post-partum / unhealed-navel animals, calves `< 28 d` within Germany (unless a farmer's own within 50 km), domestic slaughter journeys `> 8 h` (`> 4.5 h` above 30 C), journeys over 8 h without Type 2 vehicle and haulier, loading above 30 C without climate control or above 35 C at all, missing Type 1/2 authorisation, driver `Befähigungsnachweis`, or TRACES `Fahrtenbuch` |
| `TierHaltKennzG` Levels 1-5 & `TierSchNutztV` barn climate/daylight | `TierHaltKennzG §§ 4-11`, `TierSchNutztV §§ 3(4), 14, 22, 26` | `tierhaltkennzg-and-barn-climate.ts` | `POST /api/herding/tierhaltkennzg-check` | Verifies state authority `Kennnummer`, tier space/outdoor/organic eligibility (`Stall` through `Bio`), `NH3 <= 20 ppm`, `CO2 <= 3000 ppm`, `H2S <= 5 ppm`, `>= 80 lux` for `>= 8 h/d`, noise `<= 85 dB(A)`, and 30-day backup-power/alarm test |
| `TAMG §58` antimicrobial benchmarking, `TÄHAV §12c` & `SchwHaltHygV` | `TAMG §§ 54-58`, `(EU) 2019/6`, `(EU) 2022/1255`, `TÄHAV §12c`, `SchwHaltHygV` | `herd-biosecurity-and-antimicrobial.ts` | `POST /api/herding/biosecurity-antimicrobial-check` | Flags therapy frequency above BVL `Kennzahl 1/2` (mandatory written action plan above Q3), hard-blocks human reserve antimicrobials & routine group prophylaxis, requires `TÄHAV §12c` antibiogram for 3rd/4th-gen cephalosporins/fluoroquinolones, and checks hygiene lock & 21-day quarantine |
| Year-round outdoor pasture keeping (`Freilandhaltung`) & fencing | `TierSchG §2`, `BMEL Leitlinien Rinder-/Pferdehaltung` | `pasture-and-outdoor-welfare.ts` | `POST /api/herding/pasture-welfare-check` | Enforces daily inspection, frost-free water, windproof shelter & dry lying area for all animals in cold/wet weather, heat shade (`>= 25 C`), toxic-plant sweep (`Jakobskreuzkraut`/`Ahorn`), equine barbed-wire ban, and `<= 15 cm` mud depth |
| Wildlife-safe mowing execution, cutting height & ASF harvest notice | `BNatSchG §§ 39, 44`, `BJagdG §1`, `TierSchG §§ 1, 17`, `SchwPestV` | `wildlife-corridor-and-mowing.ts` | `POST /api/wildlife/mowing-corridor-check` | Blocks outside-in spiral mowing, night mowing, cutting height below `7 cm` (`10 cm` wet/biodiversity meadows), rotary conditioners in biodiversity meadows, and unnotified maize/rapeseed harvests in wild-boar/ASF zones |
| Apiary registration, `AFB` health cert, `Sperrbezirk` & `Varroa` duty | `BienSeuchV §§ 1a, 5, 11, 15`, `TierGesG §4`, `TAMG` | `beekeeping-and-pollinator-law.ts` | `POST /api/herding/beekeeping-compliance-check` | Enforces `Veterinäramt`/`Tierseuchenkasse` registration, <= 9-month AFB `Gesundheitszeugnis` for migratory beekeeping, strict `Sperrbezirk` movement bans, immediate disease reporting, and authorised annual *Varroa* treatments |
| Sheep/goat shearing, footrot, `TierSchHuV` dogs, wolf fence & `ViehVerkV §34` | `TierSchG §2`, `TierSchHuV`, `BGB §833`, `ViehVerkV §§ 26, 34` | `sheep-goat-shearing-and-predator.ts` | `POST /api/herding/small-ruminant-welfare-audit` | Enforces annual wooled-sheep shearing, footrot eradication plan above 5% lameness, `>= 90 cm / >= 4000 V` closed wolf-protection fences, guardian-dog shelter & footpath signs, 9-month electronic double ID, and Jan-1 HIT `Stichtagsmeldung` |

## 4. Strict GDPR (`(EU) 2016/679`) & German `BDSG` Compliance

Governing law: Regulation `(EU) 2016/679` (GDPR Articles 5, 6, 7, 12-22, 25,
28, 30, 32, 33-36, 44-49, 77) and German Federal Data Protection Act (`BDSG §4`
video surveillance and DSK `Orientierungshilfe Videoüberwachung`).

### GDPR and `BDSG` control matrix

| Legal requirement | Statutory citation | Enforcing engine | Endpoint | Fail-closed rule |
|---|---|---|---|---|
| Right of Access & Data Portability with Art. 15(1) disclosures | `GDPR Art. 15`, `Art. 20` | `account-gdpr.ts`, `account-export.ts` | `GET /api/account/gdpr-export` | Exports every holding category recursively with secret/credential redaction, mandatory `art15Disclosures` (purposes, recipients, retention criteria, rights, Art. 22 & Ch. V notices), and SHA-256 integrity digest |
| Right to Erasure with statutory retention overrides | `GDPR Art. 17`, `Art. 17(3)(b)/(e)` | `account-erasure/*`, `account-gdpr.ts` | `POST /api/account/gdpr-erasure`, `POST /api/account/delete` | Erases all non-statutory data and detached holdings; strips personal identifiers on statutory spray, fertiliser, flight, occurrence, veterinary, AI Act, breach, and DSAR records until statutory expiry; preserves Legal Holds |
| DSAR 1-month SLA & Restriction of Processing | `GDPR Art. 12(3)`, `Art. 15-22`, `Art. 18` | `gdpr-governance.ts` | `GET/POST /api/security/gdpr/dsar` | Tracks all Chapter III rights (`access`, `rectification`, `erasure`, `restriction`, `portability`, `objection`, `automated_decision_review`), enforces 1-month SLA (3 months only with documented complexity reason), flags overdue requests, and tracks active Art. 18 processing restrictions |
| Personal data breach 72-hour notification register | `GDPR Art. 33`, `Art. 34` | `gdpr-governance.ts` | `GET/POST /api/security/gdpr/breaches` | Triages CIA impact and encryption (`Art. 34(3)(a)`), sets exact 72-hour supervisory deadline, requires `lateNotificationReason` if past 72 h, tracks Art. 34 subject notice, and preserves Art. 33(5) permanent register |
| Mandatory DPIA & Prior Consultation gate | `GDPR Art. 35`, `Art. 36`, `BDSG §4` | `gdpr-governance.ts`, `privacy.ts` | `POST /api/security/gdpr/dpia` | Evaluates Art. 35(3)(c) systematic perimeter/aerial monitoring triggers, verifies TOMs (geofence clipping, privacy masks, EXIF stripping, <= 72 h purge, BDSG §4 signage, encryption, DPO consultation, HITL), and flags `priorConsultationArt36Required` when residual risk stays high |
| Record of Processing Activities (RoPA) | `GDPR Art. 30(1)` | `gdpr-governance.ts` | `GET /api/security/gdpr/ropa` | Generates SHA-256 sealed Art. 30 controller register covering authentication, aviation scouting, plant protection, livestock/Kitzrettung, and perimeter security with lawful bases, TOMs, and retention schedules |
| Processor AVV & Chapter V international transfer audit | `GDPR Art. 28`, `Art. 32`, `Art. 44-49` | `gdpr-governance.ts` | `POST /api/security/gdpr/transfer-audit` | Blocks processors missing signed Art. 28 AVV, verified Art. 32 TOMs, or subprocessor disclosure; blocks non-EEA transfers lacking Art. 45 adequacy, Art. 46 EU SCCs + Schrems II Transfer Impact Assessment (TIA), or Art. 47 BCRs |
| Privacy by Design, EXIF stripping & `BDSG §4` video controls | `GDPR Art. 5`, `Art. 25`, `BDSG §4` | `privacy.ts`, `evidence-sanitizer.ts`, `PurgeExpiredSecurityClips` | `POST /api/security/evidence/sanitize`, `POST /api/security/permits` | Strips EXIF/XMP/IPTC GPS metadata from JPEG/PNG/WebP uploads, clips imagery to field boundaries, enforces SHA-256 signed hardware `privacy_masks` over public roads/neighbours, verifies BDSG §4 layered signage, and auto-purges clips after 72 h (max 168 h routine ceiling) with deletion receipts |
| Hash-chained consent ledger & differential privacy | `GDPR Art. 7`, `Art. 5(1)(c)` | `consent-siem.ts`, `coop-privacy.ts` | `POST /api/security/consents`, `POST /api/security/coop-benchmarks` | Cryptographically chains consent grants and withdrawals outside eviction windows; enforces `k >= 5` + Laplace differential privacy on cooperative benchmarks |
| 3-step Legitimate Interest Assessment (`LIA`) | `GDPR Art. 6(1)(f)`, `Recital 47`, `Art. 21` | `gdpr-extended.ts` | `POST /api/security/gdpr/lia` | Enforces purpose specificity, necessity/minimisation test, reasonable expectations, Art. 13 transparency, Art. 21 objection mechanism, and masks/short retention for public/vulnerable subjects |
| Mandatory DPO designation & independence check | `GDPR Art. 37-39`, `German BDSG §38(1)` | `gdpr-extended.ts` | `POST /api/security/gdpr/dpo-check` | Triggers mandatory DPO at >= 20 automated-data staff OR any DPIA-requiring activity regardless of headcount; blocks owner/director/IT-head self-auditing conflict (`Art. 38(6)`); verifies publication & authority filing (`Art. 37(7)`) |
| Employee & seasonal-crew privacy / anti-surveillance | `GDPR Art. 88`, `BDSG §26`, `BetrVG §87(1) Nr. 6` | `gdpr-extended.ts` | `POST /api/security/gdpr/employee-privacy` | Hard-blocks covert employee monitoring, continuous GPS performance profiling, and mandatory biometrics without non-biometric alternative; requires pre-shift Art. 13 notice and works-council agreement where a Betriebsrat exists |
| Layered `BDSG §4(2)` entrance signage generator | `BDSG §4(2)`, `GDPR Art. 13`, DSK guidance | `gdpr-extended.ts` | `GET /api/security/gdpr/signage` | Emits SHA-256 sealed multi-lingual (`de`/`en`/`nl`) printable entrance signage directly from the holding's live retention hours, privacy mask count, zone digest, and DPO contact |
| Data minimization, pseudonymization & WP216 anonymization audit | `GDPR Art. 5(1)(c)/(e)`, `Art. 4(5)`, `Art. 9`, WP216 | `gdpr-minimization.ts` | `POST /api/security/gdpr/minimization-audit` | Scans dataset schemas for prohibited direct PII, enforces optical bystander blurring & EXIF stripping, blocks Art. 9 data in analytics/ML, verifies `k >= 5` / key-separated pseudonymization, and blocks indefinite (`0`-day) retention |
| Consent validity (`Art. 7/8`) & automated decisions (`Art. 22`) | `GDPR Art. 7(1)-(4)`, `Art. 8`, `Art. 22(1)-(4)`, `Art. 13(2)(f)` | `gdpr-consent-art22.ts` | `POST /api/security/gdpr/consent-art22-audit` | Blocks bundled/pre-ticked consent, withdrawal friction, unlogged consent proof, minor age < 16 (DE), and solely automated legal/significant decisions without Art. 22(2) basis, human review, contestability, and logic disclosure |
| Technical & Organisational Measures (`Art. 32`) & Joint Control (`Art. 26`) | `GDPR Art. 32(1)(a)-(d)`, `Art. 26(1)-(3)` | `gdpr-toms-art26.ts` | `POST /api/security/gdpr/toms-art26-audit` | Verifies encryption at rest, TLS 1.3, MFA/passkeys, least-privilege RBAC, <= 90-day backup restore drill, <= 14-day critical patch SLA, annual audit, and signed Art. 26 joint-controllership allocation & essence disclosure |
| `TDDDG §25` cookie/terminal storage & `GDPR Art. 13/14` notices | `German TDDDG §25`, `ePrivacy Art. 5(3)`, `GDPR Art. 13, 14` | `gdpr-tdddg-cookies.ts` | `POST /api/security/gdpr/tdddg-cookie-audit` | Blocks non-essential cookies/third-party trackers loaded before opt-in, enforces equal Layer 1 "Reject All" button, verifies all Art. 13 privacy disclosures, and enforces 30-day Art. 14 indirect-collection source notice |
| EU AI Act (`2024/1689`) x GDPR joint governance & Art. 5 prohibitions | `EU AI Act Art. 5, 6, 10, 12, 14, 26(7), 50`, `GDPR Art. 22, 35` | `gdpr-ai-act-interface.ts` | `POST /api/security/gdpr/ai-act-interface-audit` | Hard-blocks workplace emotion recognition, untargeted facial scraping, and public real-time biometric ID (`Art. 5`, in force since 2 Feb 2025); enforces Annex I high-risk 6-month logging, physical stop/oversight, worker notice, bias audit, and Art. 50 AI disclosure |
| EU Data Act (`2023/2854`) connected machinery access & switching | `EU Data Act Art. 3, 4, 5, 23-29`, `GDPR Art. 6` | `gdpr-eu-data-act.ts` | `POST /api/security/gdpr/eu-data-act-audit` | Verifies free machine-readable telemetry access by design, independent third-party portability, GDPR Art. 4(12) primacy for mixed personal data, `<= 60 d` switching notice, `<= 30 d` transition, and zero exit fees from 12 Jan 2027 |
| EU `NIS2` (`2022/2555`) / `BSIG` cyber incident & GDPR Art. 33 sync | `NIS2 Art. 21, 23`, `BSIG`, `GDPR Art. 33` | `gdpr-nis2-incident.ts` | `POST /api/security/gdpr/nis2-incident-audit` | Checks food-production important-entity thresholds (`>= 50` staff or `>= 10M EUR`), Art. 21 MFA/immutable backups/supply-chain risk, 24 h / 72 h / 30 d BSI reporting deadlines, and parallel 72 h GDPR Art. 33 personal-data breach notification |
| Multi-tier subprocessor chain, change notice & Art. 28(4) flow-down | `GDPR Art. 28(2), 28(3)(g), 28(4)`, `Art. 44` | `gdpr-subprocessor-chain.ts` | `POST /api/security/gdpr/subprocessor-chain-audit` | Requires prior written authorisation, >= 14 d (30 d best-practice) subprocessor change-objection notice, full primary-processor liability, end-of-contract deletion/return, flow-down AVVs, and Chapter V safeguards at every tier |
| Retention vs. erasure & Legal-Hold proportionality (`AO §147` / `BDSG §4`) | `GDPR Art. 5(1)(e), 17(3)(b)/(e), 18`, `AO §147`, `GoBD`, `BDSG §4` | `gdpr-retention-legal-hold.ts` | `POST /api/security/gdpr/retention-legal-hold-audit` | Resolves premature deletion vs. over-retention across CCTV (7 d), HR (180 d), `PflSchG` (3 yr), `TAMG` (5 yr), `DüV` (7 yr), and `AO §147` (8-10 yr), requires case refs on Legal Holds, flags closed-case holds for purge, and locks statutory overrides to archive-only |

## 5. Statutory Retention & Erasure Precedence Schedule

Defined centrally in `app/Support/statutory-retention.ts`, enforced nightly by
`RunRetentionSweep` and `PurgeDetachedHoldings`, and honoured by GDPR Art. 17
account erasure (`app/Support/account-erasure/holding-kv.ts`):

| Record category | Minimum retention | Counting rule | Statutory basis |
|---|---|---|---|
| Perimeter security clips & triggers | 0 days (auto-purge at **72 hours**, max 168 h routine) | From capture (`PurgeExpiredSecurityClips` hourly) | `BDSG §4`, `GDPR Art. 5(1)(e)` (exempt only under active Legal Hold `Art. 17(3)(e)`) |
| Kitzrettung volunteer rescue links | Auto-expire **<= 24 hours** | From link creation | `GDPR Art. 5(1)(e)` data minimisation |
| Automated AI decision ledger | **6 months** (184 days) | From decision timestamp | `EU AI Act (Reg. 2024/1689)` Art. 12 & 26(6) |
| Plant-protection spray journal (`Spritzbuch`) | **3 years after year-end** (31 Dec + 3 yr) | End of application year | `PflSchG §11`, `Reg. (EC) 1107/2009` Art. 67, `Reg. (EU) 2023/564` |
| Drone flight logs (`blackbox`) | **3 years** (1096 days) | From flight date | `Reg. (EU) 2019/947` `UAS.SPEC.050(1)(g)` & EASA AMC |
| Mandatory aviation occurrence reports | **3 years** (1096 days) | From occurrence date | `Reg. (EU) 376/2014` & `Reg. (EU) 2019/947` Art. 19(2) |
| GDPR consent & DSAR accountability records | **3 years after year-end** | End of record year | `GDPR Art. 7(1)`, `Art. 12`, German `BGB §195` |
| Kitzrettung `TierSchG` due-diligence proofs | **3 years after year-end** | End of mowing year | `TierSchG §§ 1, 17`, German `BGB §195` |
| Veterinary treatments (`TAMG` / `Abgabebeleg`) | **5 years** (1827 days) | From administration date | `Reg. (EU) 2019/6` Art. 108(5), `THAMNV §1(1)` |
| GDPR personal data breach register | **5 years** (1827 days) | From awareness date | `GDPR Art. 33(5)` & `Art. 5(2)` accountability |
| Fertiliser application records (`DüV`) | **7 years after year-end** (31 Dec + 7 yr) | End of fertilising year | `DüV §10(4)` |

On an active holding, statutory farm and regulatory records remain accessible
as historical records up to the 10-year live holding ceiling
(`LIVE_HOLDING_CEILING_DAYS`, 3,653 days), except the automated AI decision
ledger (`ai_decision`), which enforces a 5-year (`1,825`-day) live ceiling.
Once an account is erased under GDPR Art. 17, direct personal identifiers are
scrubbed and detached statutory records are automatically purged as soon as
their legal minimum expires.

## 6. Mandatory Deadlines & Operational Runbooks

| Deadline | Domain | Legal obligation | Platform tracking |
|---|---|---|---|
| **<= 4 hours** | `TierSchG` / `Kitzrettung` | Start mowing within 4 hours of thermal search completion and release any boxed fawn within 4 hours after mowing | `POST /api/wildlife/kitzrettung-audit`, `confirmFawnReleased()` |
| **>= 48 hours advance** | `PflSchG §18` | Notify responsible authority and neighbours before any authorised aerial PPP application | `POST /api/agronomy/pflschg-gate`, `POST /api/security/prescriptions/verify` |
| **<= 72 hours** | EU Aviation (`376/2014`) | File mandatory occurrence report to LBA / ECCAIRS 2 for injury, AIRPROX, flyaway, C2/FTS loss, or battery thermal runaway | `GET/POST /api/fleet/occurrences`, `GET /api/compliance/export` |
| **<= 72 hours** | GDPR (`Art. 33`) | Notify competent supervisory authority of a qualifying personal data breach (or document `lateNotificationReason`) | `GET/POST /api/security/gdpr/breaches`, `GET /api/compliance/export` |
| **<= 72 hours** | GDPR / `BDSG §4` | Automatically purge routine perimeter security clips unless frozen under Legal Hold | `PurgeExpiredSecurityClips` (hourly) |
| **<= 7 days** | `BJagdG §34` | Report wildlife crop damage (`Wildschaden`) to municipality/hunting cooperative | `POST /api/agronomy/damage-claim` |
| **<= 30 days** | Plant Protection (`2023/564`) | Transfer field spray notes into electronic machine-readable spray journal (mandatory from 1 Jan 2027) | `GET /api/compliance/spray-journal` (`lateElectronicEntries`) |
| **<= 1 month** | GDPR (`Art. 12(3)`) | Respond to data subject rights requests (`Art. 15-22`); notify within 1 month if extending by 2 months for complex requests | `GET/POST /api/security/gdpr/dsar`, `GET /api/compliance/export` |
| **Every 3 years** | Plant Protection (`PflSchG §§ 9, 16`) | Renew 4-hour `Sachkunde Fortbildung` and periodic sprayer `Gerätekontrolle` sticker | `POST /api/agronomy/pflschg-gate` |
| **Every 5 years** | EU Aviation (`UAS.OPEN.070`) | Renew EASA remote pilot competency certificate (`A1/A3`, `A2`, `STS`) | `POST /api/fleet/easa-operation-check`, `GET /api/fleet/summary` |

## Automated CI & Runtime Regulatory Monitoring

- **`./buddy compliance:audit [--json]` / `./buddy ops:readiness` / `GET /api/compliance/scorecard`:** Evaluates every live holding across all four pillars (EU Aviation, Plant Protection, `TierSchG`, GDPR/`BDSG`), including pending EU AI Act Art. 14 high-risk reviews, active Kitzrettung rescue and post-mowing release progress, stale DPIAs (`> 3 years`, GDPR Art. 35(11)), and tamper-evident audit-chain verification (`verifyHoldingAuditChain`). Produces a 0-100 score, blocking findings, warnings, and a SHA-256 sealed `OpenFarming-Compliance-Scorecard-v1` digest; `compliance:audit --json` emits machine-readable CI output and exits non-zero on any `non_compliant` pillar or broken audit chain, while `ops:readiness` reports holding compliance and alerts immediately on any broken `holding-audit` hash chain during deploy checks.
- **Hard Runtime Dispatch & Preflight Enforcement:** `POST /api/security/preflight` (`CyberPhysicalPreflightAction`), `POST /api/herding/preflight` (`HerdingPreflightAction`), `POST /api/herding/{id}/start` (`HerdingStartAction`), and autonomous drone check-in (`app/Support/drone/dispatch.ts`) fail closed on active EASA occurrence aircraft groundings (`launchHold`), expired Specific-category SORA permits, and overdue mandatory 72-hour ECCAIRS 2 occurrence filings. `ScheduleCapabilityFlights` pauses automated capability flight scheduling for any holding with an expired SORA permit or overdue 72-hour EASA occurrence report. `POST /api/security/prescriptions/verify` writes a tamper-evident `holding-audit` entry on every cleared or refused variable-rate spray prescription.
- **Daily Statutory Deadline Watchdog (`RunWave9ComplianceWatchdog`):** Runs daily across all live holdings to escalate overdue or <= 24 h 72-hour EASA occurrences (`Reg. (EU) 376/2014`), overdue or <= 24 h 72-hour GDPR Art. 33/34 personal data breaches, overdue or <= 5-day 1-month GDPR Art. 12(3) DSARs, active Art. 18 processing restrictions, pending EU AI Act Art. 14 high-risk reviews, unreleased Kitzrettung fawns, PHI/REI lockouts, TAMG vet withdrawals, water quotas, edge key ages, and audit chain integrity, emailing the holding owner once per reached escalation stage via `tellOwnerOnce()`.
- **Farmer Console, Volunteer UI & GDPR Art. 18 Runtime Guards:** `/dashboard/security` displays the live four-pillar Compliance Scorecard, one-click full Compliance Archive export (`/api/compliance/export`), Art. 30 RoPA JSON export, printable A4 `BDSG §4(2)` entrance signage (`?format=html`), and Art. 33/34 breach + Art. 15-22 DSAR ledgers with inline authority-filing, subject-notification, DSAR status, and GDPR Art. 18 restriction controls (each write hash-chained to `holding-audit`). `/dashboard/fleet` displays the EASA 72-hour occurrence log, ECCAIRS 2 JSON export (`?format=eccairs`), inline ECCAIRS filing form (`mark_reported`), and inspector grounding-release form. `/dashboard/sustainability` offers both CSV and machine-readable JSON (`Reg. (EU) 2023/564`) spray-journal downloads and flags incomplete entries or entries recorded past the 30-day electronic transfer limit. `/dashboard/fields` shows both rescued and post-mowing released fawn counts on active Kitzrettung links, while `/rescue/{token}` lets volunteers confirm both pre-mowing rescue and post-mowing basket release (`action=release`). Both `SendWeeklyHoldingDigest` and routine non-safety alert emails in `app/Support/notifications/alerts.ts` enforce active GDPR Art. 18 processing restrictions (preserving emergency life-safety and duress alerts under GDPR Art. 18(2)), and `GET /api/account/gdpr-export` logs an accountability audit entry on every download.
- **`./buddy security:sunset-audit` / `GET /api/security/policy-sunsets`:** Continuously tracks 12 EU and German regulatory enforcement milestones including EASA `(EU) 2019/947` class marks, Implementing Reg. `(EU) 2023/564` PPP content (2026) and electronic format (2027), EU Data Act `(EU) 2023/2854` cloud switching (12 Jan 2027), EU Machinery Regulation `(EU) 2023/1230` (20 Jan 2027), EU Battery Regulation `(EU) 2023/1542` Digital Battery Passport (18 Feb 2027), EU AI Act `(EU) 2024/1689`, EU CRA, F-Gas `2024/573`, `TierSchG §5(3)`, `TierSchNutztV §45(11a)` sow mating-crate transition (9 Feb 2029), and legacy TLS 1.1 removal.
- **`GET /api/compliance/export` (Archive v2):** Compiles a single SHA-256 sealed Regulator & Insurer Compliance Archive uniting the four-pillar `complianceScorecard`, `DüV` totals, `TierSchG §3` herding audits, Kitzrettung rescue and release progress, SORA/DPIA/BDSG §4 status, weekly readiness drill, audit-chain integrity proof (`verifyHoldingAuditChain`), EU AI Act governance summary, full GDPR Art. 30 RoPA, structured `BDSG §4(2)` signage metadata, ECCAIRS 2 ADREP occurrence export, and full GDPR Art. 33/34 breach and Art. 15-22 DSAR SLA registers, while recording an audit entry on every export.

### Example: live compliance scorecard & fail-closed gate

Fetching `GET /api/compliance/scorecard` returns the four-pillar summary and
its SHA-256 seal:

```json
{
  "ok": true,
  "data": {
    "standard": "OpenFarming-Compliance-Scorecard-v1",
    "farmId": 12,
    "farmName": "Hof Nordwiese",
    "evaluatedAt": "2026-12-26T09:00:00.000Z",
    "overallScore": 90,
    "overallStatus": "attention_needed",
    "pillars": {
      "euAviation": { "pillar": "eu_aviation", "status": "compliant", "score": 100, "blockingFindings": [], "warnings": [], "notes": [], "findings": [] },
      "plantProtection": { "pillar": "plant_protection", "status": "not_assessed", "score": null, "...": "..." },
      "tierSchGWelfare": { "pillar": "tierschg_welfare", "status": "not_assessed", "score": null, "...": "..." },
      "gdprBdsg": { "pillar": "gdpr_bdsg", "status": "attention_needed", "score": 80, "findings": [{ "code": "signage_missing", "level": "warning", "count": null, "detail": "" }], "...": "..." }
    },
    "blockingCount": 0,
    "warningCount": 2,
    "scorecardSha256": "a4f9..."
  }
}
```

A pillar the holding keeps no records for is `not_assessed` with a `score` of
`null`, and the overall score is the average of the others: silence is not
compliance. Waiting periods, withdrawal periods and data requests that are
running within their deadline are `notes` and cost no points.

When a statutory requirement is missing or violated (for example an aerial
plant-protection pass without a `PflSchG §18` derogation), `POST /api/agronomy/pflschg-gate`
fails closed and names every blocking citation in `blockingFindings`:

```json
{
  "allowed": false,
  "blockingFindings": [
    "PflSchG §18(1)-(3): aerial plant-protection application is prohibited without an unexpired state derogation and >= 48 h advance notification."
  ]
}
```

## Related pages

- [Regulation (Build guide)](/build/regulation)
- [Agronomy & EU compliance](/guide/agronomy-compliance)
- [Farm and property security](/guide/farm-security)
- [Cyber-physical security](/guide/cyber-physical-security)
- [Robotics safety and regulation](/robotics/safety-and-regulation)
- [HTTP API reference](/guide/api)
