# GitHub Actions

## [CI](./ci.yml)

Runs on every push to `main`, every pull request against it, and by hand.

- **lint**: lockfile and dependency checks, pickier, the EN/DE/NL translation
  audit, the migration check, the file-integrity audit of the security config
  and the public discovery files. The migration check wants every migration to
  have its own number, and a stated reason in one that drops, rebuilds or
  tightens an existing table (see the operations guide).
- **docs**: builds the documentation site.
- **typecheck**: `bun run typecheck`, which checks the application and the test
  suite.
- **boot**: builds the production bundles, boots the server, and smoke-tests it.
- **test**: the Bun test suite.
- **planning-worker**: qualifies the native drone planning worker against the
  farmer planning and survey evidence, and hands it to the deploy.
- **deploy**: on a push to `main` (or a manual run on `main`) and only when every job
  above passed, deploys with `buddy deploy`, checks the readiness probe,
  smoke-tests the live site and warms its caches. A red build means no deploy.
  When any of it fails, also halfway through the deploy, the sites this commit
  made live go back to the release they replaced.

## [Release](./release.yml)

Runs on a `v*` tag, which `bun run release` pushes, or by hand for a tag that
exists. Every job builds the commit the tag names, whatever branch the run was
started from. It first requires that commit to be on `main` with a passing CI
run, waiting for one that is still going, and, when the stores are to be
updated, that App Store Connect answers and has the app. Then it builds and
signs the macOS desktop app and the iOS app. Only when both have built does it
send them to TestFlight and the Pantry registry, and then publish the GitHub
Release. A missing signing, notarization or store secret stops the run instead
of shipping an unsigned or partial release, and so does a missing Home runtime:
the Mac app never ships the development launcher, which needs Bun installed.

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

The scripts these workflows call live in [`../scripts/`](../scripts/). Jobs start
with [`../actions/setup`](../actions/setup/action.yml), which holds the one Bun
version and installs through
[`../actions/bun-install`](../actions/bun-install/action.yml). That keeps Bun's
package cache between runs but rebuilds `node_modules` from the lockfile each
time. It comes before anything runs `bun`, because without `node_modules` Bun
fetches the newest version of the packages `bunfig.toml` preloads. The
planning-worker job builds the pinned drone planning worker once per drone
commit and toolchain and reuses it after that.
