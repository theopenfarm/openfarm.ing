# HTTP API

Public and unauthenticated. It serves exactly what the pages render, so the two
cannot drift apart.

![The "Read it yourself" panel on the field report page, listing /api/field-report, /api/features and /api/use-cases](/screenshots/field-report-findings.webp)

The site advertises this itself, at the foot of `/field-report`: every record
on that page is served by these endpoints, no key required, and because the
dataset is generated deterministically the page, the database and the API are
always the same numbers.

Base URL: `https://openfarm.ing/api` in production, `http://localhost:3100/api`
in development.

## Endpoints

| Endpoint | Returns |
|---|---|
| `GET /api/features` | Every capability, grouped. `?category=detect\|act\|operate` filters |
| `GET /api/features/{slug}` | One capability with its related use cases resolved |
| `GET /api/use-cases` | Every operation, grouped by segment |
| `GET /api/use-cases/{slug}` | One operation with its capabilities in priority order |
| `GET /api/field-report` | The whole flight record: every detection and the prescription geometry |
| `POST /api/demo-requests` | Records a field-visit enquiry. Rate limited |
| `POST /api/email/subscribe` | Records a subscriber. Rate limited, deduplicated |
| `POST /api/auth/sign-in`, `/sign-up`, `/sign-out` | Cookie-backed farmer session endpoints |
| `GET/POST /api/auth/{provider}/redirect`, `/callback` | Google (with PKCE) and Apple OAuth sign-in |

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
| `GET /api/herding` | Every move on the holding, each with the welfare envelope it was authorised under and what happened against it |
| `POST /api/herding/plan` | Proposes a move. Answers with the row in `planned` and the corridor it would take |
| `POST /api/herding/{id}/authorise` | The human act. Freezes the envelope onto the row and opens a window |
| `POST /api/herding/{id}/reject` | Declines a planned proposal without authorising it |
| `POST /api/herding/{id}/abort` | Stops a move, from either side of the launch |
| `GET /api/herds`, `GET /api/herd-moves` | The mobs and move records on the holding |

Three phases rather than one endpoint, because the thing being automated moves
live animals. `plan` is free and reversible, which is what makes it safe for
the nightly job to call unattended; `authorise` is the only way a move becomes
flyable, and an authorisation that nothing acts on inside its window lapses to
`expired` rather than flying late.

`abort` is the most generously rate limited endpoint on this site, at 240 a
minute. A farmer pressing it repeatedly is a farmer watching something go
wrong, and it is the one request that must never be refused.

See [automated herding](/features/automated-herding) for what the envelope
means, and [the playground](https://openfarm.ing/playground/herding) for the controller running.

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

Adds a resolved `useCases` array so a consumer does not have to make sixteen
follow-up calls to render a page.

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
      { "kind": "weed", "label": "Chickweed", "x": 0.3099, "y": 0.9686,
        "area_m2": 110, "severity": "low", "confidence": 0.628 }
    ],
    "zones": [{ "x": 0.6875, "y": 0, "w": 0.0625, "h": 0.0455, "rate": 110 }],
    "boundary": [[0.04, 0.02], [0.97, 0.05]],
    "imagery": {
      "url": "/imagery/lindenbach-2026-04-18.webp",
      "bounds": [-0.04, -0.03, 1.05, 1.02],
      "resolutionCm": 4
    },
    "treatedHectares": 4.34,
    "treatedPercent": 17.6,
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

![The contact page's booking form: name, email, holding, a segment picker, hectares and a message field](/screenshots/contact.webp)

The form on `/contact` posts to this endpoint. Its fields are the table below,
one for one.

| Field | Required | Limit |
|---|---|---|
| `name` | yes, min 2 characters | 160 |
| `email` | yes, must match a basic address shape | 255 |
| `farm_name` | no | 200 |
| `segment` | no | 80 |
| `hectares` | no, must be a finite number >= 0 | |
| `message` | no | 2000 |

```bash
curl -X POST https://openfarm.ing/api/demo-requests \
  -H 'Content-Type: application/json' \
  -d '{"name":"A Farmer","email":"a@example.com","hectares":268}'
```

Rate limited to 5 per minute per IP. The response says whether it worked and
nothing else: no record id, no echo of the stored row, nothing an enumeration
attempt could learn from.

A browser form post is answered with a `303` redirect to `/booked` instead, and
a validation failure redirects to `/contact#book`. A `fetch` caller gets the
JSON contract unchanged. The forms are plain server-rendered HTML and work with
no client bundle at all, which is the point on a phone in a farmyard.

## POST /api/email/subscribe

The framework's subscribe handler, published into userland at
`app/Actions/SubscriberEmailAction.ts`. Rate limited and deduplicated.
Redirects a browser to `/subscribed`.

## CSRF protection

API endpoints with client bundles, such as `POST /api/agriculture/planning-preview`,
enforce native Stacks double-submit CSRF tokens via `.requireCsrf()`.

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

The models carry `useApi` traits, so the operational domain also has generated
resource endpoints. Those are **not** public: they sit behind `Auth` and
`FarmScope`, with native model ownership confining lists and individual rows
to the caller's current holdings. Fields, drones, capabilities, herds, herd
moves, missions, detections and treatment maps expose `index` and `show` only;
domain Actions own mutations. See
[Architecture](/guide/architecture#multi-tenancy).
