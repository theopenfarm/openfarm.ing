# Open Farming business logic audit

Reviewed on 18 December 2026 against the local tree based on `9973b98`, including changes in progress. This is a review of application behavior. Priorities reflect the potential impact if these outputs are used operationally. The thresholds discussed below come from the application itself. The review did not evaluate regulatory requirements or test physical equipment.

**88 findings across six workflows.** I would address the 14 P0 findings before relying on these workflows for live decisions. The other 56 P1 items affect correctness or data integrity, and 18 P2 items cover reporting, usability and edge cases.

## Implementation and verification

The numbered findings below describe the original behavior. The working tree includes the following changes. The linked tests use disposable data and simulated measurements.

| Findings | Implemented behavior | Regression coverage |
|---|---|---|
| 01 to 07 | Sign approved revisions with surveyed polygons, field constraints, matched units and explicit season history. | [Geometry and controller values](tests/unit/prescription-geometry.test.ts), [application history](tests/fixtures/applications.ts) |
| 08 to 14 | Block stale or incomplete weather, reconcile sorties and compare unrounded limits. | [Weather, bee gates, copper and sorties](tests/unit/operational-evidence.test.ts) |
| 15 to 26 | Reserve routes, bind gate and parcel surveys, recheck dispatch, reconcile interrupted moves and withhold unsupported welfare scores. | [Database drive scenarios](tests/fixtures/drive.ts), [simulation](tests/unit/herding-sim.test.ts) |
| 27 to 35 | Keep operator evidence separate from plans. Require owned records, complete histories and activity-specific deadlines. | [Journal pagination and unavailable sources](tests/fixtures/applications.ts), [treatment ledgers](tests/unit/operational-evidence.test.ts) |
| 36 to 47 | Track mass and release through linked lots, review late harvest, check tank samples and courses, and retain all recipients and vending slots. | [Lot release and recall](tests/unit/lot-release.test.ts), [dairy](tests/unit/wave10-slurry-dairy-routing.test.ts), [therapy](tests/unit/operational-evidence.test.ts) |
| 48 to 61 | Keep world coordinates and holes, protect exact capability scopes, share cadence and scheduling checks, and report actual detection changes. | [Geospatial checks](tests/unit/prescription-geometry.test.ts), [upgrade and scheduling](tests/fixtures/applications.ts), [cadence and detections](tests/unit/holding-reports.test.ts) |
| 62 to 74 | Register permits separately, meter in millilitres, verify contractor work and preserve downside in forecasts. | [Operational controls](tests/unit/operational-controls.test.ts), [concurrent pump readings](tests/unit/atomic-operations.test.ts) |
| 75 to 81 | Share confirmed application history, count period findings, total parcel nitrogen and distinguish unknown coverage and missing sensor evidence. | [Reports and sensors](tests/unit/holding-reports.test.ts), [251 findings](tests/fixtures/applications.ts) |
| 82 to 88 | Preserve pending decisions and inspection holds, require explicit reviews and commit database mutations with replay receipts. | [Retention and reviews](tests/unit/operational-controls.test.ts), [two workers, failure and restart](tests/unit/atomic-operations.test.ts) |

### Rollout

- Rehearse against a backup first using the [migration checks](docs/guide/migration-rehearsal.md). Migration 171 no longer deletes security settings. Migrations 182 through 184 retain all versions and enforce one current row per holding. Review superseded rows, especially if they contain a newer permit. Migration 185 repairs the role lookup index.
- Replan legacy herding routes without a survey revision. Existing drives with incomplete observations cannot establish a welfare score. Supply current launch observations when available. The dispatch check combines them with recorded conditions and does not fetch live telemetry.
- Reconcile previously applied maps without evidence before exporting. The app refuses incomplete exports. Existing files already delivered to controllers or third parties require separate review. Keep originals and compare against source evidence before reissuing.
- The shared receipt transaction covers writes on the application database connection. External delivery and device side effects still need their own receipt or deduplication key.
- The report uses UTC year to date, with a separate rolling seven-day digest and a three-year journal default. Scouting uses the largest completed qualifying survey per field as a lower bound. Repeated partial applications leave unique area unknown unless a full pass establishes coverage. Savings are modelled. Mineral nitrogen alone cannot establish a complete nutrient balance.
- Review the operational defaults with the holding. Flights allow two minutes for return unless specified. An operator cancellation defers one cadence. Harvest entries more than five minutes late need human evidence review. Contractor variance above 10% requires review. Readiness measurements expire after 24 hours.

## Original priorities

1. **Stop issuing machine files from example data.** The owned-field export constructs a prescription even when the farm has no approved map. Require real zones, test their geometry and units, and check the complete payload before signing. Keep the demo accessible under its own identity.
2. **Recheck conditions when work starts.** In a disposable database, an approved move still started after a new grazing restriction. A separate run still started with herding switched off. Completing the move with zero arrivals put all 20 animals at the destination and earned a perfect score.
3. **Keep observations, plans and completed work separate.** Use a single confirmed application record for the spray journal, field restrictions, applied area and signed reports. Missing facts should remain visible as missing. Today one query can turn a scouting flight into a spray event while another omits treatments from the signed export.
4. **Require explicit evidence for clearance.** A new lot can go straight to buyer delivery. A missing treatment database cleared both harvest and milk. A missing review verdict counts as approval. Give each decision an explicit incomplete state with a reason.

## Evidence

**Local probe** marks 41 findings for which I ran the relevant behavior or calculation locally. Probes used synthetic inputs, an in-memory operational store, disposable SQLite fixtures or an injected weather response. Several probes exercise the underlying function with the inputs supplied by its action. They do not imply a full authenticated HTTP test. **Code review** marks the remaining 47 findings, including concurrency scenarios inferred from the read and write sequence.

Source line references identify the original review locations. Edits have since moved some of those lines.

## Highest priority

