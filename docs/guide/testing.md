---
description: "How to run the Open Farming test suite, and what each test file checks, from routes and translations to security and the simulators."
---

# Testing

```bash
./buddy test
```

## What is covered

Every test file, by area. A test in `docs-hygiene.test.ts` fails when a file is added without a row here.

### Catalog, content and the docs site

| File | Covers |
|---|---|
| `tests/unit/catalog.test.ts` | Content modules, bidirectional cross-references, translation parity, and the demonstration field figures |
| `tests/unit/catalog-persistence.test.ts` | `catalog:sync` idempotency, ownership guards, and orthomosaic preservation |
| `tests/unit/catalog-sync.test.ts` | `catalog:sync --dry-run` writes nothing, and a rerun replaces the demo flight's children with foreign keys intact |
| `tests/unit/open-first.test.ts` | A list cut short keeps every open row and counts the ones left out |
| `tests/unit/catalog-lookup.test.ts` | `findFeature` and `findUseCase` read the cached catalog and fall back to the authored content |
| `tests/unit/capabilities.test.ts` | The catalog-to-holding bridge: statuses, cadence, `nextDue`, `requiresVisit` |
| `tests/unit/capability-scopes.test.ts` | Field overrides inheriting holding approval, kept cadence on pause, archived fields refused, and cancellation deferral |
| `tests/unit/capability-links.test.ts` | First-responder passes and rescue links show only what was recorded and stop working once revoked |
| `tests/unit/use-case-rail.test.ts` | The use-case rail's previous and next controls, live only where they lead somewhere |
| `tests/unit/feature-structured-data.test.ts` | Structured data (JSON-LD) on capability pages |
| `tests/unit/diagrams.test.ts` | Technical SVG schematics for every capability, loop stage, and safety boundary |
| `tests/unit/docs-search.test.ts` | BunPress `/docs` search index and navigation regressions |
| `tests/unit/docs-completeness.test.ts` | Automated 1:1 parity across all CLI commands, models, jobs, capability counts, sidebar/internal links, and zero em-dashes |
| `tests/unit/docs-notifications-showcase.test.ts` | The notifications guide names every alert, email template and event, and renders its SMS previews, badges and code groups |
| `tests/unit/email-previews.test.ts` | The [Every email](/guide/emails) page shows each email exactly as the code composes it now, framed without scripts |
| `tests/unit/docs-hygiene.test.ts` | Zero em-dash copy gate, the per-language web manifests, `security.txt` freshness, the `app/` folder lists in the architecture guide, and `docs:audit` failing on a gap |
| `tests/unit/docs-figures.test.ts` | The docs state the numbers the code produces |
| `tests/unit/assessment.test.ts` | Calculators refuse a missing or unreadable input, and publish the inputs they require |
| `tests/unit/agronomy-calculator-inputs.test.ts` | Every agronomy calculator of waves 6 to 12 refuses an empty request, answers a complete one, and refuses it again without any one required input |
| `tests/unit/agronomy-verdicts.test.ts` | Agronomy engines report what was not measured as unknown, and compare raw figures with their limits |
| `tests/unit/slurry-gate.test.ts` | Slurry spreading under the DüV: closed periods, autumn exceptions, red areas, slopes and water, and holding back when a fact is missing |
| `tests/unit/agronomy-calculators.test.ts` | Every agronomy calculator of waves 13 to 20 refuses an incomplete request and answers a complete one; untested grain is held, and raw figures decide |
| `tests/unit/spray-limits.test.ts` | The three spray checks share one set of limits and compare readings as measured; the evening window for B2 products needs a known sunset |
| `tests/unit/figures-as-given.test.ts` | Evaluations use the figures as the farmer gave them, unrounded and unclamped |
| `tests/unit/og-cards.test.ts` | `og:generate` share card copy |
| `tests/unit/share-cards.test.ts` | Open Graph share card presence, <= 300 KB size budget, and PWA icons across `en`, `de`, `nl` |
| `tests/unit/site-discovery.test.ts` | `robots.txt` and `sitemap*.xml` generation and static serving |
| `tests/unit/legal-pages.test.ts` | The Impressum and privacy pages name the operator and point complaints at the right authority, in every language |

### Pages, layout, copy and translations

