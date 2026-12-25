---
description: "Screenshots of the site, the farmer console and the playgrounds, captured from the running application rather than drawn."
---

# The interface

Every image on this page is captured directly from the running application by
`./buddy docs:shots`, not drawn in a design tool. The screenshots show the live
interface populated with seeded and modelled development data (not customer
flights). See [implementation status](/features/#implementation-status) for
what runs in software today versus the remaining physical flight and
hardware gates.

The public pages render the demonstration field (Hofgut Lindenbach). The console
pages render a seeded development holding, Landgut Ellwangen.

## The public site

### Home

![The Open Farming home page: the headline "Most of your field is fine. Stop treating it like it isn't." beside the demonstration field's map](/screenshots/home.webp)

The argument and the evidence, side by side. The map on the right is not an
illustration: it is [`renderFieldMap`](/guide/field-map) drawing the stored
flight record, so the orange cells are the 62 rows of the prescription and the
dots are the 98 detections. The footer reads
**Treated: 4.71 ha, Left alone: 19.89 ha**, and the chip in the corner says
**Demonstration field**, because every surface that shows these numbers has to say where they came from.

### The loop, in three steps

![Three cards headed Scan, Mark and Treat, explaining the fixed grid, the models and the machine following the map](/screenshots/home-proof.webp)

Further down the same page. This is the whole product in three sentences, and
the order matters: the aircraft flies a **fixed** grid so today's imagery is
comparable with the last flight rather than a fresh opinion, the models locate
the problem, and the machine that is already permitted to treat the field
follows the map.

### Capabilities

![The capabilities index, grouped into Detect, Act and Operate, with a card per capability](/screenshots/features.webp)

All 21 [capabilities](/features/), grouped exactly as
`featureCategories` orders them: Detect, Act, Operate. Each card carries the
name, the tagline, the summary and the cadence, all read from
`app/Support/content/features.ts` through the shared catalog layer. Nothing on
this page is typed into a view.

### One capability

![The targeted weed control page: the Act badge, the tagline, and a "What this costs today" panel](/screenshots/feature-detail.webp)

A capability page leads with what the problem **costs today** rather than with
the technology. The `problem` field in the content module is what fills that
panel, which is why the copy rules for it say two or three sentences,
concrete.

![The "How the flight runs" section: four cards headed Scan, Classify, Map and Treat](/screenshots/feature-detail-steps.webp)

Below it, the `steps[]` array rendered in order. For
[targeted weed control](/features/targeted-weed-control) that is scan,
classify, map, treat, and the flight statistics above it (1 cm/px, 31 minutes)
come from the `Mission` row rather than from the copy.

### Use cases

![The use case index: the same platform set up 16 different ways, grouped by segment](/screenshots/use-cases.webp)

The same platform seen from sixteen different seats, grouped into the five
[segments](/use-cases/). A wheat field and a hop yard have almost nothing in
common except that both are flown, which is why a use case is a season and a
set of problems rather than a feature list.

![The vineyards use case page: "What actually goes wrong" beside "How we set it up"](/screenshots/use-case-detail.webp)

Each one answers the same two questions in the grower's own language.

![The flight calendar across a season, followed by the capabilities in play in order of how much they carry](/screenshots/use-case-season.webp)

Then the season, window by window, and the capabilities in the order the
content module lists them: most load bearing first. That ordering is preserved
all the way out to `/api/use-cases/{slug}`.

### How it works

![Four maps side by side labelled Fly, Find, Zone and Treat, each adding one layer to the demonstration field](/screenshots/how-it-works.webp)

The best page on the site, and the one worth copying if you build something
similar. It is the **same flight record** drawn four times with one more layer
switched on each time: the boundary and tramlines, then the 98 detections
sized by mapped area, then the clustering onto a grid a boom can resolve, then
the finished prescription. Nothing is added between frames, which is the point
it is making. See [Prescriptions](/build/software/prescriptions) for the
production version of that clustering step.

### Pricing

![The pricing page: three tiers, Single field, Season calendar and Fleet](/screenshots/pricing.webp)

No rate is printed, and the page says why: the honest number depends on block
sizes, travel distance and how many flights the season actually needs. What is
printed is what each way of buying includes. The economics behind that
position are in [Costs](/build/costs#cost-per-hectare).

### Booking a visit

![The contact page: "Register your farm for early access" and a three-step explanation beside the registration form](/screenshots/contact.webp)

A server-rendered HTML form that works with no client bundle, which is the
point on a phone in a farmyard. With JavaScript it posts with `fetch` instead,
so a refusal is explained beside the form without losing what was typed. Its
fields map one to one onto the
[`POST /api/demo-requests`](/guide/api#post-api-demo-requests) contract: name,
email, holding, segment (unchosen until the farmer picks one), hectares
(decimals allowed), message.

### Interactive playgrounds & public tools

![The herding playground: "Watch the herding controller work", a four-stop briefing tour, and the scenario library grouped into core pasture moves and weather, terrain and fleet](/screenshots/playground-herding.webp)

- **`/playground/herding`**, **`/playground/herding/<scenario>`**, and **`/playground/herding/compare`** run the deterministic herding controller (`app/Support/herding/pilot.ts` and the `pilot-*.ts` files beside it) across 27 modelled scenarios, including ones that cannot finish within welfare limits and abort cleanly.
- **`/playground/security`** and **`/playground/security/<scenario>`** run 12 deterministic farm-security scenarios through the live fusion, observation-only standoff, non-lethal wildlife deterrence, and GDPR privacy engines.
- **`/playground/agronomy`** lets any visitor adjust weather, crop stage, axle load, and dock charge to inspect 18 live agronomy and EU compliance calculators on an example farm.
- **`/trees`**, **`/trees/<slug>`**, and **`/my-trees`** publish the orchard tree adoption catalog, individual tree journals, and the adopter subscription and harvest-box portal.
- **`/api-docs`** serves the interactive OpenAPI 3.1 explorer covering all 432 documented operations across 412 paths.
- **`/rescue/<token>`** and **`/emergency/<token>`** serve expiring zero-login views for Kitzrettung fawn-rescue volunteers and first responders (`Feuerwehr`, vets, police).

## The field report

The worked example, published in full at `/field-report`.

![The field report page: a "Demonstration field, modelled data" chip above the headline "One weed map, every number behind it", with the holding, field, flight date and resolution beneath](/screenshots/field-report.webp)

It leads with the chip, not the headline. The holding, the field, the date and
the resolution come straight off the `Farm`, `Field` and `Mission` rows.

![The demonstration field's map beside its figures: 19.1% treated share, 62 zones, 98 detections, 80.4% mean confidence](/screenshots/field-report-map.webp)

The same SVG the home page draws, at full size, with the numbers derived from
the records beside it. The paragraph underneath is the honest caveat: the
total mapped weed area was 38,500 m², and the prescription covers more ground
than that because a boom cannot switch at the square metre.

![The "Read it yourself" section: the note that every record is served by the public API, beside a panel listing /api/field-report, /api/features, /api/use-cases and the signed ISOXML export](/screenshots/field-report-findings.webp)

Species and severity, then the part that matters most for anyone integrating:
every record on the page is served by the [public API](/guide/api), no key
required, and because the dataset is generated deterministically the figures
on the page, in the database and in the API are always the same numbers. If
they ever disagree, one of them is a bug.

## The farmer's console

Behind a sign-in. See [The farmer console](/guide/dashboard) for the rules
that govern it.

![The sign-in page](/screenshots/login.webp)

### The holding

![The dashboard: Landgut Ellwangen with hectares treated, fields, hectares and detections, the latest treatment map, the field list and recent flights](/screenshots/dashboard.webp)

Four figures across the top, all derived from the holding's own records: 0
hectares treated (0% of the hectares in its blocks), 5 fields, 316 hectares,
89 detections. Nothing has been treated because none of its twelve flights
was a treatment pass; the hectares are the area of its blocks, not the ground
flown, which is larger whenever a block is flown twice. The map panel beside them is the **demonstration** field, not
theirs, so it carries the line "Demonstration field, modelled data" under the
legend. Every read on this page re-derives the holding from the signed-in
farmer, which is what keeps one customer's console off another's data.

### Capabilities, per holding

![The capabilities page: 0 of 21 active, the holding's summary cards, and the Detect group with a cadence in days and a Turn on button beside each capability](/screenshots/dashboard-capabilities.webp)

This is [`app/Support/capabilities.ts`](/guide/dashboard#capabilities) made
visible, and the single best illustration of how the catalog and the console
relate. **All 21 marketed capabilities appear**, whether or not the farm has
switched them on, so the console can never quietly offer less than the site
advertises. The total is derived from the catalog, so the picture reads "0 of
21" on a holding that has switched nothing on yet.

A capability is in one of four states:

| What you see | State |
|---|---|
| "Every 10 days · last flown 2026-03-01 · 2 flights", with Pause and Remove | `active` |
| A cadence box and a Turn on button | `off`, the default for everything |
| A Resume button | `paused` |
| "Requested. This one needs equipment on site or a licence check, so we book it with your next visit." | `requested` |

That last one is wildlife detection, and it is not a rejection: eight
capabilities [need a visit first](/guide/dashboard#capabilities-that-need-a-visit)
because they need equipment on site or a licence check, so turning one on
records a request rather than promising a flight the schedule cannot keep.

### Flights

![The flights page: twelve completed flights over 505 hectares, a Book one flight form with a field and a capability picker, nothing coming up, and the flights already flown](/screenshots/dashboard-flights.webp)

The cadence puts most flights on the calendar by itself, overnight. This page
is for the one that is out of cycle: pick a field, pick what to look for, and
the picker offers exactly the capabilities the content module defines, so a
form cannot offer something that does not exist. A scheduled flight can be
called off, which records `status: 'cancelled'` (with a `cancellation_reason`)
rather than deleting the row, because a missed flight with a reason is a better
record than a gap.

### Detections

![The detections page: 89 open findings, worst first, each with Treated and Not a problem buttons, beside an empty Resolved column](/screenshots/dashboard-detections.webp)

Every finding, with the field, the kind, the severity and the date, and two
ways to close it. "Not a problem" matters as much as "Treated": a finding the
farmer rejects is feedback about the model, and it belongs in the record
rather than being silently dismissed. See
[Perception models](/build/software/perception#confidence-and-what-to-do-with-it).

### Field planner, saved surveys, and herding

Beyond the original four console views, the dashboard rail links to:

- `/dashboard/planning` for running a scoped metric survey preview against the
  digest-pinned Drone worker.
- `/dashboard/surveys` for inspecting verified synthetic survey coverage and
  downloading byte-verified original files.
- `/dashboard/herding` for proposing, authorising, declining, and aborting
  livestock moves with frozen welfare limits.

![The field planner: a field picker, a file input for the metric field declaration, and a Preview survey button](/screenshots/dashboard-planning.webp)

![Saved surveys: a field picker, before a field with saved coverage is chosen](/screenshots/dashboard-surveys.webp)

![The herding console before its first route survey: no mobs, a readiness summary at zero, and a note that planning a move needs a mob on record and two blocks to move between](/screenshots/dashboard-herding.webp)

The herding console is shown as a holding first sees it. A move needs a mob on
record and two blocks to move between, and the route survey on the first field
visit sets up both, so until then it says so rather than offering a form that
cannot be completed.

### Additional console views

The dashboard rail also links to thirteen newer operational views documented in
[The farmer console](/guide/dashboard): `/dashboard/notifications`
(multi-channel inbox, browser Web Push, snooze, and Live Activities),
`/dashboard/drone` (8-character drone pairing), `/dashboard/weather` (5-day
spray windows and frost risk), `/dashboard/replay` (flight and herd-drive
track/camera playback), `/dashboard/security` (armed modes, Legal Hold,
four-pillar compliance hub, emergency halt), `/dashboard/sustainability`
(savings, `DueV` headroom, spray journal, insurer score), `/dashboard/fleet`
(aircraft readiness, EASA 72-hour occurrences, contractor tickets),
`/dashboard/fields` (GeoJSON/KML import, herds, `BNatSchG §39`),
`/dashboard/seasons` (crop rotation and margins), `/dashboard/trees` (orchard
tree adoption offerings and harvest shipments), `/dashboard/team` (RBAC
delegation), `/dashboard/integrations` (alert routing, webhooks, API keys, SSE,
SBOM), and `/dashboard/portfolio` (multi-holding overview, signed audit bundle,
and `#support-view` audited impersonation for platform super-admins). Every
console screen also shares a tenant-scoped command palette backed by
`GET /api/workspace/search`.

### Account

![The account page: the holding profile, field visits, and the demonstration flight's figures](/screenshots/account.webp)

The visits a farmer has booked, joined by email so an enquiry made before
signing up still belongs to them afterwards, and the demonstration flight as
the worked example until their own first flight lands.

## Regenerating these

```bash
APP_DEBUG=false ./buddy serve --port 3311
```

`APP_DEBUG=false` keeps the debug bar, which a development environment shows
by default, out of the pictures. The API must be running too: the signed-in
pages sign in through it.

```bash
DOCS_SCREENSHOT_PASSWORD='…' ./buddy docs:shots --email demo@openfarm.ing
```

`app/Commands/DocsScreenshots.ts` drives headless Chrome over the DevTools
Protocol, signs itself in, and writes WebP at 2x into
`docs/public/screenshots/`. The shot list lives in that file; adding a page to
it puts the image on disk, and the caption is then written by hand, because a
caption is the part worth thinking about.

Point it at a development database, never at production: the console shots
contain whatever the account can see.