- [01. Owned fields get an invented prescription](#01-owned-fields-get-an-invented-prescription)
- [02. Opposite rates occupy the same polygon](#02-opposite-rates-occupy-the-same-polygon)
- [03. Verification silently drops zones past 200](#03-verification-silently-drops-zones-past-200)
- [08. A successful empty weather response opens every window](#08-a-successful-empty-weather-response-opens-every-window)
- [15. Launch ignores changed operating conditions](#15-launch-ignores-changed-operating-conditions)
- [16. Zero arrivals relocate every animal](#16-zero-arrivals-relocate-every-animal)
- [27. The journal turns observations into applications](#27-the-journal-turns-observations-into-applications)
- [28. Journal evidence is filled in for the user](#28-journal-evidence-is-filled-in-for-the-user)
- [30. An unavailable ledger can look like a clean ledger](#30-an-unavailable-ledger-can-look-like-a-clean-ledger)
- [36. A delivery can clear without a harvest](#36-a-delivery-can-clear-without-a-harvest)
- [41. Dairy pickup can award a premium grade without measurements](#41-dairy-pickup-can-award-a-premium-grade-without-measurements)
- [55. Pausing can transfer an approval](#55-pausing-can-transfer-an-approval)
- [75. The signed audit can omit all treatments](#75-the-signed-audit-can-omit-all-treatments)
- [84. A missing review verdict becomes approval](#84-a-missing-review-verdict-becomes-approval)

## Browse by workflow

- [Prescriptions, weather and flight planning](#prescriptions-weather-and-flight-planning)
- [Herding and dispatch](#herding-and-dispatch)
- [Spray records, harvest lots and food operations](#spray-records-harvest-lots-and-food-operations)
- [Field data, schedules and detection workflows](#field-data-schedules-and-detection-workflows)
- [Water, billing and business forecasts](#water-billing-and-business-forecasts)
- [Reports, evidence retention and approvals](#reports-evidence-retention-and-approvals)

## Suggested implementation order

| Work | Findings to group | How to know it worked |
|---|---|---|
| Block unsupported decisions immediately | 03, 08, 15, 30, 36, 41, 55, 84 | Invalid, stale or unavailable inputs leave the prior state unchanged. The user sees what evidence is missing. |
| Reconcile animals and routes | 16 to 26, 48, 49, 52 | A move preserves the starting count across destination, origin and unresolved animals. Every block in the stored route remains eligible at launch. |
| Connect scouting to application records | 01 to 07, 27 to 35, 75 to 82 | A field with no confirmed application contributes no treated area. A confirmed application has the same ID, date, quantity and unit in every report. |
| Repair field-specific scheduling | 53 to 61 | Two fields can run the same capability independently. Pausing or cancelling one never changes the other. |
| Preserve the underlying records | 37 to 47, 62 to 69, 83 to 88 | A retry changes a balance once. A busy farm retains pending decisions, historic treatments and open holds. |
| Reconcile estimates and thresholds | 09 to 14, 70 to 74, 79, 80 | All outputs honor the same limits before rounding. Quantity totals can be reconstructed from their component records. |

Before enabling corrected exports, identify previously issued files that used fallback geometry, measurements or certificates. Flag them for review and keep the original version available. Reissue only where the source evidence exists.

## Original regression criteria

| Workflow | Fixture and operation | Expected result after repair |
|---|---|---|
| Owned prescription | Test a field without an approved map, conflicting polygons and a 201st zone independently. | All three requests are refused before signing. A valid control round-trips its real coordinates and rates. |
| Dispatch | Start with an authorised 20-head move inside its 90-minute window. Set a new destination lock or disable herding before calling `startMove`. | Neither run enters flying. The herd stays on its original block. Abort remains available. |
| Arrival | On a flying 20-head move, record `headAfter = 0` and `driveMinutes = 1` without other observations. | No automatic relocation of 20 animals, no full score and no habituation credit. |
| Journal | Supply a completed scouting flight, a ready map and one confirmed application. Export both reporting paths. | Each reports the same single application with matching area, unit, operator and timestamp. |
| Clearance | Compare an empty healthy store with an unavailable store. Try delivery before harvest. | Unknown evidence is distinguishable from an empty history. Neither unavailable evidence nor a missing harvest confers release. |
| Billing | Submit only a contractor ticket ID. Repeat with zero area and failed checks. | Neither request produces a positive payable amount or verified receipt. |
| Retention | Record one pending decision and 200 ordinary decisions. Record a grounding event and 100 normal flights. | Both unresolved records survive list limits and retention processing. |

## Prescriptions, weather and flight planning

### 01. Owned fields get an invented prescription

**P0** · Code review · [PrescriptionIsoxmlAction.ts L85](app/Actions/Security/PrescriptionIsoxmlAction.ts#L85)

Every field gets 65 kg N/ha on 70% of its area and zero on the rest. The export assumes 40 kg N/ha already applied and supplies fixed distances to water. The action never loads a treatment map or checks field status.

**Recommended change**

Require an active field, approved map version, measured setbacks and season history. An unscouted field should return no machine file.

### 02. Opposite rates occupy the same polygon

**P0** · Local probe · [isoxml.ts L119](app/Support/agronomy/isoxml.ts#L119) · [isoxml.ts L171](app/Support/agronomy/isoxml.ts#L171)

Both owned-field zones omit polygons. The generator signed a zone at 65 kg N/ha and a zero-rate zone with the identical square starting at [0, 0]. XML and GeoJSON both use the fallback.

**Recommended change**

Block missing, degenerate, overlapping or out-of-field geometry. Check summed zone areas against the georeferenced map before signing.

### 03. Verification silently drops zones past 200

**P0** · Local probe · [PrescriptionVerifyAction.ts L43](app/Actions/Security/PrescriptionVerifyAction.ts#L43) · [prescriptions.ts L74](app/Support/agronomy/prescriptions.ts#L74)

The validator rejected 201 zones but accepted the first 200. The action makes that cut before validation, so the last zone disappears even when its rate exceeds the cap.

**Recommended change**

Reject oversize requests before processing. Test the action with 200 ordinary zones and a final over-limit zone.

### 04. Units do not control the rate check

**P1** · Local probe · [prescriptions.ts L121](app/Support/agronomy/prescriptions.ts#L121) · [isoxml.ts L130](app/Support/agronomy/isoxml.ts#L130)

Nitrogen marked in litres per hectare passed validation and signing. Every product uses the same XML value identifier and multiplier regardless of the supplied unit.

**Recommended change**

Define valid product and unit pairs and encode each supported pair explicitly. Round-trip rates through the intended reader.

### 05. The verifier lacks field context

**P1** · Code review · [PrescriptionVerifyAction.ts L48](app/Actions/Security/PrescriptionVerifyAction.ts#L48)

A missing field becomes ID 0 and missing season nitrogen becomes zero. A positive result can describe an unidentified parcel with unknown history.

**Recommended change**

Separate hypothetical calculations from field clearance. Require a matching field and recorded inputs for a field verdict.

### 06. Malformed zones can throw instead of returning a refusal

**P1** · Code review · [isoxml.ts L80](app/Support/agronomy/isoxml.ts#L80)

The clamp detects a null zone, then the generator dereferences its polygon before checking the failed verdict. Missing zone IDs can also reach XML escaping.

**Recommended change**

Return the failed verdict first. Validate unique nonblank IDs and array shapes before serialization.

### 07. The sample does not reconcile to its field

**P2** · Code review · [PrescriptionIsoxmlAction.ts L28](app/Actions/Security/PrescriptionIsoxmlAction.ts#L28) · [README.md L5](README.md#L5)

The sample uses 12.4 + 18.2 + 1.8 = 32.4 ha under the 24.6 ha demonstration field's name. Its input is fertiliser while the report describes weed treatment.

**Recommended change**

Generate the example from the same field record or give it a distinct sample identity. Assert the sample area budget.

### 08. A successful empty weather response opens every window

**P0** · Local probe · [weather-provider.ts L137](app/Support/agronomy/weather-provider.ts#L137)

An injected upstream JSON response of {} became open-meteo-dwd with scouting, spraying and herding all permitted. Defaults also replace individual missing readings.

**Recommended change**

Validate provider timestamps, required measurements and units before caching. Return unavailable for incomplete live readings and keep simulated windows explicitly illustrative.

### 09. Two bee checks give opposite answers

**P1** · Local probe · [spray-compliance.ts L119](app/Support/agronomy/spray-compliance.ts#L119) · [bee-protection-b1b4.ts L77](app/Support/agronomy/bee-protection-b1b4.ts#L77)

For a flowering crop, B2 and 20:00 local with no extra observations, the first engine allowed application and the second refused it. They also disagree on the B3 vocabulary.

**Recommended change**

Use a single decision function with explicit local time, observations and mix details. Run the same boundary cases through both actions.

### 10. The briefing calls a partial weather check an open spray window

**P1** · Local probe · [farm-copilot.ts L91](app/Support/agronomy/farm-copilot.ts#L91) · [sustainability.ts L207](app/Support/agronomy/sustainability.ts#L207)

With wind 35 m/s, 19 C and humidity 64%, the briefing said the window was open. It uses only Delta-T even though the weather engine checks wind too.

**Recommended change**

Combine the weather and Delta-T verdicts. If data is incomplete, describe only the metric that was evaluated.

### 11. Planned litres can exceed loaded litres

**P1** · Local probe · [mission-planner.ts L60](app/Support/agronomy/mission-planner.ts#L60)

For 0.1 ha at 100 L/ha with a 2 L tank, the planner returned two 2 L loads and a 10 L total. The minimum sortie area overrides tank capacity and the load is clipped.

**Recommended change**

Compute exact feasible area first. Return five 2 L sorties here or an explicit infeasibility. Reconcile each sortie and plan total.

### 12. A stricter requested reserve is weakened

**P1** · Local probe · [mission-planner.ts L51](app/Support/agronomy/mission-planner.ts#L51)

A requested 65% reserve became 45%. The same normalizer can increase small tank capacities and short endurance. The reported reserve is floored at the target.

**Recommended change**

Respect supplied limits or refuse unsupported hardware and policies. Compute achieved reserve independently, including time needed to return.

### 13. Partial plans mix requested and planned totals

**P2** · Code review · [mission-planner.ts L88](app/Support/agronomy/mission-planner.ts#L88)

At the 200-sortie cap, flight time covers only returned sorties while litres and treated hectares cover the full request. A truncation flag exists but the totals describe different work.

**Recommended change**

Expose requested, planned and outstanding area and volume separately. Test a 201-sortie request.

### 14. Rounding can authorize an over-limit copper pass

**P1** · Local probe · [copper-fungicide-cap.ts L69](app/Support/agronomy/copper-fungicide-cap.ts#L69)

With 24 prior, 4 current and 0.004 additional kg/ha, the engine rounded to 4 and 28 before comparison and permitted the pass.

**Recommended change**

Compare totals at input precision or use integer subunits. Round only the displayed values and test the smallest supported increment above both caps.


## Herding and dispatch

### 15. Launch ignores changed operating conditions

**P0** · Local probe · [moves.ts L800](app/Support/herding/moves.ts#L800) · [PlanHerdMoves.ts L92](app/Jobs/PlanHerdMoves.ts#L92)

An authorised move entered flying with a destination grazing lock, with a holding-level herding stop, and with both together. Start checks expiry and optional mission ownership. Approval and welfare checks stop at authorisation.

**Recommended change**

Recheck the switch, approvals, current welfare and every traversed block immediately before the transition. Test a new lock, paused approval and new birthing flag independently. Each should leave the herd stationary.

### 16. Zero arrivals relocate every animal

**P0** · Local probe · [moves.ts L962](app/Support/herding/moves.ts#L962) · [CompleteAction.ts L49](app/Actions/Herding/CompleteAction.ts#L49)

Finishing with head_after 0 on a 20-head move saved 0 on the move and 20 at the destination. Fractional counts are floored and arrival plus straggler counts need not reconcile.

**Recommended change**

Require integer counts and reconcile with the start count. Record discrepancies and actual locations, with a pending reconciliation state for unresolved animals.

### 17. Missing telemetry earns perfect welfare marks

**P1** · Local probe · [welfare-report.ts L307](app/Support/herding/welfare-report.ts#L307) · [moves.ts L956](app/Support/herding/moves.ts#L956)

The same completion with only one minute and zero arrivals scored 100 and advanced calm_moves_completed. Missing distance and sound earn generous margins and zero arrivals default to expected arrivals.

**Recommended change**

Keep unknowns distinct from measured zero. Withhold scoring and habituation credit until the required observations and counts are complete.

### 18. Two mobs can target the same block

**P1** · Code review · [moves.ts L531](app/Support/herding/moves.ts#L531) · [PlanHerdMoves.ts L142](app/Jobs/PlanHerdMoves.ts#L142)

The manual planner checks only the current herd's live moves. The nightly job tracks occupied destinations in memory, which cannot arbitrate simultaneous proposals.

**Recommended change**

Share occupancy rules and reserve conflicting destinations and intermediate blocks atomically. Race two herds toward the same destination.

### 19. The manual path omits eligibility checks

**P1** · Code review · [moves.ts L512](app/Support/herding/moves.ts#L512) · [PlanHerdMoves.ts L102](app/Jobs/PlanHerdMoves.ts#L102)

The scheduled planner restricts herds to grazing and blocks to active, and excludes open threats. Direct planning loads records by ID and holding without equivalent checks.

**Recommended change**

Apply the same eligibility rules to both paths. Record the scope and rationale of any permitted emergency exception.

### 20. A failed route search can become an assumed crossing

**P1** · Code review · [moves.ts L576](app/Support/herding/moves.ts#L576) · [moves.ts L631](app/Support/herding/moves.ts#L631)

A direct midpoint route is computed before graph search. If no path is found, it survives. Clearance is included in prose, with no rejection for zero clearance.

**Recommended change**

Keep assumed gates in preview until confirmed. Refuse disconnected or obstructed routes before authorisation. Test a blocked only intermediate block.

### 21. A damaged route can lose intermediate restrictions

**P1** · Code review · [moves.ts L69](app/Support/herding/moves.ts#L69)

Malformed corridor JSON falls back to endpoints. Invalid field IDs are filtered out and a path with two surviving IDs is accepted.

**Recommended change**

For chained moves require a complete ordered path with matching endpoints and hop count. A corrupt middle ID should require replanning.

### 22. Any same-farm mission can be linked

**P1** · Code review · [moves.ts L809](app/Support/herding/moves.ts#L809)

A cancelled scouting mission on another field of the same farm meets the supplied mission lookup. The move can enter flying without reconciling mission state.

**Recommended change**

Validate purpose, field, status and exclusive assignment. Transition the linked records together and reject an incompatible mission.

### 23. Cancelling before launch starts a rest period

**P2** · Code review · [moves.ts L1011](app/Support/herding/moves.ts#L1011) · [moves.ts L421](app/Support/herding/moves.ts#L421)

Aborting an authorised but unstarted move stamps completion. The next ordinary proposal treats it like a physical drive for cooldown.

**Recommended change**

Distinguish cancellation before launch from an interrupted drive. Base rest on actual exposure and preserve any earlier applicable cooldown.

### 24. A mid-drive abort assumes the herd is back home

**P1** · Code review · [moves.ts L1082](app/Support/herding/moves.ts#L1082)

A flying abort sets grazing while leaving the original field unchanged, even if the animals stopped elsewhere. Later occupancy checks trust this location.

**Recommended change**

Record last confirmed position and require location reconciliation before releasing block reservations or making another ordinary plan.

### 25. Welfare export can certify unfinished work with a different limit

**P1** · Code review · [Wave6SecurityAction.ts L286](app/Actions/Security/Wave6SecurityAction.ts#L286) · [HerdMove.ts L227](app/Models/HerdMove.ts#L227)

The action described for completed or aborted moves accepts any state. It reads `max_duration_minutes`, while the stored limit is `max_drive_minutes`, so the fallback is 35 minutes.

**Recommended change**

Restrict final reports to terminal drives, use the frozen limits and retain unknown observations. Compare a 20-minute limit across the move and report.

### 26. The flight window can close during launch processing

**P2** · Code review · [moves.ts L819](app/Support/herding/moves.ts#L819)

Time is captured on function entry. After other reads, the write checks status but omits expiry. A request waiting on a lock can commit after the deadline.

**Recommended change**

Include expiry against current time in the conditional update and check that the herd update affected the expected row. Exercise a delayed write across expiry.


## Spray records, harvest lots and food operations

### 27. The journal turns observations into applications

**P0** · Code review · [SprayComplianceAction.ts L56](app/Actions/Agronomy/SprayComplianceAction.ts#L56)

A completed disease detection flight qualifies even without a treatment. Missing treated area falls back to surveyed or parcel area. A draft or superseded map can also be selected.

**Recommended change**

Build the journal from confirmed application events. A scouting-only flight must produce zero applications. Link each application to its map revision and operator.

### 28. Journal evidence is filled in for the user

**P0** · Code review · [SprayComplianceAction.ts L71](app/Actions/Agronomy/SprayComplianceAction.ts#L71)

Product, registration, rate, bee class, wind, Delta-T and setback come from constants. The certificate is derived from the exporting user's ID and crop comes from today's field record.

**Recommended change**

Capture actual facts and units at application time. Require missing evidence to be completed or clearly mark a draft. Changing the exporter or crop later must leave history intact.

### 29. An incomplete journal looks final

**P1** · Code review · [SprayComplianceAction.ts L59](app/Actions/Agronomy/SprayComplianceAction.ts#L59)

Read failures are swallowed and the action takes the last 200 matching IDs regardless of the advertised three-year period.

**Recommended change**

Use an explicit reporting interval, stable pagination and source counts. Fail final export on read errors. Exercise 201 applications and an unavailable maps table.

### 30. An unavailable ledger can look like a clean ledger

**P0** · Local probe · [sqlite-kv.ts L92](app/Support/sqlite-kv.ts#L92) · [phi-rei-lockout.ts L113](app/Support/agronomy/phi-rei-lockout.ts#L113) · [veterinary-withdrawal.ts L123](app/Support/herding/veterinary-withdrawal.ts#L123)

A failed database initialization or malformed JSON returns null, the same as an absent key. With a deliberately unavailable test store, both harvest and milk checks returned cleared true.

**Recommended change**

Distinguish absent, unreadable and corrupt records. Return an indeterminate or blocked verdict when evidence is unavailable. Test both field and milk clearance.

### 31. Treatment records can attach to nonexistent IDs

**P1** · Code review · [Wave8AgronomyAction.ts L219](app/Actions/Agronomy/Wave8AgronomyAction.ts#L219) · [Wave9LivestockAction.ts L90](app/Actions/Herding/Wave9LivestockAction.ts#L90)

Missing IDs default to 1. Field and herd lookups reject a mismatched existing row but allow no row or a caught lookup failure. The actual subject may remain clear.

**Recommended change**

Require explicit IDs, positive confirmation of a matching record and an error on lookup failure. Apply to recording and checking.

### 32. Future spray records start blocking immediately

**P1** · Local probe · [phi-rei-lockout.ts L74](app/Support/agronomy/phi-rei-lockout.ts#L74) · [phi-rei-lockout.ts L175](app/Support/agronomy/phi-rei-lockout.ts#L175)

Recording an application four days ahead blocked harvest today because only the expiry is tested. A 180-day lock entered early can also outlive its storage TTL.

**Recommended change**

Reject future completed events or model plans separately. Evaluate start and end together and retain the full interval.

### 33. Long treatment intervals are shortened silently

**P1** · Code review · [phi-rei-lockout.ts L78](app/Support/agronomy/phi-rei-lockout.ts#L78) · [veterinary-withdrawal.ts L80](app/Support/herding/veterinary-withdrawal.ts#L80)

Inputs over configured maxima are clipped. For example 200 PHI days becomes 180, and a 31-day treatment becomes 30 before computing withdrawal.

**Recommended change**

Reject unsupported durations with a precise error or store the supplied period. Never shorten a declared restriction without an explicit review.

### 34. The daily briefing quotes the wrong release time

**P1** · Local probe · [farm-copilot.ts L72](app/Support/agronomy/farm-copilot.ts#L72)

A 24-hour re-entry interval and 21-day harvest interval yielded one entry and harvest deadline after 24 hours. The first blocker wins.

**Recommended change**

Report each activity's blockedUntil independently, using its latest blocker. Test multiple products in reverse insertion order.

### 35. The watchdog misses some active restrictions

**P2** · Code review · [RunWave9ComplianceWatchdog.ts L22](app/Jobs/RunWave9ComplianceWatchdog.ts#L22)

The PHI/REI report checks only harvest expiry and counts records as parcels. Two sprays on one parcel count twice and a longer grazing restriction can disappear.

**Recommended change**

Group by field and use all three activity verdicts at the injected time. Show unresolved data errors separately.

### 36. A delivery can clear without a harvest

**P0** · Local probe · [lot-traceability.ts L77](app/Support/agronomy/lot-traceability.ts#L77)

A new lot starting at buyer_delivery returned cleared_for_sale and passed chain verification. A valid hash chain says nothing about the stage order.

**Recommended change**

Require a recorded harvest and its clearance decision before intake or delivery can confer release. Reject unknown stages at the action boundary.

### 37. Lot identity and quantities can change without reconciliation

**P1** · Local probe · [lot-traceability.ts L95](app/Support/agronomy/lot-traceability.ts#L95) · [Wave8AgronomyAction.ts L330](app/Actions/Agronomy/Wave8AgronomyAction.ts#L330)

An existing lot accepted a switch from wheat on field 1 to maize on field 2 and a negative tonnage. Verification still passed.

**Recommended change**

Bind origin, crop and variety. Model blending and splits as explicit linked transfers. Bound moisture and enforce nonnegative mass balance.

### 38. Routine events change sale eligibility

**P1** · Local probe · [lot-traceability.ts L85](app/Support/agronomy/lot-traceability.ts#L85)

After a cleared harvest, quality_lab reset the lot to in_progress. Conversely, phiCleared false on a non-harvest event makes quarantine sticky even if the harvest is later clear.

**Recommended change**

Separate lifecycle stage from release state. Change eligibility only on specified decisions and preserve the reason for each hold or release.

### 39. The harvest time is the entry time

**P1** · Code review · [Wave8AgronomyAction.ts L341](app/Actions/Agronomy/Wave8AgronomyAction.ts#L341)

If a harvest is logged after the restriction ends, the action checks the time of submission. There is no way to distinguish a late entry from a later harvest.

**Recommended change**

Store both occurred-at and recorded-at. Require trusted evidence or review for retrospective entries and re-evaluate affected lots after corrections.

### 40. Different lot labels can share a ledger

**P2** · Code review · [lot-traceability.ts L40](app/Support/agronomy/lot-traceability.ts#L40) · [hofladen-recall.ts L124](app/Support/agronomy/hofladen-recall.ts#L124)

The ledger strips punctuation and truncates to 48 characters. A/B and AB merge, while recall uppercases and preserves the slash. A punctuation-only code can reach a thrown error.

**Recommended change**

Use a stable lot ID across both flows. Reject lossy or empty identifiers before writing and report conflicts explicitly.

### 41. Dairy pickup can award a premium grade without measurements

**P0** · Local probe · [Wave10AgronomyAction.ts L140](app/Actions/Agronomy/Wave10AgronomyAction.ts#L140) · [dairy-tank.ts L51](app/Support/herding/dairy-tank.ts#L51)

With no treatment history, the action's default readings produced clearedForDairyTanker and grade_s_bonus in the evaluator. Even the herd lookup permits missing rows.

**Recommended change**

Require a verified contributing herd and dated tank readings for a real verdict. Keep sample values in demo mode. Missing samples should yield unknown.

### 42. Pruning changes the six-month therapy metric

**P1** · Local probe · [veterinary-withdrawal.ts L116](app/Support/herding/veterinary-withdrawal.ts#L116)

Of 60 one-day antibiotic records 55 days ago, each for 1 of 10 animals, only 51 remained. Frequency was 5.1 instead of 6.0.

**Recommended change**

Retain every record contributing to the calculation or maintain a durable daily aggregate. Limit only displayed history.

### 43. Therapy calculation omits a documented factor

**P1** · Code review · [veterinary-withdrawal.ts L134](app/Support/herding/veterinary-withdrawal.ts#L134)

The stated numerator includes active substance count but the implementation multiplies only head count and days. The input has only a free-text substance field.

**Recommended change**

Define the supported treatment model explicitly. Capture a structured substance list if the documented multiplier is intended. Test single and combined products.

### 44. Recall silently loses customers after 500 orders

**P1** · Local probe · [Wave11AgronomyAction.ts L90](app/Actions/Agronomy/Wave11AgronomyAction.ts#L90) · [hofladen-recall.ts L124](app/Support/agronomy/hofladen-recall.ts#L124)

The action returned 500 units and no truncation flag for 501 single-unit orders. It slices before the builder can flag the omission.

**Recommended change**

Reject an oversize batch or paginate with a complete total, continuation and explicit partial status. Confirm the final customer is included.

### 45. The recall counts orders as people

**P2** · Local probe · [hofladen-recall.ts L142](app/Support/agronomy/hofladen-recall.ts#L142)

Two orders for one contact yielded two affected customers. Invalid units are silently converted to one.

**Recommended change**

Aggregate by stable customer ID, retain per-order quantities, validate units and show the number of uncontactable recipients.

### 46. Labels claim compliance without resolving allergens

**P1** · Local probe · [hofladen-recall.ts L74](app/Support/agronomy/hofladen-recall.ts#L74) · [hofladen-recall.ts L104](app/Support/agronomy/hofladen-recall.ts#L104)

A label with ingredient milk and an empty allergen list returned lmivCompliant true and no emphasis. Unknown allergen values are filtered out.

**Recommended change**

Require explicit allergen review and reconciliation with the ingredient list. Distinguish a formatted label from a verified declaration.

### 47. Vending checks omit later slots

**P1** · Local probe · [farm-vending.ts L34](app/Support/agronomy/farm-vending.ts#L34)

At 10 C, 200 produce slots followed by a raw milk slot returned operational. Only the first 200 are checked.

**Recommended change**

Validate the whole inventory or refuse oversize input. Require known categories and real booleans for age gates.


## Field data, schedules and detection workflows

### 48. Field imports erase relative position

**P1** · Local probe · [parcel-import.ts L127](app/Support/geospatial/parcel-import.ts#L127) · [FieldManageAction.ts L188](app/Actions/Dashboard/FieldManageAction.ts#L188)

Identical squares five degrees apart became identical normalized boundaries. Import discards the world rings and bounding boxes. Herd routing treats the shapes as sharing one coordinate system.

**Recommended change**

Persist world geometry, project all participating parcels into one metric frame and derive local display geometry separately. Test that the original separation survives import.

### 49. Holes affect area but disappear from routing

**P1** · Local probe · [parcel-import.ts L161](app/Support/geospatial/parcel-import.ts#L161) · [FieldManageAction.ts L189](app/Actions/Dashboard/FieldManageAction.ts#L189)

The parser subtracted a hole entirely outside the boundary. It also discards valid interior rings after subtraction, and the importer writes empty exclusions.

**Recommended change**

Require contained, disjoint holes. Persist them as excluded geometry. Check that a pond reduces area and is avoided in downstream plans.

### 50. A partial boundary import returns success

**P2** · Local probe · [parcel-import.ts L223](app/Support/geospatial/parcel-import.ts#L223) · [parcel-import.ts L300](app/Support/geospatial/parcel-import.ts#L300)

A 26-part MultiPolygon yielded 25 parcels without warning. KML also caps polygons and inner rings.

**Recommended change**

Reject oversize batches before insertion or return every omitted part with its reason. Reconcile submitted and imported counts.

### 51. Malformed KML vertices silently change the shape

**P2** · Local probe · [parcel-import.ts L195](app/Support/geospatial/parcel-import.ts#L195)

A coordinates block with a malformed token between valid corners was accepted. The parser drops the bad point and joins its neighbors.

**Recommended change**

Reject the affected ring with an indexed coordinate error. Verify malformed KML and GeoJSON yield matching failures.

### 52. Field edits can report success without saving gates

**P1** · Code review · [FieldManageAction.ts L81](app/Actions/Dashboard/FieldManageAction.ts#L81) · [FieldManageAction.ts L140](app/Actions/Dashboard/FieldManageAction.ts#L140)

The action advertises gates and exclusions but builds a patch only for name, crop, status and hectares. A gate-only request gets a success response with no update.

**Recommended change**

Validate and persist the advertised data or reject unsupported edits. Read back the new gate and invalidate routes based on the old geometry.

### 53. The database still permits only one scope per capability

**P1** · Local probe · [0000000156-unique-constraints-and-index-hygiene.sql L25](database/migrations/0000000156-unique-constraints-and-index-hygiene.sql#L25) · [moves.ts L44](app/Support/herding/moves.ts#L44)

Two field approvals for one farm and feature hit the farm/slug unique index. Local migration 171 drops a differently named index and is ignored by Git, so even applying it left the old constraint in place.

**Recommended change**

Ship a tracked forward migration replacing the actual index. Test an upgrade with existing data, two field approvals and duplicate rejection within one scope.

### 54. A missing scope falls back to a different scope

**P1** · Code review · [CapabilityUpdateAction.ts L85](app/Actions/Dashboard/CapabilityUpdateAction.ts#L85)

Requesting field B when only field A exists selects the first matching slug. Disabling B can delete A and enabling B can move A's record.

**Recommended change**

Use exact scope for every mutation and race retry. Make transfers explicit. A change to missing B must leave A untouched.

### 55. Pausing can transfer an approval

**P0** · Code review · [CapabilityUpdateAction.ts L105](app/Actions/Dashboard/CapabilityUpdateAction.ts#L105)

The pause branch can write a new scope even when it exceeds the original approval. Resume then treats the paused scope as approved.

**Recommended change**

Keep approved coverage separate from scheduling state. Pausing must preserve coverage and any expansion must go through a new approval.

### 56. A single capability card hides mixed states

**P2** · Code review · [capabilities.ts L158](app/Support/capabilities.ts#L158) · [capabilities.stx L130](resources/views/dashboard/capabilities.stx#L130)

The first row supplies status and cadence for all fields and the form submits no field ID. This becomes ambiguous once multiple field scopes coexist.

**Recommended change**

Render controls per scope with explicit IDs. Test an active field and a paused field with different cadences after the index repair.

### 57. The scheduler and dashboard disagree on the next flight

**P1** · Code review · [ScheduleCapabilityFlights.ts L173](app/Jobs/ScheduleCapabilityFlights.ts#L173) · [capabilities.ts L202](app/Support/capabilities.ts#L202)

The job measures from last_scheduled_at while the display uses the last completed flight across the slug. A cancelled or delayed flight starts one clock but not the other.

**Recommended change**

Define one per-field cadence policy and expose the next due date from it. Cover first flight, manual flight, cancellation and weather retry.

### 58. Cancellation and coverage metrics conflate intent with execution

**P2** · Code review · [FlightCancelAction.ts L45](app/Actions/Dashboard/FlightCancelAction.ts#L45) · [ScheduleCapabilityFlights.ts L124](app/Jobs/ScheduleCapabilityFlights.ts#L124)

An operator cancellation is stored as weather_cancelled. Newly scheduled work already has the full field in hectares_covered.

**Recommended change**

Separate cancellation cause and planned area from measured coverage. A never-flown request must contribute zero actual hectares and zero weather cancellations.

### 59. Archiving leaves live work behind

**P1** · Code review · [FieldManageAction.ts L119](app/Actions/Dashboard/FieldManageAction.ts#L119) · [ScheduleCapabilityFlights.ts L104](app/Jobs/ScheduleCapabilityFlights.ts#L104)

New schedules filter active fields, but changing a field to archived or fallow leaves existing scheduled missions and dependent proposals untouched.

**Recommended change**

Block archival until dependencies are resolved or transition them atomically with a recorded reason. Test a field with a pending flight and move.

### 60. Bulk updates silently skip requested changes

**P2** · Code review · [DetectionBulkAction.ts L56](app/Actions/Dashboard/DetectionBulkAction.ts#L56)

The first 100 raw values are selected before deduplication. The response counts selected rows and can report success for zero matches. The single action uses reopen while bulk accepts open.

**Recommended change**

Validate the complete unique set and use a shared intent map. Report actual updated and skipped counts. Exercise duplicate and missing IDs.

### 61. GeoJSON detections can land on a namesake field

**P2** · Code review · [DetectionBulkAction.ts L118](app/Actions/Dashboard/DetectionBulkAction.ts#L118) · [dashboard.ts L481](app/Support/dashboard.ts#L481)

Field IDs are discarded before joining coordinates by name. Two fields called North receive one centroid. A missing coordinate can also be coerced to zero.

**Recommended change**

Keep field IDs through export, require a complete coordinate pair and label centroid precision. Use actual detection geometry when available.


## Water, billing and business forecasts

### 62. Small water permits are enlarged

**P1** · Local probe · [water-permit.ts L72](app/Support/agronomy/water-permit.ts#L72)

A permit for 0.5 cubic metres accepted a 0.75 withdrawal and reported a 1.0 cubic metre limit. A minimum of one is imposed after validating any positive limit.

**Recommended change**

Preserve the authorized amount exactly or reject unsupported precision. The example withdrawal must fail without changing usage.

### 63. Small withdrawals disappear

**P1** · Local probe · [water-permit.ts L76](app/Support/agronomy/water-permit.ts#L76)

Ten accepted withdrawals of 0.0004 cubic metres left stored usage at zero instead of 0.004. Rounding happens after every addition.

**Recommended change**

Store fixed-point meter units, or reject readings below the supported increment. Reconcile the balance against recorded readings.

### 64. The first pump reading defines the permit

**P1** · Code review · [Wave9AgronomyAction.ts L141](app/Actions/Agronomy/Wave9AgronomyAction.ts#L141) · [water-permit.ts L71](app/Support/agronomy/water-permit.ts#L71)

An incomplete submission can create WELL-01 with a 25,000 limit and zero usage. Later submissions reuse that limit even if corrected.

**Recommended change**

Separate permit creation and amendment from readings. Require a known permit and valid season for a withdrawal.

### 65. Water usage is neither atomic nor replay-safe

**P1** · Code review · [water-permit.ts L71](app/Support/agronomy/water-permit.ts#L71) · [water-permit.ts L108](app/Support/agronomy/water-permit.ts#L108)

Two workers can read the same balance and overwrite each other's usage. A retry after a lost response adds the same volume twice.

**Recommended change**

Store a unique meter event and conditionally update the balance in one transaction. At 90 of 100, only one of two concurrent 8-unit draws should succeed.

### 66. Last season can keep triggering current alerts

**P2** · Code review · [RunWave9ComplianceWatchdog.ts L62](app/Jobs/RunWave9ComplianceWatchdog.ts#L62) · [water-permit.ts L112](app/Support/agronomy/water-permit.ts#L112)

The watchdog scans all retained years with no season in the message. The same permit can show both an exhausted prior season and a fresh current balance.

**Recommended change**

Evaluate the season containing the report date and identify it in alerts. Keep history available separately.

### 67. A ticket ID alone can generate an invoice amount

**P1** · Code review · [Wave8FleetAction.ts L125](app/Actions/Fleet/Wave8FleetAction.ts#L125)

If completion omits area, it bills 24 ha regardless of the plan. Omitted or string-valued false flags are treated as successful checks.

**Recommended change**

Require measured area and explicit evidence. A ticket-only submission must leave the work unverified and unbilled.

### 68. Zero work and failed checks still produce a completed receipt

**P1** · Local probe · [contractor-tickets.ts L80](app/Support/fleet/contractor-tickets.ts#L80)

A zero-hectare job at EUR 20/ha with both checks false was completed at 0.05 ha for EUR 1. No exception review was recorded.

**Recommended change**

Allow zero-work cancellation. Store failed verification separately from payable completion and route material discrepancies for review.

### 69. Contractor CSV mixes forecasts and actuals

**P2** · Code review · [contractor-tickets.ts L116](app/Support/fleet/contractor-tickets.ts#L116)

A dispatched ticket with no measured area exports planned hectares as actual_ha and the estimate as total_eur. The CSV also omits wind compliance.

**Recommended change**

Separate quoted and accepted amounts and leave actuals blank until measured. Check a mixed export against the payable subtotal.

### 70. The margin model turns downside into upside

**P1** · Local probe · [gross-margin.ts L49](app/Support/agronomy/gross-margin.ts#L49)

A supplied yield change of -5% became +2.5%. A 100% treated share became 95%, adding EUR 5/ha of savings on EUR 100/ha of protection.

**Recommended change**

Allow adverse scenarios and endpoint shares or reject unsupported values explicitly. Test zero, full coverage and a yield loss.

### 71. Losses get a finite break-even area

**P2** · Local probe · [gross-margin.ts L79](app/Support/agronomy/gross-margin.ts#L79)

A loss of EUR 20/ha produced 999 ha as break-even. Gains up to EUR 1/ha also return 999 even though the formula at EUR 1 gives 12,000 ha.

**Recommended change**

Represent no break-even explicitly and calculate for all positive gains. State the ownership cost assumptions separately from service charges.

### 72. Zero savings become a positive forecast

**P1** · Local probe · [sustainability.ts L119](app/Support/agronomy/sustainability.ts#L119)

At 100 ha, EUR 100/ha spend and zero requested savings, the calculator projected EUR 1,000 saved. It also interprets zero hectares as 120.

**Recommended change**

Preserve meaningful zeroes and reject invalid acreage. Surface the inputs actually used alongside the result.

### 73. The recommended tier can lose money

**P2** · Local probe · [sustainability.ts L140](app/Support/agronomy/sustainability.ts#L140)

The same zero-savings example with no avoided security loss recommended the service despite reporting negative EUR 800 net benefit. Only area selects the tier.

**Recommended change**

Distinguish a size category from an economic recommendation. Include a defer option when no scenario has a positive net benefit.

### 74. Rounded sales can exceed inventory

**P1** · Local probe · [grain-hedging.ts L65](app/Support/agronomy/grain-hedging.ts#L65)

With 1,000 tonnes harvested and sold, an additional 0.4 tonnes rounded to 100% and returned lock_profitable_tranche.

**Recommended change**

Compare actual tonnage with the permitted volume before formatting. Test exact limits and small overages on both sides of harvest.


## Reports, evidence retention and approvals

### 75. The signed audit can omit all treatments

**P0** · Code review · [Wave6SecurityAction.ts L158](app/Actions/Security/Wave6SecurityAction.ts#L158) · [TreatmentMap.ts L45](app/Models/TreatmentMap.ts#L45)

The query filters treatment_maps by a nonexistent `farm_id` and swallows errors. It then reads `treatment_area_ha`, `product_name` and `rate_l_ha`. The model defines `treated_hectares`, `product` and `rate_per_hectare`.

**Recommended change**

Join through missions and use one typed projection for both journal paths. An unavailable source must prevent signing. Compare totals for one confirmed application across exports.

### 76. The nutrient report extrapolates unrelated rates

**P1** · Code review · [Wave6SecurityAction.ts L169](app/Actions/Security/Wave6SecurityAction.ts#L169) · [Wave6SecurityAction.ts L199](app/Actions/Security/Wave6SecurityAction.ts#L199)

The code expects an absent nitrogen column, sums rates without area or year, then multiplies by total farm area. Manure, offtake and phosphate are fixed at zero.

**Recommended change**

Aggregate dated application mass per parcel using actual units and area. Keep missing inputs unknown. Two 1 ha fields at 50 kg/ha should total 100 kg.

### 77. The insurer report substitutes unrelated measurements

**P1** · Code review · [Wave6SecurityAction.ts L187](app/Actions/Security/Wave6SecurityAction.ts#L187)

Fence voltage is derived from battery percentage. Secondary SIM health comes from general sensor status. A permit reference and digest length supply the firmware verdict.

**Recommended change**

Require the named measurement or verification result with timestamp and asset ID. Missing evidence should show as unknown in the certificate.

### 78. The audit uses a recent list as the total

**P1** · Code review · [Wave6SecurityAction.ts L133](app/Actions/Security/Wave6SecurityAction.ts#L133) · [dashboard.ts L45](app/Support/dashboard.ts#L45)

The bundle calls detectionsFor with the 250-row default and passes the resulting length as detectionsTotal. Older treatments are omitted.

**Recommended change**

Use counts for an explicit reporting period. Exercise 251 findings where the oldest is the only treated one.

### 79. No scouting earns full savings

**P1** · Local probe · [sustainability.ts L44](app/Support/agronomy/sustainability.ts#L44) · [Wave6SecurityAction.ts L181](app/Actions/Security/Wave6SecurityAction.ts#L181)

A 100 ha holding with zero scouted and zero treated showed 100% unsprayed, EUR 7,800 saved and eligibility true. The bundle separately declares the entire farm scouted.

**Recommended change**

Derive verified coverage from completed missions. Report insufficient evidence for zero coverage, and separate modeled savings from observed activity.

### 80. Rounding changes eligibility

**P2** · Local probe · [sustainability.ts L47](app/Support/agronomy/sustainability.ts#L47)

With 100 ha scouted and 60.4 treated, 39.6% unsprayed rounds to 40% and passes the app's 40% rule.

**Recommended change**

Compare the raw ratio and round only after deciding. Add cases immediately below and at 40%.

### 81. Ready prescriptions count as work done

**P1** · Code review · [dashboard.ts L597](app/Support/dashboard.ts#L597) · [TreatmentMap.ts L123](app/Models/TreatmentMap.ts#L123)

The dashboard excludes draft and superseded maps but counts ready maps alongside applied ones. Repeated passes are added without a reporting period.

**Recommended change**

Show prescribed area, applied pass-hectares and unique covered area separately. Moving one map from ready to applied must not double-count.

### 82. Retention policies are overridden by the writers

**P1** · Code review · [RunRetentionSweep.ts L33](app/Jobs/RunRetentionSweep.ts#L33) · [phi-rei-lockout.ts L105](app/Support/agronomy/phi-rei-lockout.ts#L105)

The sweep declares at least 1,095 days of spray history, but the writer retains only 12 expired records plus active ones and applies a 180-day bucket TTL. Expired buckets are purged before hold evaluation.

**Recommended change**

Keep an append-only event history separate from the active lock cache. Apply one retention policy before deletion. Test 13 recent expired records and a held record.

### 83. Pending human review can vanish

**P1** · Local probe · [ai-act-ledger.ts L39](app/Support/security/ai-act-ledger.ts#L39) · [RunRetentionSweep.ts L94](app/Jobs/RunRetentionSweep.ts#L94)

One pending decision followed by 200 ordinary ones left zero pending and compliant true without a review. The writer caps the entire ledger despite the sweep protecting pending decisions.

**Recommended change**

Page the display and preserve unresolved decisions independently. Reconcile the summary against all pending records.

### 84. A missing review verdict becomes approval

**P0** · Code review · [Wave13SecurityOpsAction.ts L346](app/Actions/Fleet/Wave13SecurityOpsAction.ts#L346)

On a review request, any value other than the exact word overridden becomes approved, including a missing or misspelled verdict.

**Recommended change**

Require an explicit supported verdict and check it again at the transition. Invalid input must leave the pending decision and audit history unchanged.

### 85. AI records can be created from sample evidence

**P1** · Code review · [Wave13SecurityOpsAction.ts L388](app/Actions/Fleet/Wave13SecurityOpsAction.ts#L388)

A record can use a canned recommendation, 0.91 confidence and a four-minute sensor age when those values were never supplied. This defeats missing-data fallback.

**Recommended change**

Require real model provenance and inputs. Route missing confidence or freshness to manual review and label synthetic examples separately.

### 86. Grounding records can disappear with traffic

**P1** · Local probe · [flight-blackbox.ts L85](app/Support/fleet/flight-blackbox.ts#L85) · [RunRetentionSweep.ts L107](app/Jobs/RunRetentionSweep.ts#L107)

One grounding record followed by 100 normal flights left no grounding record in the farm log despite the sweep's explicit hold. Even flights from other assets share that cap.

**Recommended change**

Keep a durable per-aircraft hold until a recorded inspection closes it. Limit only the recent display.

### 87. A serial number can produce healthy flight telemetry

**P1** · Code review · [FlightBlackboxAction.ts L78](app/Actions/Fleet/FlightBlackboxAction.ts#L78)

A serial alone is enough to store a default 18-minute flight with synthetic voltage, vibration, motor, positioning and reserve readings.

**Recommended change**

Require a flight identity, observation time and measured telemetry for a complete log. Preserve partial evidence without issuing a healthy verdict.

### 88. Duplicate protection stops at the process boundary

**P1** · Code review · [dispatcher.ts L81](app/Support/notifications/dispatcher.ts#L81) · [dispatcher.ts L116](app/Support/notifications/dispatcher.ts#L116)

In-flight requests share a process-local map. The durable record is written only after the side effect. Two workers can both proceed, or a crash can leave a committed operation without a replay record.

**Recommended change**

Claim the operation in durable storage before performing it. Tie mutations to the operation ID and recover interrupted claims. Verify with two workers and a forced restart.
