---
description: "The buddy commands this application adds, and the framework commands you will use here, from catalog sync to herding and security drills."
---

# Commands

Buddy is the CLI. `./buddy <command>`. Framework commands are documented by
Stacks; this page covers the ones this application adds in `app/Commands/`,
plus the framework commands you will actually use here.

## catalog:sync

```bash
./buddy catalog:sync
./buddy catalog:sync --dry-run   # do the whole publication, then roll it back
```

Publishes everything the site and the public API serve:

1. The capability catalog and the use cases, from the content modules that are
   their source of truth.
2. The demonstration field: one farm, one field, one weed-mapping flight, its
   98 detections and the prescription that came out of it.

It is a command rather than a seeder on purpose. `buddy seed` walks models
carrying a `useSeeder` trait and fills them from the per-attribute `factory`
functions, which is exactly right for plausible **random** rows and exactly
wrong here: this is authored content, and the field is a fixed dataset whose
figures are quoted in the copy, so it has to come out identical on every
machine. Publishing it is a deploy step, not a seed.

Re-running is safe. The command runs inside a database transaction, refreshes
only the catalog tables (`features` and `use_cases`) and the demonstration
farm, and leaves customer holdings untouched while preserving attached
orthomosaic metadata. `preStart` runs it on every deploy.

The demonstration farm has no owner, so the app cannot add to it, but `buddy
seed` attaches its random rows to whichever farm it draws, that one included.
A sync therefore keeps the farm, its field and its drone, rewrites them, and
clears everything else on the farm (herds and moves, capabilities, flights,
survey evidence, security sensors, zones and permits, and any other fields or
drones) before republishing the flight.

It validates every cross-reference between a feature and a use case before
writing anything, so a rename that was mirrored in only one file fails the sync
instead of producing a dead link.

`--dry-run` runs every check and every write inside the transaction and then
rolls it back, so it fails exactly where a real run would and leaves the
database as it was.

## imagery:attach

```bash
./buddy imagery:attach ./lindenbach-2026-04-18.webp --bounds="-0.04,-0.03,1.05,1.02" --resolution 4
```

Puts a flight's stitched orthomosaic behind its map. A command rather than an
upload form because this is a publishing step, run once per flight by whoever
did the stitching, against a file that is not the sort of thing anyone wants to
push through a browser.

