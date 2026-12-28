---
description: "Authored content in app/Support/content/: three catalog modules synced by buddy catalog:sync plus five modules for demos, legal copy, and manifests."
---

# Content model

All authored content lives in `app/Support/content/`. Eight modules live there:
three are published into the database by `./buddy catalog:sync`, three populate
the richer demonstration holdings through `./buddy demo:fill`, and two are read
directly by legal views and native app configs.

| Module | Consumer | Purpose |
|---|---|---|
| `features.ts` | `buddy catalog:sync` | 21 capabilities (`detect`, `act`, `operate`) |
| `use-cases.ts` | `buddy catalog:sync` | 16 operational use cases across 5 segments |
| `demo-field.ts` | `buddy catalog:sync` | Deterministic PRNG generator for Hofgut Lindenbach (24.6 ha) |
| `demo-livestock.ts` | `buddy demo:fill` | Weidehof Sonnenau livestock holding, paddocks, mobs, and drives |
| `demo-farm-pages.ts` | `buddy demo:fill` | Public pages of the three made-up farms |
| `demo-ground.ts` | `buddy demo:fill` | Arable parcel polygons and ground geometry for demo holdings |
| `demo-records.ts` | `buddy demo:fill` | Sample flight tracks, frames, and replay records |
| `operator.ts` | `/impressum`, `/privacy` | Operator legal identity and `PRIVACY_NOTICE_DATE` |
| `native-privacy.ts` | `config/desktop.ts`, `config/mobile.ts` | Apple privacy manifest declarations |

## features.ts

The capability catalog. 21 entries, each one a `FeatureContent`.

```ts
export interface FeatureContent {
  slug: string
  name: string
  category: 'detect' | 'act' | 'operate'
  /** One line, sentence case, used under the name in menus and cards. */
  tagline: string
  /** Under 25 words. Card body and meta description. */
  summary: string
  /** What it costs a farm today. Two or three sentences, concrete. */
  problem: string
  /** How the system does it. Three or four steps. */
  steps: { title: string, text: string }[]
  /** Instruments the flight actually carries for this job. */
  sensors: string[]
  /** What lands in the farmer's hands afterwards. */
  outputs: string[]
  /** How often this job is normally flown. */
  cadence: string
  /** Dashboard readings this capability produces. Measurements, not promises. */
  readings: string[]
  /** Use case slugs where this capability does the most work. */
  useCases: string[]
  /** Sort order inside its category. */
  order: number
}
```

Two fields deserve emphasis because they are what keeps the copy honest.

![The "How the flight runs" section of a capability page: four cards headed Scan, Classify, Map and Treat](/screenshots/feature-detail-steps.webp)

That section is `steps[]` rendered in order, and the flight statistics above it
come from the `Mission` row rather than from the copy. Editing the array
changes the page, the API and the share card together.

