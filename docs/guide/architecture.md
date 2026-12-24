---
description: "The repository is a Stacks application. It serves three surfaces from one codebase: the marketing site, the farmer console, and the public API."
---

# Architecture

The repository is a Stacks application. It serves three surfaces from one
codebase: the marketing site, the farmer console, and the public API. All three
read the same data through one layer, which is the single most important
property of the design.

## The path a fact takes

```
app/Support/content/*.ts        authored content, the source of truth
        │
        │  buddy catalog:sync   replaces the catalog and the demo flight, in one transaction
        ▼
database (features, use_cases, farms, fields, missions,
          detections, treatment_maps)
        │
        │  app/Support/catalog.ts   the one read layer
        ▼
   ┌────────────────┬────────────────────┐
   │ resources/views│ app/Actions/Catalog│
   │  (the site)    │   (the API)        │
   └────────────────┴────────────────────┘
```

Nothing renders a figure it typed itself. If `/features` and `/api/features`
ever disagree, that is a bug rather than a stale copy.

## What lives where

| Path | What lives there |
|---|---|
| `app/Support/content/` | Authored content: 21 capabilities, 16 use cases, and the demonstration field's generator |
| `app/Support/catalog.ts` | The shared read layer. Every page and every endpoint goes through it |
| `app/Support/capabilities.ts` | The bridge from the marketed catalog to what one holding has switched on |
| `app/Support/dashboard.ts` | The farmer's own holdings, scoped by `farms.user_id` |
| `app/Support/fieldmap.ts` | Renders a field to SVG, server side, from the flight record |
| `app/Models/` | Thirty-five models: `Feature`, `UseCase`, `DemoRequest`, `AccountPreference`, `EmailSuppression`, `NewsletterConsent`, `GdprRequest`, the operational domain (`Farm`, `Field`, `Drone`, `Mission`, `Detection`, `DetectionPhoto`, `FlightTrack`, `FlightFrame`, `FarmAerial`, `TreatmentMap`, `FieldSeason`, `ConfirmedApplication`, `OperationReceipt`, `FarmCapability`, `Herd`, `HerdCount`, `HerdMove`, `SurveyEvidence`, `SurveyEvidenceFile`), the orchard tree adoption domain (`TreeOffering`, `TreeAdoption`, `TreeUpdate`, `TreeShipment`), and the farm security domain (`SecuritySensor`, `SecurityIncident`, `SecurityPermit`, `PerimeterZone`, `AuthorizedPresence`) |
| `app/Actions/` | Domain action namespaces: `Catalog/`, `Dashboard/`, `Drone/`, `Herding/`, `Agronomy/`, `Fleet/`, `Security/`, `Integrations/`, `Team/`, `Account/`, `Auth/`, `Health/`, `Native/`, `Newsletter/`, `Payments/`, `Trees/`, and `Leads/` |
| `app/Commands/` | 26 registered CLI commands: `site:discovery`, `catalog:sync`, `og:generate`, `demo:account`, `demo:fill`, `imagery:attach`, `docs:shots`, `herding:sim`, `herding:precompute`, `surveys:import`, `security:ops`, `db:verify-snapshot`, `db:checkpoint`, `security:verify-chain`, `ops:audit`, `db:stats`, `i18n:audit`, `ops:slo-siem`, `ops:resilience`, `ops:readiness`, `security:fim-audit`, `ops:sbom`, `security:deps-audit`, `security:sunset-audit`, `compliance:audit`, and `docs:audit`. The framework's own commands, such as `db:backup`, come on top |
| `app/Jobs/` | Twenty-five background jobs: `ScheduleCapabilityFlights`, `PlanHerdMoves`, `PurgeExpiredSecurityClips`, `MonitorSecurityHeartbeats`, `MonitorLoneWorkerCheckIns`, `DeliverAlerts`, `MonitorHerdDrives`, `CheckSecurityExpiries`, `WarnFrostNights`, `WatchDrones`, `RefreshAerials`, `RunSecurityReadinessDrill`, `RunRetentionSweep`, `PurgeDetachedHoldings`, `RunWave9ComplianceWatchdog`, `AuditIntegrityAndEnergy`, `SendWeeklyHoldingDigest`, `PurgeUnconfirmedSignups`, `SendWelcomeEmail`, `SendSignUpEmail`, `SendPasswordResetLink`, `SendTeamInvitation`, `SendVisitBookingNotice`, `SendTreeAdoptionEmail`, and `ReconcileTreeSubscriptions` |
| `app/Middleware/FarmScope.ts` | Checks holding eligibility and requested selectors before generated REST handlers |
| `app/Support/farmer-ownership.ts` | Resolves native model ownership from current holdings and missions |
| `resources/views/` | The site. `features/[slug].stx` and `use-cases/[slug].stx` render every detail page |
| `public/site.css` | Design tokens, and the CSS that utilities cannot express |
| `config/cloud.ts` | Deploy configuration: a tenant on the shared Stacks box |