| File | Covers |
|---|---|
| `tests/unit/site-layout.test.ts` | Server-rendered layout, locale canonicals, and header/nav markup |
| `tests/unit/shared-formulas.test.ts` | Dew point, vapour pressure, wet bulb, great-circle distance and seed rate against their published references, and the planner and seed passport agreeing |
| `tests/unit/markup.test.ts` | `escapeMarkup`, the one escaper every page, email, SVG and XML export uses |
| `tests/unit/view-rules.test.ts` | Rules every template keeps: no inline event handlers, no unknown `@else` directive, no browser globals |
| `tests/unit/hero-paint.test.ts` | Each hero headline paints at full opacity on its first frame |
| `tests/unit/page-meta.test.ts` | `metaDescription` length and wording |
| `tests/unit/page-meta-translated.test.ts` | Page titles and descriptions are translated |
| `tests/unit/i18n-unused.test.ts` | `i18n:audit` finds no translation key that nothing reads |
| `tests/unit/translation-safety.test.ts` | No translation needs escaping where it is substituted, every static template token exists in English, and every locale carries the English placeholders |
| `tests/unit/request-uploads.test.ts` | Laravel-style multipart `request.file()` and base64url upload readers for photos and field boundaries |
| `tests/unit/sentence-placeholders.test.ts` | Sentences with a value inside are translated whole, in every language |
| `tests/unit/client-script-translations.test.ts` | Translations read by client scripts survive HTML escaping |
| `tests/unit/security-playground-i18n.test.ts` | The security playground in EN, DE and NL |
| `tests/unit/locale-format.test.ts` | Number, date and unit formatting per locale |
| `tests/unit/local-time.test.ts` | A date or time entered on the holding is read in the holding's time zone |
| `tests/unit/enum-labels.test.ts` | Every enum value the pages show has a label in EN, DE and NL |
| `tests/unit/verdict-text.test.ts` | Status text agrees with the verdict it describes |
| `tests/unit/live-security-events.test.ts` | A live security event reads as a sentence, never as its raw body |
| `tests/unit/redirect-notices.test.ts` | Every notice code a redirect carries lands on a page that reads it |
| `tests/unit/query-param.test.ts` | `queryParam` reading one value from a query string |
| `tests/unit/console-clipboard.test.ts` | The console's copy-to-clipboard helper |
| `tests/unit/agronomy-lab.test.ts` | The agronomy lab: request bodies the real calculators accept, cards in three languages, sunset from the date, and the API explorer |
| `tests/unit/service-worker.test.ts` | The offline service worker, run in a stand-in worker scope: what it keeps, what it never keeps, and what it serves offline |

### Accounts, sign-in and sign-up

| File | Covers |
|---|---|
| `tests/unit/email-verification.test.ts` | The mailed single-use email confirmation link, resend spacing, and session and same-origin checks |
| `tests/unit/first-password.test.ts` | An account with a password somebody else chose reaches nothing but the page that replaces it |
| `tests/unit/password-reset.test.ts` | Resetting a forgotten password through the site |
| `tests/unit/password-reset-pages.test.ts` | The forgot-password and reset pages |
| `tests/unit/two-factor.test.ts` | Two-factor sign-in: re-authentication, a stable QR code, the sign-in challenge, recovery codes (sign-in, replacing them, turning 2FA off, deleting the account), the answer during a lockout, and a retry without a new code when the step after an accepted one failed |
| `tests/unit/sessions.test.ts` | How long browser and API sessions last, the single-use refresh exchange, and what ends them: sign-out, a password change, signing out other sessions |
| `tests/unit/step-up.test.ts` | The confirmation asked before ending holiday mode, releasing a legal hold and exporting evidence, per session and for five minutes; arming and the halt never ask. The break-glass grant that lets a co-manager release a hold |
| `tests/unit/incident-api.test.ts` | The incident read API keeps its shape, stays on the caller's holdings and never lists a silent coercion alarm |
| `tests/unit/disarm-pins.test.ts` | Setting the disarm and duress PINs, and that a duress disarm looks like any other in the answer, the audit trail, every incident action and the account export |
| `tests/unit/sign-up.test.ts` | Sign-up and the forgot-password form answer a known and an unknown address alike, queue the same work, and only the owner's inbox tells them apart |
| `tests/unit/rate-limit-store.test.ts` | Request limits outlive a restart, are counted by both servers together, leave no expired rows and are counted in memory while their file cannot be used |
| `tests/unit/auth-throttle.test.ts` | Lockouts count per address and network with a ceiling over all networks, spare the network the owner signs in from, and outlive a restart |
| `tests/unit/social-callback.test.ts` | The Google callback checks state, PKCE, audience and verification, and never takes over an unverified account |
| `tests/unit/account-endpoints.test.ts` | Farm profile, API keys, the erasure preview, other sessions and the disarm keypad over HTTP |
| `tests/unit/former-members.test.ts` | What a person set up stops with their access; ended grants and keys go after a year |
| `tests/unit/account-erasure.test.ts` | Deleting an account and what is kept, unlinked, for the law |
| `tests/unit/secret-reveal.test.ts` | One-time reveal of a secret minted without JavaScript |
| `tests/unit/scoped-keys.test.ts` | Scoped API key ids |
| `tests/unit/pem-env.test.ts` | PEM keys read from the environment |
| `tests/unit/csrf-prime.test.ts` | The catalog stays cacheable while `GET /api/csrf` hands out the cookie unsafe requests need |
| `tests/unit/actions-and-middleware.test.ts` | Locale-preserving redirects, CSRF fail-closed rules, welcome event action, and strict catalog slugs |
| `tests/unit/security-and-wire.test.ts` | RBAC gates, same-origin CSRF guards, OAuth state/PKCE cookies, verified visit gating, and drone wire validation |
| `tests/unit/admin-impersonation.test.ts` | Audited read-only support view: platform `super-admin` RBAC, 5-minute step-up confirmation, read-only guard, disclosure banner, and hash-chained `auth_privileged_audits` |
| `tests/unit/staff-provision.test.ts` | Temporary super-admin password generator complexity, entropy, and unambiguous character rules |

### Leads, newsletter and mail

