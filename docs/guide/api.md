---
description: "The public HTTP API: the catalog, the demonstration field report and the signed ISOXML export, plus the signed-in endpoints and how CSRF works."
---

# HTTP API

The Open Farming HTTP API serves both an unauthenticated public surface (the
capability and use-case catalogs, the demonstration field report, the OpenAPI
3.1 spec, and the TypeScript SDK) and an authenticated, holding-scoped
operational surface covering the farmer console, herding, agronomy, fleet,
orchard tree adoption, and farm security. Because the public API and the
marketing pages read the same catalog layer, the two cannot drift apart.

![The "Read it yourself" section of the field report page, with a panel listing /api/field-report, /api/features, /api/use-cases and the signed ISOXML export](/screenshots/field-report-findings.webp)

The site advertises this itself, at the foot of `/field-report`: every record
on that page is served by these endpoints, no key required, and because the
dataset is generated deterministically the page, the database and the API are
always the same numbers.

Base URL: `https://openfarm.ing/api` in production, `http://localhost:3100/api`
in development.

## Domain-grouped directory & conventions

The live specification (`GET /api/openapi.json`) and zero-dependency TypeScript Client SDK (`GET /api/sdk/typescript`) cover **480 documented HTTP operations across 460 paths** verified on every CI run by `tests/unit/openapi-contract.test.ts`:

| Domain | Prefix / Entry Points | Auth |
|---|---|---|
| **Public catalog & demo** | `/api/features`, `/api/use-cases`, `/api/field-report`, `/api/openapi.json`, `/api/sdk/typescript` | Public |
| **Public leads, waitlist & CSRF** | `/api/csrf`, `/api/demo-requests`, `/api/email/subscribe*`, `/api/email/unsubscribe` | Public (rate-limited) |
| **Auth & account** | `/api/auth/*`, `/api/account/*`, `/api/team/*`, `/api/stream/holding` | Cookie / Bearer |
| **Notifications, Live Activities, Search & Support** | `/api/notifications/*`, `/api/live-activities/*`, `/api/workspace/search`, `/api/admin/impersonation/*` | Cookie / Bearer (Super-Admin for impersonation) |
| **Dashboard & planning** | `/api/dashboard/*`, `/api/agriculture/*`, `/api/native/*`, `/api/portfolio/summary` | Cookie / Bearer |
| **Orchard tree adoption & payments** | `/api/trees/*`, `/api/dashboard/trees/*`, `/api/payments/webhooks/stripe` | Public / Cookie / Stripe Sig |
| **Public farm pages** | `/api/farm-profiles/*`, `/api/dashboard/profile/*`, `/api/dashboard/community/*`, `/api/dashboard/requests/*`, `/api/dashboard/people/*` | Public / Cookie / Staff |
| **Drone & operator telemetry** | `/api/drones/*`, `/api/operator/*`, `/api/flights/*`, `/api/aerials/*` | Drone Key / API Key / Cookie |
| **Integrations & calendar** | `/api/integrations/*`, `/api/calendar/*` | Cookie / Bearer / API Key |
| **Herding & livestock** | `/api/herding/*` (moves, welfare, TAMG vet, dairy, DCAD, colostrum, swine, poultry, equine, silage, liver fluke) | Cookie / Bearer / API Key |
| **Agronomy & EU compliance** | `/api/agronomy/*`, `/api/compliance/*`, `/api/prescriptions/*`, `/api/wildlife/*` | Cookie / Bearer / API Key |
| **Fleet & protocols** | `/api/fleet/*` (Remote ID, LoRaWAN EU868, RTK-GNSS, battery swap, nozzles, AwSV, StVZO, black-box) | Cookie / Bearer / API Key |
| **Farm & cyber-physical security** | `/api/security/*`, `/api/emergency/halt` (fusion, preflight, DPoP, Macaroons, STH, Detached JWS, Envelope KMS, receipts, SBOM, SLSA, SIEM, AI Act) | Cookie / Bearer / API Key |
| **Health & observability** | `/api/health/live`, `/api/health/ready`, `/api/health/jobs`, `/api/health/metrics` | Public (probes) / Scoped |

- **Authentication schemes:** Session cookie (`auth-token`, `SameSite=Lax`), `Authorization: Bearer of_live_...` (scoped API key or native token), or `X-API-Key: of_live_...`.
- **Choosing a holding:** Name it in `farm_id` (or `farm` in the address). With none named, the first holding your role covers is used; Fleet Emergency Halt then stops every holding you may halt. A value that is not a holding id, or two that disagree, answers `422` and changes nothing; a holding outside your access answers `403`.
- **Errors & safety headers:** Security and operational failures return RFC 9457 `application/problem+json` with `X-RateLimit-*` quota headers.
- **Safe repeats:** An `Idempotency-Key` header makes a repeat answer with the first result instead of acting twice. These accept one: planning, authorising, starting, completing, rejecting and aborting a herd move, `POST /api/security/triggers`, `POST /api/security/heartbeats` (signed edge retries within 10 min), creating a delivery pass, `POST /api/operator/flights/{id}/results`, and `POST /api/drones/flights/{id}/results` (24 h TTL). Elsewhere the header is ignored, so look the record up before sending again.

## Endpoints