Full options and the reason `--bounds` needs an equals sign are in
[The field map](/guide/field-map#attaching-an-orthomosaic).

## demo:account

```bash
./buddy demo:account demo@openfarm.ing
./buddy demo:account demo@openfarm.ing --all
./buddy demo:account demo@openfarm.ing --detach
./buddy demo:account demo@openfarm.ing --all --dry-run
```

Gives the demo login a farm to look at. The seeded holdings come out of
`buddy seed`, which fills them from the per-attribute factories. What it
deliberately does not do is decide who owns them: `Farm.user_id` seeds as null,
because a seeder that pointed a holding at a random existing account would, on
a real database, hand a farmer somebody else's invented fields.

The demonstration farm published by `catalog:sync` is left alone. It has no
owner so that it shows up on no dashboard.

`--dry-run` names the holdings that would be attached (or, with `--detach`,
released) and changes nothing. In production the command refuses to run
without `--force`.

## demo:fill

```bash
./buddy demo:fill
```

Gives the demonstration holdings something to show on every console page:

- **Weidehof Sonnenau**, a livestock holding with four surveyed paddocks, three
  mobs, five past herd drives, five patrols and one night alarm. The content is
  in `app/Support/content/demo-livestock.ts`. It is added once; after that only
  paddocks still at an earlier place are moved.
- Fields without a surveyed outline are laid out on real farmland
  (`app/Support/content/demo-ground.ts`), so the aerial photo shows fields
  where the outlines are. Their flights, drives and hectares follow.
- The records of the arable holdings are put in order
  (`app/Support/demo-records.ts`): each flight under a capability that exists
  and by daylight, findings that occur in the crop, three harvests per field
  and a set of paused capabilities.
- A sample recording for each flight and drive that has none, so it can be
  replayed. Samples are stored as such, and the replay says so above the map.

Only holdings without an owner and those of the demonstration login are
touched, and never a flight of a drone that is really connected. `preStart`
runs the command on every deploy, after `catalog:sync`.

## og:generate

```bash
./buddy og:generate
```

Generates the Open Graph share cards (`en`, `de`, `nl`) and touch icons. Covered by
`tests/unit/share-cards.test.ts`.

## site:discovery

```bash
./buddy site:discovery
```

Generates `public/robots.txt`, `public/sitemap.xml`, and `public/sitemap-pages.xml`
(with `hreflang` alternates) from the authored public routes and catalogs.

## herding:sim

```bash
./buddy herding:sim [--scenario <slug>] [--ticks <n>] [--json]
                    [--report] [--timeline] [--fuzz <n>]
                    [--head <n>] [--profile calm|standard|shy]
                    [--species cattle|sheep|goats|horses] [--wind <m/s>]
                    [--slope <deg>] [--skittish <0..1>] [--fleet] [--seed <n>]
                    [--formation cluster|scattered|split_pockets|fence_drift|corner_grazing|wide_band]
```

Runs the deterministic herding controller against the modelled paddock
scenarios and prints welfare and completion metrics. With no `--scenario` it
runs all of them.

- `--report` adds the TierSchG compliance checks, the Stockmanship breakdown
  and health flags for each run; `--timeline` adds the black-box narrative.
- `--fuzz <n>` reruns each scenario across up to 50 seeds with jittered wind
  and slope and reports breaches of road, standoff, noise and obstacle limits.
- The world overrides (`--head` to `--formation`) change the modelled mob,
  weather, ground or aircraft for a what-if run.

Every mode exits non-zero when any run breaches the welfare checks (or, under
`--fuzz`, any limit), so the command can gate a script or a CI step.

## herding:precompute

```bash
./buddy herding:precompute --dir <dir>
./buddy herding:precompute --robustness --dir <dir>
```

Simulates each of the herding playground's built-in scenarios once and stores
the runs in `<dir>` (or `$OPENFARM_HERDING_RUNS_DIR`). A server started with
`OPENFARM_HERDING_RUNS_DIR` pointing there reads a scenario's run from disk the
first time it is asked for, instead of simulating it on that visitor's
request; anywhere the variable is unset, the server simulates as before.

`--robustness` stores each scenario's six-trial robustness proof instead, which
the API service answers `GET /api/herding/playground/robustness` from. Without a
stored proof the server works it out in small slices, so the visitor who asked
waits and nobody else does.

The deploy runs it before the site starts and points the service at a folder
inside the release, so the runs on disk always come from the code serving
them. It runs in its own process on purpose: simulating every scenario inside
the running server once took the site down under its memory ceiling.

## security:ops

```bash
./buddy security:ops [--seed]
```

Evaluates each holding's cyber-physical readiness drill score, runs GDPR
retention clip purging (skipping active Legal Holds), and checks sensor
heartbeats. Pass `--seed` in non-production environments to seed baseline
perimeter sensors, delivery passes, and SORA/GDPR permits.

## security:verify-chain

```bash
./buddy security:verify-chain
```

Walks every holding's `SecurityIncident` SHA-256 hash chain against
`SECURITY_GENESIS_HASH` and exits non-zero if any tampering or chain break is
detected. A failure names each broken incident by holding and id, with what is
wrong with it: a link that does not lead to the incident before it, a stored
hash that is not a SHA-256 digest, contents that no longer match the hash, or
a purge receipt that does not match. A row whose own hash is malformed also
breaks the next row's link, so it is reported as two.

## db:backup and db:restore-test

```bash
./buddy db:backup
./buddy db:restore-test
```

Both are the framework's. `db:backup` dumps the database with a manifest
holding its SHA-256 and per-table row counts into `DB_BACKUP_DIR`, keeps the
newest `DB_BACKUP_RETAIN`, and can copy offsite with `--destination`.
`db:restore-test` restores the newest dump into a scratch database and fails
if the checksum or any table's row count differs from the manifest. The
scheduler runs `db:backup` at 04:15 and `db:restore-test` at 05:00 (Berlin
time) every night
(`backups` in `config/database.ts`) and alerts when either fails. In
production the dumps go to `/var/lib/openfarming/backups/nightly`, the newest
14 kept. Set `DB_BACKUP_DESTINATION` to `s3://bucket/prefix` to copy each one
offsite, together with `DB_BACKUP_KEY` (from `buddy db:backup-key`, stored
somewhere other than the backups): an offsite copy is always encrypted, and
the production posture check stops a deploy that sets one without the other.

## db:verify-snapshot

```bash
./buddy db:verify-snapshot
```

Verifies the newest pre-deploy snapshot, which the deploy writes to a
`backups` folder beside the database before it migrates: its SHA-256 sidecar,
then read-only `PRAGMA integrity_check` and `foreign_key_check`.

## db:checkpoint

```bash
./buddy db:checkpoint
```

Runs `PRAGMA wal_checkpoint(TRUNCATE)` and reports the write-ahead log's size
before and after. It fails if another connection kept the checkpoint from
finishing, which is what a WAL that keeps growing points to.

## ops:audit

```bash
./buddy ops:audit
```

Audits every holding for active spray PHI/REI lockouts, active TAMG veterinary
milk/meat withdrawals, Ed25519 edge hardware keys exceeding the 180-day rotation
SLA, seasonal water-abstraction permit utilization >= 80%, holding audit-chain
integrity, and aggregated CSP violation buckets.

## db:stats

```bash
./buddy db:stats
```

Inspects SQLite database file size, WAL size, page/freelist counts, and
`operational_kv_store` row counts per namespace. It recommends
`./buddy db:checkpoint` when the WAL exceeds 64 MiB, and a `VACUUM` when free
pages pass a fifth of the file.

## i18n:audit

```bash
./buddy i18n:audit
```

Verifies EN/DE/NL translation key parity and `{placeholder}` consistency across
`resources/translations/{en,de,nl}.json`, and fails on English keys nothing
reads. A key counts as read when a template or script names it as a `{t:key}`
token, builds it from a literal prefix (`{t:features.{{ slug }}.name}`), reads
its whole namespace (`localisedCopy(locale).features`) or reads it as a
property (`t.home!.bentoTitle`).

## ops:slo-siem

```bash
./buddy ops:slo-siem
```

Reports platform rolling SLO availability, error-budget remaining percentage, burn rate,
active JIT break-glass elevation grants, and per-holding OCSF
SIEM feed SHA-256 digests.

## ops:resilience

```bash
./buddy ops:resilience
```

Audits RFC 9116 `public/.well-known/security.txt` expiry headroom, computes each holding's
SHA-256 Merkle audit root digest, and prints its Cyber-Physical Insurance Resilience Grade.

## ops:readiness

```bash
./buddy ops:readiness
```

Runs a consolidated pre-deploy readiness check covering RFC 9116 `security.txt` expiry,
rolling SLO availability and error budget, Key Transparency log integrity, EU AI Act
pending human-in-the-loop reviews, and production configuration posture. Every
release runs it on the server once the database snapshot is verified and before
the migrations (`config/cloud.ts`).
It fails on a database it cannot read or a failed posture check. A
`security.txt` that is expired or within 30 days of it is mailed to the alert
recipients, and the release goes ahead. A burnt error budget is only a warning, because the release may
be the fix. So is a broken Key Transparency log, which is logged as an error
and mailed to the [alert recipients](/guide/operations#who-is-told): one
holding's damaged log must not stop every deploy. It also repeats every posture
warning, such as backups with no offsite copy.

## security:fim-audit

```bash
./buddy security:fim-audit
```

Computes SHA-256 File-Integrity Monitor (FIM) digests across critical security configs,
authorization gates, middleware, and `public/.well-known/security.txt` to detect unexpected drift.

## ops:sbom

```bash
./buddy ops:sbom
```

Generates an EU Cyber Resilience Act (CRA) CycloneDX v1.5 Software Bill of Materials
and prints the component count and SHA-256 digest. The inventory is read from
`bun.lock`: every package the runtime dependencies pull in, at the version
installed and with its registry integrity hash. Development tooling is left out.
Without a lockfile it falls back to the ranges in `package.json`.

## security:deps-audit

```bash
./buddy security:deps-audit
```

Audits `package.json` dependency specifiers against supply-chain policy rules, flagging
unpinned `*`/`latest` wildcards, insecure `http://` tarballs, unpinned `git+` references,
and blocked package names. It exits non-zero on any finding, and CI runs it on every push.

## security:sunset-audit

```bash
./buddy security:sunset-audit
```

Evaluates scheduled RFC 8594 API and EU regulatory policy sunset deadlines (EU CRA,
EU AI Act, EU F-Gas 2024/573, and legacy TLS deprecation) and reports active, deprecated,
and enforced cutover phases. It is a report: a date that has passed is a regulation
now in force. It fails only when a rule's dates do not parse or run out of order,
and CI runs it on every push.

## docs:audit

```bash
./buddy docs:audit
```

Programmatically audits documentation wholeness and accuracy across the repository:
verifies every CLI command in `app/Commands.ts`, every model in `app/Models/`, every
background job in `app/Jobs/`, capability counts in `docs/guide/introduction.md`,
every other stated count of capabilities, use cases, segments and models, a page
and sidebar link for every capability, a section for every use case on its
segment's page, all sidebar and internal markdown links, zero orphan guides, and
zero em-dashes.

## compliance:audit

```bash
./buddy compliance:audit
```

Audits every live holding across all four strict EU and German regulatory pillars
(EU Aviation `Reg. (EU) 2019/947` and `376/2014`, Plant Protection `PflSchG` and
`Reg. (EU) 2023/564`, German `TierSchG` and `TAMG`, and `GDPR` / `BDSG §4`).
Computes each holding's 0 to 100 four-pillar scorecard (`OpenFarming-Compliance-Scorecard-v1`),
logs every blocking violation or warning, and exits non-zero when any holding is
`non_compliant` so operators can run it in CI or scheduled ops checks.

## surveys:import

```bash
./buddy surveys:import <principal> <directory> <attemptSha256>
```

Verifies a retained synthetic survey collection with the digest-pinned Drone
worker and imports its receipt and original files privately for an owned field
revision.

## docs:shots

```bash
DOCS_SCREENSHOT_PASSWORD='...' ./buddy docs:shots --base http://localhost:3311 --email demo@openfarm.ing
```

Captures 2x WebP documentation screenshots into `docs/public/screenshots/` using
headless Chrome over DevTools Protocol. The signed-in pages need the account's
password in `DOCS_SCREENSHOT_PASSWORD`; it is read from the environment so it
stays out of the process list and shell history, and without it those pages
are skipped. A page that does not finish loading within six seconds is not
photographed, and any shot that could not be taken makes the command exit
non-zero once the rest are written.

`buddy docs:screenshots` is a different command: the framework's capture of
every view, driven by `config/screenshots.ts`. This app does not use it, and
buddy runs a built-in in preference to an app command of the same name, which
is why this one has a name of its own.

## The usual sequence on a fresh machine

```bash
./buddy migrate
./buddy seed
./buddy catalog:sync
./buddy user:add demo@openfarm.ing --password 'a-long-password'
./buddy demo:account demo@openfarm.ing
```

## Framework commands used here

| Command | Purpose |
|---|---|
| `./buddy dev` | Site on :3100, API on :3108 |
| `./buddy migrate` | Apply migrations |
| `./buddy seed` | Fill the operational models from factories |
| `./buddy test` | Run the test suite |
| `./buddy lint` / `lint:fix` | Pickier. Never eslint |
| `./buddy deploy --prod --yes` | Deploy. See [Deployment](/guide/deployment) |
| `./buddy setup:ssl` | Trust a local CA and serve `https://openfarming.localhost` |
| `./buddy coming-soon [--secret=token]` | Put the holding page up across the app |
| `./buddy launch` | Take the holding page down |
| `./buddy down` / `./buddy up` | Maintenance mode, a separate 503 page and state file |
| `./buddy publish:core <pkg>` | Bring one framework package back into the tree to edit it |
| `./buddy unpublish:core --all` | Move back to the published packages |

`bun run typecheck:app` typechecks the application. CI runs that, `buddy lint`,
`buddy build:docs` and `buddy test`, and deploys only if all four pass.