| File | Covers |
|---|---|
| `tests/unit/form-spam.test.ts` | Spam screening for visit and newsletter forms |
| `tests/unit/enquiry.test.ts` | Visit booking and contact form validation |
| `tests/unit/visit-booking-notice.test.ts` | The team notice mailed for each visit booking, reply-to the farmer |
| `tests/unit/demo-request-emails.test.ts` | Migration 187 normalising legacy mixed-case visit booking addresses |
| `tests/unit/newsletter-double-opt-in.test.ts` | A waitlist signup is confirmed by its owner before anything else is sent, and can always be undone |
| `tests/unit/newsletter-unsubscribe.test.ts` | A signed unsubscribe link asks first, then takes the address off the list |
| `tests/unit/subscribe-notice.test.ts` | The signup form answers its own refusals, and only its own |
| `tests/unit/subscribe-return.test.ts` | A refused waitlist signup is answered on the page it came from |
| `tests/unit/subscription-email-locale.test.ts` | Waitlist emails are written in the language the visitor signed up in |
| `tests/unit/mail-suppression.test.ts` | The mailer refusing unsubscribed and bounced addresses from `email_suppressions` |
| `tests/unit/mail-jobs.test.ts` | The welcome and weekly digest jobs send real emails, once, to the right people, and a digest whose worker died is sent after its claim lapses |
| `tests/unit/hq-and-marketing.test.ts` | HQ services configuration |
| `tests/unit/tree-adoption.test.ts` | Orchard tree adoption subscriptions, harvest shipments, and Stripe webhook verification |
| `tests/unit/tree-stripe.test.ts` | Stripe Checkout redirects, customer creation, pricing failures and duplicate reservations |

### Holdings, the console and tenancy

| File | Covers |
|---|---|
| `tests/unit/tenant-isolation.test.ts` | Multi-tenant holding isolation across SSE buffers, webhooks, API keys, team grants, and private endpoints |
| `tests/unit/cross-tenant-writes.test.ts` | No dashboard or herding write reaches another farmer's holding |
| `tests/unit/farmer-access.test.ts` | End-to-end native cookie auth, multi-holding row ownership, and generic write refusal |
| `tests/unit/field-scope.test.ts` | Each viewer gets the fields their role covers, and an empty allowlist means no field, never the whole holding |
| `tests/unit/holding-transactions.test.ts` | A new holding and a parcel import are written whole or not at all |
| `tests/unit/holding-reports.test.ts` | Calendar cadence and bulk report reads per field |
| `tests/unit/dashboard-aggregates.test.ts` | The dashboard counts findings and last flights in SQL, per holding |
| `tests/unit/dashboard-paging.test.ts` | Dashboard lists page through every row, counts cover every row, and exports are complete |
| `tests/unit/dashboard-pages-render.test.ts` | Every console page renders signed in, in every language, with each string filled |
| `tests/unit/console-roles.test.ts` | Each team role sees what it may read, is offered what it may change, and is never told all is clear unread |
| `tests/unit/detections-close-all.test.ts` | Closing every open detection reaches all of them, on the named holding only, and leaves a later find open |
| `tests/unit/pricing-estimate.test.ts` | The payback estimate prints every assumption, takes running costs off first, assumes no benefit nobody entered, and says when waiting is better |
| `tests/unit/playground-fields.test.ts` | Every herding scenario opens with a mission form whose own values the browser accepts |
| `tests/unit/capability-page.test.ts` | A capability page says its headline and summary once, with figures in the page's language |
| `tests/unit/account-details.test.ts` | Name, address, password and mail choices change only with what each takes; the new address is confirmed first, the old one is told, other sessions end, and the digest link stops only the digest |
| `tests/unit/api-key-form.test.ts` | An API key gets exactly the ticked rights and lifetime, and the page warns before it stops working |
| `tests/unit/kept-forms.test.ts` | A refused form keeps what was typed in every language, and signing in (password or Google) leads to the page that was asked for, never another site |
| `tests/unit/console-figures.test.ts` | The console shows no invented figure as the holding's own, keeps records visible without an area, and dates every grazing lock |
| `tests/unit/flight-days.test.ts` | A flight's preferred day or window is checked, shown everywhere the flight is, and never moves the schedule |
| `tests/unit/detached-holdings.test.ts` | A detached holding loses each record the day its legal period ends |
| `tests/unit/statutory-retention.test.ts` | Statutory retention periods per record type |
| `tests/unit/kv-prefix.test.ts` | Key prefixes read one holding's keys and no other's |
| `tests/unit/stream-hub.test.ts` | The holding live stream |
| `tests/unit/edge-trigger-signature.test.ts` | A signed edge trigger lands only on the holding whose key signed it, and a revoked device's is refused |
| `tests/unit/insurance-actuarial-input.test.ts` | `holdingActuarialInput` reads sensors, cameras and docks the way the insurer score defines them |
| `tests/unit/regional-watch.test.ts` | Regional advisories land only near the holding they concern, a few per cell |
| `tests/unit/field-forecast.test.ts` | Spray windows and frost nights from an hourly forecast, and no plan from an unreadable one |
| `tests/unit/console-charts.test.ts` | The console's charts: good hours by local day through both clock changes, the crop rotation in three languages, findings stacked by severity, and field labels that move off a finding |
| `tests/unit/field-seasons.test.ts` | Crop seasons: what counts as entered, and no margin while a cost is missing |
| `tests/unit/console-menu.test.ts` | The console menu names every page once, leaves out the ones a role cannot open, and shows the everyday ones first |
| `tests/unit/today-list.test.ts` | What the start page asks a farmer to do: the most pressing first, a sentence in every language and a link that lands on the right part of the page; and the answer to whether to spray |
| `tests/unit/top-bar.test.ts` | The bar at the top of every page: initials from a name, and a menu that opens without moving the page |
| `tests/unit/console-odds.test.ts` | A device can be revoked, a season changed, and every scrolling table reached from the keyboard |
| `tests/unit/detections-list.test.ts` | Findings can be filtered and dealt with in place, and a failed read is never shown as "nothing found" |
| `tests/unit/position-button.test.ts` | "Use my position" fills the coordinates only when pressed, and says why when it cannot |
| `tests/unit/waiting-period-forms.test.ts` | Spray lockouts and vet treatments from the console forms: the entered time counts, over-long periods are refused, a mistaken entry is voided with a reason and kept, one the spray journal cites is not; team grants keep to their ticked fields |
| `tests/unit/notifications-and-push.test.ts` | Multi-channel notification center: in-app inbox, email, browser Web Push (VAPID), holding SSE fan-out, and per-category preferences |
| `tests/unit/live-activities.test.ts` | Live Activities (Craft iOS ActivityKit APNs + Web Live Activity Dock), temporary snooze, delivery receipt ledger, and finding auto-read |
| `tests/unit/demo-fill-and-admins.test.ts` | Seeding rich demonstration holdings, audit-chain and compliance verification, and full dashboard rendering for every configured admin |

