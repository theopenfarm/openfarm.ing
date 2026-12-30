---
description: "The farmer console: fields, flights, detections, treatment maps, herding, security and fleet records, and what each screen can and cannot do yet."
---

# The farmer console

Implementation and physical-operation limits are recorded in the [capability status and roadmap](/features/#implementation-status). Scheduling and status changes do not execute a flight.

The console is written for people who would rather be outside. The menu names
only what is opened every day: the farm, problems, fields, weather, flights and
messages, plus herds and adopted trees on a farm that has them. **More** opens
`/dashboard/more`, which lists every other page with one sentence on what it is
for. On a phone the menu is a bar along the bottom with the first four and
More. A role that may open only a few pages sees all of them in the menu.

The same rules hold on every page: what needs an answer comes first, one button
stands out, and figures, downloads and settings that few people need are folded
away under a plain heading. Every page ends with an address to write to.

![The start page of a farm: a list headed What needs you today with an open alarm, urgent problems, frost and smaller problems, each with one button, and below it what somebody would like to do](/screenshots/dashboard.webp)

The start page answers one question, "What needs you today?", as a short list
built by `app/Support/today.ts`: open alarms, urgent problems, herd moves
waiting for a yes, frost, then what can wait. Each line has one button that
leads to the right part of the right page. Below it are the four things a farmer
most often wants to write down or book, whether spraying is possible, and the
land from above. Everything comes from the holding's own records. Until its first
flight is complete, the demonstration field's map can be opened as an example,
marked as not the farmer's land. Each team role sees only what it may read, and
only the forms it may send.

| Page | Shows |
|---|---|
| `/dashboard` | What needs somebody today, buttons for reporting a problem, booking a flight, writing down a spraying and working alone, whether spraying is possible, the land from above, each field and the last flights. Without a farm yet: a form with two questions to set one up |
| `/dashboard/more` | Every page this person may open, grouped, with a sentence on what each is for |
| `/dashboard/notifications` | Multi-channel notification center: filterable & searchable in-app inbox (findings, security, herding, weather, orchard tree adoptions, team access grants, and contractor tickets), category mark-read, JSON export, cross-holding urgent attention list, real-time Live Activities (Web Dock + Craft iOS ActivityKit for lone-worker timers, herding drives, and drone flights), per-category in-app/email/push channel preferences, temporary snooze, 1-click browser Web Push (VAPID) setup, outbox queue status with super-admin flush, recent delivery ledger, and end-to-end test delivery ([full visual showcase](/guide/notifications)) |
| `/dashboard/capabilities` | All 21 marketed capabilities (`8 Detect`, `8 Act`, `5 Operate`), what is running, waiting for a visit or paused at a glance, and per-holding cadence controls |
| `/dashboard/drone` | Connect a drone with the 8 characters printed on it, then see in one sentence what it is doing or waiting for. Surveys, flights, results and the logbook follow by themselves ([how it works](/guide/integrations#connecting-a-drone)) |
| `/dashboard/flights` | Flights per month over the last twelve months, the flight schedule with an optional preferred day or window, a private calendar link for phone calendars, and `.ics` download |
| `/dashboard/weather` | The next chance to spray, a calendar of good hours, and the temperature against freezing for one field over the next five days, judged by the limits of the spray check. Shows nothing when no forecast can be read |
| `/dashboard/planning` | A survey preview for an active field and its explicit metric declaration |
| `/dashboard/surveys` | Saved simulated survey coverage, source identities, and private original-file downloads |
| `/dashboard/replay` | One flight (`?flight=`) or herd drive (`?move=`) played back: the drone on the map, its onboard camera, the findings, with a slider to any moment |
| `/dashboard/detections` | Findings from flights and added by hand (field, kind, severity, description, optional position and photo) with single/bulk resolution, safe CSV/GeoJSON exports, what is still open by kind and severity, and how much has been dealt with |
| `/dashboard/herding` | Proposed, authorised, active, and historical herd moves, fields closed to grazing after a spray, and animals on medicine |
| `/dashboard/security` | Property security modes, Fleet Emergency Halt, sensors, incidents, Legal Hold, delivery passes, SORA/GDPR permits, live four-pillar EU Compliance Scorecard, Art. 30 RoPA & printable `BDSG §4` entrance signage, Art. 33/34 breach & Art. 15-22 DSAR ledgers, Key Transparency, Shamir Escrow, ABAC, FIM, and Island Mode snapshots; who is working alone now, with check-in and end buttons |
| `/dashboard/sustainability` | Herbicide and nitrogen savings, `DüV` headroom, EU GAP CSV export, harvest lots and spray lockouts, two worked examples with every assumption listed, and 0-100 Agricultural Insurer Risk Certificate |
| `/dashboard/fleet` | Drones and machines: which are ready to fly, their hours, next inspection and battery cycles, EASA 72-hour occurrence log with ECCAIRS 2 JSON export and inspector grounding release, jobs for contractors, sample calculations, bills and flight recordings folded away (battery transport, solar, noise, positioning, ballast), and the contractor bill from completed work tickets with CSV export. A ticket issued to a contractor's email address is on that contractor's own `/dashboard`, where they report its outcome |
| `/dashboard/seasons` | Crop rotation, field by year, with a mark where the same crop stands twice running. Then the crop history: what each field grew per harvest year, its yield, and income, costs and margin per hectare. Money shows only to people who may edit the field, and a margin only once every cost is entered. Below it, what each confirmed spray did: affected area per hectare on the survey it was planned from against the next flight of the same kind |
| `/dashboard/trees` | Orchard tree adoption management: create and publish adoptable tree offerings (orange, olive, lemon, almond, apple, and more), post seasonal orchard journal updates, manage adopter subscriptions, and dispatch or export annual harvest-box shipments |
| `/dashboard/fields` | Self-service parcel & herd management, IACS/InVeKoS GeoJSON/KML importer, `HI-Tier`/`VVVO` pasture export, and whether hedges may be cut back now (`BNatSchG §39`) |
| `/dashboard/team` | Who can see and do what: people with access first, a form to give someone a role (`co_manager`, `agronomist`, `contractor`, `night_watch`), a table of what each role may do, taken from the same rules the server enforces, and access that has ended |
| `/dashboard/profile` | The holding's [public page](/guide/farm-pages): story, photos, products, contact, opening hours, news and answers to reviews, with what is still missing |
| `/dashboard/admin` | For staff only: their start page. What waits for an answer, the newest visit requests, common tasks and a few numbers about the site |
| `/dashboard/requests` | For staff only: visits and early access asked for on the contact page, by status, with a note for the team and who changed it last |
| `/dashboard/directory` | For staff only: every farm page in any state, who runs it, and hiding or restoring it |
| `/dashboard/people` | For staff only: every account, with an emailed password link and the audited support view |
| `/dashboard/community` | For staff only: claims on farms, suggested farms and reports waiting for a decision |
| `/dashboard/integrations` | Named "Who gets alarms" in the menu. Who is told about an alert and when (quiet hours, deputy, control room), signed outbound webhooks with their delivery ledger, scoped `of_live_...` API keys and, folded away for developers, the live SSE stream, the OpenAPI file and the list of software parts (SBOM) |
| `/dashboard/portfolio` | All farms side by side, cross-holding urgent findings & security attention panel, each holding from above with open findings by severity, `Hofübergabe` succession DSCR stress-test posture, Ed25519 signed audit bundle export, and (for platform super-admins) searchable `#support-view` audited impersonation with live hash-chained `#audit-trail` preview |
| `/account` | Email confirmation status and resend, change of name, email address (confirmed at the new one, the old one told) and password, the language of account mail and the weekly digest, holding profile editor, Cryptography & Native Stacks 2FA (`/two-factor/setup`), Key Transparency epochs, Merkle Audit Root, GDPR Art. 15/20 download, and GDPR Art. 17 erasure check |

## Public, adopter, and zero-login views

These companion pages sit outside the holding rail and serve visitors, tree
adopters, developers, volunteers, or emergency responders directly:

| Page | Shows |
|---|---|
| `/playground/herding` & `/playground/herding/compare` | Deterministic herding controller across 27 modelled pasture scenarios and side-by-side comparison |
| `/playground/security` & `/playground/security/{scenario}` | 12 deterministic farm-security scenarios running the live fusion, standoff, and compliance engines |
| `/playground/agronomy` | Public agronomy lab: set weather, date, crop state, axle load, and dock charge and run 18 calculators on an example farm |
| `/trees`, `/trees/{slug}`, `/my-trees` | Public orchard tree adoption catalog, individual tree journal profiles, recurring Stripe-backed tree adoption checkout, and the adopter's subscription & harvest-box portal |
| `/farms`, `/farms/{slug}`, `/farms/suggest`, `/farms/claim`, `/following` | The [farm directory](/guide/farm-pages): search, a farm's page with news and reviews, suggesting and claiming a farm, and news from the farms somebody follows |
| `/api-docs` | Interactive OpenAPI 3.1 API explorer with 480 documented operations across 460 paths |
| `/rescue/{token}` | Expiring zero-login Kitzrettung volunteer fawn-rescue pin map with GPX/KML handheld GPS downloads, 1-tap Mark Rescued controls, and post-mowing fawn release confirmation |
| `/emergency/{token}` | Expiring zero-login first-responder (`Feuerwehr`, vet, police) pass showing gate coordinates, contact details, water access, chemical store, and battery isolation notes |

## Keyboard shortcuts

Signed-in operators can navigate the console without leaving the keyboard:

| Shortcut | Action |
|---|---|
| `Cmd+K` / `Ctrl+K` | Open the tenant-scoped Command Palette to jump across holdings, open findings, fields, and console pages |
| `Alt+N` | Toggle the top-navigation Notification Drawer from any page |
| `/` | Focus the instant keyword filter on `/dashboard/notifications` or `/dashboard/portfolio` |
| `?` | Open or close the Keyboard Shortcuts reference modal |
| `Esc` | Close the active drawer, palette, or modal |

::: tip Fast incident and finding triage
Press `Alt+N` anywhere in the console to inspect unread alerts, click **High & critical** on `/dashboard/notifications?filter=urgent` to focus only on high-severity items, or press `Cmd+K` to jump directly to a specific parcel or open finding.
:::

## Capabilities

`app/Support/capabilities.ts` is the bridge between what the site sells and
what a farmer can switch on. It builds the list **from the catalog**, then
folds in the holding's own rows. A capability with no row is `off`: not configured. Catalog presence does not
establish operational availability.

That ordering matters. Every capability on the marketing pages appears in the
console whether or not the farm has turned it on, so the dashboard can never
quietly offer less than the site advertises. That is also why the header can
derive its active count and current total of 21 without a second source of truth.

![What the drone looks after: 0 of 21 running, and the Detect group with one requested and three paused capabilities, each with a button to resume or switch off, and the ones not switched on folded away](/screenshots/dashboard-capabilities.webp)

The ones a farm does not use sit folded under "Not switched on". In the other states, an active capability shows its cadence,
its last flight and its flight count; an unused one shows a cadence box and
Turn on; a paused one shows Resume; and a requested one explains itself.

| Status | Meaning |
|---|---|
| `active` | Configured for cadence scheduling. The scheduler creates records, not aircraft dispatch |
| `paused` | Configured but not being scheduled |
| `requested` | Asked for, waiting on a visit. Never scheduled |
| `off` | Never configured (no row), or switched off by the farmer |

Switching a capability off keeps its row as `disabled`, with its cadence, its
last scheduled flight and, for a visit-gated capability, when it was approved
(`approved_at`). Switching it back on resumes the schedule instead of flying at
once, and an approved capability flies again without another visit; a request
that was never approved goes back to waiting for one. A switched-off field
override hands its field back to the holding-wide setting.

`nextDue()` returns `lastFlown + cadenceDays`, and returns empty when the
capability is not active or nothing has been flown yet. The first flight is
scheduled by the visit, not by the cadence.

### Capabilities that need a visit

Eight capabilities cannot simply be switched on. Turning one on records a
**request** rather than promising a flight the schedule cannot keep.

| Capability | Why |
|---|---|
| [Drone seeding](/features/drone-seeding) | Needs a hopper aircraft on site |
| [Frost protection](/features/frost-protection) | Needs equipment on site and a site profile flown first |
| [Pollination support](/features/pollination-support) | Needs indoor aircraft and a house survey |
| [Wildlife detection before mowing](/features/wildlife-rescue) | Needs a licence check before a first flight |
| [Livestock and fence checks](/features/livestock-and-fences) | Needs a licence check and a route survey |
| [Automated livestock herding](/features/automated-herding) | Needs a route survey and a licence/authorisation check |
| [Non-lethal protection](/features/non-lethal-protection) | Needs a perimeter survey, wildlife-law clearance and night aviation authorisation |
| [Perimeter and intruder detection](/features/intruder-detection) | Needs a property-line GDPR privacy-masking survey, entrance signage and night aviation clearance |

`requiresVisit(slug)` is the predicate. `ScheduleCapabilityFlights` skips
`requested` rows entirely.

## Core form writes

Every console write resolves the target holding through `holdingsForAction()`
(`app/Support/holding-request.ts`). A user with multiple holdings or delegated
team access may pass `farm_id` (or `?farm=`), which is validated against
`accessibleFarmsFor()`, the caller's RBAC role permissions, and field-level
scope (`reachCovers()`). Malformed or conflicting selectors fail with `422`,
and foreign or out-of-scope holdings fail with `403`.

| Route | Does | Rate limit |
|---|---|---|
| `POST /api/dashboard/capability` | Enable, pause or switch off a capability, set its cadence and optional field scope | 60/min |
| `POST /api/dashboard/flight` | Put one flight on the schedule outside the cadence (with optional preferred date window) | 30/min |
| `POST /api/dashboard/flight-cancel` | Cancel a scheduled flight, recording `status: 'cancelled'` and `cancellation_reason` | 30/min |
| `POST /api/dashboard/detection` | Mark a detection treated, dismissed, or reopen it | 120/min |

Beyond these core four, `/api/dashboard/*` also provides holding-scoped form
routes for fields and gates (`/api/dashboard/fields*`), crop seasons
(`/api/dashboard/seasons*`), manual detections and photos
(`/api/dashboard/detections*`), herds and counts (`/api/dashboard/herds*`),
drone setup (`/api/dashboard/drone/*`), and orchard tree offerings and harvest
shipments (`/api/dashboard/trees*`). See [HTTP API](/guide/api) for the full
route list.

![The flights page: a form to book a flight first, then two booked flights beside the ones already flown](/screenshots/dashboard-flights.webp)

![The problems page: nine open problems, worst first, each with Done and Not a problem, and a folded form to report another](/screenshots/dashboard-detections.webp)

Each write validates against the catalog rather than the database: a flight can
only be booked for a flight-eligible `purpose` in `features.ts` (blocking
`automated-herding`, which has its own 3-phase workflow, and the two non-flying
capabilities `sustainability-dashboard` and `field-assistant`), and a
visit-gated capability must be approved first (`?e=approval`). A form that
offered only what had been synced would silently shrink if a sync had not run,
which is why `capabilityOptions()` reads the content module directly.

Cancelling only ever touches a flight that is currently `scheduled` and belongs
to the caller's holding. Booking checks for an existing scheduled flight for
the same field and purpose first: if a new preferred date window is supplied it
updates that window (`?ok=dated`), otherwise it redirects with `?ok=already`
rather than creating a duplicate.

## Redirect flags

The console has no client-side state, so the result of a write comes back in
the query string.

| Flag | Meaning |
|---|---|
| `?ok=...` | The write succeeded: `active`, `paused`, `requested`, `off`, `scheduled`, `dated`, `already`, `cancelled`, `treated`, `dismissed`, `open` |
| `?e=noholding` | The account has no farm yet |
| `?e=unknown` | The slug or id was not in the catalog |
| `?e=notfound` | The row exists but not on this holding, or not in a state the action applies to |
| `?e=field` | The named field does not belong to this holding |
| `?e=approval` | The capability requires an on-site visit and approval before ad-hoc booking |
| `?e=date` | The preferred date or date window was invalid or in the past |

`?e=notfound` deliberately covers both "does not exist" and "is not yours".
Distinguishing them would tell a caller whether an id exists on somebody else's
holding.

## Property security console (`/dashboard/security`)

The security console gives holding owners one place to manage physical and
cyber-physical protection without client-side state drift:

- **Fleet Emergency Halt:** Always-visible red kill switch (`POST /api/emergency/halt`) exempted from step-up friction.
- **Operating modes:** Switch between `working_day`, `night_armed`, `harvest_rush`, `lambing_calving`, and `away_holiday`.
- **Alarms & GDPR Evidence Vault:** Close an alarm, mark it as a false alarm with the reason, or call the control room. Notes on what was done, Legal Hold and the signed SHA-256 chain-of-custody manifest are folded under each alarm.
- **Authorized presence & delivery passes:** Register scheduled milk tankers, worker beacons, farm vehicles, and Livestock Guardian Dog collars.
- **Cyber-physical readiness & Island Mode:** Run an on-demand silent readiness drill (`POST /api/security/readiness-drill`) or export a signed offline Island Mode snapshot (`GET /api/security/island-snapshot`).
- **Regulatory compliance hub (`#regulatory-compliance`):** Inspect the live four-pillar compliance scorecard, download the signed v2 Annual Compliance Archive (`/api/compliance/export`), Art. 30 RoPA, or printable A4 `BDSG §4(2)` entrance signage, and log or update GDPR Art. 33/34 personal data breaches, Art. 15-22 DSAR statuses, and Art. 18 processing restrictions inline.
- **Multi-holding switcher:** Farmers and cooperatives managing multiple holdings can switch active holdings via `?farm=<id>` across every holding-scoped page in the dashboard rail (including `/dashboard`, `/dashboard/capabilities`, `/dashboard/flights`, `/dashboard/weather`, `/dashboard/fields`, `/dashboard/seasons`, `/dashboard/trees`, `/dashboard/detections`, `/dashboard/herding`, `/dashboard/security`, `/dashboard/sustainability`, `/dashboard/fleet`, `/dashboard/planning`, `/dashboard/surveys`, `/dashboard/drone`, `/dashboard/replay`, `/dashboard/team`, `/dashboard/integrations`, and `/account`; only `/dashboard/portfolio` and `/field-report` are cross-holding or public).

See [Farm and property security](/guide/farm-security) for the full architecture.

## Notifications, Live Activities, and command-palette search

- **Notification center (`/dashboard/notifications`):** Unifies the durable in-app inbox (`@stacksjs/notifications`), cross-holding urgent attention counts, per-category channel preferences across five categories (`findings`, `security`, `herding`, `weather`, `operations`) and three channels (`in_app`, `email`, `push`), temporary snooze (`15` to `1440` minutes for non-life-safety email and push), 1-click browser Web Push (RFC 8292 VAPID), recent delivery receipts, and an end-to-end test delivery control. Resolving a detection automatically marks its matching unread high-severity inbox notice as read.
- **Live Activities (Web Live Dock & Craft iOS ActivityKit):** Tracks three time-bounded field operations in real time (`lone_worker` shift countdowns, `herd_move` drives, and `flight` scouting sorties) over the holding SSE stream (`live_activity.updated`) and Apple ActivityKit push tokens (`@stacksjs/push`). Each reader sees them in their own language, and only those their role allows; a lone worker always sees their own shift.
- **Workspace command palette (`GET /api/workspace/search`):** Searches accessible holdings, open findings (scoped by `detections:read`), fields (scoped by `fields:read`), and permitted console destinations from any dashboard screen without leaking cross-tenant rows or pages the caller's role cannot open.

## Orchard tree adoption (`/dashboard/trees`, `/trees`, `/my-trees`)

Growers with permanent orchards can publish adoptable trees directly from `/dashboard/trees` and fulfil annual harvest boxes without third-party marketplaces:

- **Grower workflow (`/dashboard/trees`):** Create offerings across ten supported species (`orange`, `olive`, `lemon`, `almond`, `apple`, `cherry`, `fig`, `walnut`, `avocado`, `peach`), set capacity, annual or monthly pricing (`eur`, `usd`, `gbp`), harvest window, and box weight, post seasonal orchard updates (`dormant`, `blossom`, `fruit_set`, `growing`, `ripening`, `harvest`, `pruning`, `drone_scan`), and create, bulk-update, or CSV-export harvest-box shipments (`scheduled` -> `harvested` -> `packed` -> `shipped` -> `delivered`).
- **Adopter workflow (`/trees`, `/trees/{slug}`, `/my-trees`):** Visitors browse offerings, subscribe to per-tree Atom feeds (`/api/trees/{slug}/updates.xml`) or an adoption iCalendar (`/api/trees/calendar.ics`), adopt a tree through Stripe Checkout (the local ledger is for development and tests only), manage renewals via the Billing Portal, update their shipping profile, and confirm box delivery.
- **Production checkout:** New subscriptions pause if Stripe or its webhook secret is unavailable. No spot is reserved, no transaction is recorded and no shipment is scheduled. Browsing and tree notes remain available.
- **Billing reconciliation:** Signed Stripe events land on `POST /api/payments/webhooks/stripe`, and the nightly `ReconcileTreeSubscriptions` job reconciles subscription status against the database.

## The demonstration farm never appears here

`catalog:sync` publishes Hofgut Lindenbach with `user_id` null, and
`accessibleFarmFor()` only ever returns holdings owned by or delegated to the
signed-in user. The worked example behind the public field report is therefore
reachable from no dashboard.

To get a console with data in it locally, see
[Quickstart](/guide/quickstart#a-dashboard-with-something-in-it).

## Resilience

Every query in `dashboard.ts` and `capabilities.ts` is wrapped in `safely()`,
which returns a fallback rather than throwing. One unmigrated table must not
take the whole page down.

## Choosing your own password

Somebody who gets an account from a colleague signs in with the password they
were given and lands on `/password/change`. Every other page of the account
leads back there, and the API and the app count them as signed out, until they
have chosen a password of their own. After that they go on to the page they
asked for, and the given password no longer works.

## What Open Farming staff see

An account with an administrator role (`admin`, `superadmin`, `super-admin`, or
`owner`) and a verified address reads every holding on every console page. A bar
above the page says so and switches between holdings; `/dashboard/portfolio`
lists them all. Staff change nothing on a holding they do not own or work on:
they hold read permissions only, and any request that is not a `GET` skips those
holdings. The holding's activity log gets one `staff_view` entry per person and
day, whichever page or export was read. Lists that cover several holdings leave
those out until one is named.

The rules are in `app/Support/staff-access.ts`. Team pages, API keys and
calendar links stay with the people of the holding.

### An administrator's own pages

An administrator who owns no farm and works on none lands on `/dashboard/admin`
instead of `/dashboard`, and the menu shows the team's pages first. The pages of
a farm appear once they pick one, on `/dashboard/portfolio` or with `?farm=`.

- **Visit requests** come from the contact page. Every administrator gets a
  notice, and the team's address an email. A status and a note say where each
  one stands. The person it is about gets the note in their data export.
- **People** never shows a password. "Email a password link" sends the same
  email as "Forgot your password?". An administrator gets one that lasts 48
  hours, and `AuthPrune` keeps it that long.

The rules are in `app/Support/admin/`.

### Adding and removing administrators

`/dashboard/staff` lists every administrator, whether two-factor sign-in is on
and when they last signed in. From there an administrator:

- **Invites** an email address. The invitation is open for seven days and can be
  withdrawn. It holds no secret: only an account that has confirmed that very
  address can accept it, on `/account/admin-invitation`, and only with
  two-factor sign-in turned on. Everybody chooses their own password.
- **Removes** another administrator. Their account stays, and open invitations
  they sent are withdrawn. Nobody removes
  themselves, so there is always one left.

Both ask for the password or code again. The other administrators get a notice
when somebody joins or is removed. An invited person gets the same access as
everybody else: the `admin` role and the support view below. The rules are in
`app/Support/staff-invitations.ts`.

On a new server, make the first administrator from an existing account with
`./buddy admin:setup --email <address>`.

### Audited support view ("View as user")

Verified platform administrators who hold Stacks' native `super-admin` role in
guard `platform` can also inspect any eligible non-admin account (including the
seeded demo farm and tree-adopter accounts) from `#support-view` on
`/dashboard/portfolio` without sharing passwords:

- Powered by Stacks' native `@stacksjs/auth` impersonation engine
  (`auth_impersonations` and hash-chained `auth_privileged_audits`, verifiable
  with `./buddy audit-log:verify`).
- Requires a fresh `super-admin` (`platform`) role check, a recent password or
  2FA step-up confirmation, and a stated audit reason (10 to 500 characters).
- Preserves the administrator's real `auth-token` cookie and stores a separate
  15-minute revocable `HttpOnly` credential (`of_impersonation`) that allows
  `GET` reads only. All write methods are rejected, nesting and
  self-impersonation are refused, and a persistent top disclosure banner shows
  the viewed account, administrator identity, expiry time, and an **Exit support
  view** control.

## The land from above

The overview, the fields page and the portfolio show an aerial photo of the
ground a holding's fields lie on. Every field is outlined, numbered and named,
a yellow line runs around them all, and gates, no-fly areas and open findings
are marked. Fields more than 3 km apart get a photo each. **Save with outlines**
downloads one as an SVG file. The replay map lies on the same photo.

The photos come from survey authorities that publish theirs as open data:
13 German states (the territorial states), the Netherlands, Flanders,
Switzerland, France and Spain (`app/Support/aerial/sources.ts`). The server
asks for a rectangle on the ground and nothing else, and keeps the photo; a
visitor's browser never talks to an authority. Where there is no photo, the
outlines are drawn on plain ground. A new or changed outline has its photo
within about ten minutes.

## Replay

Every flight and herd drive with something to play has a **Replay** button: on
the flights page, the overview, each finding, each field, the herding record,
the drone and fleet pages, and on a security alarm that went off while a drone
was recording. From a finding or an alarm the replay opens at that moment.

The line above the map says what is shown:

| Shown | What it is |
|---|---|
| Recorded | The track and pictures the drone sent after the flight |
| Planned | No recording arrived. The route the drone was given, or the planned way of the mob, played at the length of the flight. It never has pictures |
| Sample | A made-up flight on a demonstration holding. The camera view is a stock picture, labelled as one |

Whoever may see the flight may replay it, limited to the same fields. Pictures
can show people, so they are deleted after 60 days, and anybody who may change
flights can delete those of a flight earlier. The track stays with the flight.
