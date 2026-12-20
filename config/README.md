# config/

Typed configuration, one file per subsystem, read by the framework at boot.
Values that differ between machines come from `.env` through `env.*`;
`.env.production` is committed encrypted.

The files this project changes most are `app.ts`, `cloud.ts` (the deploy
target), `docs.ts` (the documentation site and its sidebar), `email.ts`,
`security.ts` and `code-style.ts` (pickier). The
[deploy section of the README](../README.md#deploying) covers the environment.