`readings` name the **intended measurements**, not available observations. "Treated area as a share of
field area" is a reading. "Save 70% on herbicide" is not, and does not belong
in this file. Each reading needs an implemented producer and evidence before it can appear
as an actual measurement. See [implementation status](/features/#implementation-status).

`sensors` describe the instruments the intended workflow requires. Two capabilities
declare that they carry none:
[Sustainability reporting](/features/sustainability-dashboard) and
[Field decision assistant](/features/field-assistant) both say "no flight of
its own", because they consume other capabilities' output. Do not invent a
payload for a capability that does not fly.

Exports: `features`, `featureBySlug(slug)`, and the `featureCategories` record
that supplies each group's label and blurb. Category grouping is provided by
`featureGroups()` in `app/Support/catalog.ts`.

## use-cases.ts

16 entries, each a `UseCaseContent`. A use case is deliberately **not** a
feature list. It answers three questions a grower asks before anything else:
what goes wrong on this crop, what the flight calendar looks like across a
season, and which capabilities carry the weight.

```ts
export interface UseCaseContent {
  slug: string
  name: string
  segment: 'arable' | 'permanent' | 'protected' | 'livestock' | 'operator'
  tagline: string
  summary: string
  /** What actually goes wrong on this crop or operation. */
  challenge: string
  /** How the platform is normally set up for it. */
  approach: string
  /** The flight calendar across a season. */
  season: { window: string, focus: string }[]
  /** Feature slugs, most load bearing first. */
  features: string[]
  /** What the operation gets out of it, stated as measurements. */
  outcomes: string[]
  /** Typical field or block size this is set up for. */
  scale: string
  order: number
}
```

`features` is ordered: most load bearing first. `UseCaseShowAction` resolves
them in exactly that order, so the ordering is visible to every consumer.
Exports: `useCases`, `useCaseBySlug(slug)`, `USE_CASE_SEGMENTS`, and
`useCaseSegments`.

### The cross-reference rule

`features[].useCases` and `useCases[].features` both hold slugs of the other
file's entries. `catalog:sync` validates that **every** cross-reference
resolves before it writes anything. A rename in one file that is not mirrored
in the other fails the sync rather than silently producing a dead link.

`UseCaseShowAction` also drops an unresolvable slug rather than emitting a
null, so if one ever got through, a consumer would see a shorter list and not
a hole in it.

## demo-field.ts

The demonstration field: one farm, one field, one weed-mapping flight, its
detections, and the prescription that came out of it.

It is **generated rather than hand-listed**, because the interesting property
is the spatial structure. Weed pressure on a cereal field is not scattered
evenly. This module reproduces the three sources explicitly:

| Source | Count | Shape |
|---|---|---|
| Headland band | 34 detections | A ring inside the boundary, heaviest on the two short ends where the sprayer turns |
| Tramline corridors | 36 detections | Four narrow lanes at x = 0.24, 0.42, 0.61, 0.79, running the length of the field |
| Established patches | 28 detections | Two elliptical clusters, the kind that come back in the same place |

Generation is deterministic: a fixed-seed mulberry32 PRNG, no `Date`, no
`Math.random`. Seed `20260726`. The same field comes out on every machine, so
the seeded database, the API and the rendered SVG always agree, and a reseed
never silently changes a figure quoted in the copy.

### The published figures

| Figure | Value |
|---|---|
| Field | Lindenbach Nord, winter wheat, 24.6 ha |
| Farm | Hofgut Lindenbach, Niederbayern, 268 ha |
| Detections | 98 |
| Species | Blackgrass 38, Chickweed 25, Cleavers 23, Charlock 12 |
| Severity | 50 low, 36 medium, 12 high |
| Treatment zones | 62 |
| Treated area | 4.71 ha, 19.1% of the field |
| Prescribed rates | 110, 140 and 180 l/ha by zone weight |

### How the prescription is derived

`demoZones()` is deliberately the same logic the product describes on the
feature page:

1. Detections are binned onto a 16 by 22 grid.
2. A cell whose total weed area reaches 150 m² is switched on. Below that,
   opening the nozzle is not justified.
3. Each live cell gets a rate by weight: over 1,400 m² takes the full 180 l/ha,
   over 600 m² takes 140, the rest take 110.

The grid is coarse on purpose. It is what a boom's section control can actually
resolve, so a prescription finer than that would be a map no machine could
follow. See [Prescriptions](/build/software/prescriptions) for the production
version of this step.

The boundary (`DEMO_BOUNDARY`) is a nine-point ring rather than a rectangle,
because a real block has a kink where it follows a track and a corner taken out
by a copse.

## Making a content edit

1. Edit the module in `app/Support/content/`.
2. Run `./buddy catalog:sync` (and `./buddy demo:fill` if you edited a demo holding module).
3. If you added a feature or a use case, add the cross-references on **both**
   sides (`features[].useCases` and `useCases[].features`), or the sync will refuse.
4. If you added a capability, add its page under `docs/features/<slug>.md`,
   register it in `config/docs.ts`, and update the catalog count statements
   checked by `./buddy docs:audit`.
5. If you added or changed user-visible copy keys, update
   `resources/translations/{en,de,nl}.json` so `./buddy i18n:audit` passes.
6. Run `bun run check` to verify docs, translations, types, lint, and generated
   discovery files (`public/llms.txt`, `public/llms-full.txt`).

A deploy runs `catalog:sync` and `demo:fill` automatically, so content edits
ship with the code and need no separate step.
