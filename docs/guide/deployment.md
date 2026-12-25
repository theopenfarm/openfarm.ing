---
description: "How the site deploys: a tenant on a shared Hetzner box behind Cloudflare, built and shipped by buddy deploy, with the docs served alongside."
---

# Deployment

The site runs as a tenant on the shared Stacks Hetzner box. This project does
not own a server, which is the cheapest sensible arrangement for a site of this
size and is worth stating plainly rather than implying otherwise.

## What config/cloud.ts sets up

It attaches to the `stacks` project and ships:

| Site | Port | Purpose |
|---|---|---|
| `main` | 3060 | The public site and scheduler host |
| `api` | 3068 | Loopback API and Drone planning worker |
| `docs` | static | Static documentation built to `/var/www/openfarming-docs` and mounted at `/docs` |
| `www` | | Redirect to the apex |

Plus its own rpx gateway fragment.

SQLite lives at `/var/lib/openfarming/stacks.sqlite`, **outside** the atomic
release directories, so the catalog and any enquiries survive a deploy.

## Pushing to main deploys production

The CI workflow gates the `deploy` job on six prerequisite jobs: `lint`
(lockfile/dependency checks, `bun run check`, FIM review, and `bun audit`),
`docs` (`./buddy build:docs` + HTML checks), `test` (4-way sharded `bun test`),
`planning-worker` (native Drone worker qualification + browser preview test),
`boot`, and `deployment-target`. A red build means no deploy.

The `boot` job builds `serve.js` and `api.js` exactly as `preStart` does, runs
`site:discovery`, `herding:precompute`, `migrate`, `queue:table`, and
`catalog:sync` against a throwaway SQLite file plus
`tests/fixtures/migration-rehearsal.ts --all-features`, starts both processes
with production posture, and fails unless both listen within 30 seconds and
`.github/scripts/smoke.ts` passes: the home page renders, every capability is
published at `/api/features`, and `/api/health/ready` answers. It then signs in
as an account seeded into that file and opens the dashboard, and starts the
scheduler and the queue worker as the server does: the scheduler has to load
`app/Scheduler.ts` and the worker has to finish a job on each queue. After a
production deploy the same smoke test runs against `https://openfarm.ing`, with
`/docs/` added.

The credentials it needs are repository secrets:

| Secret | For |
|---|---|
| `DEPLOY_SSH_KEY` | SSH to the box |
| `HCLOUD_TOKEN` | Hetzner API |
| `PORKBUN_API_KEY`, `PORKBUN_SECRET_KEY` | Optional wildcard TLS certificates (must be configured as a pair or omitted) |
| `APP_KEY` | Application key, at least 32 characters (the server refuses to boot with less) |
| `DOTENV_PRIVATE_KEY_PRODUCTION` | Decrypting `.env.production` (which also holds `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` for DNS and cache purges) |

## Production keys

The signing keys live encrypted in `.env.production`. Store each PEM on one
line with its line breaks written as `\n`; plain multi-line, quoted and CRLF
values read the same. Before a release touches the database,
`cloud/check-production-posture.ts` parses every key exactly as the code that
uses it will, and a key that is set but does not parse counts as missing.

