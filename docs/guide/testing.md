---
description: "How to run the Open Farming test suite, and what each test file checks, from routes and translations to security and the simulators."
---

# Testing

```bash
./buddy test
```

## What is covered

| File | Covers |
|---|---|
| `tests/unit/catalog.test.ts` | Content modules, bidirectional cross-references, translation parity, and the demonstration field figures |
| `tests/unit/catalog-persistence.test.ts` | `catalog:sync` idempotency, ownership guards, and orthomosaic preservation |
| `tests/unit/catalog-sync.test.ts` | `catalog:sync --dry-run` writes nothing, and a rerun replaces the demo flight's children with foreign keys intact |
| `tests/unit/catalog-lookup.test.ts` | `findFeature` and `findUseCase` read the cached catalog and fall back to the authored content |
| `tests/unit/capability-scopes.test.ts` | Field overrides inheriting holding approval, kept cadence on pause, archived fields refused, and cancellation deferral |
| `tests/unit/declared-indexes.test.ts` | Every index on an app table is declared by its model, so a generated table rebuild keeps it |
| `tests/unit/demo-request-emails.test.ts` | Migration 187 normalising legacy mixed-case visit booking addresses |
| `tests/unit/email-verification.test.ts` | The mailed single-use email confirmation link, resend spacing, and session and same-origin checks |
| `tests/unit/capabilities.test.ts` | The catalog-to-holding bridge: statuses, cadence, `nextDue`, `requiresVisit` |
| `tests/unit/diagrams.test.ts` | Technical SVG schematics for every capability, loop stage, and safety boundary |
| `tests/unit/docs-search.test.ts` | BunPress `/docs` search index and navigation regressions |
| `tests/unit/factories.test.ts` | Model factories used by `buddy seed` |
| `tests/unit/farmer-access.test.ts` | End-to-end native cookie auth, multi-holding row ownership, and generic write refusal |
| `tests/unit/mail-suppression.test.ts` | The mailer refusing unsubscribed and bounced addresses from `email_suppressions` |
| `tests/unit/mission-flown-at.test.ts` | `flown_at` accepting only a UTC instant |
| `tests/unit/fieldmap.test.ts` | SVG field map renderer, imagery bounds validation, histogram, and switcher |
| `tests/unit/framework-functions.test.ts` | Event listeners, client functions, and Stacks runtime contracts |
| `tests/unit/herding.test.ts` | Herding move state machine, welfare envelope, distress scoring, corridor planner |
| `tests/unit/herding-sim.test.ts` | Deterministic herding simulation across all 27 scenarios, Stockmanship scoring, and frame decimation |
| `tests/unit/herding-sim-cli.test.ts` | `herding:sim` exits non-zero when a run breaches the TierSchG checks |
| `tests/unit/plan-herd-moves.test.ts` | The `PlanHerdMoves` job plans one move per due herd, stamps only the capabilities it acted on, and adds nothing on a rerun |
| `tests/unit/demo-account.test.ts` | `demo:account` attaches the busiest farm, detaches, and `--dry-run` changes nothing |
| `tests/unit/i18n-unused.test.ts` | `i18n:audit` finds no translation key that nothing reads |
| `tests/unit/actions-and-middleware.test.ts` | Locale-preserving redirects, CSRF fail-closed rules, welcome event action, and strict catalog slugs |
| `tests/unit/openapi-contract.test.ts` | OpenAPI 3.1 parity against `routes/api.ts`, CORS headers, and `/rescue/**` hardening |
| `tests/unit/docs-hygiene.test.ts` | Zero em-dash copy gate, PWA manifest & Service Worker safety, and RFC 9116 `security.txt` freshness |
| `tests/unit/docs-completeness.test.ts` | Automated 1:1 parity across all CLI commands, models, jobs, capability counts, sidebar/internal links, and zero em-dashes |
| `tests/unit/tenant-isolation.test.ts` | Multi-tenant holding isolation across SSE buffers, webhooks, API keys, team grants, and private endpoints |
| `tests/unit/native-desktop.test.ts` | Native macOS/iOS API client normalization, auth error surfacing, and offline mutation queue |
| `tests/unit/wave3-platform.test.ts` .. `tests/unit/wave20-kms-receipts-copper-silo-stvzo.test.ts` | End-to-end agronomy, herding, fleet, compliance, live console, and cyber-physical security engines across Waves 3-20 |
| `tests/unit/audit-regressions.test.ts` | Cross-tenant IDOR, duress/SSRF/crypto, VDE 0105, sticky PHI, and OpenAPI/SDK regressions |
| `tests/unit/planning-fields.test.ts` | `bun-query-builder` planning field scoping and canonical revision hashing |
| `tests/unit/security-and-wire.test.ts` | RBAC gates, same-origin CSRF guards, OAuth state/PKCE cookies, verified visit gating, and drone wire validation |
| `tests/unit/share-cards.test.ts` | Open Graph share card presence, <= 300 KB size budget, and PWA icons across `en`, `de`, `nl` |
| `tests/unit/site-discovery.test.ts` | `robots.txt` and `sitemap*.xml` generation and static serving |
| `tests/unit/smoke-gate.test.ts` | The deploy smoke checks in `.github/scripts/smoke.ts` |
| `tests/unit/visit-booking-notice.test.ts` | The team notice mailed for each visit booking, reply-to the farmer |
| `tests/unit/site-layout.test.ts` | Server-rendered layout, locale canonicals, and header/nav markup |
| `tests/dependency-commits.test.ts` | Dependency commit and lockfile hygiene |
| `tests/fixtures/` | Live qualification harnesses (`farmer-access`, `farmer-planning-preview`, `farmer-survey-evidence`, `farmer-planning-browser`) and the private-database fixtures the tests above run through `tests/support/private-database.ts` |