## The domain model

Thirty-five models. `Feature`, `UseCase` and `DemoRequest` back the public catalog and lead intake; nineteen describe farm operations and survey evidence; four describe orchard tree adoption subscriptions and harvest shipments; five describe farm and property security; `EmailSuppression` keeps mail away from addresses that bounced or complained; `AccountPreference` keeps the language and weekly digest choice of an account; `NewsletterConsent` records when each waitlist subscriber confirmed their address; and `GdprRequest`, the framework's model re-exported, records each account erasure.

```
Farm ──┬── Field ──┬── Mission ──┬── Detection
       │           │             └── TreatmentMap
       │           ├── SurveyEvidence ── SurveyEvidenceFile
       │           └── Herd ── HerdMove
       ├── Drone ──┘
       ├── FarmCapability
       └── Security (SecuritySensor, SecurityIncident, SecurityPermit,
                     PerimeterZone, AuthorizedPresence)
```

| Model | Holds | Notes |
|---|---|---|
| `Feature` | Marketed capability metadata synced from `app/Support/content/features.ts` | Public read-only catalog |
| `UseCase` | Seasonal crop/livestock workflow synced from `app/Support/content/use-cases.ts` | Cross-referenced with `Feature` |
| `DemoRequest` | Inbound farm field-visit request | Only unauthenticated public write (rate-limited); each one mails the team |
| `AccountPreference` | The language of an account's mail and whether the Monday digest comes | One row per account, set at sign-up or on `/account`; no API routes |
| `EmailSuppression` | An address mail must not go to, and why: `bounce`, `complaint`, `unsubscribe` or `manual` | Checked by the mailer before every send; no API routes |
| `GdprRequest` | One row per data-subject request acted on: the type (`erasure` here), the account id, who asked and per-table counts, never values | The framework's ledger, written by `eraseSubject` inside the account deletion's transaction; no API routes |
| `Farm` | The holding: name, region, hectares, segment, `user_id` | The demonstration farm's `user_id` is null on purpose, so it appears on no dashboard |
| `Field` | The parcel: crop, hectares, boundary ring, latitude and longitude | `boundary` is a normalised 0..1 ring, not a projected polygon |
| `Drone` | The aircraft in the fleet | Which drone flies is decided at dispatch, not at planning |
| `Mission` | One flight: `purpose` (a feature slug), `status`, `flown_at`, `resolution_cm`, `duration_minutes`, and the orthomosaic fields | `status` is one of `scheduled`, `flying`, `processing`, `complete`, `weather_cancelled`, `cancelled`, `failed` |
| `Detection` | One finding: `kind`, `label`, `x`, `y`, `area_m2`, `severity`, `confidence`, `status` | `kind` is one of `weed`, `disease`, `pest`, `nutrient`, `moisture`, `compaction`, `wildlife`, `gap`, `livestock`, `fence`, `intruder`, `perimeter` |
| `FieldSeason` | One crop on one field in one harvest year, with its yield, price and costs per hectare | A figure nobody entered is null, never zero, so no margin is made up |
| `ConfirmedApplication` | Immutable operator evidence for an applied map revision, or for a spray made without a map | Supplies spray journals and measured nitrogen mass |
| `OperationReceipt` | Scoped request hash and response committed with the mutation | Replays retries without repeating database work |
| `DetectionPhoto` | The photo of a finding added by hand, as a cleaned JPEG | In the database, so backups, export and deletion cover it |
| `FlightTrack` | Where the drone was during one flight, and on a herd drive where the mob was | One per flight. `source` says whether a drone sent it or it is a sample on a demonstration holding |
| `FlightFrame` | One picture from the onboard camera, with the second and place it was taken | A cleaned JPEG in the database, deleted after 60 days |
| `TreatmentMap` | The prescription: zone geometry and `treated_hectares` | The thing a sprayer actually loads |
| `FarmCapability` | A standing instruction: feature slug, `status`, `cadence_days`, optional `field_id` | `status` is `active`, `paused` or `requested` |
| `Herd` | A livestock mob: species, head count, current `field_id`, and `pressure_profile` | Moves update `field_id` on completion |
| `HerdCount` | One line of a herd's head-count history: `head`, `expected` and whether it came from a size change, a count or a drive | Kept as counted; the herd row holds the current numbers |
| `HerdMove` | A proposed, authorised, flying, completed, rejected, expired, or aborted mob move | Freezes the welfare envelope at authorisation time |
| `SurveyEvidence` | Verified synthetic survey receipt bound to a live field revision and SHA-256 digests | Never creates operational flights or prescriptions |
| `SurveyEvidenceFile` | Retained original evidence files verified against stored SHA-256 on download | Private to the owning grower |
| `SecuritySensor` | Registered perimeter, asset, barn, fence, BMS, and RF sensors per holding | Feeds multi-sensor noisy-OR fusion |
| `SecurityIncident` | Corroborated security or life-safety incident with SHA-256 hash chain and GDPR Legal Hold | Auto-purged past retention unless frozen |
| `SecurityPermit` | SORA aviation, night-flight, GDPR signage, protected-species, and control-room credentials | Checked before aerial verification |
| `PerimeterZone` | Signed property boundary, privacy masks, and acoustic `Nachtruhe` quiet sectors | Hashed into `zone_digest_sha256` |
| `AuthorizedPresence` | Allowlisted delivery passes, staff beacons, farm vehicles, and Livestock Guardian Dog collars | Suppresses false alarms cleanly |
| `TreeOffering` | An adoptable orchard tree (orange, olive, lemon, almond, apple, etc.) listed by a holding with annual/monthly pricing and shipments per year | Backed by native `payment_products` and Stripe Product/Price when configured |
| `TreeAdoption` | A subscriber's recurring tree rental linked to Stacks `subscriptions`, tree nickname, dedication and shipping details | Enforces tree capacity and supports cancel-at-period-end and resume |
| `TreeUpdate` | Seasonal orchard journal entry posted by the farmer (blossom, fruit set, drone scan, ripening, harvest) | Displayed on the tree profile so adopters follow their tree year-round |
| `TreeShipment` | Physical harvest box scheduled, packed and dispatched under a `TreeAdoption` | Tracks carrier, tracking code, box weight and harvest tasting notes |