### Farm security

| File | Covers |
|---|---|
| `tests/unit/farm-security.test.ts` | Farm and property security modes |
| `tests/unit/alert-delivery.test.ts` | An alert that needs a person: owner, deputy and control room once each, outages, quiet hours, the silent coercion alarm, and a real sender for every webhook event |
| `tests/unit/safety-endpoints.test.ts` | The launch gate, treatment map approval and verification, the signed inspection bundle and the file digests, asked over HTTP by their owner, a stranger and nobody |
| `tests/unit/security-records.test.ts` | Permit saves, alert routing, webhook test and resume, response logs under a legal hold, and what a purge leaves behind |
| `tests/unit/webhook-delivery.test.ts` | Webhook retries, leases, pause and resume, sealed secrets and the delivery ledger |
| `tests/unit/security-fanout.test.ts` | Incident fan-out: every event streamed, only serious ones delivered to the webhook |
| `tests/unit/security-chain.test.ts` | `security:verify-chain` passes intact incident chains and fails on every kind of tampering |
| `tests/unit/security-transactions.test.ts` | Incident chains, legal hold, retention purge, emergency halt and move expiry each write as one unit |
| `tests/unit/security-migration.test.ts` | The security tables migration keeps every original value and can be retried after an interruption |
| `tests/unit/security-postures.test.ts` | The nightly security jobs read every live holding in one pass and match the console |
| `tests/unit/security-versions-api.test.ts` | Zone and permit lists mark the version in force |
| `tests/unit/sensor-heartbeats.test.ts` | Starter sensors wait for their first heartbeat, and the watchdog flags only sensors that went quiet |
| `tests/unit/security-ops.test.ts` | `security:ops` never seeds a production holding |
| `tests/unit/farm-profile-fields.test.ts` | How each part of a farm page is read from a form: hours, links, phone numbers, products and names |
| `tests/unit/farm-hours.test.ts` | When a farm is open and opens next, across breaks, holidays and summer time, and its events as a calendar file |
| `tests/unit/farm-catalog.test.ts` | Prices, seasons, map positions and areas, pins, drawn covers and search data of farm pages, photos in small sizes, and that the built map is current |
| `tests/unit/farm-pages.test.ts` | Farm pages end to end: drafts, photos, posts, follows, products, reviews and votes, questions, events, visit counts, the map, reports, all three ways to claim, staff decisions, export and erasure |
| `tests/unit/farm-pages-render.test.ts` | Every farm page as each kind of visitor sees it, with typed text printed as text and every form outcome in words |
| `tests/unit/staff-desk.test.ts` | The administrators' own pages: where they land, visit requests, the list of farm pages, people and password links, and the nightly clean-up that keeps a link that still works |
| `tests/unit/farm-discovery.test.ts` | Finding farms: the ones nearby without giving away an exact place, and what is in season this month |
| `tests/unit/staff-access.test.ts` | Inviting an administrator end to end: who may, the email in three languages, a confirmed address and two factors before accepting, running out, withdrawing, removing access, export and erasure |
| `tests/unit/team-roles.test.ts` | Each team role reaches what it was granted and nothing else, field grants stay on their fields, and a badly named holding is refused |
| `tests/unit/security-audit-trail.test.ts` | Mode, permit, pass, incident, evidence, halt, team and API key changes each leave one audit entry with who did it and their masked address |
| `tests/unit/emergency-halt-access.test.ts` | Only holdings granting `emergency:halt` can be halted, and a requested holding narrows the halt |
| `tests/unit/rescue-links.test.ts` | Fawn rescue links: shared by the holding, read and confirmed by token, ended by the holding or by a team member with a grant for that field |
| `tests/unit/cyber-physical-security.test.ts` | GNSS, RTK and NTRIP integrity, C2 and dock pre-flight checks, signed prescriptions, and the Island Mode snapshot |
| `tests/unit/launch-preflight.test.ts` | A launch check blocks on every section and every single reading left out, the rover position and correction source included |

