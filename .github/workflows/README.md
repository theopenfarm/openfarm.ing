# GitHub Actions

## [CI](./ci.yml)

Runs on every push to `main`, every pull request against it, and by hand.

- **lint**: lockfile and dependency checks, pickier, the EN/DE/NL translation
  audit, migration prefix uniqueness, the file-integrity audit of the security
  config, the public discovery files, and a docs build.
- **typecheck**: `bun run typecheck`, which checks the application and the test
  suite.
- **boot**: builds the production bundles, boots the server, and smoke-tests it.
- **test**: the Bun test suite, then qualifies the native drone planning worker
  against the farmer planning and survey evidence.
- **deploy**: on a push to `main` (or a manual run on `main`) and only when every job
  above passed, deploys with `buddy deploy`, checks the readiness probe,
  smoke-tests the live site and warms its caches. A red build means no deploy.

## [Release](./release.yml)

Runs on a `v*` tag, which `bun run release` pushes, or by hand. It first
requires the commit to be on `main` with a passing CI run, waiting for one that
is still going. Then it builds and signs the macOS desktop app and the iOS app,
uploads them to TestFlight and the Pantry registry, and publishes the GitHub
Release once both builds succeed. A missing signing, notarization or store
secret stops the run instead of shipping an unsigned or partial release.

## [Buddy Bot](./buddy-bot.yml)

Opens dependency update pull requests at 06:00 and 18:00 UTC and refreshes the
dependency dashboard issue a quarter of an hour later. At 04:00 UTC, and when
someone ticks the rebase box on one of its pull requests, it rebases the ones
that asked. Any of these can also be run by hand.

GitHub starts no workflow for a pull request the built-in token opened or
pushed, so after opening or rebasing, the bot starts CI by hand on each of its
branches whose head commit has no run yet. A manual CI run deploys only on
`main`, so these test without deploying. The `BUDDY_BOT_TOKEN` personal token
reaches only the bot's own steps.

## [Renew security.txt](./security-txt.yml)

Runs at 07:00 UTC on the first of each month, or by hand. When the `Expires`
date in `public/.well-known/security.txt` is within 60 days, it moves it a year
out and opens a pull request, so the date never reaches the test suite, which
refuses an expired file. If the repository does not let Actions open pull
requests, it pushes the branch and opens an issue instead.

The scripts these workflows call live in [`../scripts/`](../scripts/). CI
installs through [`../actions/bun-install`](../actions/bun-install/action.yml),
which keeps Bun's package cache between runs but rebuilds `node_modules` from
the lockfile each time. The test job builds the pinned drone planning worker
once per drone commit and Bun version and reuses it after that.