## What is worth testing here

The tests that earn their place in this codebase are the ones that protect a
published number or a published contract.

**Cross-references.** `features[].useCases` and `useCases[].features` point at
each other by slug. A test that walks both directions catches a rename before
`catalog:sync` refuses it in production.

**Determinism.** The demonstration field is generated from a fixed seed with no
`Date` and no `Math.random`. A test that asserts 98 detections, 62 zones and
4.34 treated hectares is what stops an innocent-looking change to the generator
from quietly rewriting a figure that appears in the marketing copy.

**Renderer invariants.** The field map has a small number of properties that
matter more than its exact output: everything above the boundary is clipped to
it, a zero-area or inverted imagery footprint draws nothing, and
`renderFieldMapSwitch` with no imagery returns exactly `renderFieldMap`. Assert
those rather than the whole SVG string, which changes for cosmetic reasons.

**Tenancy.** Every dashboard read and write re-derives the holding from the
signed-in user. A test that a write naming another farm is ignored is worth
more than any number of view tests.

## Writing a test

```ts
import { describe, expect, it } from 'bun:test'
import { features, featuresByCategory } from '../../app/Support/content/features'

describe('features', () => {
  it('has a unique slug per capability', () => {
    const slugs = features.map(f => f.slug)
    expect(new Set(slugs).size).toBe(slugs.length)
  })

  it('orders each category', () => {
    const act = featuresByCategory('act')
    expect(act.map(f => f.order)).toEqual([...act.map(f => f.order)].sort((a, b) => a - b))
  })
})
```

## Before you push

```bash
bunx --bun pickier .
```

```bash
bun run typecheck
```

`typecheck` runs `typecheck:app` (the application) and then `typecheck:tests`
(the suite in `tests/` and the scripts in `scripts/` and `.github/scripts/`,
checked against the application), which is what CI runs.

```bash
./buddy test
```

```bash
./buddy docs:audit && ./buddy build docs
```

CI runs lint, typecheck, docs audit/build, and tests, and gates the deploy on them.
