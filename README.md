# Open Farming

Autonomous drone scouting for farms, at [openfarm.ing](https://openfarm.ing).

A drone flies a fixed route over a field, models locate what is actually wrong
(weeds by species, disease by divergence from the field's own history, dry
ground by canopy temperature), and the findings become a prescription the
machine you already own can load. On the demonstration field that means the
boom opens over **4.71 of 24.6 hectares** instead of all of it.

This repository is the Open Farming platform: the marketing site, the
multi-holding farmer console, the interactive herding/security/agronomy
playgrounds, orchard tree adoption, the native desktop and mobile apps, and the
HTTP API behind them, built on [Stacks](https://github.com/stacksjs/stacks).

The documentation lives in `docs/` and is published at
[openfarm.ing/docs](https://openfarm.ing/docs): how the platform works, all 21
capabilities and 16 use cases, and a build guide covering the hardware, the
suppliers, the in-house software stack, the costs and the regulation. Build it
locally with `./buddy build:docs`.

---

## What is here

| Path | What lives there |
|---|---|
| `app/Support/content/` | Source of truth for site content: 21 capabilities, 16 use cases, the deterministic demo field, demo livestock/records, legal notice, and native privacy manifest |
| `app/Support/catalog.ts` | The shared read layer. Every page and every endpoint goes through it |
| `app/Support/fieldmap.ts` | Renders a field to SVG, server side, from the flight record |
| `app/Models/` | Forty-seven models: the public catalog (`Feature`, `UseCase`), lead intake and mail (`DemoRequest`, `AccountPreference`, `EmailSuppression`, `NewsletterConsent`), the GDPR request ledger (`GdprRequest`), farm operations, orchard tree adoption, public farm pages, and farm security. [Architecture](docs/guide/architecture.md) explains each one |
| `app/Actions/` | Domain HTTP actions across 18 namespaces (catalog, dashboard, agronomy, herding, drone, fleet, security, integrations, team, account, auth, native, trees, farms, payments, health, leads, newsletter) |
| `app/Commands/` | 27 registered Buddy CLI commands (`catalog:sync`, `demo:fill`, `compliance:audit`, `docs:audit`, and more) |
| `app/Jobs/` & `app/Scheduler.ts` | 27 background jobs and 17 scheduled tasks covering flight scheduling, herding, security watchdogs, retention sweeps, and alerts |
| `app/Desktop/` & `resources/native/` | Native macOS Craft AppKit desktop app and iOS/Android mobile apps |
| `resources/views/` | Server-rendered stx views for the marketing site, farmer console, playgrounds, and orchard tree adoption |
| `public/site.css` | The design tokens, and the CSS that utilities cannot express |
| `config/cloud.ts` | Deploy configuration: a tenant on the shared Stacks box |

### The maps are real

Every orange mark on this site is a row in the database. `demo-field.ts`
generates the dataset deterministically (a fixed-seed PRNG, no `Date`, no
`Math.random`) with the spatial structure weed pressure actually has: a
headland band where the sprayer turns, four tramline corridors, and two
established patches. 98 detections cluster into 62 treatment zones on a grid a
boom's section control can resolve.

Because it is deterministic, the database, the API and the rendered SVG always
agree, and the figures quoted in the copy cannot drift. It is **modelled** data
rather than a customer's field, and the site says so wherever it appears.

---

## Running it

Requires Bun 1.4.5, the version CI and production run (`engines` in `package.json`
asks for `^1.4.5`), and SQLite 3.47.2 or newer.

```bash
cp .env.example .env
bun install
```

```bash
./buddy migrate && ./buddy catalog:sync
```

```bash
./buddy dev
```

With `.env` copied from `.env.example`, the site listens on
`http://localhost:3100` (ports `:3100`, `:3108`, and `:3106` so it can run
alongside another Stacks app; without `.env`, `config/ports.ts` defaults to
`:3000`). To populate a local dashboard with seeded holdings, parcel polygons,
and sample flight recordings, run `./buddy seed && ./buddy demo:fill` and
attach a holding with `./buddy demo:account`. For pretty HTTPS URLs
(`https://openfarming.localhost`) run `./buddy setup:ssl` once; it needs sudo to
bind :443 and to trust the local certificate authority.

### Editing content

Capability and use-case copy lives in `app/Support/content/`. After an edit:

```bash
./buddy catalog:sync
```

The command replaces only what it owns: the catalog tables, which are derived
from the content modules, and the ownerless demonstration farm, whose reserved
identities it keeps. Customer data is never touched. It runs in one
transaction, so it is safe to re-run, and it validates that every
cross-reference between a feature and a use case resolves before writing
anything. A deploy runs it automatically, so content edits ship with
the code.

---

## The API

The catalog endpoints below are public and unauthenticated. They serve exactly
what the pages render, so the two cannot drift apart. Everything a signed-in
farmer does (the dashboard, herding, fleet, security and field planning) has
its own endpoints behind the session; the [API guide](docs/guide/api.md) lists
them, and `GET /api/openapi.json` describes the whole surface.

| Endpoint | Returns |
|---|---|
| `GET /api/features` | Every capability, grouped. `?category=detect\|act\|operate` filters |
| `GET /api/features/{slug}` | One capability with its related use cases resolved |
| `GET /api/use-cases` | Every operation, grouped by segment |
| `GET /api/use-cases/{slug}` | One operation with its capabilities in priority order |
| `GET /api/field-report` | The whole flight record: every detection and the prescription geometry |
| `POST /api/demo-requests` | Records a field-visit enquiry. Rate limited |
| `POST /api/email/subscribe` | Starts double opt-in waitlist signup and emails a confirmation link for `POST /api/email/subscribe/confirm`. Rate limited, deduplicated |

`/api/field-report` carries `sample: true` in the payload so no consumer can
present those figures as a customer's results by accident.

Both write endpoints answer a browser form post with a redirect to a
confirmation page (`/booked`, `/subscribed`) and a `fetch` caller with JSON. The
forms are plain server-rendered HTML and work with no client bundle at all,
which is the point on a phone in a farmyard.

---

## Deploying

The site runs as a tenant on the shared Stacks Hetzner box: this project does
not own a server. `config/cloud.ts` attaches to the `stacks` project, ships
four sites (`main` on :3060, a loopback-only `api` on :3068, the `docs`
site served at `/docs`, and a `www` redirect) and adds its own rpx gateway
fragment. SQLite lives at
`/var/lib/openfarming/stacks.sqlite`, outside the atomic release directories,
so the catalog and any enquiries survive a deploy.

**Pushing to `main` deploys production.** The CI workflow gates the deploy on
`bun run check` (types, lint, i18n, docs, migrations, FIM integrity,
dependencies, sunsets, and discovery), the docs build, cold-boot smoke and
migration rehearsal, the 4-shard test suite, and the planning-worker
qualification job, so a red build means no deploy. Repository secrets supply
`DEPLOY_SSH_KEY`, `HCLOUD_TOKEN`, `APP_KEY`, `DOTENV_PRIVATE_KEY_PRODUCTION`,
and optional `PORKBUN_API_KEY` / `PORKBUN_SECRET_KEY` (wildcard TLS);
Cloudflare DNS and cache-purge credentials live encrypted inside
`.env.production`.

To deploy by hand:

```bash
APP_ENV=production APP_URL=openfarm.ing ./buddy deploy --prod --yes
```

`.env.production` is committed with every value encrypted; the deploy decrypts
it locally with the key in `.env.keys` (gitignored) and ships plaintext to the
box. Nothing readable is in git.

One thing the deploy does not do is issue the TLS certificate. On a first
deploy to a new domain, run the generated renewal script on the box once, or
the site serves another tenant's certificate:

```bash
ssh root@<server-host> 'sh /etc/rpx/renew-certs-openfarming.sh'
```

---

## Conventions

- `bun run check` runs everything CI checks apart from the tests and builds. The pre-push hook, which `bun install` sets up, runs it too.
- Lint with `./buddy lint`, never eslint. `--fix` handles class ordering.
- This project runs on the **published** `@stacksjs/*` packages rather than a
  vendored `storage/framework/core`. `buddy unpublish:core --all` is what moved
  it there; `buddy publish:core <pkg>` brings one package back when you need to
  edit framework source in place.
- stx directives take bare identifiers: `@foreach (items as item)`, `{{ item.name }}`.
- No em-dashes in anything a visitor reads.

## Licence

MIT.
