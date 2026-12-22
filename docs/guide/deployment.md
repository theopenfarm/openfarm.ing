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

The CI workflow gates the deploy on lint, typecheck, tests and a cold boot. A
red build means no deploy.

The boot job builds `serve.js` and `api.js` exactly as `preStart` does, runs
`migrate` and `catalog:sync` against a throwaway SQLite file, starts both
processes with production posture, and fails unless both listen within 30
seconds and `.github/scripts/smoke.ts` passes: the home page renders, every
capability is published at `/api/features`, and `/api/health/ready` answers.
It then signs in as an account seeded into that file and opens the dashboard,
and starts the scheduler and the queue worker as the server does: the scheduler
has to load `app/Scheduler.ts` and the worker has to finish a job on each queue.
After a production deploy the same smoke test runs against
`https://openfarm.ing`, with `/docs/` added.

The credentials it needs are repository secrets:

| Secret | For |
|---|---|
| `DEPLOY_SSH_KEY` | SSH to the box |
| `HCLOUD_TOKEN` | Hetzner API |
| `PORKBUN_API_KEY`, `PORKBUN_SECRET_KEY` | DNS |
| `APP_KEY` | Application key, at least 32 characters (the server refuses to boot with less) |
| `DOTENV_PRIVATE_KEY_PRODUCTION` | Decrypting `.env.production` |

## Production keys

The signing keys live encrypted in `.env.production`. Store each PEM on one
line with its line breaks written as `\n`; plain multi-line, quoted and CRLF
values read the same. Before a release touches the database,
`cloud/check-production-posture.ts` parses every key exactly as the code that
uses it will, and a key that is set but does not parse counts as missing.

| Key | Missing or invalid |
|---|---|
| `OPENFARM_FIRMWARE_TRUSTED_PUBKEY_PEM` | Stops the deploy: edge firmware cannot be verified |
| `OPENFARM_AUDIT_SIGNING_PRIVATE_KEY_PEM` (Ed25519) | Stops the deploy: audit bundles cannot be signed |
| `OPENFARM_ENTITLEMENT_PRIVATE_KEY_PEM` (Ed25519) | Stops the deploy: edge entitlements cannot be signed |
| `OPENFARM_ISOXML_SIGNING_PRIVATE_KEY_PEM` (Ed25519) | Warning: signed ISOXML prescriptions are refused |
| `OPENFARM_ISLAND_SIGNING_PRIVATE_KEY_PEM` (Ed25519) | Warning: Island Mode snapshots answer 503 |
| `SLSA_SIGNING_PRIVATE_KEY_PEM` (Ed25519) | Warning: platform SLSA attestations are refused; a holding's own attestations keep their per-holding key |
| `DB_BACKUP_DESTINATION` | Warning, on the CI run too: every backup is on the server's own disk. [Set it up](/guide/operations#offsite-backups) |
| `DB_BACKUP_KEY` | Stops the deploy when `DB_BACKUP_DESTINATION` is set |
| `SECURITY_EDGE_WEBHOOK_SECRET` | Warning: signed requests from sensors and gateways are refused |
| `OPS_ALERT_EMAIL` | Warning: [alerts](/guide/operations#who-is-told) go to `hello@openfarm.ing` only |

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

`buddy site:discovery` uses the installed stx generators to write `public/robots.txt`,
`public/sitemap.xml` and `public/sitemap-pages.xml`. The production `preStart` hook runs
it before the server starts, and stx serves these files through its native static-file
handler. A generation error stops the release startup.

The root sitemap is an index linking the marketing sitemap and `/docs/sitemap.xml`,
which the separate docs build generates. Marketing URLs come from an explicit public
page list, the capability and use-case catalogs, and the herding scenarios, in English,
German and Dutch. Account, dashboard, API, login, registration and form-result pages
are excluded. Regenerate the files after changing these catalogs during local development.

The deployment hook generates these files through the native stx serialization APIs.
The explicit public-page policy keeps private and account routes out of the published
sitemaps. Generated discovery files are ignored build output.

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

### Theming

The docs carry Open Farming's palette rather than the theme's default indigo,
which mattered once the pages filled up with
[screenshots](/guide/interface) of an orange product. The values in
`config/docs.ts` are the tokens from `public/site.css`, so the documentation
and the thing it documents are the same colour.

The palette, light and dark variants, local font declarations and screenshot
styles live together in the application's `markdown.css`. This is ordinary
application styling. The pinned BunPress 0.2.25 also supports `themeConfig`
colors, fonts, CSS variables and raw CSS in static builds. Both top-level
`themeConfig` and `markdown.themeConfig` reach the shared layout renderer;
when a key appears in both, the top-level value wins.

### Search under `/docs`

The native docs build uses BunPress 0.2.25, which includes the
[source fix](https://github.com/stacksjs/bunpress/commit/096004cc6e7b4800bfd1e90993866c9011ca706d)
for deployment paths in search results. Selecting a page or section stays under
`/docs`, preserving section anchors, locale fallback and explicit root deployments.
Dependencies are consumed as released packages. Make shared engine changes in
BunPress's source repository, release them, then upgrade this app and rerun the
public search regressions, native docs build and browser checks. This changes
documentation navigation, not the flight pipeline.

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

`catalog:sync` publishes content from `app/Support/content/` on every deploy.
It refreshes the capability and use-case tables, retains the reserved demo farm,
field and aircraft IDs, and restores soft-deleted demo farm and field records.
Derived demo missions, detections and treatments are rebuilt. Existing published
orthomosaic metadata is copied to the new demo mission; customer records remain
outside the refresh.

The command refuses a reserved demo farm owned by an account, or a reserved
field or aircraft attached to another farm, before changing business rows.
[Stacks 0.75.301](https://github.com/stacksjs/stacks/releases/tag/v0.75.301)
repairs missing owner columns on empty legacy trait pivots during native
migration. A populated ambiguous pivot fails migration without assigning an
owner. Migration failures stop startup before catalog publication.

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