| Key | Missing or invalid |
|---|---|
| `DEBUG` / `APP_DEBUG` (`true`) | Stops the deploy: debug mode must be disabled in production |
| `OPENFARM_FIRMWARE_TRUSTED_PUBKEY_PEM` | Stops the deploy: edge firmware cannot be verified |
| `OPENFARM_AUDIT_SIGNING_PRIVATE_KEY_PEM` (Ed25519) | Stops the deploy: audit bundles cannot be signed |
| `OPENFARM_ENTITLEMENT_PRIVATE_KEY_PEM` (Ed25519) | Stops the deploy: edge entitlements cannot be signed |
| `OPENFARM_ISOXML_SIGNING_PRIVATE_KEY_PEM` (Ed25519) | Warning: signed ISOXML prescriptions are refused |
| `OPENFARM_ISLAND_SIGNING_PRIVATE_KEY_PEM` (Ed25519) | Warning: Island Mode snapshots answer 503 |
| `SLSA_SIGNING_PRIVATE_KEY_PEM` (Ed25519) | Warning: platform SLSA attestations are refused; a holding's own attestations keep their per-holding key |
| `DB_BACKUP_DESTINATION` | Warning, on the CI run too: every backup is on the server's own disk. [Set it up](/guide/operations#offsite-backups) |
| `DB_BACKUP_KEY` | Stops the deploy when `DB_BACKUP_DESTINATION` is set |
| `SECURITY_EDGE_WEBHOOK_SECRET` | Warning: signed requests from sensors and gateways are refused |
| `METRICS_SCRAPE_TOKEN` | Warning: `GET /api/health/metrics` answers 401 to external Prometheus scrapers |
| `HOLDING_MTLS_CA_CERT_PEM` | Warning: edge client mTLS certificates cannot be validated |
| `OPS_ALERT_EMAIL` | Warning: [alerts](/guide/operations#who-is-told) go to `hello@openfarm.ing` only |

Optional browser Web Push keys (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and
`VAPID_SUBJECT`) can also be pinned in `.env.production`; when omitted, Open
Farming lazily generates and AES-256-GCM seals a persistent per-installation
keypair in SQLite so Web Push works out of the box.

`TRUSTED_PROXY_IPS` is set in `config/cloud.ts` to the server's own address, which
is where the gateway and the `/api` proxy connect from. The visitor's address in the
audit log and the sign-in limits then comes from the gateway, and from Cloudflare's
`CF-Connecting-IP` when the gateway was reached through Cloudflare.

Make a key with `openssl genpkey -algorithm ed25519` and add it with
`./buddy env:set NAME --stdin --file .env.production`, which encrypts it.

### Keys the server never gets

`.env.production` also holds what a release is signed with: the App Store
Connect key, the signing certificates and provisioning profiles, and the
passwords of the personal mailboxes. `deployOnlyEnv` in `config/cloud.ts` names
them, and the deploy keeps them off the server; it prints which ones it held
back. The mailbox the app sends from is the exception, because the SMTP driver
signs in with its password. A new release key belongs in that list, and a test
fails until it is there.

## Deploying by hand

```bash
APP_ENV=production APP_URL=openfarm.ing ./buddy deploy --prod --yes
```

`.env.production` is committed with every value encrypted. The deploy decrypts
it locally with the key in `.env.keys`, which is gitignored, and ships
plaintext to the box. Nothing readable is in git.

## The one thing the deploy does not do

It does not issue the TLS certificate. On a first deploy to a new domain, run
the generated renewal script on the box once, or the site serves another
tenant's certificate:

```bash
ssh root@<server-host> 'sh /etc/rpx/renew-certs-openfarming.sh'
```

## The documentation site

### Public discovery

`./buddy site:discovery` writes nine files into `public/` using stx's native
serialization helpers, and the production `preStart` hook runs it before the
server starts (any generation error aborts startup):

- **Gitignored build outputs:** `public/robots.txt`, `public/sitemap.xml`, and
  `public/sitemap-pages.xml`.
- **Committed discovery and PWA files** (kept in git and verified for freshness
  by `bun run check discovery`): `public/llms.txt`, `public/llms-full.txt`, and
  the four manifests (`manifest.webmanifest`, `manifest-en.webmanifest`,
  `manifest-de.webmanifest`, `manifest-nl.webmanifest`).

The root sitemap links the marketing sitemap and `/docs/sitemap.xml` (generated
by the docs build). Marketing URLs come from an explicit public page list
(including `/trees`, `/playground/agronomy`, `/api-docs`, `/impressum`, and
`/privacy`), the capability and use-case catalogs, the herding scenarios, and
the security scenarios (`/playground/security/<slug>`), in English, German, and
Dutch. Account, dashboard, API, login, registration, and form-result routes are
excluded. Regenerate with `./buddy site:discovery` after changing public routes
or catalogs.

### Serving the docs

`openfarm.ing/docs` is a separate static site in the same deploy. `buddy
deploy` runs its build locally, ships the rendered directory to
`/var/www/openfarming-docs`, and the rpx gateway answers `/docs` from it. The
`main` app keeps `/`, and the longer route matches first.

Two details in `config/cloud.ts` are load bearing:

- **`deploy: 'server'`.** A site with no `start` and no explicit target
  resolves to `bucket`, and the Hetzner deploy path skips bucket sites, so the
  docs would build locally and silently never ship.
- **`root` points inside `dist/docs`,** because bunpress writes its rendered
  output to `<outDir>/.bunpress`.

Build with `./buddy build docs` or `bun run buddy build:docs`. Stacks resolves
the project's installed BunPress CLI and propagates a failed build. The deploy
also checks that `dist/docs/.bunpress` exists before packaging the output.

### Theming & search under `/docs`

The docs carry Open Farming's palette rather than the default indigo so the
pages match the product [screenshots](/guide/interface). Every token in
`config/docs.ts` (`markdown.css`) mirrors `public/site.css`, including light
and dark palettes, local Satoshi font declarations, and screenshot borders.

The pinned BunPress 0.2.43 build preserves the `/docs` base path across static
search results, section anchors, and locale fallbacks. Keep `tests/unit/docs-search.test.ts`
green after any BunPress upgrade.

## Application runtime

Each atomic `main` and `api` release installs Bun 1.4.5 into its own `pantry/`
directory using the pinned Pantry SDK. The shared host's Bun bootstraps the
frozen JavaScript dependency install and that native runtime installer. The
application build, commands and services then use `./pantry/.bin/bun`.

Before deploying, CI qualifies the pinned Drone planning worker binary via
`cloud/qualify-planning-worker.ts`, verifies its SHA-256 manifest, and passes
the verified `cloud/drone-worker/` artifact to the deploy job.

The startup hook exports the release's absolute runtime directory into its
shell `PATH` and checks both the direct runtime and a real `bun` child before
discovery, migration or catalog publication. This export matters because service
environment variables do not configure the deployment hook's shell. Service
`PATH` also starts with the release's `pantry/.bin`, so its child commands use
the same runtime. This does not upgrade the shared server's
Bun or Pantry binaries. A runtime installation or version-check failure stops
startup.

### Scheduled work

The main site explicitly owns the single scheduler for `app/Scheduler.ts`.
The API does not start another copy. Native ts-cloud (the version in `bun.lock`) runs this scheduler
with `backgroundBun: 'pantry/.bin/bun'`, using the physical release directory
for its executable, working directory and child-command `PATH`.

The native deployment stops background work before replacing an existing
release directory. After activation it reconciles the services before pruning
old releases, so a running task retains its admitted runtime and assets until
it stops. A refused stop fails deployment rather than removing those assets.
The runtime entry validates executable identity and containment before loading
application work. A same-ID replacement that fails after draining may require
a recovery deploy to restart background work.

The app consumes the maintained public package through its normal dependency
lockfile. It does not override ts-cloud with an older release or rewrite
installed packages or host units. This scheduler creates planning records;
it does not dispatch aircraft or mark a physical mission complete.

## preStart

Each release runs an ordered `preStart` pipeline defined in `config/cloud.ts`
so any build, posture, backup, or migration failure stops the release before
traffic switches over.

**`main` site (`preStart`):**
1. Install frozen JS dependencies (`bun install --frozen-lockfile`) and install/verify release-local Bun 1.4.5 into `./pantry/.bin/bun`.
2. Run `cloud/check-production-posture.ts` (refuses missing `APP_KEY`, `DEBUG=true`, or invalid signing keys before touching SQLite).
3. Run `./buddy site:discovery` to regenerate robots, sitemaps, `llms*.txt`, and web manifests.
4. Build the production `serve.js` bundle and preflight-build `api.js`.
5. Precompute herding playground runs into the release directory (`./buddy herding:precompute`).
6. Verify disk headroom (`cloud/check-backup-space.ts`), capture a `pre-deploy-*.sqlite` snapshot with SHA-256 sidecar (pruning to 14 copies / 30 days), and verify it via `./buddy db:verify-snapshot`.
7. Run `./buddy ops:readiness` across `security.txt`, SLOs, Key Transparency, compliance scorecards, and posture warnings.
8. Run `./buddy migrate` and `./buddy queue:table` (migration failures stop startup before catalog publication).
9. Run `./buddy catalog:sync` (atomically refreshes `features`, `use_cases`, and the unowned demonstration field while preserving customer holdings and attached orthomosaic metadata) followed by `./buddy demo:fill`.

**`api` site (`preStart`):** builds `api.js`, qualifies the pinned Drone planning
worker (`cloud/qualify-planning-worker.ts`), and precomputes herding robustness
proofs (`./buddy herding:precompute --robustness`).

## Where the flight pipeline would run

This repository is the site and the API. The processing pipeline described in
the [build section](/build/) does not belong on the same box: photogrammetry
and model inference want a GPU and hours of wall clock, and the site wants to
answer in milliseconds.

The sane split, and the one the build pages assume:

| Tier | Runs | Sizing |
|---|---|---|
| Web | This repository | A tenant on a shared box, as above |
| Object storage | Raw frames, orthomosaics, model artefacts | Cheap bulk storage. See [Platform](/build/software/platform) |
| Processing | Stitching, inference, prescription export | One GPU box, on demand |

The only contract between them is the flight record: a processing run finishes
by writing missions, detections and treatment maps, and by calling
`imagery:attach` for the stitch. Nothing in the site knows how any of it was
produced.