### Herding

| File | Covers |
|---|---|
| `tests/unit/herding.test.ts` | Herding move state machine, welfare envelope, distress scoring, corridor planner |
| `tests/unit/herding-sim.test.ts` | Deterministic herding simulation across all 27 scenarios, Stockmanship scoring, and frame decimation |
| `tests/unit/herding-sim-cli.test.ts` | `herding:sim` exits non-zero when a run breaches the TierSchG checks |
| `tests/unit/herding-detmath.test.ts` | Deterministic maths for the herding simulation, the same on every platform |
| `tests/unit/herding-robustness.test.ts` | The playground's robustness proof is read from the deploy, and simulating a missing one leaves the event loop free |
| `tests/unit/herding-precomputed-runs.test.ts` | Precomputed herding runs written at deploy and read by the server |
| `tests/unit/herding-upgrades.test.ts` | Herding playground localisation, physics and routing, exports, baseline comparison and farm-move scoring |
| `tests/unit/herd-move-due.test.ts` | When a herd move is due |
| `tests/unit/emergency-moves.test.ts` | A mob is planned, authorised and driven out of a threatened block for an emergency only, and never into a threatened one |
| `tests/unit/field-boundary.test.ts` | A field takes a new boundary with its gates and no-fly areas kept in place on the ground, each refusal says why, and a herd's head count is corrected or refused |
| `tests/unit/drive-forms.test.ts` | From the website: an authorised drive starts once, finishes only with every reading, and a herd whose drive ended early is counted back in; fields out of use are not offered |
| `tests/unit/herd-recount.test.ts` | A herd's head count cannot be edited during a drive, and a count corrected earlier never blocks the recount after a broken-off one |
| `tests/unit/drive-weather-lock.test.ts` | A drive's forecast is read with the database free for other writers, and refused when the mob has changed block since |
| `tests/unit/plan-herd-moves.test.ts` | The `PlanHerdMoves` job plans one move per due herd, stamps only the capabilities it acted on, adds nothing on a rerun, lapses an unanswered proposal, and lets a way out of a threatened block replace one |

### Drones, imagery, planning and operations

| File | Covers |
|---|---|
| `tests/unit/capability-flights.test.ts` | The daily schedule books due, in-season flights on the day it is given |
| `tests/unit/mission-flown-at.test.ts` | `flown_at` accepting only a UTC instant |
| `tests/unit/fieldmap.test.ts` | SVG field map renderer, imagery bounds validation, histogram, and switcher |
| `tests/unit/imagery-attach.test.ts` | `imagery:attach` puts a stitched image on the newest completed flight and refuses bad input |
| `tests/unit/prescription-geometry.test.ts` | Only complete, distinct, in-field polygons and supported units can be signed |
| `tests/unit/preview-slots.test.ts` | Planning preview turns: one per account, a bounded waiting line, and released turns |
| `tests/unit/planning-fields.test.ts` | `bun-query-builder` planning field scoping and canonical revision hashing |
| `tests/unit/drive-operations.test.ts` | Dispatch guards, count reconciliation, mission transitions and concurrent route reservation |
| `tests/unit/atomic-operations.test.ts` | Process claims, rollback on worker death, replay after restart and meter draws |
| `tests/unit/application-history.test.ts` | Approved revisions, application evidence and the complete journal |
| `tests/unit/operational-controls.test.ts` | Permits and readings reconcile across retries and seasons |
| `tests/unit/operational-evidence.test.ts` | Absent, corrupt and inaccessible treatment evidence are told apart |
| `tests/unit/lot-release.test.ts` | Lot release validation before the ledger changes, and linked transfers rolling back together |
| `tests/unit/spatial-grid.test.ts` | The spatial grid behind neighbour queries |

### Agronomy, fleet and compliance engines

