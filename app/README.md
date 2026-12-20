# app/

Open Farming's server code. Stacks resolves a file here first and falls back to
the framework default at the same path under `storage/framework/defaults/app/`,
so a file here either adds something new or replaces a default.

| Path | What lives here |
|---|---|
| `Actions/` | Route handlers, grouped by domain (`Catalog/`, `Dashboard/`, `Herding/`, `Security/`, ...) |
| `Commands/` | The `buddy` commands this project adds, registered in `Commands.ts` |
| `Jobs/` | Background jobs; the recurring ones are scheduled in `Scheduler.ts` |
| `Middleware/` | Request middleware, registered in `Middleware.ts` |
| `Models/` | The data models; migrations are generated from them |
| `Support/` | Shared logic the actions, jobs and pages call, including the authored catalog in `content/` |

The [architecture guide](../docs/guide/architecture.md) describes each part in
detail.