| Endpoint | Returns |
|---|---|
| `GET /api/features` | Every capability, grouped. `?category=detect\|act\|operate` filters |
| `GET /api/features/{slug}` | One capability with its related use cases resolved |
| `GET /api/use-cases` | Every operation, grouped by segment |
| `GET /api/use-cases/{slug}` | One operation with its capabilities in priority order |
| `GET /api/field-report` | The whole flight record: every detection and the prescription geometry |
| `GET /api/openapi.json` | Machine-readable OpenAPI 3.1 specification covering public, agronomy, fleet, security, and GDPR endpoints (`ETag` cached) |
| `POST /api/demo-requests` | Records a field-visit enquiry. Rate limited |
| `POST /api/email/subscribe` | Records a waitlist signup as pending and mails a link to confirm it. Rate limited, deduplicated |
| `POST /api/email/subscribe/confirm` | The confirm button on `/subscribe/confirm`: turns a pending signup into a subscription with a consent record |
| `GET/POST /api/email/unsubscribe` | Signed unsubscribe link: a GET shows `/unsubscribe`, a POST (the page's button, or a mail client's RFC 8058 one-click) unsubscribes. A link from the weekly digest stops only the digest |
| `POST /api/auth/sign-in`, `/two-factor`, `/sign-out` | Farmer sessions, with the 2FA challenge when it is on. See [Sessions](#sessions) |
| `POST /api/auth/refresh` | Exchange the `refresh_token` from sign-in for a new `token` and `refresh_token`. Native and API clients only |
| `POST /api/auth/sign-up` | Create an account. Answers `202` with the same words whether or not the address already has one; the email that follows tells its owner which. Sign in afterwards |
| `POST /api/auth/two-factor/enable`, `/disable`, `/recovery-codes` | Turn two-factor sign-in on (password and a code from the app) or off (password and an authenticator or recovery code), and replace the recovery codes (an authenticator or recovery code). Five wrong tries lock the check for 15 minutes: `429` with `Retry-After`, also for a right answer. Each code works once. When a change, a sign-in or an account deletion answers `503` after its code was accepted, send it again within five minutes from the same session (or with the same challenge) and no new code is needed |
| `POST /api/auth/confirm` | Confirm the `password`, or the `code` when two-factor sign-in is on, for this session. Opens the actions that answer `403` `step_up_required` for five minutes |
| `POST /api/auth/password/forgot`, `/password/reset` | Password reset: mails a single-use link to `/reset-password` (the same answer whether or not the account exists), then sets the new password and signs out every session |
| `GET /api/auth/verify-email/{id}/{token}` | The single-use link the sign-up mail carries; confirms the address and lands on `/account` |
| `POST /api/auth/verification-notification` | Mails the signed-in farmer a new confirmation link (same-origin, one link a minute) |
| `GET /api/auth/{provider}/redirect`, `GET/POST /api/auth/{provider}/callback` | Google (with PKCE) and Apple OAuth sign-in (`POST` callback handles Apple `form_post`) |

### Field planning & survey evidence

Authenticated (cookie session) and scoped to the caller's live field revision.

| Endpoint | Returns |
|---|---|
| `GET /api/agriculture/planning-fields` | Active owned fields available for survey planning |
| `POST /api/agriculture/planning-preview` | Native CSRF-protected metric survey preview via the digest-pinned Drone worker |
| `GET /api/agriculture/survey-evidence/fields/{farmId}/{fieldId}` | Verified synthetic survey receipts for the current field revision |
| `GET /api/agriculture/survey-evidence/{evidenceId}` | Receipt metadata and verified file manifest |
| `GET /api/agriculture/survey-evidence/{evidenceId}/files/{fileId}` | Byte-verified private original file download (`ETag`, `CSP: sandbox`) |

### Dashboard & herding

Authenticated and scoped to the caller's own holding, unlike the public catalog above.

| Endpoint | Returns |
|---|---|
| `POST /api/dashboard/capability` | Enable, pause, reschedule, or disable a capability |
| `POST /api/dashboard/flight`, `/flight-cancel` | Schedule or cancel an ad-hoc flight |
| `POST /api/dashboard/detection` | Mark a detection treated, dismissed, or reopen it |
| `POST /api/dashboard/detections` | Add a finding by hand: `farm_id`, `field_id`, `kind`, `severity`, `label` (2 to 160 characters) and optional `latitude` with `longitude` and `photo` (a base64url JPEG of at most 750 KB; its EXIF data is removed). Needs `detections:write` on the field |
| `GET /api/dashboard/detections/{id}/photo`, `POST .../photo/remove` | Show the photo of a finding to someone who may see its field, or delete it and keep the finding |
| `POST /api/dashboard/detections/bulk` | Bulk update up to 100 detections on the caller's holding (`treated`, `dismissed`, `open`), or, with `farm_id` and `all_open_through` (a detection id), close every open one up to that id. `list` (`field=3&severity=high`) limits that to the ones a filter shows |
| `GET /api/dashboard/detections/export` | Export holding detections as formula-safe CSV (`?format=csv`) or WGS84 GeoJSON (`?format=geojson`) |
| `POST /api/dashboard/seasons`, `/{id}`, `/{id}/delete` | Add, change or delete a field's crop season: `farm_id`, `field_id`, `year`, `crop` and optional `yield_t_ha`, `price_eur_t`, `seed_eur_ha`, `fertiliser_eur_ha`, `protection_eur_ha`, `machinery_eur_ha`, `other_eur_ha`. Needs `fields:write` on the field; a figure left out is stored as not entered |
| `POST /api/dashboard/fields`, `/{id}`, `/import-geo` | Create/update owned field parcels or import IACS/InVeKoS GeoJSON/KML boundaries |
| `POST /api/dashboard/fields/{id}/gates` | Record a gate to a neighbouring field (`to_field_id`, `position` as latitude and longitude, optional `width_m` and `label`), or remove one by its `key` (`remove`). Herd drives are only planned through recorded gates |
| `POST /api/dashboard/herds`, `/{id}` | Register a herd, put it on a field (`field_id`), rename, house or archive it, and set its count, calving/lambing and breeding-male guards. Field, status and count answer 409 while a drive is planned or out |
| `POST /api/dashboard/herds/{id}/count` | Record a head count (`head`, 0 allowed). The answer says how many are `missing` from the number the herd should have, which stands until they are found or `settled=1` makes the count the new size. Missing animals raise `herd.animals_missing` and email the owner, unless the owner counted. Needs `herding:authorise`; 409 while the herd is on a drive |
| `GET /api/herding/register-export` | Export `HI-Tier` / `VVVO` livestock pasture movement register (`?format=csv\|json`) |
| `POST /api/account/onboarding`, `/farm`, `/api-keys`, `/gdpr-erasure` | 30-second self-service holding onboarding, profile editor, scoped `of_live_...` API keys, or a preview of what GDPR Art. 17 erasure would keep |
| `POST /api/account/delete` | GDPR Art. 17 account deletion. Needs the framework CSRF token (`_token` or `X-CSRF-Token`), `confirm=delete`, and the password, or an authenticator or recovery `code` when two-factor sign-in is on. Answers the erasure receipt, or `429` with `Retry-After` during a lockout |
| `POST /api/account/name`, `/email`, `/password`, `/preferences`, `GET /api/account/email/confirm/{token}` | The account page's own forms. A new address (`email`, `password`) takes effect once the link sent to it is followed, and the old one is told. A new password (`current_password`, `password`, `password_confirmation`) ends every other session. Preferences are `locale` (`en`, `de`, `nl`) and `weekly_digest` |
| `GET /api/portfolio/summary` | Cooperative multi-holding operational rollup across owned and delegated holdings |
| `GET /api/herding/{id}/welfare-report` | Signed animal-welfare audit report for a completed or aborted herding move |
| `GET /api/herding/playground/robustness` | The public playground's robustness proof for one `scenario`: the same drive over many random starts |
| `GET /api/herding/{id}/audit` | A move's audit bundle (`?format=json`, default), or the animals' planned route as GPX (`?format=gpx`). It is not a flight path, and moves have no flight plan to export (`?format=plan` answers 422). GPX needs a move planned over surveyed blocks that have not been resurveyed since; the positions are the survey's own. Any other move answers 422 |
| `GET /api/account/gdpr-export` | Needs a password confirmed in the last five minutes (`403` with `code: step_up_required` otherwise). GDPR Art. 15/20 farmer personal data export (JSON with recursive secret redaction and SHA-256 integrity digest. A duress alarm of the last 72 hours is left out until that time has passed) |
| `GET /api/team`, `POST /api/team/grants`, `/{id}/revoke` | Multi-user farm team role delegation (`co_manager`, `agronomist`, `contractor`, `night_watch`). `field_ids` (up to 100) limits a grant to those fields and `valid_days` (1 to 365, `0` for no end date) ends it; a value that cannot be read answers `422`. Inviting someone again with the same role and fields renews the grant (`200`). A new grant is announced by email, at most once a day per person and only when the owner's own address is confirmed; `invited` says whether it was. Revoking with `all=1` ends every grant the person holds on the holding |
| `GET /api/stream/holding` | Authenticated holding-scoped Server-Sent Events (SSE) live operations stream (`Last-Event-ID` replay) |
| `GET/POST /api/integrations/webhooks`, `POST /api/integrations/webhooks/{id}/action`, `POST /api/integrations/alert-routing` | Signed SSRF-guarded outbound webhooks, secret rotation, delivery ledger, and quiet-hours routing |
| `GET /api/native/dashboard` | What the phone and desktop apps show: fields, flights, findings and capabilities of the holdings the token reaches |
| `POST /api/native/flights`, `/{id}/cancel` | Schedule a flight (`field_id`, `purpose`) or cancel one, from the apps |
| `POST /api/native/detections/{id}` | Set a finding's state from the apps: `intent` is `treated`, `dismiss` or `reopen` |
| `POST /api/native/capabilities` | Switch a capability from the apps: `slug`, `intent` (`enable`, `pause` or `disable`) and optional `field_id` and `cadence_days` |
| `GET /api/calendar/holding.ics` | RFC 5545 iCalendar (`.ics`) feed of scheduled flights, herd moves waiting to be approved or started, the end of spray and veterinary waiting periods (one entry per field or herd and kind, for the last to end; no product names), and SORA permit reminders |
| `POST /api/calendar/links`, `/revoke`, `GET /api/calendar/feed/{token}` | A private link to the same calendar for a calendar app, which cannot sign in. One per person and holding: making a new one ends the old. It works for a year, is read with the maker's access of that day, and stops when they lose it. The calendar carries a reminder two weeks before the link ends |
| `GET /api/herding` | The holding's moves, newest first, 200 at a time (`hasMore`, then `?before_id=<nextBeforeId>` for older ones), each with the welfare envelope it was authorised under and what happened against it |
| `GET /api/herding/export` | Every move of the holding as CSV, or as JSON with `?format=json` |
| `POST /api/herding/preflight` | Checks one herd (`herd_id`, optional `destination_field_id` and weather) against its welfare envelope and the destination's waiting periods, and lists what stands in the way. Changes nothing |
| `POST /api/herding/plan` | Proposes a move. Answers with the row in `planned` and the corridor it would take |
| `POST /api/herding/{id}/authorise` | The human act. Freezes the envelope onto the row and opens a window |
| `POST /api/herding/{id}/reject` | Declines a planned proposal without authorising it |
| `POST /api/herding/{id}/start` | Launches an authorised move while its window is open. Optional `aircraft_serial`, `mission_id` and a weather reading; without one the weather at the field is looked up. Refused when the window has passed, the aircraft is grounded, or weather, route or head count no longer allow it. Takes an `Idempotency-Key` |
| `POST /api/herding/{id}/abort` | Stops a move, from either side of the launch |
| `POST /api/herding/{id}/complete` | Records how a flown drive ended. For a drive broken off with animals unaccounted for, send `confirmed_field_id` and `confirmed_head` after a physical recount instead: the herd is placed on that field with the recounted head (1 up to the head that set out), and any shortfall is recorded on the move as missing |
| `GET /api/herds`, `GET /api/herd-moves` | The mobs and move records on the holding |

Three phases rather than one endpoint, because the thing being automated moves
live animals. `plan` is free and reversible, which is what makes it safe for
the nightly job to call unattended; `authorise` is the only way a move becomes
flyable, and an authorisation that nothing acts on inside its window lapses to
`expired` rather than flying late. A proposal nobody answers lapses after 20
hours, and at once when a `hazard` or `fence_breach` move is planned for the
same mob.

`abort` is the most generously rate limited endpoint on this site, at 240 a
minute. A farmer pressing it repeatedly is a farmer watching something go
wrong, and it is the one request that must never be refused.

See [automated herding](/features/automated-herding) for what the envelope
means, and [the playground](https://openfarm.ing/playground/herding) for the controller running.

### Farm and property security

Authenticated via farmer cookie session or native Bearer token (holding-scoped),
except `POST /api/security/triggers` and `POST /api/security/heartbeats`, which accept replay-bounded
HMAC-SHA256 edge-hub webhooks (`X-OpenFarming-Timestamp` +
`X-OpenFarming-Signature: sha256=...`). The body must carry `farm_id`, and
each holding signs with its own key: the hex HMAC-SHA256 of
`openfarm.ing:edge:farm:<farm_id>` under `SECURITY_EDGE_WEBHOOK_SECRET`.
The deployment secret itself is never accepted, so one hub cannot post
triggers for another holding. An `edge:ingest` API key is the simpler choice.

A signed request is taken once. To retry one that got no answer, send it again
unchanged with the same `Idempotency-Key`: within ten minutes it gets the first
answer. Without that key, or with another one, it is refused as a replay
(`409`). A request answered with a `5xx` was not taken and may be sent again.

| Endpoint | Purpose |
|---|---|
| `GET /api/security` | Holding security overview: active mode, sensors, open & recent incidents, passes, permits, and metrics |
| `POST /api/security/triggers` | Ingest and fuse multi-sensor triggers (edge HMAC webhook or authenticated operator). Each signal needs a `kind`, a `zone_label` and a `confidence` from 0 to 1; `field_id` is optional. A trigger that repeats an open incident within 15 minutes is counted on it and answers `200` with `repeated: true`; after an hour it is raised afresh. Signals of an unknown `kind` are left out and named under `ignored`. `test: true` fills in a made-up signal to try the alarm chain |
| `POST /api/security/heartbeats` | Edge dock only (signed body or `edge:ingest` key): `{ "farm_id", "sensors": [{ "sensor_id", "reading"?, "battery_percent"?, "ups_on_battery"? }] }`, up to 200 sensors. Marks each sensor of the holding as heard from and brings one the watchdog flagged offline back online. A sensor that has never reported shows as awaiting its first heartbeat, and the watchdog only flags a sensor offline once it has reported and then gone quiet for 15 minutes |
| `POST /api/security/mode` | Switch operating mode (`working_day`, `night_armed`, `harvest_rush`, `lambing_calving`, `away_holiday`). Leaving `away_holiday` needs a recent `POST /api/auth/confirm` |
| `POST /api/security/incidents/{id}/respond` | Operator response: `acknowledge`, `floodlights`, `siren`, `verify_drone`, `verify_rover`, `escalate_control_room`, `resolve`, or `dismiss` with a `feedback_label` of `wildlife`, `livestock`, `weather`, `known_person`, `sensor_fault` or `other`. A resolved or dismissed incident takes no further response, and an escalated one is resolved, not dismissed (409). `escalate_control_room` is refused with `no_control_room` (409) when the holding has no control-room webhook and no webhook for escalated incidents. Owners, co-managers and the night watch may respond |
| `POST /api/security/incidents/{id}/legal-hold` | Freeze or release GDPR Legal Hold on an incident with police/insurer case reference. Releasing is for the owner, or a co-manager with an approved `legal_hold_release` break-glass grant, and needs a recent `POST /api/auth/confirm` |
| `GET /api/security/incidents/{id}/evidence` | Export signed SHA-256 chain-of-custody evidence manifest. Needs a recent `POST /api/auth/confirm` |
| `POST /api/security/passes`, `/{id}/revoke` | Create or revoke authorized presence, guardian-dog, and scheduled delivery passes |
| `POST /api/security/permits` | Save SORA night-aviation permit, green strobe, GDPR signage, and control-room settings. A field left out keeps its value. `auto_escalate_seconds` is 30 to 600, and `control_room_remove` deletes the control-room webhook, which a blank URL does not |
| `POST /api/security/preflight` | Unified 7-gate cyber-physical pre-flight check (GNSS/NTRIP, geofence, RF/FTS, dock BMS/tamper/icing, airspace/ADS-B/lightning, `OFR-1` deconfliction). A missing section or reading blocks the launch and is named in `blockingReasons`; a gate that does not apply is declared with `"ntripInUse": false` or `"roverOnSite": false` |
| `POST /api/security/prescriptions/verify` | Validate `Düngeverordnung` / `Pflanzenschutzgesetz` agronomic safety clamps and read-only CAN/ISOBUS diode rules |
| `POST /api/security/readiness-drill` | Run a silent cyber-physical readiness and failover drill across the holding |
| `POST /api/security/duress-check` | Verify primary vs. silent duress disarm PIN (indistinguishable response on coercion; silently raises Tier 3 + Legal Hold and alerts the deputy, the control room and the webhooks, never the console) |
| `POST /api/security/pins` | Set the `disarm_pin` and the optional `duress_pin` of a holding (6 to 12 digits, different). Owner only, needs a recent `POST /api/auth/confirm`, and replaces both |
| `GET /api/security/island-snapshot` | Export signed offline "Island Mode" edge snapshot for severed fiber/LTE survival |
| `POST /api/emergency/halt` | Fleet-wide zero-friction Emergency Halt: aborts active moves as a stop does (a drive in the air holds its herd for a recount and its flight is marked failed), fails flights in the air, cancels scheduled ones, and pauses active capabilities across owned holdings. Each stopped move sends `herd_move.aborted`; with no `reason` the stop is recorded as `emergency_halt` |

### Prescriptions, sustainability, wildlife rescue & observability

Public catalog endpoints (`GET /api/features`, `GET /api/field-report`) emit
weak SHA-256 `ETag` headers and return `304 Not Modified` on matching
`If-None-Match`.

| Endpoint | Purpose |
|---|---|
| `POST /api/compliance/prescription-evidence` | Approve a surveyed revision or confirm actual application evidence using a signed-in owner session |
| `GET /api/prescriptions/{fieldId}/isoxml?map_id={mapId}` | Export safety-clamped, Ed25519-signed ISO 11783-10 (`TASKDATA.XML`) and GeoJSON prescription, or with `format=shp` a zipped ESRI shapefile with a `RATE` per zone (`fieldId=demo` serves the sample field; `?format=xml` downloads XML directly) |
| `GET /api/sustainability` | Holding herbicide/nitrogen/CO2e savings and `Düngeverordnung` ledger (`?format=csv` downloads CSV) |
| `POST /api/wildlife/rescue-links` | Share a field's wildlife finds from the last 48 hours (or the `pins` sent) as an expiring Kitzrettung rescue link (`/rescue/{token}`, at most 24 hours). Refused when there is no find with a position |
| `POST /api/wildlife/rescue-links/{sessionId}/revoke` | End a rescue link before it expires |
| `GET /api/wildlife/rescue/{token}`, `POST .../confirm` | Read thermal fawn coordinates (`?format=gpx` or `?format=kml` for handheld GPS/QGIS downloads) and record volunteer rescue confirmations without full farm account access |
| `GET /api/fleet/summary` | Airworthiness of the holding's registered drones (none registered: an empty list), battery cycle health, recurring weed/disease hotspots, and the contractor bill (`?format=csv` for a CSV): one row for each contractor and agreed rate, summed to the cent from the holding's completed work tickets. A holding without a completed ticket has the status `no_completed_tickets` and no rate or total. A logbook record the drone lacks is listed in `unrecorded` and grounds it |
| `POST /api/fleet/conflicts`, `POST /api/fleet/dock-energy` | Asset double-booking conflict detector and 48-hour off-grid solar/LiFePO4 dock autonomy forecaster |
| `POST /api/agronomy/assess`, `/weather-window`, `/mission-split`, `/resistance-check`, `/nutrient-balance`, `/bbch-forecast`, `/buffer-check`, `/gross-margin`, `/gap-subsidy`, `/disease-risk`, `/water-balance` | Full field science and finance suite: frost, CWSI, compaction, carbon MRV, Delta-T & `BienSchV`, multi-sortie splitter, HRAC resistance, farm-gate nutrient balance, BBCH/GDD, drift buffers, `Deckungsbeitrag` gross margin, GAP `Öko-Regelungen` subsidies, disease risk, and FAO-56 water balance. `assess` takes any of the blocks `frost`, `irrigation`, `compaction`, `carbon`, `weather` and `hotspots` (at most 1000 detections); a block that is sent must be complete. `mission-split` takes `returnMinutes` and optional `outboundMinutes` (the way out takes as long as the way back without it) |
| `GET /api/operator/flights`, `POST /api/operator/flights/{id}/results` | Lists the holding's open flights and closes one with its outcome, findings and treatment map. API key with the `flights:write` scope only ([how to report a flight](/guide/integrations#reporting-a-flights-results)) |
| `POST /api/dashboard/drone/connect`, `GET /api/dashboard/drone/status`, `POST /api/dashboard/drone/{id}/papers`, `POST /api/dashboard/drone/{id}/disconnect` | The farmer's side of `/dashboard/drone`: enter a setup code, follow it, fill in papers the drone did not bring, take it off the holding. Farmer session with `fleet:write` and `flights:write`; the status needs `fleet:read` |
| `POST /api/drones/check-in`, `POST /api/drones/flights/{id}/results` | The drone's side: report its state and get its next flight with the route, then close it. Signed in with the drone's own key ([how a drone connects](/guide/integrations#connecting-a-drone)) |
| `POST /api/drones/flights/{id}/track`, `POST /api/drones/flights/{id}/frames` | What the drone recorded: its track, and its camera pictures one at a time. See [Integrations](/guide/integrations#what-the-drone-recorded) |
| `GET /api/flights/{id}/replay`, `GET /api/flights/{id}/frames/{sequence}`, `POST /api/flights/{id}/frames/remove` | A flight ready to play back, one of its pictures, or delete its pictures and keep the flight. Reading needs `flights:read` on the field, deleting `flights:write` |
| `GET /api/herding/moves/{id}/replay` | A herd drive ready to play back. Needs `herding:read` for the whole holding |
| `GET /api/aerials/{id}`, `GET /api/aerials/{id}/marked` | An aerial photo of the ground the holding's fields lie on (`?size=small` for 360 pixels wide), and the same photo with the fields outlined and named as one SVG file. Only for people who may see a field on it; the marked file needs `fields:read` |
| `GET/POST /api/fleet/blackbox` | Post-flight `EASA AMC1 UAS.SPEC.050` telemetry anomaly analyzer and SHA-256 logbook. An owner releases a held aircraft with `operation: "inspection"`, the `logId` and 12 to 1000 characters of `evidence` saying what was checked; the release is signed with their account and written to the holding's audit log |
| `GET/POST /api/security/regional-advisory` | Regional watch and biosecurity advisories in ~5 km Geohash cells, 7 days; posted near the holding's own mapped fields, at most 3 per holding per cell. Reading needs `lat` and `lon`; there is no default place. Posting needs a confirmed email address and a holding at least three days old |
| `POST /api/security/regional-advisory/{id}/action` | `op=report` says a neighbour's advisory is wrong (three holdings hide it for everybody), `op=remove` takes back one's own. Needs `security:write` |
| `GET/POST /api/compliance/spray-journal`, `GET /api/compliance/signed-bundle` | Statutory 3-year `PflSchG §11` Spray Journal and Ed25519-signed multi-artifact regulator & insurer audit bundle |
| `POST /api/security/uspace-check` | EUROCAE ED-269 U-Space airspace zone check. Zone heights are read in `M` or `FT` (`uomDimensions`), and any other unit is refused. A lower limit counts only when it is given above ground; one above sea level is taken as reaching the ground. The answer's `maxAglMeters` is how high the flight may go without anybody's clearance |
| `POST /api/security/emergency-pass`, `POST /api/security/emergency-pass/{passId}/revoke`, `GET /api/security/emergency-pass/{token}` | First-responder pass (`/emergency/{token}`, 15 minutes to 12 hours) showing the gate, an optional contact to call and the notes the farmer recorded; a note left empty shows as not recorded. Revocable, and removed when the holding is erased |
| `GET /api/security/predator-dossier/{incidentId}` | Needs a password confirmed in the last five minutes. Signed `Wolfsriss` predator-loss state compensation dossier with the hash-chain proof and the fence voltage recorded when the incident was raised. Needs `species`, `head_before` and `head_affected`, and an incident with a predator |
| `GET /api/compliance/export` | Export unified Annual Regulator & Insurer Compliance Archive with SHA-256 hash and 0-100 Insurer Risk Certificate |
| `GET /api/health/live`, `/ready`, `/jobs`, `/metrics` | Fast liveness probe, SQLite/WAL readiness probe (`200`/`503`), background work probe for an outside monitor (`503` when the scheduler, a job or the queue worker has stopped), and sanitized OpenMetrics telemetry |

See [Farm and property security](/guide/farm-security),
[Cyber-physical security](/guide/cyber-physical-security), and
[the security playground](https://openfarm.ing/playground/security).

## GET /api/features

```bash
curl https://openfarm.ing/api/features
```

```json
{
  "categories": [
    { "key": "detect", "label": "Detect", "blurb": "Sensing flights that find the problem while it is still small." },
    { "key": "act", "label": "Act", "blurb": "Treatment that follows the map, so only the affected ground is touched." },
    { "key": "operate", "label": "Operate", "blurb": "The service, the fleet and the reporting that keep it running." }
  ],
  "count": 21,
  "data": [
    {
      "slug": "targeted-weed-control",
      "name": "Targeted weed control",
      "category": "act",
      "tagline": "Spray the weeds, not the field",
      "summary": "Cameras and on-board models find weeds plant by plant, then only the affected square metres get treated.",
      "problem": "Blanket spraying treats the whole field because nobody knows which parts actually carry weeds. ...",
      "steps": [{ "title": "Scan", "text": "The drone flies a fixed grid at low altitude ..." }],
      "sensors": ["RGB camera at 1 cm/px", "Downward LiDAR for canopy height", "RTK positioning"],
      "outputs": ["Weed density map", "ISOXML / shapefile prescription", "..."],
      "cadence": "Two to four scouting flights per crop, timed to the herbicide windows.",
      "readings": ["Treated area as a share of field area", "..."],
      "useCases": ["winter-wheat", "maize", "sugar-beet", "organic-farms", "contractors"],
      "order": 1
    }
  ]
}
```

`?category=` accepts `detect`, `act` or `operate`. An unknown value returns an
empty `data` array with `count: 0`, not an error.

## GET /api/features/{slug}

Adds a resolved `useCases` array (between three and twelve of them, depending
on the capability) so a consumer does not have to make a follow-up call for
each one to render a page.

```bash
curl https://openfarm.ing/api/features/plant-disease-detection
```

```json
{
  "data": {
    "slug": "plant-disease-detection",
    "name": "Early disease detection",
    "useCases": [
      { "slug": "winter-wheat", "name": "Winter wheat and barley", "tagline": "...", "summary": "..." }
    ]
  }
}
```

An unknown slug returns `{ "success": false, "message": "No capability with the slug \"...\"" }`.
The slug is stripped to `[a-z0-9-]` before lookup.

## GET /api/use-cases and /api/use-cases/{slug}

The same shape, keyed by segment instead of category. `?segment=` accepts
`arable`, `permanent`, `protected`, `livestock` or `operator`.

The detail endpoint resolves `features` **in the order the use case lists
them**, most load bearing first. A slug with no matching feature is dropped
rather than emitted as a null.

## GET /api/field-report

The whole flight record behind every map on the site.

```bash
curl https://openfarm.ing/api/field-report
```

```json
{
  "data": {
    "sample": true,
    "farm": "Hofgut Lindenbach",
    "region": "Niederbayern",
    "field": "Lindenbach Nord",
    "crop": "winter wheat",
    "hectares": 24.6,
    "flownAt": "2026-04-18 06:40:00",
    "resolutionCm": 1,
    "durationMinutes": 31,
    "detections": [
      { "kind": "weed", "label": "Chickweed", "x": 0.3156, "y": 0.9546,
        "area_m2": 110, "severity": "low", "confidence": 0.628 }
    ],
    "zones": [{ "x": 0, "y": 0.0455, "w": 0.0625, "h": 0.0455, "rate": 140 }],
    "boundary": [[0.04, 0.02], [0.97, 0.05]],
    "imagery": {
      "url": "/imagery/lindenbach-2026-04-18.webp",
      "bounds": [-0.04, -0.03, 1.05, 1.02],
      "resolutionCm": 4
    },
    "treatedHectares": 4.71,
    "treatedPercent": 19.1,
    "speciesBreakdown": [{ "label": "Blackgrass", "count": 38 }]
  }
}
```

### Read this before you render it

`sample: true` is part of the payload rather than a note in these docs, so a
consumer cannot present these figures as a customer's results by accident. It
is modelled data. If you display it, say so.

### Coordinate space

`x`, `y`, `boundary` and `zones` are all in **normalised field space**: 0..1 on
each axis, with the origin at the top left. There is no projection. A renderer
places a detection at `(x * width, y * height)` inside the field's own bounding
box and needs no geospatial library at all.

`imagery.bounds` is `[minX, minY, maxX, maxY]` in that same space. The numbers
are normally slightly outside 0..1, because a stitch always covers more ground
than the boundary: the aircraft overflies the edges. Draw the image to exactly
that footprint. Letterboxing it would shift every pixel away from the detection
drawn on top of it.

`imagery` is `null`, not an empty object, when the flight has no stitch. A
renderer has to be able to tell "no imagery" from "imagery covering nothing".

An instance with no seeded flight record answers
`{ "success": false, "message": "No flight record has been seeded on this instance." }`.

## POST /api/demo-requests

One of the two unauthenticated public write endpoints (alongside `POST /api/email/subscribe`), so everything about it is deliberately narrow.

![The contact page's early access form: name, email, holding, a segment picker, hectares and a message field](/screenshots/contact.webp)

The form on `/contact` posts to this endpoint. Its fields are the table below,
one for one.

| Field | Required | Limit |
|---|---|---|
| `name` | yes, min 2 characters | 160 |
| `email` | yes, must match a basic address shape | 254 |
| `farm_name` | no | 200 |
| `segment` | no; a use-case slug from the catalog, or `other` | |
| `hectares` | no; a number from 0 to 1,000,000, decimals allowed and rounded to 0.01 | |
| `message` | no | 2000 |

```bash
curl -X POST https://openfarm.ing/api/demo-requests \
  -H 'Content-Type: application/json' \
  -d '{"name":"A Farmer","email":"a@example.com","hectares":268}'
```

Rate limited to 5 per minute per IP. The response says whether it worked and
nothing else: no record id, no echo of the stored row, nothing an enumeration
attempt could learn from. Success is a `201` with
`{ "success": true, "message": "...", "redirect": "/booked" }`, where
`redirect` is the confirmation page in the caller's language (`/de/booked`
from a German page). A refusal is a `422` with
`{ "success": false, "code": "...", "message": "..." }`; `code` is one of
`name`, `email`, `hectares` or `segment`, and a storage failure is a `500`
with code `error`.

A browser form post is answered with a `303` redirect to `/booked` instead, and
a refusal redirects to `/contact?e=<code>#book`, where the page explains that
code beside the field it concerns. With JavaScript the contact page sends the
form with `fetch` and shows the same message without reloading, so nothing the
farmer typed is lost. Without it the form is plain server-rendered HTML and
still works, which is the point on a phone in a farmyard.

## POST /api/email/subscribe

The waitlist signup, at `app/Actions/SubscriberEmailAction.ts`. Rate limited
and deduplicated. Signups are confirmed (double opt-in): the address is stored
as `pending` and gets one email, in the language of the page, with a link to
`/subscribe/confirm`. Nothing else is sent to it and it is not passed to
CommsHQ until the owner presses the confirm button there, which posts to
`POST /api/email/subscribe/confirm`, records the consent in
`newsletter_consents` and sends the welcome email. Opening the link changes
nothing, because mail scanners open links too. Unconfirmed signups are deleted
by the `PurgeUnconfirmedSignups` job once the link expires after seven days.

Every accepted address gets the same answer (`{ "status": "pending" }`, or a
redirect to `/subscribed`), whether it is new, pending or already subscribed,
so the form does not reveal who is on the list. A pending address gets the
confirmation again at most every 15 minutes.

The confirmation and unsubscribe links carry tokens signed with `APP_KEY`, each
under its own scope, so one cannot stand in for the other. Unsubscribing sets
the subscriber's status to `unsubscribed` rather than adding the address to
the mail suppression list, which is strict and would also stop the farmer's
account mail.

## Sessions

A browser signs in to an `HttpOnly` cookie that lasts two weeks from sign-in, or
until it has gone unused for seven days. It gets no refresh token.

Any other client gets the session in the JSON answer of `POST /api/auth/sign-in`
(or `POST /api/auth/two-factor`, with the `challenge_token` and a `code`):

```json
{ "success": true, "token": "...", "expires_in": 3600, "refresh_token": "..." }
```

Send `token` as `Authorization: Bearer <token>`. It lasts an hour. Before it runs
out, or on a `401`, exchange the refresh token:

```bash
curl -X POST https://openfarm.ing/api/auth/refresh \
  -H 'Accept: application/json' -H 'Content-Type: application/json' \
  -d '{"refresh_token":"..."}'
```

The answer has the same three fields. Store the new `refresh_token`: each one works
once, and the old access token stops working with it. After 30 days, a sign-out, a
password change or "sign out other sessions", the exchange answers `401` and the
person has to sign in again. For a machine, use a scoped API key instead.

An account whose password somebody else chose (`buddy user:add
--must-change-password`) signs in with `"password_change_required": true` in
the answer. Every other request counts it as signed out until `POST
/api/account/password` has set a password of its own.

## Operational request examples

### Authenticated machine call with scoped API key

```bash
curl -i https://openfarm.ing/api/fleet/summary \
  -H "Authorization: Bearer of_live_..." \
  -H "Accept: application/json"
```

Responses carry `X-Request-Id` plus `X-RateLimit-Limit`, `X-RateLimit-Remaining`,
and `X-RateLimit-Reset`.

### Fail-closed `422` calculator refusal (`application/problem+json`)

Agronomy and safety calculators never substitute defaults for missing readings:

```bash
curl -X POST https://openfarm.ing/api/agronomy/weather-window \
  -H "Authorization: Bearer of_live_..." \
  -H "Content-Type: application/json" \
  -d '{"airTempC": 19}'
```

```json
{
  "type": "https://openfarm.ing/problems/validation",
  "title": "Unprocessable Entity",
  "status": 422,
  "detail": "Required readings are missing or invalid.",
  "missingFields": ["relativeHumidityPercent"],
  "invalidFields": []
}
```

### Three-phase herding move (`plan` -> `authorise` -> `start`)

```bash
# 1. Propose a reversible move
curl -X POST https://openfarm.ing/api/herding/plan \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: plan-mob3-20260418" \
  -d '{"herd_id":3,"destination_field_id":7,"trigger":"rotational"}'

# 2. Human authorisation freezes the welfare envelope and opens the launch window
curl -X POST https://openfarm.ing/api/herding/42/authorise \
  -H "Authorization: Bearer <token>" \
  -H "Idempotency-Key: auth-move-42"

# 3. Start inside the open window (fails closed if weather/papers/herd changed)
curl -X POST https://openfarm.ing/api/herding/42/start \
  -H "Authorization: Bearer <token>" \
  -H "Idempotency-Key: start-move-42"
```

## CSRF protection

API endpoints with client bundles or destructive account actions, specifically
`POST /api/agriculture/planning-preview` and `POST /api/account/delete`,
enforce native Stacks double-submit CSRF tokens (via `.requireCsrf()` or the
default CSRF middleware without `.skipCsrf()`).

The token lives in the `X-CSRF-Token` cookie, which signed-in pages set. A client
without one (an API client, or a tab open longer than the cookie's two hours)
gets it from `GET /api/csrf`, which answers `204 No Content` with the cookie and
`Cache-Control: private, no-store`, then echoes it in the `X-CSRF-Token` header.
The public catalog and field report never set it: they are cached at the edge,
and a cached cookie would hand one visitor's token to the next.

```bash
curl -c jar -s -o /dev/null https://openfarm.ing/api/csrf
```

Server-rendered HTML forms (`POST /api/demo-requests`, `POST /api/email/subscribe`,
`/api/auth/*`, `/api/dashboard/*`, and `/api/herding/*`) use `.skipCsrf()` so
plain HTML forms continue working before any client script loads on a slow
farmyard connection. Authenticated cookie-backed form actions (`sign-out`,
`/api/dashboard/*`, and `/api/herding/*`) combine `SameSite=Lax` session
cookies with an explicit Fetch-Metadata (`Sec-Fetch-Site`) and `Origin`/`Referer`
same-origin guard in `app/Support/sameOrigin.ts` that rejects cross-site browser
submissions with HTTP 403.

The OAuth callbacks verify the one-shot `HttpOnly` `state` cookie (plus a PKCE
S256 `code_verifier` cookie for Google, and `POST` `form_post` handling for
Apple).

## Generated REST endpoints

Fourteen models carry `useApi` traits behind `auth` and `farm-scope`, with
native model ownership (`ownedFarmIds`) confining lists and individual rows to
the caller's current holdings:

- **Operations (9):** `/api/farms`, `/api/fields`, `/api/drones`, `/api/farm-capabilities`, `/api/herds`, `/api/herd-moves`, `/api/missions`, `/api/detections`, `/api/treatment-maps`
- **Security (5):** `/api/authorized-presences`, `/api/perimeter-zones`, `/api/security-incidents` (one: `/api/security-incidents/{id}`), `/api/security-permits`, `/api/security-sensors`

All fourteen expose `index` and `show` only; domain Actions own mutations. `/api/security-incidents` answers in the same shape from its own two Actions, because it leaves out silent coercion alarms. See
[Architecture](/guide/architecture#multi-tenancy).

`GET /api/perimeter-zones` and `GET /api/security-permits` can list more than
one row for a holding. A holding upgraded from a release that allowed several
keeps its earlier versions for the operator to review (see
[Migration rehearsal](/guide/migration-rehearsal#reviewing-conflicts)). The
version in force has `superseded_by_id: null`; an earlier one names the id of
the version that replaced it. Read settings only from the version in force.

## Notifications, Live Activities, Workspace Search & Audited Support View

Authenticated session endpoints (cookie or native Bearer token) powering the
notification center (`/dashboard/notifications`), Craft iOS / Web Live
Activities, command-palette search, and super-admin support view:

| Endpoint | Purpose |
|---|---|
| `GET /api/notifications` | Returns the signed-in user's inbox (`?limit=`, `?unread=1`, `?category=findings\|security\|herding\|weather\|operations`), unread count, cross-holding urgent attention summary, per-category channel preferences, active snooze window, recent `notification_deliveries` receipts, active Live Activities, registered push devices, pending outbox count, and VAPID public key |
| `GET /api/notifications/export` | Downloads the signed-in user's notification history, preferences, registered push devices, and recent delivery receipts as `openfarming-notifications.json` (30/min) |
| `POST /api/notifications/read`, `POST /api/notifications/delete` | Marks one notification (`id`), a whole category (`category`), or every unread notification (`all=1`) as read; or deletes one inbox item (`id`) or clears all read items (`clear_read=1`) (60/min) |
| `POST /api/notifications/preferences` | Saves per-category `in_app`, `email`, and `push` channel preferences across all five categories (`findings`, `security`, `herding`, `weather`, `operations`) |
| `POST /api/notifications/snooze` | Temporarily mutes non-life-safety email and push notifications for `minutes` (`15` to `1440`; `0` clears the snooze immediately) |
| `GET /api/notifications/push/vapid-key` | Returns the installation's RFC 8292 VAPID public key (from env or lazily generated and AES-256-GCM sealed in SQLite) |
| `POST /api/notifications/push/subscribe`, `POST /api/notifications/push/unsubscribe` | Registers or removes a browser Web Push subscription (`endpoint` + `p256dh`/`auth` keys) or native mobile device token (`expo`, `fcm`, `apns`; up to 10 devices per user; dead/404/410 endpoints pruned automatically) |
| `POST /api/notifications/test` | Triggers an end-to-end test delivery across in-app inbox, email, and registered push devices |
| `POST /api/notifications/flush` | Platform `super-admin` only (10/min): flushes due email, push, and webhook deliveries from `alerts:outbox` immediately |
| `GET /api/live-activities` | Lists active Live Activities (`lone_worker`, `herd_move`, `flight`) across the caller's accessible holdings plus sanitized Craft ActivityKit token registrations |
| `POST /api/live-activities/register`, `POST /api/live-activities/unregister` | Registers or removes a rotating hexadecimal Apple ActivityKit push token (`farm_id`, `kind`, `entity_id`, `push_token`, optional `label`; 12-hour TTL, up to 12 per user) |
| `POST /api/live-activities/demo` | Starts (`op=start`) or ends (`op=end`) a preview Drone Scouting Live Activity in the Web Live Activity Dock and Craft ActivityKit payload (20/min) |
| `GET /api/workspace/search` | Tenant-scoped command-palette search (`?q=...`, 120/min) across accessible holdings, open findings (`detections:read`), fields (`fields:read`, query >= 2 chars), and permitted console destinations |
| `GET /api/admin/impersonation/users` | Platform `super-admin` (`guard: platform`) only (60/min): lists eligible non-admin accounts available for audited support view; rejects active impersonation credentials |
| `POST /api/admin/impersonation/start` | Platform `super-admin` + verified email + 5-minute step-up confirmation + 10-500 char `reason` (15/min): starts a 15-minute, strictly read-only (`GET` only), hash-chained audited session via `Auth.startImpersonation(subjectId, reason)` stored in separate `HttpOnly` cookie `of_impersonation` preserving the admin's `auth-token`; rejects self-impersonation and nesting |
| `POST /api/admin/impersonation/stop` | Ends the active support-view session atomically via `Auth.endImpersonation` and clears `of_impersonation` (the only write endpoint permitted while support view is active) |

## Agronomy, Crop Science, Soil, Water & Finance Endpoints

All endpoints below are documented in `GET /api/openapi.json` and `/api-docs`
and fail closed with `422` (`missingFields` / `invalidFields`) whenever a
deciding reading is absent or unreadable. See
[Precision agronomy & compliance](/guide/agronomy-compliance) for worked
examples and field-by-field rules.

### Spray microclimate, pollinators & lockouts

- `POST /api/agronomy/thermal-inversion` (vertical gradient `T_10m - T_2m` + `Delta T` spray lockout), `POST /api/agronomy/bee-protection` (`BienenschutzV` `B1`-`B4`; tank mixes: two insecticides or a non-pyrethroid insecticide with an azole are `B1`, a pyrethroid with an azole is `B2` with `pyrethroidMixNote` `NB6623`, `B1` with `NB6612`/`NB6613` or no note), `POST /api/agronomy/tank-mix` (`WALES` mixing sequence, water pH/hardness conditioning, JKI anti-drift nozzles).
- `GET/POST /api/agronomy/phi-rei` (statutory spray REI/PHI/grazing lockouts; `POST /api/agronomy/phi-rei/{id}/void` with a `reason` voids one entered by mistake and keeps it on record), `POST /api/agronomy/copper-cap` (EU Reg. 2018/1981 7-year & organic copper cap), `POST /api/agronomy/washpad` (`Phytobac` / `Biobed` sizing + `WHG` zero-discharge).

### Soil, nutrients, slurry & drainage

- `POST /api/agronomy/soil-lab` (VDLUFA A-E soil lab + `CaO` liming), `POST /api/agronomy/gypsum-lime` (subsoil `CaSO4` / lime), `POST /api/agronomy/slurry-gate` (`DueV §6` slurry spreading gate), `POST /api/agronomy/slurry-storage` (`DueV §12` 6-to-9-month capacity), `POST /api/agronomy/manure-separator` (P/N partitioning).
- `POST /api/agronomy/soil-compaction` (Terranimo 35 cm subsoil compaction), `POST /api/agronomy/ctf-tramline` (CTF alignment), `POST /api/agronomy/soil-erosion` (`ABAG`/`GAEC 5`), `POST /api/agronomy/compost-biochar` (BioAbfV + EBC biochar CO2e), `POST /api/agronomy/drainage-nitrate` (EU 50 mg/L nitrate leaching + weir), `POST /api/agronomy/tile-drainage` (iron-ochre clogging + weir).

### Water, irrigation & hydrology

- `GET/POST /api/agronomy/water-permits` (`Wasserrechtliche Erlaubnis` quota ledger), `POST /api/agronomy/soil-sensor-cal` (Topp dielectric + salinity + PAW%), `POST /api/agronomy/irrigation-salinity` (FAO-29 SAR/LF + emitter fouling), `POST /api/agronomy/fertigation` (Tank A/B precipitation guard), `POST /api/agronomy/rainwater-harvest` (roof catchment + cistern autonomy), `POST /api/agronomy/flood-hydrology` (SCS-CN runoff + herd evacuation).

### Crops, seeding, specialty horticulture & biodiversity

- `POST /api/agronomy/seeding-plan` (`TKG` variable-rate seeding), `POST /api/agronomy/seed-passport` (EU Reg. 2016/2031 `Pflanzenpass` + PLS), `POST /api/agronomy/crop-rotation` (`Fruchtfolge` + EU `GAEC 7`), `POST /api/agronomy/cover-crop` (GAEC 6 + N-fixation), `POST /api/agronomy/weed-threshold` (Cousens IPM threshold), `POST /api/agronomy/spectral` (NDVI/NDRE/NDWI/EVI/SAVI priority queue), `POST /api/agronomy/strip-trial` (paired t-test ROI).
- `POST /api/agronomy/orchard-frost` (winter chill & late-frost protection sizing), `POST /api/agronomy/pome-fruit` (Streif Index + bitter-pit + Mills apple scab), `POST /api/agronomy/viticulture` (`°Oechsle` + `Peronospora`), `POST /api/agronomy/hops-trellis` (trellis wind load + downy mildew), `POST /api/agronomy/soft-fruit-tunnel` (polytunnel heat + `Botrytis` + pickers), `POST /api/agronomy/greenhouse-vpd` (CEA VPD + Botrytis + CO2), `POST /api/agronomy/asparagus-ridge` (`Spargel` foil flips + `Johanni` cutoff), `POST /api/agronomy/oilseed-rape` (`Winterraps` rosette + flea-beetle + Phoma), `POST /api/agronomy/sugar-beet` (`Ruebenmiete` frost + tare), `POST /api/agronomy/seed-potato` (`Myzus persicae` + `PVY` isolation + `SaatkartoffelV`).
- `POST /api/agronomy/forestry` (`Borkenkaefer` + `WBI 1-5`), `POST /api/agronomy/apiary` (Varroa + 48 h spray notice), `POST /api/agronomy/biodiversity` (`BNatSchG §39` + pollinator corridors), `POST /api/agronomy/briefing` (cited deterministic farm morning briefing).

### Harvest, storage, traceability, biomass & food safety

- `POST /api/agronomy/grain-drying` (shrinkage + `EMC` aeration safety), `POST /api/agronomy/silo-co2` (headspace CO2 spoilage + dew-point aeration fan gate), `POST /api/agronomy/grain-quality` (`E`/`A`/`B`/`C` milling wheat + Hagberg Falling Number), `POST /api/agronomy/mycotoxin` (EU 2023/915 DON/ZEA/ergot), `POST /api/agronomy/cold-storage` (CA potato/root storage), `POST /api/agronomy/cold-chain` (EN 12830 MKT + HACCP quarantine).
- `GET/POST /api/agronomy/lots` (EU EC 178/2002 seed-to-silo lot traceability ledger), `POST /api/agronomy/organic-audit` (EU Bio-VO 2018/848), `POST /api/agronomy/hofladen-recall` (LMIV 14-allergen labels + SHA-256 recall), `POST /api/agronomy/farm-vending` (`Regiomat` > 7 C cold-lock + `JuSchG`), `POST /api/agronomy/csa-farmbox` (`SoLaWi` box allocation + cold-pack routing).
- `POST /api/agronomy/silage-biogas` (`Fahrsilo` compaction + biogas yield), `POST /api/agronomy/biogas-fermenter` (`FOS/TAC` + H2S + flare), `POST /api/agronomy/woodchip-biomass` (`ISO 17225-4` + self-heating), `POST /api/agronomy/plastics-recycling` (`ERDE` + `EN 17033`).

### Farm finance, carbon, land & insurance

- `POST /api/agronomy/damage-claim` (`Wildschaden` BJagdG §34 / hail SHA-256 dossier), `POST /api/agronomy/parametric-insurance` (drought/heat payout trigger), `POST /api/agronomy/grain-hedging` (MATIF forward hedge + washout cap), `POST /api/agronomy/land-valuation` (`Bodenpunkte` + `Pachtobergrenze`), `POST /api/agronomy/succession-dscr` (`Hofübergabe` DSCR stress test).
- `POST /api/agronomy/eudr-carbon` (EU EUDR 2023/1115 DDS + soil carbon credits), `POST /api/agronomy/decarbonization-scope3` (GHG Scope 1/2/3 + HVO100), `POST /api/agronomy/crcf-mrv` (EU CRCF Reg. 2024/3012).

## EU Plant Protection & CAP Conditionality Endpoints

Strict statutory plant-protection, residue, nitrate, and CAP conditionality
gates (see [Regulatory compliance matrix](/guide/regulatory-compliance#2-strict-plant-protection-compliance)):

- `POST /api/agronomy/pflschg-gate` (`PflSchG §9` Sachkunde + 3-year Fortbildung, `§16` Gerätekontrolle, `§12(5)` BVL authorisation & 18-month Aufbrauchfrist, `NT`/`NW`/`NW701`/`NW800`/`NG`/`SB` Auflagen, `Dir. 2009/128/EC` Art. 14 IPM, `§12(2)` sealed surfaces, `PflSchAnwV §4` protected areas, `§18` aerial derogation >= 48 h notice, and `Reg. (EU) 2023/564` record readiness).
- `POST /api/agronomy/ppp-storage-check` (`TRGS 510`, `GefStoffV §8`, `WHG` containment bunding, `PflSchG §12(5)` banned-stock quarantine, `DIN EN 1717` Cat. 5 fill air gap, and `PAMIRA` rinse), `POST /api/agronomy/substance-ban-check` (EU/German `PflSchAnwV` active-substance bans, glyphosate `§3b` rules, and BVL `NT101-NT109` terrestrial edge-structure drift matrix), `POST /api/agronomy/drift-water-matrix` (BVL `NW605-642` surface-water nozzle matrix, `NW701/NW706` slope runoff, and `NH677-NH681` treated-seed Heubach dust limits).
- `POST /api/agronomy/ipm-check` (`PflSchG §3` / `Dir. 2009/128/EC` Annex III 8 IPM principles, FRAC/IRAC/HRAC MoA rotation, operator PPE, `EN 15695` Cat. 4 cab filtration, and worker re-entry notice), `POST /api/agronomy/ppp-authorisation-check` (`PflSchG §12` `Indikationszulassung`, `Reg. (EC) 1107/2009` Art. 46 `Aufbrauchfrist` & Art. 53 emergency derogation, `PflSchG §46` `GP`-number, and `Reg. (EU) 2018/848` organic compatibility), `POST /api/agronomy/mrl-residue-check` (`Reg. (EC) 396/2005` EU MRLs, baby-food 0.01 mg/kg cap, ARfD/RASFF Art. 19 withdrawal, and Art. 18 traceability).
- `POST /api/agronomy/duev-red-zone-check` (German `DüV §§ 4, 5, 6, 13a` Nitrate Red-Zone -20% N cap, parcel 170 kg organic N limit, winter `Sperrfristen`, soil state, and slope waterway buffers), `POST /api/agronomy/ppp-disposal-check` (`PflSchG §12(5)` / `KrWG` `AVV 02 01 08*` hazardous PPP disposal, `PAMIRA` empties, and `WHG` rinsate dilution), `POST /api/agronomy/gaec-cap-check` (EU CAP `Reg. (EU) 2021/2115` & German `GAPKondV` `GLÖZ` 1-8 conditionality), `POST /api/agronomy/seed-biocontrol-check` (`Reg. (EU) 2016/2031` Plant Passports & quarantine pests, `SaatG`/`SortG §10a` `Nachbau`, and `BNatSchG §40` biocontrol release), `POST /api/agronomy/wsg-protection-check` (`WHG §§ 51/52` & `SchALVO` Drinking-Water Protection Zones I-III bans and autumn residual nitrate).

## Livestock, Herding, Wildlife & Animal Welfare Endpoints

### Herd health, feeding, dairy & species welfare

- `GET/POST /api/herding/veterinary` (TAMG milk/meat withdrawal locks; `POST /api/herding/veterinary/{id}/void` with a `reason` voids one entered by mistake and keeps it on record & 6-month antibiotic therapy frequency), `POST /api/herding/thermal-welfare` (livestock THI heat-stress & wind-chill gate), `POST /api/herding/grazing-plan` (rotational pasture biomass, `GVE/ha`, and `DueV` 170 kg N ceiling).
- `POST /api/herding/dairy-tank` (bulk-tank `SCC`/`TBC`/cooling + TAMG milk withdrawal pickup gate), `POST /api/herding/milking-robot` (AMS saturation + conductivity mastitis), `POST /api/herding/transition-cow` (`Trockensteher` DCAD + `BHB` ketosis), `POST /api/herding/calf-colostrum` (`Brix >= 22%` + TierSchNutztV), `POST /api/herding/feed-ration` (TMR & enteric `CH4`), `POST /api/herding/forage-balance` (winter DM reserve), `POST /api/herding/silage-fermentation` (pH, butyric acid, `NH3-N`, `Listeria`, aerobic stability), `POST /api/herding/liver-fluke` (Ollerenshaw `Mt` wetness forecast).
- `POST /api/herding/poultry-welfare` (TierSchNutztV §16 to §19 broiler limits: 33 kg/m², up to 39 with `densityNotified`, a three-cycle 35 kg/m² average under 1600 g from `previousCycleDensitiesKgPerM2`, not for `extensiveOrOrganic` flocks or under 500 birds; laying hens 9/m²; HPAI housing order), `POST /api/herding/swine-welfare` (EU 2008/120 + SchwHaltHygV ASF lock), `POST /api/herding/equine-welfare` (BMEL stall + fructan laminitis + FEC), `POST /api/herding/small-ruminant` (lambing hypothermia + FAMACHA + shearing), `POST /api/herding/aquaculture` (DO + toxic `NH3`), `POST /api/herding/transport-check` (`EU Reg. 1/2005`).

### Strict `TierSchG` & wildlife protection gates

See [Regulatory compliance matrix](/guide/regulatory-compliance#3-strict-german-animal-welfare-amp-wildlife-compliance):

- `POST /api/herding/tierschg-audit` (`TierSchG §§ 1, 2, 3, 5, 11, 17` & `TierSchNutztV` keeper Sachkunde, daily inspection, mechanical barn alarm/backup power, electric-prod ban, anaesthesia/analgesia mandate, `§11` commercial permit, calf housing, and tethering ban; calves need their age, pen, contact and roughage answers, and in a group weight and floor), `POST /api/herding/cattle-welfare` (`TierSchG §§ 2-3` & `BMEL` cattle cubicle ratio, calving box, water troughs, pasture shade/shelter, and `Kuhtrainer` ban), `POST /api/herding/emergency-slaughter-check` (`Reg. (EC) 1099/2009`, `Reg. 1/2005` non-ambulatory ban, `Reg. 853/2004` <= 2 h emergency slaughter, and `TierSchG §4a` stunning), `POST /api/herding/sow-welfare` (`TierSchNutztV §30` & `Dir. 2008/120/EC` 6.5 m^2 farrowing pen, 5-day crate cap, 5.0 m^2 mating group, weaning age, and non-routine tail-docking).
- `POST /api/herding/mutilation-traceability-check` (`TierSchG §§ 4c, 5, 6` anaesthesia & mutilation/chick-culling bans, `TierSchNutztV §11` calf water/roughage/iron, and `ViehVerkV` / `(EU) 2016/429` 7-day HIT-Datenbank traceability; `compliant` is `null` while something in `notAssessed`, such as the calves' haemoglobin, is open), `POST /api/herding/transport-fitness-check` (`Reg. (EC) 1/2005` fitness to travel, German `TierSchTrV §10` 28-day calf age & 8-hour slaughter cap, thermal limits, and driver competency, by the same journey rules as `transport-check`; `youngestAnimalAgeDays` is required for all but poultry, and a journey over 8 hours asks for the vehicle and haulier approvals), `POST /api/herding/tierhaltkennzg-check` (German `TierHaltKennzG` Levels 1-5 & `TierSchNutztV` barn NH3/CO2/H2S/daylight/noise audit), `POST /api/herding/biosecurity-antimicrobial-check` (German `TAMG §58` therapy frequency Kennzahl 1/2, `Reg. (EU) 2022/1255` reserve-antibiotic & prophylaxis bans, `TÄHAV §12c` antibiogram, and `SchwHaltHygV` biosecurity).
- `POST /api/herding/pasture-welfare-check` (`TierSchG §2` & `BMEL` outdoor pasture shelter, frost-free water, toxic-plant sweep, equine fencing, and mud depth), `POST /api/herding/beekeeping-compliance-check` (`BienSeuchV`, `TierGesG §4` & `TAMG` apiary registration, AFB health cert, `Sperrbezirk` bans, and *Varroa* duty), `POST /api/herding/small-ruminant-welfare-audit` (`TierSchG §2` shearing & footrot, `TierSchHuV` guardian dogs, `Wolfsabweisender Grundschutz` fences, and `ViehVerkV §34` double ID).
- `POST /api/wildlife/kitzrettung-audit` (`TierSchG §1/§17` & `BJagdG` pre-mowing fawn rescue due diligence, 4-hour staleness limit, `Jagdpächter` coordination, and post-mowing release proof), `POST /api/wildlife/bird-deterrence-check` (`BNatSchG §§ 39, 44, 45(7)`, `EU Birds Dir. 2009/147/EC`, and `Nachtruhe` non-lethal bird deterrence gate), `POST /api/wildlife/mowing-corridor-check` (`BNatSchG §§ 39, 44`, `BJagdG` & `TierSchG` inside-out mowing, cutting height, night-mowing ban, refuge strips, and ASF harvest notice).

## Fleet, Machinery, Hardware Protocols & EU Aviation Endpoints

### Fleet operations, machinery, contractors & hardware protocols

- `GET/POST /api/fleet/contractor-tickets`, `POST /api/fleet/contractor-tickets/complete`, `POST /api/fleet/contractor-tickets/review` (Maschinenring work tickets; with a `contractorEmail`, the person who signs in with that address and has the `contractor` role can report the outcome of that ticket, and of no other; an area over twice the planned one is refused with `422` `implausible_area`; an outcome more than 10 % off the planned area, or with a declaration of no, waits in review until the holding accepts it for billing or rejects it: the area worked and the contractor's `geofenceDeclared` and `windDeclared` statements, recorded with who entered them and a SHA-256 receipt of what was declared; nothing measures them).
- `POST /api/fleet/battery-adr` (LiPo SoH predictor + ADR UN3480/UN3481 manifest; each pack needs its `carriage`), `POST /api/fleet/battery-swap` (multi-drone LiPo staging), `POST /api/fleet/swarm-route` (TSP + 2-opt multi-field drone routing & crosswind heading, at most 40 fields per route), `POST /api/fleet/obstacle-clearance` (`VDE 0105` overhead power-line clearance), `POST /api/fleet/noise-budget` (`TA Lärm` `dB(A)`).
- `POST /api/fleet/remote-id` (EASA Direct Remote ID: the operator number, serial, position, altitude and speed are required. Send the full operator number as issued, private characters included, to have its check character verified; only the 16-character public part is broadcast. A public ID alone is accepted on its format, with `checksumVerified: false`), `POST /api/fleet/lorawan-budget` (EU868 1% ETSI duty cycle), `POST /api/fleet/rtk-gnss` (SAPOS/NTRIP precision lockout).
- `POST /api/fleet/machinery-efficiency` (ISOBUS wheel slip & combine grain loss), `POST /api/fleet/tractor-ballast` (4WD axle split + diesel savings), `POST /api/fleet/nozzle-calibration` (JKI `+/-10%` nozzle wear + swath `CV% <= 10%`), `POST /api/fleet/pump-hydraulics` (Hazen-Williams head loss + pipe-burst shutoff), `POST /api/fleet/energy-optimize` (Agri-PV & `EPEX SPOT` dynamic load scheduling), `POST /api/fleet/microgrid-agripv` (DIN SPEC 91434 + EEG §51 arbitrage), `POST /api/fleet/machinery-ring` (KTBL + `§24 UStG` settlement), `POST /api/fleet/fgas-compliance` (EU F-Gas Reg. 2024/573), `POST /api/fleet/fuel-tank-awsv` (`AwSV` `WGK 2` diesel/AdBlue bunding), `POST /api/fleet/road-transport` (`StVZO §32/§34` axle-load & `§70` escort compliance).

### Strict EU aviation & SORA gates

See [Regulatory compliance matrix](/guide/regulatory-compliance#1-strict-eu-and-german-aviation-compliance):

- `POST /api/fleet/easa-operation-check` (EASA `(EU) 2019/947` & `2019/945` Open/Specific/STS/SORA 2.5 classification, remote pilot competency & 5-year expiry, Direct Remote ID, night green strobe, `LuftVO §21h` zones with the distances to an airfield, transport corridor and hospital as required fields, and `LuftVG §37` 750,000 SDR liability cover), `GET/POST /api/fleet/occurrences` (`Reg. (EU) 376/2014` & `2019/947` Art. 19(2) 72-hour ECCAIRS occurrence tracker, `?format=eccairs` E5X JSON export, live dispatch/herding grounding hold, and inspector release), `POST /api/fleet/sora-oso-check` (SORA 2.5 OSO #01-#24, ERP, and Step #9 enhanced containment readiness for SAIL I-VI), `POST /api/fleet/pilot-currency` (90-day type recency, annual emergency drill, zero-tolerance alcohol `LuftVO §4a`, and `ArbZG` duty/rest).
- `POST /api/fleet/red-battery-check` (EU RED `2014/53/EU` bands & EIRP caps plus ADR `UN 3480/3481`, `UN 38.3`, and `(EU) 2023/1542` Digital Battery Passport), `POST /api/fleet/uspace-conformance` (`Reg. (EU) 2021/664` Art. 4 DAR evacuation, Art. 8 NetRID, Art. 10 4D conformance, and Art. 11 traffic link), `POST /api/fleet/luc-om-audit` (`Reg. (EU) 2019/947` Part C LUC SMS, Operations Manual currency, annual ERP drill, site survey, EU DoC, and 3-year logbook retention), `POST /api/fleet/crossborder-check` (`Reg. (EU) 2019/947` Art. 13/12(4) cross-border host NAA confirmations, Art. 41 third-country registration, and `Reg. (EC) 785/2004` liability insurance).
- `POST /api/fleet/pdra-sts-check` (`Reg. (EU) 2019/947` Appendix 1 `STS-01`/`STS-02` & `PDRA-S01/S02/G01/G02/G03` eligibility), `POST /api/fleet/airspace-permit-check` (German `LuftVO §§ 21/21h(3)`, `LuftVG §25` & `BGB §905` CTR clearances, landowner consent, emergency-scene lockouts, and corridor setbacks), `POST /api/fleet/camp-maintenance-check` (`AMC1 UAS.SPEC.050(1)(f)` Life-Limited Parts, AD/SB directives, dual-inspection sign-off, FCF, and corrosion intervals), `POST /api/fleet/weather-icing-check` (SORA OSO #23/#24 rotor-icing lockout, AFM gusts, density-altitude thrust margin, geomagnetic `Kp` GNSS storm risk, and civil twilight transition), `POST /api/fleet/battery-charging-safety` (`VdS 3103` & `DGUV 205-041` LiPo storage/charging fire safety, F90/Type 90 cabinets, sub-zero lockouts, and quarantine drums), `POST /api/fleet/geo-caging-grb-check` (SORA 2.5 Contingency Volume, 1:1/ballistic/parachute Ground Risk Buffer, and geo-caging containment; with a parachute `parachuteSinkRateMs` is required).

## Cryptographic Trust, Edge Security & Operational Resilience Endpoints

### Zero-trust edge hardware, tokens & cryptographic proofs

- `GET /api/security/devices` + `POST /api/security/devices/{bootstrap,enroll,rotate}` (zero-trust Ed25519 edge hardware onboarding), `POST /api/security/mtls-verify` (dock X.509 SHA-256 pin verification; `notAssessed` says so when `certNotAfterIso` was left out), `POST /api/security/firmware-attest` (Ed25519 firmware + CVE pre-takeoff gate; `notAssessed` names the installed binary and device class when they were not given to compare), `POST /api/security/clock-cert-guard` (edge RTC clock skew & X.509 mTLS cert-chain validation).
- `POST /api/security/dpop-verify` (RFC 9449 Ed25519 DPoP), `POST /api/security/macaroon` (mint, offline-attenuate, verify capability macaroons), `POST /api/security/edge-entitlements` (offline Ed25519 dock/drone tokens), `POST /api/security/bloom-revocation` (compact Island-Mode Bloom filter), `POST /api/security/secret-leases` (ephemeral prefix-revocable leases).
- `GET /api/security/merkle-anchor` (SHA-256 Merkle root + `O(log N)` inclusion proof), `GET/POST /api/security/signed-tree-head` (inspect or issue an Ed25519 STH over the holding Merkle root), `POST /api/security/detached-jws` (RFC 7797 Ed25519 detached JWS + SHA-256 chunked manifests), `POST /api/security/envelope-kms` (AES-256-GCM KEK/DEK envelope encryption), `POST /api/security/signed-receipt` (chained Ed25519 non-repudiation action receipts), `POST /api/security/commit-reveal` (tamper-proof mission/bid locking), `POST /api/security/fpe-attestation` (format-preserving ID pseudonymizer + edge hardware attestation gate), `POST /api/security/shamir-escrow` (`GF(256)` `k`-of-`n` split/combine), `GET/POST /api/security/key-transparency` (append-only key epoch verification).

### Access control, detection, supply chain & site safety

- `POST /api/security/abac-evaluate` (explicit-deny ABAC + open-redirect guard), `GET/POST /api/security/break-glass` (`operation` `request` with `scope` `legal_hold_release`, a `reason` of 20 characters and `ttlSeconds` up to 1800; the owner answers with `approve` or `revoke` and the `grantId`), `POST /api/security/egress-dlp` (clearance-gated DLP redaction), `GET/POST /api/security/kill-switches` (per-holding & global emergency feature kill-switches), `GET/POST /api/security/canaries` (honey-token tripwires), `POST /api/security/network-threat` (trusted-proxy XFF + CIDR + impossible travel), `GET /api/security/fim-status` (SHA-256 File-Integrity Monitor), `POST /api/security/chaos-drill` (opt-in deterministic cyber-physical failover drills).
- `GET /api/security/sbom` (EU CRA CycloneDX 1.5 JSON), `POST /api/security/slsa-attest` (Ed25519 in-toto/SLSA v1.0), `POST /api/security/coop-benchmarks` (`k >= 5` + Laplace DP), `GET /api/security/policy-sunsets` (RFC 8594 regulatory & API sunset audit), `GET /api/security/siem/export` (OCSF v1.1 / CEF), `GET /api/security/slo-quota` (SLO burn rate + holding quotas), `POST /api/security/insurance-actuarial` (0-100 resilience grade + discount dossier), `GET /api/sdk/typescript` (auto-generated typed SDK with ETag).
- `POST /api/security/storage-hazard` (slurry H2S/CH4/O2, grain silo, cold store; the readings that kind of facility cannot be judged without are required), `POST /api/security/biosecurity` (ASF/HPAI/BTV-3 `Sperrzone` protocols), `POST /api/security/fence-energizer` (`>= 4000 V` `Wolfschutz` + earthing + leakage), `POST /api/security/barn-fire` (`>= 70 C` spontaneous combustion + `DIN EN 62305` + PV SPD), `POST /api/security/lone-worker` (SVLFG dead-man switch + ArbZG/WBGT), `POST /api/security/seasonal-crew` (`MiLoG` wage + `SvEV` housing + `ArbStV` quarters), `POST /api/security/governance` (`BGB §594a` land leases + `ArbZG` harvest crew shifts), `POST /api/security/evidence/sanitize` (magic-byte + polyglot check + lossless JPEG EXIF GPS stripper, for a file of up to 750 kB sent as base64 text), `GET/POST /api/security/csp-report` (CSP telemetry), `GET /api/account/security-audit`, and `POST /api/account/sessions/revoke-others`.

## GDPR, AI Act, Data Act & NIS2 Governance Endpoints

See [Regulatory compliance matrix](/guide/regulatory-compliance#4-strict-gdpr-amp-german-bdsg-privacy-compliance):

- `GET/POST /api/security/ai-act` (EU AI Act Reg. 2024/1689 HITL ledger), `POST /api/security/consents` (GDPR Art. 7 hash-chained consents), `GET/POST /api/security/gdpr/breaches` (GDPR Art. 33/34 72-hour personal data breach triage & authority/subject notification register), `POST /api/security/gdpr/dpia` (GDPR Art. 35/36 DPIA & BDSG §4 TOM evaluator), `GET /api/security/gdpr/ropa` (SHA-256 sealed GDPR Art. 30 Record of Processing Activities), `POST /api/security/gdpr/transfer-audit` (GDPR Art. 28 AVV & Chapter V international transfer / Schrems II TIA audit), `GET/POST /api/security/gdpr/dsar` (GDPR Art. 12(3) / Art. 15-22 DSAR 1-month SLA & Art. 18 processing restriction ledger).
- `POST /api/security/gdpr/lia` (GDPR Art. 6(1)(f) 3-step Legitimate Interest Assessment), `POST /api/security/gdpr/dpo-check` (GDPR Art. 37-38 & German `BDSG §38` mandatory DPO & conflict-of-interest check), `POST /api/security/gdpr/employee-privacy` (GDPR Art. 88, `BDSG §26` & `BetrVG §87(1) Nr. 6` employee anti-surveillance guard), `GET /api/security/gdpr/signage` (live multi-lingual `de`/`en`/`nl` `BDSG §4(2)` / Art. 13 layered entrance signage generator in JSON or `?format=html` print-ready A4 poster), `POST /api/security/gdpr/minimization-audit` (GDPR Art. 5(1)(c)/(e), Art. 4(5) & WP216 dataset minimization and anonymization audit), `POST /api/security/gdpr/consent-art22-audit` (GDPR Art. 7/8 consent validity and Art. 22 automated decision-making human-in-the-loop safeguards), `POST /api/security/gdpr/toms-art26-audit` (GDPR Art. 32 TOMs readiness and Art. 26 joint-controllership arrangements), `POST /api/security/gdpr/tdddg-cookie-audit` (German `TDDDG §25` cookie consent & GDPR Art. 13/14 privacy notice completeness).
- `POST /api/security/gdpr/ai-act-interface-audit` (EU AI Act `Reg. (EU) 2024/1689` Art. 5 prohibited practices, Annex I high-risk safety-component duties, and Art. 50 transparency), `POST /api/security/gdpr/eu-data-act-audit` (EU Data Act `Reg. (EU) 2023/2854` connected machinery access, portability, GDPR primacy, and cloud switching), `POST /api/security/gdpr/nis2-incident-audit` (EU `NIS2` / `BSIG` 24 h / 72 h / 30 d food-supply cyber incident reporting & GDPR Art. 33 coordination), `POST /api/security/gdpr/subprocessor-chain-audit` (GDPR Art. 28(2)/(3)(g)/(4) multi-tier subprocessor authorisation, change notice, flow-down AVVs, and Chapter V residency), `POST /api/security/gdpr/retention-legal-hold-audit` (GDPR Art. 5(1)(e) / Art. 17(3)(b)/(e) vs. `AO §147` / `BDSG §4` retention & Legal-Hold proportionality conflict resolver), `GET /api/compliance/scorecard` (live four-pillar EU aviation, plant-protection, `TierSchG`, and GDPR/`BDSG` compliance scorecard).

## Orchard Tree Adoption & Payments Endpoints

- `POST /api/trees/{slug}/notes` saves a verified member’s `body` (1 to 1000 characters) with `visibility` set to `private` or `public`. Send `operation=delete` with `entry_id` to remove your own entry. Private notes are visible only to their author. The public JSON and Atom feeds omit both kinds of entry.
- `GET /api/trees`, `GET /api/trees/{slug}`, `GET /api/trees/{slug}/updates.xml`, `GET /api/trees/calendar.ics`, `POST /api/trees/{slug}/adopt`, `POST /api/trees/adoptions/{id}/cancel`, `POST /api/trees/adoptions/{id}/resume`, `POST /api/trees/adoptions/{id}/profile`, `POST /api/trees/shipments/{id}/delivered`, `POST /api/trees/billing-portal` (public orchard offerings, Atom update feed, adoption calendar feed, subscription checkout, sponsor profile, delivery confirmation, and billing portal).
- `POST /api/dashboard/trees`, `POST /api/dashboard/trees/{id}`, `POST /api/dashboard/trees/{id}/status`, `POST /api/dashboard/trees/{id}/updates`, `POST /api/dashboard/trees/shipments`, `POST /api/dashboard/trees/shipments/bulk`, `GET /api/dashboard/trees/shipments/export`, `POST /api/dashboard/trees/shipments/{id}` (grower tree management, seasonal orchard updates, and harvest box shipment fulfilment).
- `POST /api/payments/webhooks/stripe` (signed Stripe billing webhook listener).

## Farm Page Endpoints

How they work together is on [Farm pages](/guide/farm-pages).

- `GET /api/farm-profiles` (search with `q`, `region`, `practice`, `offer`, `amenity`, `category`, `rating`, `open=1`, `fresh=1`, `unclaimed=1`, `sort`, `page`), `GET /api/farm-profiles/{slug}` (its reviews with `sort`, `stars`, `product`, `words`, `page`), `GET /api/farm-profiles/{slug}/updates.xml`, `GET /api/farm-profiles/{slug}/events.ics` (`post` for one event), `GET /api/farm-profiles/{slug}/share.jpg`, `GET /api/farm-profiles/{slug}/qr.svg`, `GET /api/farm-profiles/{slug}/photos/{id}` (`width` is `320`, `640`, `960` or `1280` for a smaller WebP; without it, the whole JPEG) (public).
- `GET /api/farm-profiles/{slug}/cover.svg`, `GET /api/farm-profiles/{slug}/map.svg`, `GET /api/farm-map/overview.svg` (the same words as the search; `theme=dark` for the dark map), `GET /api/farm-map/tiles.json`, `GET /api/farm-map/tiles/{z}/{x}/{y}` (public).
- `POST /api/farm-profiles/{slug}/follow` (`following=0` stops), `POST /api/farm-profiles/{slug}/reviews` (`product_id` for one of its products), `POST /api/farm-profiles/{slug}/reviews/remove`, `POST /api/farm-profiles/{slug}/reviews/{id}/helpful` (`helpful=0` takes it back), `POST /api/farm-profiles/{slug}/questions` (`body`), `POST /api/farm-profiles/{slug}/questions/{id}/remove`, `POST /api/farm-profiles/suggest` (signed in), `POST /api/farm-profiles/{slug}/report` and `POST /api/farm-profiles/{slug}/visits` (`what` is `view`, `directions`, `contact` or `link`; open to everybody).
- `POST /api/farm-profiles/{slug}/claim` (`method` is `email`, `website` or `review`), `POST /api/farm-profiles/claims/{id}/verify`, `POST /api/farm-profiles/claims/{id}/withdraw` (signed in, with a confirmed email address).
- `POST /api/dashboard/profile/start`, `POST /api/dashboard/profile` (`section` is `basics`, `contact`, `offer` or `hours`), `POST /api/dashboard/profile/publish`, `POST /api/dashboard/profile/products`, `POST /api/dashboard/profile/products/{id}/remove`, `POST /api/dashboard/profile/location` (`action` is `save`, `find` or `remove`; `precision` is `exact` or `area`), `POST /api/dashboard/profile/photos`, `POST /api/dashboard/profile/photos/{id}`, `POST /api/dashboard/profile/posts`, `POST /api/dashboard/profile/posts/{id}/remove`, `POST /api/dashboard/profile/reviews/{id}/reply`, `POST /api/dashboard/profile/questions/{id}/answer` (`answer`, or `dismiss=1`) (the owner or a co-manager).
- `POST /api/dashboard/requests/{id}` (`status` is `new`, `contacted`, `scheduled` or `closed`, with a `note`), `POST /api/dashboard/people/{id}/password-link` (staff).
- `POST /api/dashboard/staff/invitations` (`email`), `POST /api/dashboard/staff/invitations/{id}/withdraw`, `POST /api/dashboard/staff/{id}/remove` (staff, after a recent confirmation), `POST /api/account/admin-invitation/accept` (whoever was invited).
- `POST /api/dashboard/community/claims/{id}`, `POST /api/dashboard/community/listings/{id}`, `POST /api/dashboard/community/reports/{id}` (staff, with a `decision`).


## Application evidence and reporting

Send JSON to `POST /api/compliance/prescription-evidence` with `farmId`, `fieldId`, `mapId` and one of the following intents. The server takes the operator identity from the session.

| Intent | Required evidence |
|---|---|
| `approve` | A ready map on an active surveyed field, a completed survey mission, `productKind`, `zones`, `seasonNitrogenAppliedKgHa`, `seasonHistoryRef` and `setbackSurveyRef`; for nitrogen, also `nitrogenFraction` and `nitrogenRequirementKgHa`, the field's determined requirement for the season, which the season's total may not exceed. Include `nitrogenFraction` for nitrogen fertiliser. Store the returned revision. |
| `confirm` | `revision`, matching `lockoutId`, `treatedHectares`, `rateLPerHa` or `rateKgPerHa`, `bvlRegistrationNo`, `operatorName`, `operatorCertificateId`, `beeClass`, `eppoCode`, `windSpeedMs`, `deltaTC` and `waterwayBufferM`. Optional: `iacsParcel` (the FLIK, say; otherwise the field's position is recorded) and `growthStageBbch`. The recorded spray time is the application time. |
| `confirmNitrogen` | `revision`, `appliedAt` in UTC with milliseconds, `treatedHectares`, `rateKgNHa` and `unit` set to `kg_n_ha`. |

Each zone needs a unique `zoneId`, a longitude and latitude polygon, `areaHa`, `waterwayDistanceM`, `ratePerHa` and compatible `unit`. Include zero-rate buffers. Each physical pass uses a distinct map. Corrections require a fresh revision. The spray journal accepts ISO timestamps in `from` and `until`.

A spray without a map goes in with `POST /api/compliance/spray-journal` and `fmis:write`: `lockoutId` of its recorded waiting period, `eppoCode`, `treatedHectares`, `rate` with `rateUnit` (`l_ha` or `kg_ha`), `bvlRegistrationNo`, `beeClass`, `operatorName` and `operatorCertificateId`, and optionally `crop`, `iacsParcel`, `growthStageBbch`, `windSpeedMs`, `deltaTC` and `waterwayBufferM`. Field, product and time come from the waiting period. The export lists every recorded spray that is not in the journal under `unconfirmed`, and every entry from 2026 that lacks a required detail under `incomplete`.

A late harvest stays in progress until an authenticated reviewer posts a `harvest_review` stage with the same lot, field and crop plus an `evidenceRef`. Supply `occurredAt` on the original event. The server sets the review time. A treatment hold blocks delivery even after review.

Readiness reports use JSON in each online sensor's last reading. Supply the matching numeric `assetId`, UTC `measuredAt` and only the measured controls. Supported numeric readings are `upsBatteryPercent` on UPS assets and `fenceVoltageKv` on fence energisers. Explicit boolean results are `secondarySimHealthy`, `outOfBandLorawanHealthy`, `privacyMaskDigestValid`, `tpmAttestationValid` and `otaSignatureValid`. Missing or stale controls withhold the certificate and appear in `drill.missing`.