| File | Covers |
|---|---|
| `tests/unit/platform.test.ts` | ISO 11783-10 TASKDATA and GeoJSON prescriptions, the sustainability ledger, weather windows, fawn rescue links and insurer risk certificates |
| `tests/unit/fleet-agronomy-fmis.test.ts` | Fleet maintenance, conflict detection and contractor billing |
| `tests/unit/property-aerials.test.ts` | Aerial photos are fetched for the ground a holding's fields lie on, marked up at the right place, and shown only to people with access to a field on them; the demonstration holdings lie on real farmland |
| `tests/unit/flight-replay.test.ts` | A drone's track and pictures are kept once, shown only to people with access to the field, and labelled as recorded, planned or sample; the demonstration holdings fill once |
| `tests/unit/hand-findings.test.ts` | A finding added by hand is stored with its cleaned photo or refused with a reason, and only people with access to the field see the photo |
| `tests/unit/photo-picker.test.ts` | Real Chrome scales a large picture down to one the server takes, and says so when it cannot open a file |
| `tests/unit/herd-counts.test.ts` | A count that comes up short keeps the expected number, emails the owner once and tells webhooks, and every count, size change and drive is in the herd's history |
| `tests/unit/owner-notices.test.ts` | The owner is emailed once per stage about permits, batteries, water and the audit trail, and once per night about frost on the fields it covers |
| `tests/unit/holding-calendar.test.ts` | Holding calendar: herd moves in the reader's language, and private links that follow their maker's access |
| `tests/unit/shapefile.test.ts` | Prescription shapefile: the zipped files, closed clockwise zones and a rate per zone |
| `tests/unit/platform-compliance.test.ts` | Spray microclimate, BienSchV pollinator gate, spray journal and weather |
| `tests/unit/persistence-and-agronomy.test.ts` | Crash-safe SQLite persistence and restart survival |
| `tests/unit/finance-disease-telemetry.test.ts` | Gross margin and CAP subsidies, disease risk and the FAO-56 water balance |
| `tests/unit/storage-hazard.test.ts` | A dead, missing or impossible gas reading locks people out of a pit or silo |
| `tests/unit/fleet-assessments.test.ts` | Every fleet, herding and security calculator refuses an empty request, and what its engine does without a figure |
| `tests/unit/security-record-input.test.ts` | Consent, AI decision, lone-worker and signing records are written only from what was sent |
| `tests/unit/safety-soil-traceability.test.ts` | Replay safety, PHI and REI, livestock THI and storage hazards |
| `tests/unit/vet-biosecurity-energy.test.ts` | Veterinary withdrawal periods, epidemic biosecurity and rotational grazing |
| `tests/unit/slurry-dairy-routing.test.ts` | API key quotas, DüV slurry rules, dairy tank, rotation, drying and silage |
| `tests/unit/cea-organic-safety.test.ts` | Greenhouse, apiary, organic rules, farm-shop recall, drainage, TMR and obstacles |
| `tests/unit/forestry-viticulture-sdk.test.ts` | Erosion, transport, noise, forestry, viticulture, aquaculture, fertigation and strip trials |
| `tests/unit/resilience-governance-agronomy.test.ts` | Soil compaction, compost/biochar, cold storage, seed passport, flood hydrology, salinity, poultry welfare, Agri-PV microgrid, lone-worker safety, break-glass, DLP, EU AI Act, consents, SIEM, and SLOs |
| `tests/unit/merkle-swine-coldchain-hedging.test.ts` | Merkle proofs, network threat guard, swine, cold chain, hydraulics and hedging |
| `tests/unit/shamir-abac-robotics-specialty.test.ts` | Shamir escrow, key transparency, ABAC, bulkheads, robotics and specialty crops |
| `tests/unit/dpop-remoteid-biogas-crcf.test.ts` | DPoP, revocation, FIM, EASA Remote ID, LoRaWAN, RTK, biogas and CRCF |
| `tests/unit/sbom-slsa-fgas-succession.test.ts` | CRA SBOM, SLSA provenance, k-anonymity, leases, F-gas, colostrum and succession |
| `tests/unit/macaroon-sth-fence-streif-crew.test.ts` | Macaroons, signed tree heads, chaos drills, agronomy and safety |
| `tests/unit/eu-regulatory-compliance.test.ts` | Strict EU aviation (2019/947, 2019/945, 2021/664, 376/2014, LuftVO §21h, LuftVG §37), plant protection (PflSchG, PflSchAnwV, PflSchGerätV, Reg. 1107/2009, SUD, Reg. 2023/564), TierSchG & Kitzrettung, and GDPR Art. 15-36 / BDSG §4 governance |
| `tests/unit/jws-fpe-inversion-dcad-awsv.test.ts` | Detached JWS, FPE attestation, policy sunsets, transition cows and AwSV |
| `tests/unit/kms-receipts-copper-silo-stvzo.test.ts` | Envelope encryption and signed receipts, clock and certificate guards, copper limits, silo CO2, liver fluke and StVZO |

### Audit regressions

| File | Covers |
|---|---|
| `tests/unit/audit-regressions.test.ts` | Cross-tenant IDOR, duress/SSRF/crypto, VDE 0105, sticky PHI, and OpenAPI/SDK regressions |
| `tests/unit/audit-round2-regressions.test.ts` | Round 2: crypto, auth, SSRF and team security |
| `tests/unit/audit-round3-regressions.test.ts` | Round 3: security, crypto, domain, backend and frontend |
| `tests/unit/audit-round4-regressions.test.ts` | Round 4: security, auth, crypto and RBAC |
| `tests/unit/audit-round5-regressions.test.ts` | Round 5: holding selector validation, rate-limit durability, audit-chain hardening, and edge/compliance boundary regressions |

### Data layer, framework and operations