`Mission.purpose` carries a **feature slug**. That is what connects the
capability catalog on the marketing site to the flights that actually happened
over a field, with no join table in between.

### Denormalised keys are deliberate

`Mission.farm_id` and `Detection.field_id` are both derivable by joining. They
are stored anyway so a holding's flights and a field's findings are each one
query. The seeder fills a declared key that comes out empty from the parent it
points at.

## Multi-tenancy

Two separate mechanisms, because there are two separate surfaces.

**The console** never accepts a farm id from the request. Every dashboard read
re-derives the holding from the signed-in user through `farmFor(userId)`, and
every dashboard write does the same and ignores any farm the request names.
A request cannot name a holding, therefore it cannot name somebody else's.

**The generated REST endpoints** use native model `ownership` declarations.
Fields, drones, capabilities, herds, herd moves and missions resolve their
`farm_id` against all holdings currently owned by the authenticated caller.
Detections and treatment maps resolve `mission_id` through those holdings.
The resolver queries the app models on each request, so deleted or reassigned
holdings stop granting access. Both lists and individual rows use this scope.

`FarmScope` checks holding eligibility and rejects foreign, malformed or
repeated holding selectors. An account with no holding gets a 403. It does
not rewrite request URLs or supply the row scope. A caller with several
holdings can read all of their holdings without exposing another account's
rows.

These eight generated resource APIs publish `index` and `show` only. Domain
Actions own customer mutations and workflow transitions. Declaring ownership
does not enable generic mission completion, herd movement or prescription
writes.

`tests/unit/farmer-access.test.ts` migrates a private database and exercises the
native router with actual persisted cookie sessions. It checks two owners,
multiple holdings, concurrent requests, hostile selectors, parent deletion
and reassignment, and unavailable generic writes.

The demonstration farm is unowned, which is what keeps the worked example out
of somebody's real numbers.

## Scheduling

`app/Scheduler.ts` runs `ScheduleCapabilityFlights` at 05:30 Europe/Berlin and
`PlanHerdMoves` at 06:00 Europe/Berlin daily. `ScheduleCapabilityFlights`
converts active flight-eligible `FarmCapability` rows into `Mission` rows when
their cadence has come round; `PlanHerdMoves` proposes `planned` `HerdMove`
records that still wait for human authorisation, and lapses unanswered
proposals and unused authorisations.

Three things it deliberately does not do:

- It does not schedule `requested` capabilities. Those need equipment on site
  or a licence check first, so a planned flight would be a promise the schedule
  cannot keep. See [Capabilities that need a visit](/guide/dashboard#capabilities-that-need-a-visit).
- It does not double-book. A field with an existing scheduled flight for the
  same capability is skipped, so a retry does not fill the calendar.
- It does not decide the aircraft.

Daily rather than hourly because cadences are measured in days.

## Failure posture

Every dashboard query is guarded individually with a `safely()` wrapper that
falls back rather than throwing. A dashboard that 500s because one panel's
table has not been migrated is worse than a dashboard with one empty panel.
The same reasoning applies in `catalog.ts`: an unseeded instance serves an
empty catalog rather than an error page.
