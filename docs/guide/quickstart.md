---
description: "This repository is the marketing site, the farmer console and the public API. It runs on Stacks and requires Bun 1.4.5."
---

# Quickstart

This repository is the marketing site, the farmer console, the interactive
playgrounds, orchard tree adoption, the native apps, and the HTTP API. It runs
on [Stacks](https://github.com/stacksjs/stacks) and requires **Bun 1.4.5** and
**SQLite 3.47.2 or newer**.

## Install and run

Copy `.env.example` to `.env` first so the project picks up its dedicated local
ports (`:3100`, `:3108`, and `:3106`). Without `.env`, `config/ports.ts` falls
back to `:3000`, `:3008`, and `:3006`.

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

The site is then on `http://localhost:3100` (API on `:3108`, docs preview on
`:3106` when running `./buddy dev:docs`). Using `:3100/:3108/:3106` lets this
repository run alongside another Stacks application on the same machine.

For pretty HTTPS URLs (`https://openfarming.localhost`), run this once. It
needs sudo to bind :443 and to trust the local certificate authority.

```bash
./buddy setup:ssl
```

## A dashboard with something in it

`catalog:sync` publishes the capability catalog and the demonstration field.
The demonstration farm is deliberately **unowned**, so it appears on no
dashboard and cannot leak into somebody's real numbers. To get a console with
data in it, seed some holdings and attach them to an account.

```bash
./buddy seed && ./buddy demo:fill
```

```bash
./buddy user:add demo@openfarm.ing --password 'a-long-password'
```

```bash
./buddy demo:account demo@openfarm.ing
```

`demo:fill` adds the `Weidehof Sonnenau` livestock demonstration holding,
arable parcel polygons, and sample flight tracks/frames so `/dashboard/herding`
and `/dashboard/replay` have realistic records to inspect. `demo:account --all`
attaches every unowned seeded farm rather than just the busiest one;
`--dry-run` previews what would be assigned, `--force` re-attaches even if the
account already owns holdings, and `--detach` hands them back.

::: tip Local admin accounts & audited support view
Run `./buddy demo:fill --seed-admins` (with `DEMO_ADMIN_PASSWORD` set in `.env` or `--admin-password`) to seed all configured team admin accounts with `platform/super-admin` access and seeded demo holdings. Admins can then inspect demo farmer accounts in read-only mode via `/dashboard/portfolio#support-view` without sharing any farmer password.
:::

## What just happened

| Command | Effect |
|---|---|
| `./buddy migrate` | Creates the schema for the application's models and the framework's |
| `./buddy catalog:sync` | Atomically replaces `features`, `use_cases`, and the demonstration farm's derived mission, detections, and treatment map while preserving customer data |
| `./buddy seed` | Fills the operational models from the per-attribute factories with plausible random rows |
| `./buddy demo:fill` | Adds the livestock demo holding, parcel boundaries, and sample flight recordings |
| `./buddy demo:account` | Assigns ownership, which the seeder deliberately does not do |

`catalog:sync` is safe to re-run and is the way a content edit reaches
production. It validates that every cross-reference between a feature and a use
case resolves before opening a transaction, refreshes the catalog and demo
flight records atomically, and leaves customer holdings untouched. A deploy
runs it automatically through `preStart`.

## Editing content

Capability and use case copy lives in `app/Support/content/`. After an edit:

```bash
./buddy catalog:sync
```

See [Content model](/guide/content) for the shape of those files and the rules
the seeder enforces.

## Checks before you push

```bash
bun run check
```

```bash
./buddy test
```

`bun run check` runs all ten CI pre-flight checks in one command: `types`
(`typecheck:app` and `typecheck:tests`), `lint`, `i18n`, `docs`, `migrations`,
`contracts` (the quick tests that hold routes, jobs and texts to their lists),
`integrity` (`security:fim-audit`), `dependencies` (`security:deps-audit`),
`sunsets` (`security:sunset-audit`), and `discovery` (`site:discovery` freshness).
Name specific checks to run a faster subset while iterating:

```bash
bun run check types lint docs
```

It runs two checks at a time. When memory is short, `CHECK_JOBS=1 bun run check`
runs them one after the other.

`bun install` sets up git hooks that lint what you commit, check the commit
message and run `check` before a push; `SKIP_BUN_GIT_HOOKS=1` skips them once.
Lint alone is `./buddy lint`, never eslint; `--fix` handles class ordering. The
CI workflow gates the deploy on `check`, the docs build, boot smoke, migration
rehearsal, and the test suite, so a red build means no deploy.

## Native desktop app (macOS)

The repository also builds a Craft AppKit macOS desktop app (`app/Desktop/`,
`resources/native/`):

```bash
bun run desktop:dev
bun run desktop:build
```

See [The farmer console](/guide/dashboard) and [HTTP API](/guide/api) for the
`/api/native/*` JSON endpoints that back the desktop and iOS apps.

## Conventions worth knowing on day one

- stx directives take bare identifiers: `@foreach (items as item)`,
  `{{ item.name }}`.
- No em-dashes in anything a visitor reads.
- This project runs on the **published** `@stacksjs/*` packages rather than a
  vendored `storage/framework/core`. `buddy publish:core <pkg>` brings one
  package back into the tree when you need to edit framework source in place;
  `buddy unpublish:core --all` is what moved it out.
- The demonstration field is generated, not listed. Never hand-edit a figure
  quoted in the copy: change the generator and let the number follow.