| File | Covers |
|---|---|
| `tests/unit/declared-indexes.test.ts` | Every index on an app table is declared by its model, so a generated table rebuild keeps it |
| `tests/unit/factories.test.ts` | Model factories used by `buddy seed` |
| `tests/unit/framework-functions.test.ts` | Event listeners, client functions, and Stacks runtime contracts |
| `tests/unit/query-fallback.test.ts` | A failed read answers with its fallback and logs the failure under its scope |
| `tests/unit/db-backup.test.ts` | `db:backup`, `db:restore-test` and `db:verify-snapshot` |
| `tests/unit/backup-space.test.ts` | A backup is refused before it could fill the disk the live database is on |
| `tests/unit/scheduler.test.ts` | The production scheduler takes the nightly backup and restores that dump every day |
| `tests/unit/scheduled-jobs.test.ts` | A drive that stops reporting is raised and left as it is, a crashed or hanging run holds its job back for the next run or two at most, nothing is due in the hour the clocks change, and a digest the mail provider refused is sent once on the retry |
| `tests/unit/missed-jobs.test.ts` | A daily job missed during a restart is queued once when the server is back |
| `tests/unit/nightly-upkeep.test.ts` | The night's upkeep shrinks the write-ahead log and moves stored files out of text |
| `tests/unit/background-health.test.ts` | `/api/health/jobs` answers 503 once the scheduler, a job or the queue worker has stopped, while `/api/health/ready` only reports it |
| `tests/unit/ops-commands.test.ts` | The ops reports run through buddy, the readiness gate refuses production without its keys, and a broken key log or unreadable ledger is alerted without failing it or hiding another holding |
| `tests/unit/repo-checks.test.ts` | CI and the pre-push hook run one list of checks, the split suite leaves no part out, the deploy names missing settings, and the watch on production opens and closes its issue |
| `tests/unit/demo-account.test.ts` | `demo:account` attaches the busiest farm, detaches, and `--dry-run` changes nothing |
| `tests/unit/app-command-names.test.ts` | No app command registers or declares a name a built-in command already has |
| `tests/unit/sbom-lockfile.test.ts` | The CycloneDX SBOM built from `bun.lock` |
| `tests/unit/request-schemas.test.ts` | Each endpoint that reads its own body publishes, per operation, exactly the fields it refuses to do without |
| `tests/unit/openapi-contract.test.ts` | OpenAPI 3.1 parity against `routes/api.ts`, CORS headers, and `/rescue/**` hardening |
| `tests/unit/server-header-rules.test.ts` | Path header rules in `config/server.ts` match, keep private pages out of caches, and leave API caching to each action |
| `tests/unit/platform-slo.test.ts` | The error budget counts real API answers over 28 days, and says so when there are none |
| `tests/unit/farm-rule-sources.test.ts` | Milk, copper, carbon removal and water distance rules, each as the law it cites states it |
| `tests/unit/native-actions.test.ts` | The phone and desktop screens: second taps, sample data, picking a holding and an aircraft, sign-in codes, offline changes, live incidents, error wording and shared lone-worker shifts |
| `tests/unit/lone-worker-devices.test.ts` | A lone-worker shift started on one device is found and ended from another |
| `tests/unit/drone-setup.test.ts` | One code connects a drone, which then flies, reports and is watched without anyone touching it; the route covers a field and leaves holes out |
| `tests/unit/store-transactions.test.ts` | The operational store shares the database's file as in production: its writes join the caller's transaction, roll back with it and never wait for its lock |
| `tests/unit/operator-flights.test.ts` | An operator lists a holding's open flights and closes one with findings and a map, whole or not at all |
| `tests/unit/form-origin.test.ts` | A real browser can submit the forms on private pages: their `Referrer-Policy` passes the same-origin check |

### CI, deploy and the native apps

| File | Covers |
|---|---|
| `tests/unit/ci-migrations.test.ts` | A migration the previous release may not survive needs a stated reason, and no two share a number |
| `tests/unit/ci-workflows.test.ts` | The deploy waits for every check, a failed one is rolled back, a release sends nothing out before both apps have built and nothing to the registry Apple refused, and the workflows' README names them all |
| `tests/unit/home-app-bundle.test.ts` | The Mac app's `home` runtime comes from its pinned release, and an archive that does not match its checksum never reaches a build |
| `tests/unit/release-pipeline.test.ts` | A Mac release never carries the development launcher, and an App Store Connect error is never read as "no app" |
| `tests/unit/cloud-config.test.ts` | The deploy and cache purge configuration |
| `tests/unit/smoke-gate.test.ts` | The deploy smoke checks in `.github/scripts/smoke.ts` |
| `tests/unit/ci-deploy-target.test.ts` | Push-to-deploy target resolution |
| `tests/unit/ci-alarm-issue.test.ts` | The workflows that watch production, packages and the native app keep one open issue per problem and close it when it is over |
| `tests/unit/ci-rollback.test.ts` | A failed deploy puts each site back on the release that was live before it, never on an older failed one, and says when a site does not answer afterwards |
| `tests/unit/ci-lockfile-version.test.ts` | The `bun.lock` format guard |
| `tests/unit/ci-security-txt.test.ts` | The monthly `security.txt` renewal |
| `tests/unit/ci-fim-review.test.ts` | Flagging integrity-watched files a pull request changes |
| `tests/unit/native-desktop.test.ts` | Native client normalization, and the Mac app's agent: it answers only its own window and scans no project folder until asked. The pinned Craft can open that window |
| `tests/unit/slim-zig-js.test.ts` | The Mac host is built from the source saved next to its zig-js engine, never from another revision, and the release builds the same revision the app test does |
| `tests/unit/native-client-storage.test.ts` | Native sign-in tokens kept in the keychain, renewed and ended on removal, writes that name their holding, and queued herding aborts never lost silently |
| `tests/unit/native-writes.test.ts` | The native apps change their own findings, flights and capabilities over the real routes, and never another holding's |
| `tests/unit/native-today.test.ts` | What the start page of the phone and Mac apps asks for today: its order, and first steps only for people who may take them |
| `tests/unit/native-screens.test.ts` | Every native desktop and mobile screen bundles, the answer to a press stays in sight on a scrolled page, and an abort that did not get through says the flight was not stopped |
| `tests/unit/native-i18n.test.ts` | Native app text: every string the screens read exists in English, German and Dutch with the same placeholders, and no screen keeps hard-coded English |

