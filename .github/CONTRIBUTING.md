# Contributing to Open Farming

Thank you for helping. This guide covers getting the site running, the checks a
change has to pass, and the house rules. The [README](../README.md) explains
what is in the repository, and [the docs](https://openfarm.ing/docs) explain how
the platform works.

## Getting it running

You need Bun 1.4.5 (the version CI and production run) and SQLite 3.47.2 or
newer.

```bash
git clone https://github.com/theopenfarm/openfarm.ing.git
cd openfarm.ing
bun install
```

```bash
./buddy migrate && ./buddy catalog:sync
```

```bash
./buddy dev
```

The site is then on `http://localhost:3100`. For the signed-in dashboard with
seeded holdings, follow
[the usual sequence on a fresh machine](../docs/guide/commands.md#the-usual-sequence-on-a-fresh-machine).

## Before you open a pull request

CI runs all of these and a red build blocks the deploy, so run them first:

```bash
bunx --bun pickier .
```

```bash
bun run typecheck
```

```bash
./buddy test
```

```bash
./buddy i18n:audit
```

The test suite includes the docs audit (`./buddy docs:audit` runs it on its
own). [Testing](../docs/guide/testing.md) describes the suites and how to run
one file.

## House rules

- **Commits** follow [Conventional Commits](https://www.conventionalcommits.org):
  `fix(herding): ...`, `feat(contact): ...`, `docs: ...`. Keep each one to a
  single change.
- **Copy** has no em-dashes or separator en-dashes anywhere a visitor reads it.
  A test checks every template, translation, email and docs page.
- **Translations**: every visible string goes through `{t:key}` with the key
  in `resources/translations/en.json`, `de.json` and `nl.json`. `i18n:audit`
  fails on a key missing from a language or one nothing reads.
- **Templates** are stx. Use signals and composables in their `<script>`
  blocks, never `var`, `document.*` or `window.*`.
- **Capabilities and use cases** are authored in `app/Support/content/`. A new
  capability needs its page at `docs/features/<slug>.md` and a sidebar link in
  `config/docs.ts`; `docs:audit` checks both.
- **Farm data** is scoped to the holding. Routes that touch a farm go through
  the `FarmScope` middleware and `app/Support/farmer-ownership.ts`, so one
  farmer can never reach another's fields.

[AGENTS.md](../AGENTS.md) has the full set of framework conventions.

## Reporting a security issue

Please do not open a public issue. Email <security@openfarm.ing> as described in
[SECURITY.md](./SECURITY.md).

## Code of conduct

Taking part means following the [Code of Conduct](./CODE_OF_CONDUCT.md).