### Outside `tests/unit/`

| File | Covers |
|---|---|
| `tests/dependency-commits.test.ts` | Dependency commit and lockfile hygiene |
| `tests/e2e/native-macos.e2e.test.ts` | Drives the built macOS app end to end. It runs only on macOS with `OPENFARM_E2E=1`, which `bun run test:e2e` sets, so `./buddy test` and CI skip it. The `Native app end to end` workflow runs it weekly and when the native app changes |
| `tests/fixtures/` | The programs the database tests run, each against its own migrated SQLite file through `tests/support/private-database.ts`, plus the live qualification harnesses (`farmer-access`, `farmer-planning-preview`, `farmer-survey-evidence`, `farmer-planning-browser`) |
| `tests/support/` | Shared helpers: `private-database.ts` (a fresh migrated database per fixture, copied from a cached schema) and `processes.ts` (every child process in its own group, killed whatever happens) |

## What is worth testing here

The tests that earn their place in this codebase are the ones that protect a
published number or a published contract.

**Cross-references.** `features[].useCases` and `useCases[].features` point at
each other by slug. A test that walks both directions catches a rename before
`catalog:sync` refuses it in production.

**Determinism.** The demonstration field is generated from a fixed seed with no
`Date` and no `Math.random`. A test that asserts 98 detections, 62 zones and
4.71 treated hectares is what stops an innocent-looking change to the generator
from quietly rewriting a figure that appears in the marketing copy.

**Renderer invariants.** The field map has a small number of properties that
matter more than its exact output: everything above the boundary is clipped to
it, a zero-area or inverted imagery footprint draws nothing, and
`renderFieldMapSwitch` with no imagery returns exactly `renderFieldMap`. Assert
those rather than the whole SVG string, which changes for cosmetic reasons.

**Tenancy.** Every dashboard read and write validates its holding selector
through `accessibleFarmFor()` or `holdingsForAction()` against ownership, RBAC
roles, and field-level scope. A test proving that a write naming a foreign or
out-of-scope holding fails with `403` (or `422` on malformed selectors) is
worth more than any number of view tests.

## Writing a test

```ts
import { describe, expect, it } from 'bun:test'
import { features } from '../../app/Support/content/features'

describe('features', () => {
  it('has a unique slug per capability', () => {
    const slugs = features.map(f => f.slug)
    expect(new Set(slugs).size).toBe(slugs.length)
  })

  it('orders each category', () => {
    const act = features.filter(f => f.category === 'act')
    expect(act.map(f => f.order)).toEqual([...act.map(f => f.order)].sort((a, b) => a - b))
  })
})
```

Run a single test file while iterating, or use the package scripts for
coverage, type checks, UI tests, or macOS end-to-end runs:

```bash
bun test tests/unit/catalog.test.ts
bun run test:types
bun run test:coverage
bun run test:ui
bun run test:e2e
```

## In CI

CI splits the unit suite into four sharded jobs (`--shard`) balanced by the
durations in `tests/timings.json`; a file that is not listed still runs. Two
additional CI jobs run live integration harnesses: `boot` executes
`bun .github/scripts/boot-smoke.ts` and
`bun tests/fixtures/migration-rehearsal.ts --all-features`, and
`planning-worker` qualifies the pinned Drone worker (`cloud/qualify-planning-worker.ts`)
and runs `tests/fixtures/farmer-planning-preview.ts`. To re-measure shard
timings after large changes:

```bash
bun test --isolate --timeout 30000 --timings tests/timings.json --update-timings ./tests
```

## Before you push

```bash
bun run check
```

`check` runs the ten checks in `scripts/check.ts`: types, lint, translations,
docs, migrations, contract tests, integrity, dependency rules, regulatory
sunsets, and the generated public files. The contract tests are the quick ones
that hold one part of the repo to another, such as a new route to the API guide
and its example request; `CONTRACT_TESTS` in that file lists them. CI and the pre-push hook run the same list. Name one to
run it alone, such as `bun run check lint`. The types check is `typecheck:app`
(the application) and `typecheck:tests` (the suite in `tests/` and the scripts
in `scripts/` and `.github/scripts/`, checked against the application).

```bash
./buddy test
```

```bash
./buddy docs:audit && ./buddy build docs
```

CI runs `lint` (including `bun run check`), `docs`, `boot`, the 4-shard `test`
suite, and `planning-worker`, and gates the production deploy on all of them.
