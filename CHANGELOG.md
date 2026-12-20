# Changelog

[Compare changes](https://github.com/theopenfarm/openfarm.ing/compare/v1.0.0-rc.1...v1.0.0-rc.2)

## ✨ Features

- **release**: add automated preflight-gated bun run release pipeline ([407d34f](https://github.com/theopenfarm/openfarm.ing/commit/407d34f)) _(by Chris)_
- **mobile**: add field flight scheduling, security incidents, fleet filters, and connection test ([ef2e6cc](https://github.com/theopenfarm/openfarm.ing/commit/ef2e6cc)) _(by Chris)_
- **desktop**: add Briefing console, Herding SplitView safety interlock, and rich Security/Fleet ([ebb67ac](https://github.com/theopenfarm/openfarm.ing/commit/ebb67ac)) _(by Chris)_
- **native**: harden client timeouts and add universal incident/briefing STX components ([02fa154](https://github.com/theopenfarm/openfarm.ing/commit/02fa154)) _(by Chris)_

## 🐛 Bug Fixes

- **native**: bind :for on wrapper view around OpenFarmIncidentCard ([8364fa5](https://github.com/theopenfarm/openfarm.ing/commit/8364fa5)) _(by Chris)_
- **ci**: select Xcode 26+ SDK for iOS App Store delivery ([2d86743](https://github.com/theopenfarm/openfarm.ing/commit/2d86743)) _(by Chris)_

## ✅ Tests

- **e2e**: cover Briefing, Herding 2-step abort, Security lone-worker, and Fleet filters ([20693f5](https://github.com/theopenfarm/openfarm.ing/commit/20693f5)) _(by Chris)_

## 🔧 Chores

- **env**: store encrypted App Store Connect APPLE_APP_ID ([4a1cd2b](https://github.com/theopenfarm/openfarm.ing/commit/4a1cd2b)) _(by Chris)_

## Contributors

- _Chris_

[Compare changes](https://github.com/theopenfarm/openfarm.ing/compare/v0.0.1...v1.0.0-rc.1)

## ✨ Features

- **native**: align desktop and mobile screens with BugHQ layout and STX components ([03aa6c0](https://github.com/theopenfarm/openfarm.ing/commit/03aa6c0)) _(by Chris)_
- **stx**: add universal OpenFarm status, metric, empty-state, and detection-meta components ([25bed28](https://github.com/theopenfarm/openfarm.ing/commit/25bed28)) _(by Chris)_
- **ux**: add API explorer keyboard shortcuts and security map PNG export feedback ([b8c7061](https://github.com/theopenfarm/openfarm.ing/commit/b8c7061)) _(by Chris)_
- **mobile**: add glove-friendly rescue layout, mobile inputmodes, and responsive error and 2FA views ([7dd2a7f](https://github.com/theopenfarm/openfarm.ing/commit/7dd2a7f)) _(by Chris)_
- **ui**: add localized back-to-top button and horizontal table scroll cues ([686b0af](https://github.com/theopenfarm/openfarm.ing/commit/686b0af)) _(by Chris)_
- **pwa**: add branded offline field page and bounded cache eviction to service worker ([0768558](https://github.com/theopenfarm/openfarm.ing/commit/0768558)) _(by Chris)_
- **i18n**: localize account and two-factor setup flows ([9457757](https://github.com/theopenfarm/openfarm.ing/commit/9457757)) _(by Chris)_
- **agronomy**: bind application evidence to approved prescriptions ([b2650d5](https://github.com/theopenfarm/openfarm.ing/commit/b2650d5)) _(by Chris)_
- **db**: distinguish planned flight area and operator cancellation ([e8a7c58](https://github.com/theopenfarm/openfarm.ing/commit/e8a7c58)) _(by Chris)_
- **db**: store surveyed geometry and confirmed applications ([ad07ab7](https://github.com/theopenfarm/openfarm.ing/commit/ad07ab7)) _(by Chris)_
- **ui**: comprehensive mobile optimization across all marketing, auth, and lab pages ([b9e3461](https://github.com/theopenfarm/openfarm.ing/commit/b9e3461)) _(by Chris)_
- **ui**: streamline mobile top nav, utility drawer, and responsive marketing spacing ([fa1b74c](https://github.com/theopenfarm/openfarm.ing/commit/fa1b74c)) _(by Chris)_
- **auth**: ship 2FA TOTP setup view and enable/disable API endpoints ([3e5c57d](https://github.com/theopenfarm/openfarm.ing/commit/3e5c57d)) _(by Chris)_
- **platform**: ship Round 4 Waves 1-5 herding robustness, DE/NL Agronomy & Security humanization, searchable API explorer, dashboard exports/previews, llms.txt, JSON-LD, and edge caching ([fdabc18](https://github.com/theopenfarm/openfarm.ing/commit/fdabc18)) _(by Chris)_
- **api**: wire Wave 20 Actions, routes, OpenAPI 3.1 spec, and TypeScript SDK parity ([c16b754](https://github.com/theopenfarm/openfarm.ing/commit/c16b754)) _(by Chris)_
- **ui**: upgrade Detections and Capabilities consoles with live PHI/REI, BienenschutzV, and statutory clamp summaries ([a8fd0ba](https://github.com/theopenfarm/openfarm.ing/commit/a8fd0ba)) _(by Chris)_
- **agronomy,herding,fleet**: add copper 7-yr cap, silo CO2 aeration, Phytobac wash-pad, silage fermentation, liver-fluke, and StVZO engines ([56eda87](https://github.com/theopenfarm/openfarm.ing/commit/56eda87)) _(by Chris)_
- **security,ops**: add AES-256-GCM Envelope KMS, Ed25519 signed receipts, clock/X.509 cert guard, and docs:audit CLI ([2bd4ea9](https://github.com/theopenfarm/openfarm.ing/commit/2bd4ea9)) _(by Chris)_
- **api**: wire Wave 19 Actions, routes, OpenAPI 3.1 spec, and TypeScript SDK parity ([8669ae3](https://github.com/theopenfarm/openfarm.ing/commit/8669ae3)) _(by Chris)_
- **ui**: upgrade Herding, Flights, and Team consoles with live biosecurity, pre-flight, and zero-trust posture ([b979fb2](https://github.com/theopenfarm/openfarm.ing/commit/b979fb2)) _(by Chris)_
- **agronomy,herding,fleet**: add thermal inversion, tile drainage, asparagus, oilseed rape, BienenschutzV B1-B4, DueV storage, DCAD, and AwSV engines ([8e8b303](https://github.com/theopenfarm/openfarm.ing/commit/8e8b303)) _(by Chris)_
- **security,ops**: add detached JWS chunked manifests, FPE pseudonymization, device attestation, and ops:sunset-audit CLI ([3f89249](https://github.com/theopenfarm/openfarm.ing/commit/3f89249)) _(by Chris)_
- **api**: wire Wave 18 Actions, routes, OpenAPI 3.1 spec, and TypeScript SDK parity ([9ad7057](https://github.com/theopenfarm/openfarm.ing/commit/9ad7057)) _(by Chris)_
- **ui**: upgrade Overview Dashboard and Account Console with live cyber-physical posture and native 2FA controls ([a5c914f](https://github.com/theopenfarm/openfarm.ing/commit/a5c914f)) _(by Chris)_
- **agronomy,fleet**: add TDR soil probe, Streif orchard index, seed potato PVY, grain quality, and JKI nozzle calibration ([4f3aaea](https://github.com/theopenfarm/openfarm.ing/commit/4f3aaea)) _(by Chris)_
- **security,ops**: add Macaroons, Signed Tree Heads, chaos drills, fence, barn fire, seasonal crew, and ops:deps-audit CLI ([03f50e2](https://github.com/theopenfarm/openfarm.ing/commit/03f50e2)) _(by Chris)_
- **api**: wire Wave 17 endpoints, OpenAPI 3.1 parity, and auto-generated TypeScript SDK support ([e48f802](https://github.com/theopenfarm/openfarm.ing/commit/e48f802)) _(by Chris)_
- **ui**: upgrade Integrations, Fields, and Portfolio dashboards with CRA SBOM/SDK, CTF/BNatSchG §39, and k-anonymized benchmarks ([07d2e15](https://github.com/theopenfarm/openfarm.ing/commit/07d2e15)) _(by Chris)_
- **agronomy,fleet**: add gypsum/lime, polytunnel, manure separator, BNatSchG biodiversity, succession DSCR, calf colostrum, battery-swap, and EU F-Gas engines ([74e0fcb](https://github.com/theopenfarm/openfarm.ing/commit/74e0fcb)) _(by Chris)_
- **security,ops**: add EU CRA CycloneDX 1.5 SBOM, SLSA v1.0 provenance, k-anonymity benchmarks, secret leases, SSRF redirect guard, and ops:sbom CLI ([59ffb02](https://github.com/theopenfarm/openfarm.ing/commit/59ffb02)) _(by Chris)_
- **platform**: ship Waves 1-5 wildlife yield, terrain profile, CSV/robustness API, full DE/NL playgrounds & diagrams, dashboard previews, and public CDN caching ([2ff5ec2](https://github.com/theopenfarm/openfarm.ing/commit/2ff5ec2)) _(by Chris)_
- **api**: wire Wave 16 endpoints, OpenAPI 3.1 parity, and auto-generated TypeScript SDK support ([d78bfcf](https://github.com/theopenfarm/openfarm.ing/commit/d78bfcf)) _(by Chris)_
- **ui**: surface Agri-PV, TA Laerm, RTK-GNSS, axle ballast, Scope 3, biochar, rainwater, and EU CRCF MRV in Fleet and Sustainability consoles ([e856987](https://github.com/theopenfarm/openfarm.ing/commit/e856987)) _(by Chris)_
- **agronomy,herding**: add CTF tramlines, biogas FOS/TAC, wood-chip biomass, Regiomat vending, ERDE plastics, EU CRCF MRV, and small-ruminant welfare ([86eab9c](https://github.com/theopenfarm/openfarm.ing/commit/86eab9c)) _(by Chris)_
- **security,fleet**: add RFC 9449 DPoP, Island Bloom revocation, FIM CLI, EASA Remote ID, LoRaWAN duty cycle, and RTK-GNSS guard ([cda3126](https://github.com/theopenfarm/openfarm.ing/commit/cda3126)) _(by Chris)_
- **api**: wire Wave 15 endpoints, OpenAPI 3.1 parity, and auto-generated TypeScript SDK support ([3880a03](https://github.com/theopenfarm/openfarm.ing/commit/3880a03)) _(by Chris)_
- **ui**: surface actuarial resilience, Merkle root, AI Act, SIEM/SDK exports in Security Console and Wave 13-14 cards in Agronomy Playground ([0c6db80](https://github.com/theopenfarm/openfarm.ing/commit/0c6db80)) _(by Chris)_
- **herding,fleet**: add BMEL equine welfare, AMS milking robot mastitis/queue, and tractor axle ballast engines ([253b614](https://github.com/theopenfarm/openfarm.ing/commit/253b614)) _(by Chris)_
- **agronomy**: add hops trellis, sugar-beet clamp, rainwater harvesting, SoLaWi CSA, and Bodenpunkte land valuation engines ([0190f50](https://github.com/theopenfarm/openfarm.ing/commit/0190f50)) _(by Chris)_
- **security,ops**: add GF(256) Shamir escrow, Key Transparency log, ABAC policy, bulkhead telemetry, and ops:readiness CLI ([e2626df](https://github.com/theopenfarm/openfarm.ing/commit/e2626df)) _(by Chris)_
- **i18n**: localize page metadata, homepage herding preview, and security playground chrome ([005dd91](https://github.com/theopenfarm/openfarm.ing/commit/005dd91)) _(by Chris)_
- **dashboard**: add farmer UIs for parcel edits, tickets, lots, PHI/REI, edge tokens, and kill-switches ([ec6e58d](https://github.com/theopenfarm/openfarm.ing/commit/ec6e58d)) _(by Chris)_
- **api,ops**: wire Wave 14 endpoints, OpenAPI 3.1 parity, TypeScript SDK support, and ops:resilience CLI ([bcfa30a](https://github.com/theopenfarm/openfarm.ing/commit/bcfa30a)) _(by Chris)_
- **herding,fleet**: add EU 2008/120 swine welfare, winter forage reserve, and Hazen-Williams pump hydraulics engines ([917fea2](https://github.com/theopenfarm/openfarm.ing/commit/917fea2)) _(by Chris)_
- **agronomy**: add Scope 3 decarbonization, cold-chain MKT, EU 2023/915 mycotoxins, IPM weed threshold, GAEC 6 cover crops, and MATIF hedging ([57d904c](https://github.com/theopenfarm/openfarm.ing/commit/57d904c)) _(by Chris)_
- **security**: add Merkle audit proofs, CIDR/XFF threat guard, offline Ed25519 entitlements, commit-reveal, insurance score, and RFC 9116 security.txt ([29ed316](https://github.com/theopenfarm/openfarm.ing/commit/29ed316)) _(by Chris)_
- **api,ops**: wire Wave 13 endpoints, OpenAPI 3.1 parity, retention sweep job, OpenMetrics SLO telemetry, and ops:slo-siem CLI ([eae3281](https://github.com/theopenfarm/openfarm.ing/commit/eae3281)) _(by Chris)_
- **herding,fleet**: add EU 2007/43 poultry welfare, DIN SPEC 91434 Agri-PV microgrid, and Maschinenring settlement engines ([009f32c](https://github.com/theopenfarm/openfarm.ing/commit/009f32c)) _(by Chris)_
- **agronomy**: add soil compaction, compost/biochar, cold storage, seed passport, flood hydrology, and salinity engines ([1021a04](https://github.com/theopenfarm/openfarm.ing/commit/1021a04)) _(by Chris)_
- **security**: harden webhook SSRF/RFC 9421 signing and add break-glass, DLP, AI Act, consent, SIEM, and SLO engines ([39fafde](https://github.com/theopenfarm/openfarm.ing/commit/39fafde)) _(by Chris)_

## 🐛 Bug Fixes

- **native**: remove TypeScript assertions from STX template directives ([7f27fd0](https://github.com/theopenfarm/openfarm.ing/commit/7f27fd0)) _(by Chris)_
- **desktop**: honor STACKS_DESKTOP_DATA_DIR, active profile sync, and Craft host resolution ([ebba4a2](https://github.com/theopenfarm/openfarm.ing/commit/ebba4a2)) _(by Chris)_
- **i18n,seo**: localize console copy, fix DE/NL register, and sync discovery docs ([e4dd23e](https://github.com/theopenfarm/openfarm.ing/commit/e4dd23e)) _(by Chris)_
- **security,ops**: bound herd and dossier inputs and commit FIM baseline ([3929baa](https://github.com/theopenfarm/openfarm.ing/commit/3929baa)) _(by Chris)_
- **discovery**: tighten site discovery helper ([ace16ef](https://github.com/theopenfarm/openfarm.ing/commit/ace16ef)) _(by Chris)_
- **native**: sync desktop and mobile native screens with holding scope ([ba3e80f](https://github.com/theopenfarm/openfarm.ing/commit/ba3e80f)) _(by Chris)_
- **ui**: harden console helpers, styles, and views ([10f31fa](https://github.com/theopenfarm/openfarm.ing/commit/10f31fa)) _(by Chris)_
- **team**: harden team access checks ([5df3f05](https://github.com/theopenfarm/openfarm.ing/commit/5df3f05)) _(by Chris)_
- **actions**: enforce holding scope and update unit test fixtures ([eab6a6f](https://github.com/theopenfarm/openfarm.ing/commit/eab6a6f)) _(by Chris)_
- **domain**: tighten agronomy, fleet, herding, and geospatial safety checks ([97c02f7](https://github.com/theopenfarm/openfarm.ing/commit/97c02f7)) _(by Chris)_
- **security**: harden farm scope, local discovery, and security engines ([c7d4e59](https://github.com/theopenfarm/openfarm.ing/commit/c7d4e59)) _(by Chris)_
- **runtime**: add shared production bootstrap and harden jobs and commands ([263a738](https://github.com/theopenfarm/openfarm.ing/commit/263a738)) _(by Chris)_
- **ci**: harden release workflows, cloud config, and service worker ([bad4d69](https://github.com/theopenfarm/openfarm.ing/commit/bad4d69)) _(by Chris)_
- **ci**: move artifact transfers and release caching off Node 20 ([9278341](https://github.com/theopenfarm/openfarm.ing/commit/9278341)) _(by Chris)_
- **queue**: import the counter signal before worker auto-imports initialize ([0e53f23](https://github.com/theopenfarm/openfarm.ing/commit/0e53f23)) _(by Chris)_
- **queue**: provision SQLite queue tables and run a shared production worker ([815c114](https://github.com/theopenfarm/openfarm.ing/commit/815c114)) _(by Chris)_
- **ci**: prepare a private SQLite directory for route discovery ([7b3d676](https://github.com/theopenfarm/openfarm.ing/commit/7b3d676)) _(by Chris)_
- **dashboard**: refine planning, survey and team forms ([3b43386](https://github.com/theopenfarm/openfarm.ing/commit/3b43386)) _(by Chris)_
- **ui**: improve navigation, previews and responsive page layouts ([df5b615](https://github.com/theopenfarm/openfarm.ing/commit/df5b615)) _(by Chris)_
- **playground**: synchronize agronomy, security and herding controls ([92bf20f](https://github.com/theopenfarm/openfarm.ing/commit/92bf20f)) _(by Chris)_
- **api**: align SDK generation and explorer with authenticated routes ([3b24609](https://github.com/theopenfarm/openfarm.ing/commit/3b24609)) _(by Chris)_
- **native**: align client requests and mobile controls with farm scope ([d2e809a](https://github.com/theopenfarm/openfarm.ing/commit/d2e809a)) _(by Chris)_
- **desktop**: restrict discovery hosts and write local profiles atomically ([c3b12e7](https://github.com/theopenfarm/openfarm.ing/commit/c3b12e7)) _(by Chris)_
- **catalog**: isolate cached results and retry failed queries ([3d9a3d9](https://github.com/theopenfarm/openfarm.ing/commit/3d9a3d9)) _(by Chris)_
- **account**: preserve holding selection across account and security actions ([dea786f](https://github.com/theopenfarm/openfarm.ing/commit/dea786f)) _(by Chris)_
- **ops**: check database readiness and report failed holding jobs ([67df116](https://github.com/theopenfarm/openfarm.ing/commit/67df116)) _(by Chris)_
- **reports**: reconcile signed exports and digests with measured activity ([3a94974](https://github.com/theopenfarm/openfarm.ing/commit/3a94974)) _(by Chris)_
- **security**: require named asset measurements for readiness scores ([754831b](https://github.com/theopenfarm/openfarm.ing/commit/754831b)) _(by Chris)_
- **safety**: retain aircraft holds and pending human reviews ([5d565f6](https://github.com/theopenfarm/openfarm.ing/commit/5d565f6)) _(by Chris)_
- **fleet**: verify contractor work before approving payment ([8b911b1](https://github.com/theopenfarm/openfarm.ing/commit/8b911b1)) _(by Chris)_
- **herding**: scope native audit and archive exports to owned farms ([75c462f](https://github.com/theopenfarm/openfarm.ing/commit/75c462f)) _(by Chris)_
- **herding**: reserve routes and reconcile interrupted drives ([38f45fc](https://github.com/theopenfarm/openfarm.ing/commit/38f45fc)) _(by Chris)_
- **dashboard**: count scoped detections and confirmed application passes ([3e37617](https://github.com/theopenfarm/openfarm.ing/commit/3e37617)) _(by Chris)_
- **flights**: share per-field cadence and check scope at scheduling time ([2dd67c1](https://github.com/theopenfarm/openfarm.ing/commit/2dd67c1)) _(by Chris)_
- **finance**: preserve downside and compare unrounded inventory limits ([0edefb3](https://github.com/theopenfarm/openfarm.ing/commit/0edefb3)) _(by Chris)_
- **water**: separate permit registration from atomic metered use ([ccb2415](https://github.com/theopenfarm/openfarm.ing/commit/ccb2415)) _(by Chris)_
- **food**: validate allergens, recall recipients and vending stock ([bf8a95d](https://github.com/theopenfarm/openfarm.ing/commit/bf8a95d)) _(by Chris)_
- **agronomy**: enforce treatment restrictions and trace harvest releases ([e2c928c](https://github.com/theopenfarm/openfarm.ing/commit/e2c928c)) _(by Chris)_
- **livestock**: verify withdrawal periods and tank evidence ([5d104bc](https://github.com/theopenfarm/openfarm.ing/commit/5d104bc)) _(by Chris)_
- **agronomy**: require usable weather, bee and battery conditions ([71568d3](https://github.com/theopenfarm/openfarm.ing/commit/71568d3)) _(by Chris)_
- **agronomy**: validate zone coverage, rates and controller units ([97094b3](https://github.com/theopenfarm/openfarm.ing/commit/97094b3)) _(by Chris)_
- **fields**: preserve surveyed parcel geometry and guard archival ([4bb88ba](https://github.com/theopenfarm/openfarm.ing/commit/4bb88ba)) _(by Chris)_
- **operations**: commit replay receipts alongside business mutations ([3df6a57](https://github.com/theopenfarm/openfarm.ing/commit/3df6a57)) _(by Chris)_
- **db**: allow independent field and holding capability grants ([73b7c97](https://github.com/theopenfarm/openfarm.ing/commit/73b7c97)) _(by Chris)_
- **security**: preserve every perimeter and permit version during upgrades ([8bceafb](https://github.com/theopenfarm/openfarm.ing/commit/8bceafb)) _(by Chris)_
- **auth**: keep role lookups indexed across scoped upgrades ([908aa4a](https://github.com/theopenfarm/openfarm.ing/commit/908aa4a)) _(by Chris)_
- **db**: preserve legacy work when uniqueness checks fail ([a2c4514](https://github.com/theopenfarm/openfarm.ing/commit/a2c4514)) _(by Chris)_
- **frontend**: restore schematic and herding CSS bundles and add mobile CSS ergonomics ([ba4dfc4](https://github.com/theopenfarm/openfarm.ing/commit/ba4dfc4)) _(by Chris)_
- **domain**: tighten agronomy, fleet, geospatial, and herding safety bounds ([ae96b57](https://github.com/theopenfarm/openfarm.ing/commit/ae96b57)) _(by Chris)_
- **security,auth**: harden auth, SSRF, DLP, break-glass, and operational persistence ([0380826](https://github.com/theopenfarm/openfarm.ing/commit/0380826)) _(by Chris)_

## ⚡ Performance Improvements

- **images**: add 720w mobile WebP variants and responsive srcset across marketing views ([f93ee87](https://github.com/theopenfarm/openfarm.ing/commit/f93ee87)) _(by Chris)_
- **team**: index delegated grants by email ([1bfb020](https://github.com/theopenfarm/openfarm.ing/commit/1bfb020)) _(by Chris)_
- **frontend**: split console and playground CSS bundles and harden cache and SW headers ([4be07cb](https://github.com/theopenfarm/openfarm.ing/commit/4be07cb)) _(by Chris)_
- **images,i18n**: add WebP siblings with <picture> fallbacks and localized metadata on marketing views ([5c9b1d5](https://github.com/theopenfarm/openfarm.ing/commit/5c9b1d5)) _(by Chris)_
- **herding**: optimize SpatialGrid, acoustics, distress, CBF, and sim hot loops (~1.8x faster cold runs, 40% lower RSS) ([f618dc3](https://github.com/theopenfarm/openfarm.ing/commit/f618dc3)) _(by Chris)_
- **site**: optimize Lighthouse performance, contrast, a11y and favicon ([e870b89](https://github.com/theopenfarm/openfarm.ing/commit/e870b89)) _(by Chris)_

## ♻️ Code Refactoring

- **native**: drop redundant fieldsFor query in NativeDashboardAction ([9973b98](https://github.com/theopenfarm/openfarm.ing/commit/9973b98)) _(by Chris)_

## 📝 Documentation

- **db**: link the migration rehearsal from the guide sidebar ([42e0657](https://github.com/theopenfarm/openfarm.ing/commit/42e0657)) _(by Chris)_
- **audit**: record business rules, regression coverage and rollout checks ([1e45fe1](https://github.com/theopenfarm/openfarm.ing/commit/1e45fe1)) _(by Chris)_
- **api**: describe evidence workflows and refresh operation counts ([74889ed](https://github.com/theopenfarm/openfarm.ing/commit/74889ed)) _(by Chris)_
- fix local file link, misplaced command prose, and align runbooks and test coverage ([147c928](https://github.com/theopenfarm/openfarm.ing/commit/147c928)) _(by Chris)_
- document cyber-physical security, agronomy compliance, integrations, operations, and API surface ([b7fab1b](https://github.com/theopenfarm/openfarm.ing/commit/b7fab1b)) _(by Chris)_
- **robotics**: add OFR-1 modular ground robotics blueprint and bring-up configs ([f9223ab](https://github.com/theopenfarm/openfarm.ing/commit/f9223ab)) _(by Chris)_
- **repo**: refine docs fonts and guides, clean GitHub metadata, and add action regression tests ([9b1e647](https://github.com/theopenfarm/openfarm.ing/commit/9b1e647)) _(by Chris)_
- reconcile capability counts, API/console guides, and regulatory coverage ([5827603](https://github.com/theopenfarm/openfarm.ing/commit/5827603)) _(by Chris)_
- clarify demonstration and drone integration status ([e39c5d9](https://github.com/theopenfarm/openfarm.ing/commit/e39c5d9)) _(by Chris Breuer)_
- correct airframe survey and licence reference claims ([a66b642](https://github.com/theopenfarm/openfarm.ing/commit/a66b642)) _(by Chris Breuer)_
- correct survey hardware and software licence guidance ([c326c95](https://github.com/theopenfarm/openfarm.ing/commit/c326c95)) _(by Chris Breuer)_
- describe implemented farming collection previews ([f54d835](https://github.com/theopenfarm/openfarm.ing/commit/f54d835)) _(by Chris Breuer)_
- correct capability count in project overview ([c618262](https://github.com/theopenfarm/openfarm.ing/commit/c618262)) _(by Chris Breuer)_

## 💄 Styles

- **views**: fix remaining Pickier Tailwind class-order warnings ([6253246](https://github.com/theopenfarm/openfarm.ing/commit/6253246)) _(by Chris)_

## ✅ Tests

- **e2e**: add live native macOS E2E suite powered by besting ([5baffb0](https://github.com/theopenfarm/openfarm.ing/commit/5baffb0)) _(by Chris)_
- add Round 5 audit regression suite and update sitemap lastmod check ([8a15351](https://github.com/theopenfarm/openfarm.ing/commit/8a15351)) _(by Chris)_
- **db**: verify newsletter index normalization on fresh installs ([49a7df8](https://github.com/theopenfarm/openfarm.ing/commit/49a7df8)) _(by Chris)_
- **audit**: cover holding isolation, domain safety and client contracts ([973e182](https://github.com/theopenfarm/openfarm.ing/commit/973e182)) _(by Chris)_
- **db**: rehearse upgrades on disposable SQLite backups ([6130b76](https://github.com/theopenfarm/openfarm.ing/commit/6130b76)) _(by Chris)_
- **audit**: add Round 3 regression suite and sync OpenAPI, Agronomy Lab, and Wave 7-20 tests ([859636d](https://github.com/theopenfarm/openfarm.ing/commit/859636d)) _(by Chris)_
- **audit**: add Round 2 regression suite, fix dairy 8C and poultry mortality gates, and align docs/i18n parity ([e7dfd56](https://github.com/theopenfarm/openfarm.ing/commit/e7dfd56)) _(by Chris)_
- **audit**: add comprehensive regression suite across security, ops, domain safety, native, OpenAPI, and frontend ([68d28e9](https://github.com/theopenfarm/openfarm.ing/commit/68d28e9)) _(by Chris)_
- **herding**: update herding-sim expectations for 23 finishing scenarios, 7 compliance checks, and selected-halo class ([fa307df](https://github.com/theopenfarm/openfarm.ing/commit/fa307df)) _(by Chris)_
- **herding**: account for cross-arch FP tolerance on scattered:20260713 arrival count ([db69361](https://github.com/theopenfarm/openfarm.ing/commit/db69361)) _(by Chris)_
- add comprehensive unit, contract, tenant-isolation, and E2E suites (Waves 1-11) ([ad0af84](https://github.com/theopenfarm/openfarm.ing/commit/ad0af84)) _(by Chris)_
- **herding**: raise multi-scenario simulation loop timeout to 30s for CI runners ([3d93a9e](https://github.com/theopenfarm/openfarm.ing/commit/3d93a9e)) _(by Chris)_
- **api**: align catalog cache-control expectation with private browser caching ([2eae96c](https://github.com/theopenfarm/openfarm.ing/commit/2eae96c)) _(by Chris)_
- add security, wire, herding, and symmetry regression tests ([5761e93](https://github.com/theopenfarm/openfarm.ing/commit/5761e93)) _(by Chris)_

## 💚 Continuous Integration

- **release**: add Pantry desktop publisher script and guard App Store delivery check ([d2358f8](https://github.com/theopenfarm/openfarm.ing/commit/d2358f8)) _(by Chris)_
- **buddy-bot**: use Bun for setup and CLI execution ([edb82c1](https://github.com/theopenfarm/openfarm.ing/commit/edb82c1)) _(by Chris)_
- run Pantry tool setup under checksum-pinned Bun ([f1439f2](https://github.com/theopenfarm/openfarm.ing/commit/f1439f2)) _(by Chris)_
- **release**: provision Bun with Pantry for macOS and iOS ([e65f787](https://github.com/theopenfarm/openfarm.ing/commit/e65f787)) _(by Chris)_
- **release**: add Pantry registry, TestFlight, and v1.0.0-rc.1 native release pipeline ([e7b281a](https://github.com/theopenfarm/openfarm.ing/commit/e7b281a)) _(by Chris)_

## 🔧 Chores

- **env**: encrypt App Store Connect, Apple signing, and Pantry release keys ([d8e1f4b](https://github.com/theopenfarm/openfarm.ing/commit/d8e1f4b)) _(by Chris)_
- **debugbar**: exclude local request traces ([c3ff35f](https://github.com/theopenfarm/openfarm.ing/commit/c3ff35f)) _(by Chris)_
- **db**: refresh the model snapshot and generated database types ([87c0ccc](https://github.com/theopenfarm/openfarm.ing/commit/87c0ccc)) _(by Chris)_
- **security**: provision encrypted Ed25519 firmware, audit, entitlement, and ISOXML keys in .env.production ([18fafb6](https://github.com/theopenfarm/openfarm.ing/commit/18fafb6)) _(by Chris)_
- **types**: regenerate Wave 14 auto-import and database type declarations ([2dec1f7](https://github.com/theopenfarm/openfarm.ing/commit/2dec1f7)) _(by Chris)_
- **db**: add migration 0000000168 restoring dropped indexes and purge_receipt_sha256 column ([3f21dcf](https://github.com/theopenfarm/openfarm.ing/commit/3f21dcf)) _(by Chris)_
- **types**: regenerate auto-import manifests and align GateUser casts ([afeb535](https://github.com/theopenfarm/openfarm.ing/commit/afeb535)) _(by Chris)_
- **types**: regenerate route and auto-import declarations for Wave 12 ([627d3f5](https://github.com/theopenfarm/openfarm.ing/commit/627d3f5)) _(by Chris)_
- **herding**: isolate moves.ts to prior-knowledge helper only ([1e94530](https://github.com/theopenfarm/openfarm.ing/commit/1e94530)) _(by Chris)_
- **deploy**: store encrypted Cloudflare credentials in .env.production decrypted via DOTENV_PRIVATE_KEY_PRODUCTION ([bffd81d](https://github.com/theopenfarm/openfarm.ing/commit/bffd81d)) _(by Chris)_
- **assets**: compress OG cards under 300 KB, move fonts, add 192px icon, and clean unused starter assets ([6d2e615](https://github.com/theopenfarm/openfarm.ing/commit/6d2e615)) _(by Chris)_
- **og**: refresh localized features index share cards for 21 capabilities ([62e4c3c](https://github.com/theopenfarm/openfarm.ing/commit/62e4c3c)) _(by Chris)_
- prune unused Stacks starter boilerplate, workflows, and demo assets ([4f21dda](https://github.com/theopenfarm/openfarm.ing/commit/4f21dda)) _(by Chris)_
- **deps**: upgrade stacks to 0.75.852, migrate to ts-css, and align Bun 1.4.5 ([ba7ce70](https://github.com/theopenfarm/openfarm.ing/commit/ba7ce70)) _(by Chris)_
- **runtime**: bump Bun pin from 1.4.4 to 1.4.5 ([8b28e9e](https://github.com/theopenfarm/openfarm.ing/commit/8b28e9e)) _(by Chris)_
- **deps**: stacks 0.75.628 ([6620762](https://github.com/theopenfarm/openfarm.ing/commit/6620762)) _(by Chris Breuer)_
- **deps**: adopt released native process cancellation ([3e82158](https://github.com/theopenfarm/openfarm.ing/commit/3e82158)) _(by Chris Breuer)_ ([#3](https://github.com/theopenfarm/openfarm.ing/issues/3), [stacksjs/stacks#2988](https://github.com/stacksjs/stacks/issues/2988))
- **deps**: upgrade stacks to 0.74.66 and let the release start in time ([a2739fe](https://github.com/theopenfarm/openfarm.ing/commit/a2739fe)) _(by Chris)_
- **deps**: upgrade stacks to 0.74.64 ([7aac040](https://github.com/theopenfarm/openfarm.ing/commit/7aac040)) _(by Chris)_
- **deps**: stacks 0.72.70, so the deploy log finally says what the box did ([ee269cf](https://github.com/theopenfarm/openfarm.ing/commit/ee269cf)) _(by Chris)_
- **deps**: stacks 0.72.69 and ts-cloud 0.12.3, so deploys report the box ([94019fc](https://github.com/theopenfarm/openfarm.ing/commit/94019fc)) _(by Chris)_
- sync pantry.lock with the stacks floor ([4d2bb25](https://github.com/theopenfarm/openfarm.ing/commit/4d2bb25)) _(by Chris)_

## 🎉 Miscellaneous

- chore(deps),fix(csp,herding): upgrade stx family to 0.2.1050 (ETag 304, gated HTML CORS, routerConfig dedupe), allow Cloudflare beacon in CSP, and interpolate compare frames JSON ([f50cbee](https://github.com/theopenfarm/openfarm.ing/commit/f50cbee)) _(by Chris)_
- docs,test: make all Open Farming guides whole and accurate and enforce 1:1 parity via docs-completeness test ([ade9788](https://github.com/theopenfarm/openfarm.ing/commit/ade9788)) _(by Chris)_
- docs,test: document Wave 19 endpoints and CLI and add unit test suite ([cbd7043](https://github.com/theopenfarm/openfarm.ing/commit/cbd7043)) _(by Chris)_
- docs,test: document Wave 18 endpoints and CLI and add unit test suite ([c8ae434](https://github.com/theopenfarm/openfarm.ing/commit/c8ae434)) _(by Chris)_
- docs,test: document Wave 17 capabilities, regenerate auto-imports, and add Wave 17 test suite ([4befc37](https://github.com/theopenfarm/openfarm.ing/commit/4befc37)) _(by Chris)_
- docs,test: document Wave 16 capabilities, regenerate auto-imports, and add Wave 16 test suite ([be61cae](https://github.com/theopenfarm/openfarm.ing/commit/be61cae)) _(by Chris)_
- docs,test: document Wave 15 capabilities, regenerate auto-imports, and add Wave 15 test suite ([d88065c](https://github.com/theopenfarm/openfarm.ing/commit/d88065c)) _(by Chris)_
- docs,test: document Wave 14 capabilities, enforce RFC 9116 security.txt CI gate, and add Wave 14 test suite ([63eb816](https://github.com/theopenfarm/openfarm.ing/commit/63eb816)) _(by Chris)_
- docs,test: document Wave 13 capabilities and add resilience, governance, and agronomy test suite ([a2439fc](https://github.com/theopenfarm/openfarm.ing/commit/a2439fc)) _(by Chris)_
- docs,test: document Wave 12 capabilities and add unit and E2E test suite ([52bc092](https://github.com/theopenfarm/openfarm.ing/commit/52bc092)) _(by Chris)_

## Contributors

- _Chris_
- _Chris Breuer_

[Compare changes](https://github.com/theopenfarm/openfarm.ing/compare/v0.0.1...v1.0.0-rc.1)

## ✨ Features

- **native**: adopt BugHQ native macOS and iOS shell reusing STX components ([f802090](https://github.com/theopenfarm/openfarm.ing/commit/f802090)) _(by Chris)_
- **native**: add native JSON endpoints and local workspace discovery agent ([a55ec93](https://github.com/theopenfarm/openfarm.ing/commit/a55ec93)) _(by Chris)_
- **herding**: add native Cloudflare deploy auto-purge and random-formation playground restart ([6d7e12f](https://github.com/theopenfarm/openfarm.ing/commit/6d7e12f)) _(by Chris)_
- **herding**: upgrade low-stress stockdog controller for 40/40 rotation and 100% active arrival ([ae0da86](https://github.com/theopenfarm/openfarm.ing/commit/ae0da86)) _(by Chris)_
- **ui**: upgrade dashboard UX, SMIL a11y, SEO discovery, PWA manifest, and error views ([2152f71](https://github.com/theopenfarm/openfarm.ing/commit/2152f71)) _(by Chris)_
- **security**: add perimeter and intruder detection capability, visuals, and symmetric catalog ([876ce24](https://github.com/theopenfarm/openfarm.ing/commit/876ce24)) _(by Chris)_
- **platform**: add schematics across all capabilities, fix dashboard/form/SEO bugs and print styles ([88c71c8](https://github.com/theopenfarm/openfarm.ing/commit/88c71c8)) _(by Chris)_
- **marketing**: showcase herding, non-lethal protection and technical graphics ([02d4134](https://github.com/theopenfarm/openfarm.ing/commit/02d4134)) _(by Chris)_
- let growers review saved surveys and download originals ([001b7c4](https://github.com/theopenfarm/openfarm.ing/commit/001b7c4)) _(by Chris Breuer)_
- retain verified farm surveys and private originals ([809ef7a](https://github.com/theopenfarm/openfarm.ing/commit/809ef7a)) _(by Chris Breuer)_
- deploy the verified Drone planner with the API release ([c51b0dc](https://github.com/theopenfarm/openfarm.ing/commit/c51b0dc)) _(by Chris Breuer)_
- give growers a scoped field planning console ([e8166ba](https://github.com/theopenfarm/openfarm.ing/commit/e8166ba)) _(by Chris Breuer)_
- qualify owned field planning with the native Drone worker ([c115b2f](https://github.com/theopenfarm/openfarm.ing/commit/c115b2f)) _(by Chris Breuer)_

## 🐛 Bug Fixes

- **ui**: keep console rail directly in grid track on planning and surveys to prevent mobile overflow ([0749fd5](https://github.com/theopenfarm/openfarm.ing/commit/0749fd5)) _(by Chris)_
- **api**: use private browser caching on catalog JSON so router seeds CSRF cookies ([2650fca](https://github.com/theopenfarm/openfarm.ing/commit/2650fca)) _(by Chris)_
- **ci**: resolve planning-worker null narrowing and restore multi-holding moves.ts ([2d15871](https://github.com/theopenfarm/openfarm.ing/commit/2d15871)) _(by Chris)_
- **ui**: repair console banners, OAuth routing, full i18n, WCAG contrast, and print CSS ([e7530e5](https://github.com/theopenfarm/openfarm.ing/commit/e7530e5)) _(by Chris)_
- **drone**: stream survey evidence imports, harden worker cache, fix SVG layouts, and enrich catalog ([a51b574](https://github.com/theopenfarm/openfarm.ing/commit/a51b574)) _(by Chris)_
- **backend**: add unique DB constraints, harden jobs, scheduler, drone APIs, mail, and CLIs ([53e54f6](https://github.com/theopenfarm/openfarm.ing/commit/53e54f6)) _(by Chris)_
- **auth**: harden 2FA, OAuth pre-ATO, CSRF rotation, multi-holding ownership, and actions ([d2deff3](https://github.com/theopenfarm/openfarm.ing/commit/d2deff3)) _(by Chris)_
- **infra**: fix planning-fields query crash, harden production config, SQLite PRAGMAs, and CI ([0843c6e](https://github.com/theopenfarm/openfarm.ing/commit/0843c6e)) _(by Chris)_
- **herding**: harden controller, jobs, CLI commands, and add DB index migration ([c8c21c2](https://github.com/theopenfarm/openfarm.ing/commit/c8c21c2)) _(by Chris)_
- **drone**: harden planning worker, wire validation, and survey evidence APIs ([dcaefb9](https://github.com/theopenfarm/openfarm.ing/commit/dcaefb9)) _(by Chris)_
- **security**: harden RBAC gates, OAuth PKCE, CSRF guards, and app config ([942254f](https://github.com/theopenfarm/openfarm.ing/commit/942254f)) _(by Chris)_
- **perf**: content-hash site.css for CDN cache busting and optimize use-cases LCP thumbnail ([42c46db](https://github.com/theopenfarm/openfarm.ing/commit/42c46db)) _(by Chris)_
- qualify survey imports with the selected worker bundle ([df6fb39](https://github.com/theopenfarm/openfarm.ing/commit/df6fb39)) _(by Chris Breuer)_
- scope farmer API reads to current holdings ([a208e90](https://github.com/theopenfarm/openfarm.ing/commit/a208e90)) _(by Chris Breuer)_ ([#3](https://github.com/theopenfarm/openfarm.ing/issues/3))
- use release-local Bun for scheduled work ([7399f13](https://github.com/theopenfarm/openfarm.ing/commit/7399f13)) _(by Chris Breuer)_ ([#42](https://github.com/theopenfarm/openfarm.ing/issues/42), [stacksjs/ts-cloud#197](https://github.com/stacksjs/ts-cloud/issues/197))
- restore demo catalog with native migration safeguards ([1109922](https://github.com/theopenfarm/openfarm.ing/commit/1109922)) _(by Chris Breuer)_
- use maintained dependency bot config type ([7dc69d4](https://github.com/theopenfarm/openfarm.ing/commit/7dc69d4)) _(by Chris Breuer)_
- declare shared application tooling ([e93cd7a](https://github.com/theopenfarm/openfarm.ing/commit/e93cd7a)) _(by Chris Breuer)_
- load released native framework defaults ([4c155b7](https://github.com/theopenfarm/openfarm.ing/commit/4c155b7)) _(by Chris Breuer)_
- consume released renderer in clean dependency builds ([488c0c9](https://github.com/theopenfarm/openfarm.ing/commit/488c0c9)) _(by Chris Breuer)_
- preserve page metadata in layout defaults ([4a840e2](https://github.com/theopenfarm/openfarm.ing/commit/4a840e2)) _(by Chris Breuer)_
- consume released docs engine without dependency patches ([0382845](https://github.com/theopenfarm/openfarm.ing/commit/0382845)) _(by Chris Breuer)_
- keep docs search within its deployment path ([745bab6](https://github.com/theopenfarm/openfarm.ing/commit/745bab6)) _(by Chris Breuer)_
- serve public sitemap and robots through native stx ([72d5a2c](https://github.com/theopenfarm/openfarm.ing/commit/72d5a2c)) _(by Chris Breuer)_
- localize herding demo and navigation labels ([8b49904](https://github.com/theopenfarm/openfarm.ing/commit/8b49904)) _(by Chris Breuer)_
- skip framework preview publishing in app checkouts ([b66fe78](https://github.com/theopenfarm/openfarm.ing/commit/b66fe78)) _(by Chris Breuer)_
- align farming marketing and docs with implementation status ([9081d35](https://github.com/theopenfarm/openfarm.ing/commit/9081d35)) _(by Chris Breuer)_
- **deps**: stacks 0.72.68 and ts-cloud 0.12.2, so deploys reconcile the slice ([703050b](https://github.com/theopenfarm/openfarm.ing/commit/703050b)) _(by Chris)_
- **cloud**: give the app room to start, and stop waiting 90s on a wedged one ([f5c18d5](https://github.com/theopenfarm/openfarm.ing/commit/f5c18d5)) _(by Chris)_
- **deps**: pin stacks to 0.72.64; 0.72.66 hangs the production server ([4dce5f6](https://github.com/theopenfarm/openfarm.ing/commit/4dce5f6)) _(by Chris)_

## ⚡ Performance Improvements

- **site**: optimize Lighthouse performance, contrast, a11y and favicon ([e870b89](https://github.com/theopenfarm/openfarm.ing/commit/e870b89)) _(by Chris)_

## 📝 Documentation

- **robotics**: add OFR-1 modular ground robotics blueprint and bring-up configs ([f9223ab](https://github.com/theopenfarm/openfarm.ing/commit/f9223ab)) _(by Chris)_
- **repo**: refine docs fonts and guides, clean GitHub metadata, and add action regression tests ([9b1e647](https://github.com/theopenfarm/openfarm.ing/commit/9b1e647)) _(by Chris)_
- reconcile capability counts, API/console guides, and regulatory coverage ([5827603](https://github.com/theopenfarm/openfarm.ing/commit/5827603)) _(by Chris)_
- clarify demonstration and drone integration status ([e39c5d9](https://github.com/theopenfarm/openfarm.ing/commit/e39c5d9)) _(by Chris Breuer)_
- correct airframe survey and licence reference claims ([a66b642](https://github.com/theopenfarm/openfarm.ing/commit/a66b642)) _(by Chris Breuer)_
- correct survey hardware and software licence guidance ([c326c95](https://github.com/theopenfarm/openfarm.ing/commit/c326c95)) _(by Chris Breuer)_
- describe implemented farming collection previews ([f54d835](https://github.com/theopenfarm/openfarm.ing/commit/f54d835)) _(by Chris Breuer)_
- correct capability count in project overview ([c618262](https://github.com/theopenfarm/openfarm.ing/commit/c618262)) _(by Chris Breuer)_

## ✅ Tests

- **api**: align catalog cache-control expectation with private browser caching ([2eae96c](https://github.com/theopenfarm/openfarm.ing/commit/2eae96c)) _(by Chris)_
- add security, wire, herding, and symmetry regression tests ([5761e93](https://github.com/theopenfarm/openfarm.ing/commit/5761e93)) _(by Chris)_

## 💚 Continuous Integration

- **release**: add Pantry registry, TestFlight, and v1.0.0-rc.1 native release pipeline ([e7b281a](https://github.com/theopenfarm/openfarm.ing/commit/e7b281a)) _(by Chris)_

## 🔧 Chores

- **assets**: compress OG cards under 300 KB, move fonts, add 192px icon, and clean unused starter assets ([6d2e615](https://github.com/theopenfarm/openfarm.ing/commit/6d2e615)) _(by Chris)_
- **og**: refresh localized features index share cards for 21 capabilities ([62e4c3c](https://github.com/theopenfarm/openfarm.ing/commit/62e4c3c)) _(by Chris)_
- prune unused Stacks starter boilerplate, workflows, and demo assets ([4f21dda](https://github.com/theopenfarm/openfarm.ing/commit/4f21dda)) _(by Chris)_
- **deps**: upgrade stacks to 0.75.852, migrate to ts-css, and align Bun 1.4.5 ([ba7ce70](https://github.com/theopenfarm/openfarm.ing/commit/ba7ce70)) _(by Chris)_
- **runtime**: bump Bun pin from 1.4.4 to 1.4.5 ([8b28e9e](https://github.com/theopenfarm/openfarm.ing/commit/8b28e9e)) _(by Chris)_
- **deps**: stacks 0.75.628 ([6620762](https://github.com/theopenfarm/openfarm.ing/commit/6620762)) _(by Chris Breuer)_
- **deps**: adopt released native process cancellation ([3e82158](https://github.com/theopenfarm/openfarm.ing/commit/3e82158)) _(by Chris Breuer)_ ([#3](https://github.com/theopenfarm/openfarm.ing/issues/3), [stacksjs/stacks#2988](https://github.com/stacksjs/stacks/issues/2988))
- **deps**: upgrade stacks to 0.74.66 and let the release start in time ([a2739fe](https://github.com/theopenfarm/openfarm.ing/commit/a2739fe)) _(by Chris)_
- **deps**: upgrade stacks to 0.74.64 ([7aac040](https://github.com/theopenfarm/openfarm.ing/commit/7aac040)) _(by Chris)_
- **deps**: stacks 0.72.70, so the deploy log finally says what the box did ([ee269cf](https://github.com/theopenfarm/openfarm.ing/commit/ee269cf)) _(by Chris)_
- **deps**: stacks 0.72.69 and ts-cloud 0.12.3, so deploys report the box ([94019fc](https://github.com/theopenfarm/openfarm.ing/commit/94019fc)) _(by Chris)_
- sync pantry.lock with the stacks floor ([4d2bb25](https://github.com/theopenfarm/openfarm.ing/commit/4d2bb25)) _(by Chris)_

## Contributors

- _Chris_
- _Chris Breuer_

## v0.0.1

## ✨ Features

- **herding**: automated livestock herding, and a playground for it ([d25731b](https://github.com/theopenfarm/openfarm.ing/commit/d25731b)) _(by Chris <chrisbreuer93@gmail.com>)_
- publish the documentation at openfarm.ing/docs ([97009bf](https://github.com/theopenfarm/openfarm.ing/commit/97009bf)) _(by Chris <chrisbreuer93@gmail.com>)_
- add buddy imagery:attach for stitched orthomosaics ([d7384fc](https://github.com/theopenfarm/openfarm.ing/commit/d7384fc)) _(by Chris <chrisbreuer93@gmail.com>)_
- switch the field map between plan and imagery ([9ef70d0](https://github.com/theopenfarm/openfarm.ing/commit/9ef70d0)) _(by Chris <chrisbreuer93@gmail.com>)_
- draw the stitched image under the field map ([a7b1736](https://github.com/theopenfarm/openfarm.ing/commit/a7b1736)) _(by Chris <chrisbreuer93@gmail.com>)_
- carry the orthomosaic through the field report ([a9898ed](https://github.com/theopenfarm/openfarm.ing/commit/a9898ed)) _(by Chris <chrisbreuer93@gmail.com>)_
- store the stitched orthomosaic on a mission ([c9cce1a](https://github.com/theopenfarm/openfarm.ing/commit/c9cce1a)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: manage every marketed capability from the console ([4e1df0d](https://github.com/theopenfarm/openfarm.ing/commit/4e1df0d)) _(by Chris <chrisbreuer93@gmail.com>)_
- **auth**: Sign in with Apple credentials ([0f20941](https://github.com/theopenfarm/openfarm.ing/commit/0f20941)) _(by Chris <chrisbreuer93@gmail.com>)_
- **demo**: buddy demo:account, and stacks 0.70.189 ([13354b8](https://github.com/theopenfarm/openfarm.ing/commit/13354b8)) _(by Chris <chrisbreuer93@gmail.com>)_
- **seed**: seed every model with domain-plausible data ([7d93bd9](https://github.com/theopenfarm/openfarm.ing/commit/7d93bd9)) _(by Chris <chrisbreuer93@gmail.com>)_
- **console**: real icons, and a layout built for a tablet in landscape ([4165c0a](https://github.com/theopenfarm/openfarm.ing/commit/4165c0a)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: a console, and always-visible provider buttons ([f4101b5](https://github.com/theopenfarm/openfarm.ing/commit/f4101b5)) _(by Chris <chrisbreuer93@gmail.com>)_
- **i18n**: complete German and Dutch across every page ([5d05dc0](https://github.com/theopenfarm/openfarm.ing/commit/5d05dc0)) _(by Chris <chrisbreuer93@gmail.com>)_
- **i18n**: put every page's copy through the translation pass ([a1ef9a3](https://github.com/theopenfarm/openfarm.ing/commit/a1ef9a3)) _(by Chris <chrisbreuer93@gmail.com>)_
- **mail**: akshit@ mailbox and the akki@ alias ([f13f8b1](https://github.com/theopenfarm/openfarm.ing/commit/f13f8b1)) _(by Chris <chrisbreuer93@gmail.com>)_
- **mail**: openfarm.ing mailboxes on the shared mail server ([d33b694](https://github.com/theopenfarm/openfarm.ing/commit/d33b694)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: the farmer's own fields and flights ([caaeabf](https://github.com/theopenfarm/openfarm.ing/commit/caaeabf)) _(by Chris <chrisbreuer93@gmail.com>)_
- **auth**: sign in with Google or Apple ([cc03d3c](https://github.com/theopenfarm/openfarm.ing/commit/cc03d3c)) _(by Chris <chrisbreuer93@gmail.com>)_
- **auth**: login, register and account pages ([2303edc](https://github.com/theopenfarm/openfarm.ing/commit/2303edc)) _(by Chris <chrisbreuer93@gmail.com>)_
- **auth**: sign in and sign up from the site's own forms ([df2196f](https://github.com/theopenfarm/openfarm.ing/commit/df2196f)) _(by Chris <chrisbreuer93@gmail.com>)_
- **og**: draw the real mark on the share cards ([df3683c](https://github.com/theopenfarm/openfarm.ing/commit/df3683c)) _(by Chris <chrisbreuer93@gmail.com>)_
- **i18n**: translate the catalog copy and the share card URL ([2077efe](https://github.com/theopenfarm/openfarm.ing/commit/2077efe)) _(by Chris <chrisbreuer93@gmail.com>)_
- **favicon**: follow the tab's colour scheme ([af083c7](https://github.com/theopenfarm/openfarm.ing/commit/af083c7)) _(by Chris <chrisbreuer93@gmail.com>)_
- **og**: a branded share card for every page ([14ea09d](https://github.com/theopenfarm/openfarm.ing/commit/14ea09d)) _(by Chris <chrisbreuer93@gmail.com>)_
- **i18n**: serve the site in English, German and Dutch ([eb48565](https://github.com/theopenfarm/openfarm.ing/commit/eb48565)) _(by Chris <chrisbreuer93@gmail.com>)_
- **email**: capture subscribers with the framework's own pipeline ([18fe092](https://github.com/theopenfarm/openfarm.ing/commit/18fe092)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cloud**: deploy as a tenant on the shared stacks box ([417aca4](https://github.com/theopenfarm/openfarm.ing/commit/417aca4)) _(by Chris <chrisbreuer93@gmail.com>)_
- **site**: capability pages, use-case pages and the public API ([1a5843d](https://github.com/theopenfarm/openfarm.ing/commit/1a5843d)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: design system, site chrome and the home page ([4e53993](https://github.com/theopenfarm/openfarm.ing/commit/4e53993)) _(by Chris <chrisbreuer93@gmail.com>)_
- **catalog**: author the capability catalog and the demonstration field ([0ecf7c1](https://github.com/theopenfarm/openfarm.ing/commit/0ecf7c1)) _(by Chris <chrisbreuer93@gmail.com>)_
- **models**: define the Open Farming domain ([cbbc430](https://github.com/theopenfarm/openfarm.ing/commit/cbbc430)) _(by Chris <chrisbreuer93@gmail.com>)_
- **framework**: sync `buddy unpublish:core` from stacksjs/stacks ([f903049](https://github.com/theopenfarm/openfarm.ing/commit/f903049)) _(by Chris <chrisbreuer93@gmail.com>)_
- **framework**: sync `buddy unpublish:core` from stacksjs/stacks ([9a56b09](https://github.com/theopenfarm/openfarm.ing/commit/9a56b09)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🐛 Bug Fixes

- **playground**: drop the background warm that wedged the production server ([26883d6](https://github.com/theopenfarm/openfarm.ing/commit/26883d6)) _(by Chris <chrisbreuer93@gmail.com>)_
- **release**: drop six framework-only docs scripts that blocked every release ([84f9ead](https://github.com/theopenfarm/openfarm.ing/commit/84f9ead)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: track buddy's ts-cloud requirement so the deploy can finish ([d30b33d](https://github.com/theopenfarm/openfarm.ing/commit/d30b33d)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ci**: unblock the deploy, which typecheck has been failing since a49c285 ([cbc71b3](https://github.com/theopenfarm/openfarm.ing/commit/cbc71b3)) _(by Chris <chrisbreuer93@gmail.com>)_
- validate the flight timestamps as the strings they are ([8324a96](https://github.com/theopenfarm/openfarm.ing/commit/8324a96)) _(by Chris <chrisbreuer93@gmail.com>)_
- serve the demonstration field on the public field report ([7463ea0](https://github.com/theopenfarm/openfarm.ing/commit/7463ea0)) _(by Chris <chrisbreuer93@gmail.com>)_
- build the docs site through bun run so the deploy finds bunpress ([d84a9df](https://github.com/theopenfarm/openfarm.ing/commit/d84a9df)) _(by Chris <chrisbreuer93@gmail.com>)_
- type the imagery footprint tuples ([0f79492](https://github.com/theopenfarm/openfarm.ing/commit/0f79492)) _(by Chris <chrisbreuer93@gmail.com>)_
- preserve dashboards during partial deploys ([354b682](https://github.com/theopenfarm/openfarm.ing/commit/354b682)) _(by Chris <chrisbreuer93@gmail.com>)_
- pin production runtime environment ([9943cec](https://github.com/theopenfarm/openfarm.ing/commit/9943cec)) _(by Chris <chrisbreuer93@gmail.com>)_
- **buddy-bot**: point dependency config at this repository ([d523363](https://github.com/theopenfarm/openfarm.ing/commit/d523363)) _(by Chris <chrisbreuer93@gmail.com>)_
- **buddy**: preserve healthy Bun fallback ([561a349](https://github.com/theopenfarm/openfarm.ing/commit/561a349)) _(by Chris <chrisbreuer93@gmail.com>)_
- **theme**: one owner for light/dark, and a favicon that follows it ([9cef6d6](https://github.com/theopenfarm/openfarm.ing/commit/9cef6d6)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: pin one @stacksjs/ts-cloud across the tree ([ee8c056](https://github.com/theopenfarm/openfarm.ing/commit/ee8c056)) _(by Chris <chrisbreuer93@gmail.com>)_
- **models**: keep seeded farms unowned ([ca40e2b](https://github.com/theopenfarm/openfarm.ing/commit/ca40e2b)) _(by Chris <chrisbreuer93@gmail.com>)_
- **i18n**: translate the pricing tiers and the last two headlines ([406aa89](https://github.com/theopenfarm/openfarm.ing/commit/406aa89)) _(by Chris <chrisbreuer93@gmail.com>)_
- **i18n**: the last hardcoded headings ([8d0bcc0](https://github.com/theopenfarm/openfarm.ing/commit/8d0bcc0)) _(by Chris <chrisbreuer93@gmail.com>)_
- **mail**: key the akki alias so it actually forwards ([e4f6d19](https://github.com/theopenfarm/openfarm.ing/commit/e4f6d19)) _(by Chris <chrisbreuer93@gmail.com>)_
- **i18n**: translate the detail pages' badges and breadcrumbs ([db75ee4](https://github.com/theopenfarm/openfarm.ing/commit/db75ee4)) _(by Chris <chrisbreuer93@gmail.com>)_
- **mobile**: a navigation bar a phone can actually use ([e7cbce9](https://github.com/theopenfarm/openfarm.ing/commit/e7cbce9)) _(by Chris <chrisbreuer93@gmail.com>)_
- **meta**: one clean head per page, and a real home-screen icon ([b6c9f45](https://github.com/theopenfarm/openfarm.ing/commit/b6c9f45)) _(by Chris <chrisbreuer93@gmail.com>)_
- **scripts**: run the installed CLI, not the vendored source ([ca3da77](https://github.com/theopenfarm/openfarm.ing/commit/ca3da77)) _(by Chris <chrisbreuer93@gmail.com>)_
- **nav**: stop the mega menu flickering, widen the use-case panel ([9d82770](https://github.com/theopenfarm/openfarm.ing/commit/9d82770)) _(by Chris <chrisbreuer93@gmail.com>)_
- **nav**: restore the mega menu layout, keep the page and theme on a locale switch ([8037dbd](https://github.com/theopenfarm/openfarm.ing/commit/8037dbd)) _(by Chris <chrisbreuer93@gmail.com>)_
- **site**: resolve includes, close the mega menu, and set the share metadata ([734acfb](https://github.com/theopenfarm/openfarm.ing/commit/734acfb)) _(by Chris <chrisbreuer93@gmail.com>)_
- **catalog**: publish content with a buddy command, not a seeder class ([0a9ae9d](https://github.com/theopenfarm/openfarm.ing/commit/0a9ae9d)) _(by Chris <chrisbreuer93@gmail.com>)_
- **framework**: repair `buddy new` and dev-server port claiming ([58453a8](https://github.com/theopenfarm/openfarm.ing/commit/58453a8)) _(by Chris <chrisbreuer93@gmail.com>)_

## ⚡ Performance Improvements

- import the production server directly ([d8bad96](https://github.com/theopenfarm/openfarm.ing/commit/d8bad96)) _(by Chris <chrisbreuer93@gmail.com>)_
- bypass the CLI in production ([a81cf8a](https://github.com/theopenfarm/openfarm.ing/commit/a81cf8a)) _(by Chris <chrisbreuer93@gmail.com>)_
- use a dedicated production server ([7abe76b](https://github.com/theopenfarm/openfarm.ing/commit/7abe76b)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cloud**: use bodyless monitoring probes ([39a589e](https://github.com/theopenfarm/openfarm.ing/commit/39a589e)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cloud**: adopt event-driven dashboard workers ([409e5de](https://github.com/theopenfarm/openfarm.ing/commit/409e5de)) _(by Chris <chrisbreuer93@gmail.com>)_

## 📝 Documentation

- theme the documentation in Open Farming's colours ([4eac489](https://github.com/theopenfarm/openfarm.ing/commit/4eac489)) _(by Chris <chrisbreuer93@gmail.com>)_
- photograph the interface and put the pictures in the documentation ([9d9eb87](https://github.com/theopenfarm/openfarm.ing/commit/9d9eb87)) _(by Chris <chrisbreuer93@gmail.com>)_
- replace the framework boilerplate with Open Farming's own documentation ([f407d7a](https://github.com/theopenfarm/openfarm.ing/commit/f407d7a)) _(by Chris <chrisbreuer93@gmail.com>)_
- note that imagery bounds need the equals form ([9b54478](https://github.com/theopenfarm/openfarm.ing/commit/9b54478)) _(by Chris <chrisbreuer93@gmail.com>)_

## ✅ Tests

- cover the field map imagery layer ([53f922c](https://github.com/theopenfarm/openfarm.ing/commit/53f922c)) _(by Chris <chrisbreuer93@gmail.com>)_
- **og**: keep every page's share card honest ([5214399](https://github.com/theopenfarm/openfarm.ing/commit/5214399)) _(by Chris <chrisbreuer93@gmail.com>)_

## 💚 Continuous Integration

- drop the framework's own workflows from a userland app ([1dfa454](https://github.com/theopenfarm/openfarm.ing/commit/1dfa454)) _(by Chris <chrisbreuer93@gmail.com>)_
- pin the pantry action to the build that retries a dropped socket ([f055ded](https://github.com/theopenfarm/openfarm.ing/commit/f055ded)) _(by Chris <chrisbreuer93@gmail.com>)_
- make the pipeline test this application, not the framework ([d57109f](https://github.com/theopenfarm/openfarm.ing/commit/d57109f)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deploy**: give the push-to-deploy job the credentials it needs ([f58eeea](https://github.com/theopenfarm/openfarm.ing/commit/f58eeea)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- **deps**: raise the stale version floors, except the one that would break ([8ccea22](https://github.com/theopenfarm/openfarm.ing/commit/8ccea22)) _(by Chris <chrisbreuer93@gmail.com>)_
- release v0.70.57 ([f8a1f37](https://github.com/theopenfarm/openfarm.ing/commit/f8a1f37)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: raise stacks to 0.72.62 for the belongsTo foreign key fix ([8a33aa2](https://github.com/theopenfarm/openfarm.ing/commit/8a33aa2)) _(by Chris <chrisbreuer93@gmail.com>)_
- update deps ([a49c285](https://github.com/theopenfarm/openfarm.ing/commit/a49c285)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: ts-cloud 0.7.120, and take an explicit memory ceiling ([3d3e0b3](https://github.com/theopenfarm/openfarm.ing/commit/3d3e0b3)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: move to stacks 0.70.368 ([34a8727](https://github.com/theopenfarm/openfarm.ing/commit/34a8727)) _(by Chris <chrisbreuer93@gmail.com>)_
- ignore the migrator's per-machine model snapshot ([ea289da](https://github.com/theopenfarm/openfarm.ing/commit/ea289da)) _(by Chris <chrisbreuer93@gmail.com>)_
- release v0.70.56 ([18cb338](https://github.com/theopenfarm/openfarm.ing/commit/18cb338)) _(by Chris <chrisbreuer93@gmail.com>)_
- release v0.70.55 ([f1c1001](https://github.com/theopenfarm/openfarm.ing/commit/f1c1001)) _(by Chris <chrisbreuer93@gmail.com>)_
- release v0.70.54 ([fee1ed2](https://github.com/theopenfarm/openfarm.ing/commit/fee1ed2)) _(by Chris <chrisbreuer93@gmail.com>)_
- release v0.70.53 ([d2b1343](https://github.com/theopenfarm/openfarm.ing/commit/d2b1343)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: update buddy dashboard integration ([05fa56a](https://github.com/theopenfarm/openfarm.ing/commit/05fa56a)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: stacks 0.70.194 ([c915573](https://github.com/theopenfarm/openfarm.ing/commit/c915573)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: update ts-cloud to 0.7.78 ([3841c97](https://github.com/theopenfarm/openfarm.ing/commit/3841c97)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: stx 0.2.110 in both lockfiles ([e1ea964](https://github.com/theopenfarm/openfarm.ing/commit/e1ea964)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: pantry ts-cloud 0.7.63 ([5e3c86f](https://github.com/theopenfarm/openfarm.ing/commit/5e3c86f)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: ts-cloud 0.7.63 (deploy lock + live-release staging) ([a67c4c0](https://github.com/theopenfarm/openfarm.ing/commit/a67c4c0)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: stacks 0.70.190 ([5826b0c](https://github.com/theopenfarm/openfarm.ing/commit/5826b0c)) _(by Chris <chrisbreuer93@gmail.com>)_
- **apple**: document where the domain-association file goes ([a42f514](https://github.com/theopenfarm/openfarm.ing/commit/a42f514)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: stx 0.2.104 ([3b738c0](https://github.com/theopenfarm/openfarm.ing/commit/3b738c0)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([449125b](https://github.com/theopenfarm/openfarm.ing/commit/449125b)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([d79c60a](https://github.com/theopenfarm/openfarm.ing/commit/d79c60a)) _(by Chris <chrisbreuer93@gmail.com>)_
- **env**: encrypt .env.production ([a6a8c8c](https://github.com/theopenfarm/openfarm.ing/commit/a6a8c8c)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cloud**: use the plain site keys ts-cloud slug-prefixes on a shared box ([8292bd6](https://github.com/theopenfarm/openfarm.ing/commit/8292bd6)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: stacks 0.70.165 ([d24f0be](https://github.com/theopenfarm/openfarm.ing/commit/d24f0be)) _(by Chris <chrisbreuer93@gmail.com>)_
- **framework**: move to the published @stacksjs packages ([9e79865](https://github.com/theopenfarm/openfarm.ing/commit/9e79865)) _(by Chris <chrisbreuer93@gmail.com>)_
- rebrand the project as Open Farming ([e3827b3](https://github.com/theopenfarm/openfarm.ing/commit/e3827b3)) _(by Chris <chrisbreuer93@gmail.com>)_
- bootstrap Stacks application ([6f058d8](https://github.com/theopenfarm/openfarm.ing/commit/6f058d8)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/theopenfarm/openfarm.ing/compare/v0.70.56...v0.70.57)

## ✨ Features

- **herding**: automated livestock herding, and a playground for it ([d25731b](https://github.com/theopenfarm/openfarm.ing/commit/d25731b)) _(by Chris <chrisbreuer93@gmail.com>)_
- publish the documentation at openfarm.ing/docs ([97009bf](https://github.com/theopenfarm/openfarm.ing/commit/97009bf)) _(by Chris <chrisbreuer93@gmail.com>)_
- add buddy imagery:attach for stitched orthomosaics ([d7384fc](https://github.com/theopenfarm/openfarm.ing/commit/d7384fc)) _(by Chris <chrisbreuer93@gmail.com>)_
- switch the field map between plan and imagery ([9ef70d0](https://github.com/theopenfarm/openfarm.ing/commit/9ef70d0)) _(by Chris <chrisbreuer93@gmail.com>)_
- draw the stitched image under the field map ([a7b1736](https://github.com/theopenfarm/openfarm.ing/commit/a7b1736)) _(by Chris <chrisbreuer93@gmail.com>)_
- carry the orthomosaic through the field report ([a9898ed](https://github.com/theopenfarm/openfarm.ing/commit/a9898ed)) _(by Chris <chrisbreuer93@gmail.com>)_
- store the stitched orthomosaic on a mission ([c9cce1a](https://github.com/theopenfarm/openfarm.ing/commit/c9cce1a)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🐛 Bug Fixes

- **release**: drop six framework-only docs scripts that blocked every release ([84f9ead](https://github.com/theopenfarm/openfarm.ing/commit/84f9ead)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: track buddy's ts-cloud requirement so the deploy can finish ([d30b33d](https://github.com/theopenfarm/openfarm.ing/commit/d30b33d)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ci**: unblock the deploy, which typecheck has been failing since a49c285 ([cbc71b3](https://github.com/theopenfarm/openfarm.ing/commit/cbc71b3)) _(by Chris <chrisbreuer93@gmail.com>)_
- validate the flight timestamps as the strings they are ([8324a96](https://github.com/theopenfarm/openfarm.ing/commit/8324a96)) _(by Chris <chrisbreuer93@gmail.com>)_
- serve the demonstration field on the public field report ([7463ea0](https://github.com/theopenfarm/openfarm.ing/commit/7463ea0)) _(by Chris <chrisbreuer93@gmail.com>)_
- build the docs site through bun run so the deploy finds bunpress ([d84a9df](https://github.com/theopenfarm/openfarm.ing/commit/d84a9df)) _(by Chris <chrisbreuer93@gmail.com>)_
- type the imagery footprint tuples ([0f79492](https://github.com/theopenfarm/openfarm.ing/commit/0f79492)) _(by Chris <chrisbreuer93@gmail.com>)_

## 📝 Documentation

- theme the documentation in Open Farming's colours ([4eac489](https://github.com/theopenfarm/openfarm.ing/commit/4eac489)) _(by Chris <chrisbreuer93@gmail.com>)_
- photograph the interface and put the pictures in the documentation ([9d9eb87](https://github.com/theopenfarm/openfarm.ing/commit/9d9eb87)) _(by Chris <chrisbreuer93@gmail.com>)_
- replace the framework boilerplate with Open Farming's own documentation ([f407d7a](https://github.com/theopenfarm/openfarm.ing/commit/f407d7a)) _(by Chris <chrisbreuer93@gmail.com>)_
- note that imagery bounds need the equals form ([9b54478](https://github.com/theopenfarm/openfarm.ing/commit/9b54478)) _(by Chris <chrisbreuer93@gmail.com>)_

## ✅ Tests

- cover the field map imagery layer ([53f922c](https://github.com/theopenfarm/openfarm.ing/commit/53f922c)) _(by Chris <chrisbreuer93@gmail.com>)_

## 💚 Continuous Integration

- drop the framework's own workflows from a userland app ([1dfa454](https://github.com/theopenfarm/openfarm.ing/commit/1dfa454)) _(by Chris <chrisbreuer93@gmail.com>)_
- pin the pantry action to the build that retries a dropped socket ([f055ded](https://github.com/theopenfarm/openfarm.ing/commit/f055ded)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- **deps**: raise stacks to 0.72.62 for the belongsTo foreign key fix ([8a33aa2](https://github.com/theopenfarm/openfarm.ing/commit/8a33aa2)) _(by Chris <chrisbreuer93@gmail.com>)_
- update deps ([a49c285](https://github.com/theopenfarm/openfarm.ing/commit/a49c285)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: ts-cloud 0.7.120, and take an explicit memory ceiling ([3d3e0b3](https://github.com/theopenfarm/openfarm.ing/commit/3d3e0b3)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: move to stacks 0.70.368 ([34a8727](https://github.com/theopenfarm/openfarm.ing/commit/34a8727)) _(by Chris <chrisbreuer93@gmail.com>)_
- ignore the migrator's per-machine model snapshot ([ea289da](https://github.com/theopenfarm/openfarm.ing/commit/ea289da)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/theopenfarm/openfarm.ing/compare/v0.70.55...v0.70.56)

## 🐛 Bug Fixes

- preserve dashboards during partial deploys ([354b682](https://github.com/theopenfarm/openfarm.ing/commit/354b682)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/theopenfarm/openfarm.ing/compare/v0.70.54...v0.70.55)

## ⚡ Performance Improvements

- import the production server directly ([d8bad96](https://github.com/theopenfarm/openfarm.ing/commit/d8bad96)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

[Compare changes](https://github.com/theopenfarm/openfarm.ing/compare/v0.70.53...v0.70.54)

## ⚡ Performance Improvements

- bypass the CLI in production ([a81cf8a](https://github.com/theopenfarm/openfarm.ing/commit/a81cf8a)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_

## v0.70.53

## ✨ Features

- **dashboard**: manage every marketed capability from the console ([4e1df0d](https://github.com/theopenfarm/openfarm.ing/commit/4e1df0d)) _(by Chris <chrisbreuer93@gmail.com>)_
- **auth**: Sign in with Apple credentials ([0f20941](https://github.com/theopenfarm/openfarm.ing/commit/0f20941)) _(by Chris <chrisbreuer93@gmail.com>)_
- **demo**: buddy demo:account, and stacks 0.70.189 ([13354b8](https://github.com/theopenfarm/openfarm.ing/commit/13354b8)) _(by Chris <chrisbreuer93@gmail.com>)_
- **seed**: seed every model with domain-plausible data ([7d93bd9](https://github.com/theopenfarm/openfarm.ing/commit/7d93bd9)) _(by Chris <chrisbreuer93@gmail.com>)_
- **console**: real icons, and a layout built for a tablet in landscape ([4165c0a](https://github.com/theopenfarm/openfarm.ing/commit/4165c0a)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: a console, and always-visible provider buttons ([f4101b5](https://github.com/theopenfarm/openfarm.ing/commit/f4101b5)) _(by Chris <chrisbreuer93@gmail.com>)_
- **i18n**: complete German and Dutch across every page ([5d05dc0](https://github.com/theopenfarm/openfarm.ing/commit/5d05dc0)) _(by Chris <chrisbreuer93@gmail.com>)_
- **i18n**: put every page's copy through the translation pass ([a1ef9a3](https://github.com/theopenfarm/openfarm.ing/commit/a1ef9a3)) _(by Chris <chrisbreuer93@gmail.com>)_
- **mail**: akshit@ mailbox and the akki@ alias ([f13f8b1](https://github.com/theopenfarm/openfarm.ing/commit/f13f8b1)) _(by Chris <chrisbreuer93@gmail.com>)_
- **mail**: openfarm.ing mailboxes on the shared mail server ([d33b694](https://github.com/theopenfarm/openfarm.ing/commit/d33b694)) _(by Chris <chrisbreuer93@gmail.com>)_
- **dashboard**: the farmer's own fields and flights ([caaeabf](https://github.com/theopenfarm/openfarm.ing/commit/caaeabf)) _(by Chris <chrisbreuer93@gmail.com>)_
- **auth**: sign in with Google or Apple ([cc03d3c](https://github.com/theopenfarm/openfarm.ing/commit/cc03d3c)) _(by Chris <chrisbreuer93@gmail.com>)_
- **auth**: login, register and account pages ([2303edc](https://github.com/theopenfarm/openfarm.ing/commit/2303edc)) _(by Chris <chrisbreuer93@gmail.com>)_
- **auth**: sign in and sign up from the site's own forms ([df2196f](https://github.com/theopenfarm/openfarm.ing/commit/df2196f)) _(by Chris <chrisbreuer93@gmail.com>)_
- **og**: draw the real mark on the share cards ([df3683c](https://github.com/theopenfarm/openfarm.ing/commit/df3683c)) _(by Chris <chrisbreuer93@gmail.com>)_
- **i18n**: translate the catalog copy and the share card URL ([2077efe](https://github.com/theopenfarm/openfarm.ing/commit/2077efe)) _(by Chris <chrisbreuer93@gmail.com>)_
- **favicon**: follow the tab's colour scheme ([af083c7](https://github.com/theopenfarm/openfarm.ing/commit/af083c7)) _(by Chris <chrisbreuer93@gmail.com>)_
- **og**: a branded share card for every page ([14ea09d](https://github.com/theopenfarm/openfarm.ing/commit/14ea09d)) _(by Chris <chrisbreuer93@gmail.com>)_
- **i18n**: serve the site in English, German and Dutch ([eb48565](https://github.com/theopenfarm/openfarm.ing/commit/eb48565)) _(by Chris <chrisbreuer93@gmail.com>)_
- **email**: capture subscribers with the framework's own pipeline ([18fe092](https://github.com/theopenfarm/openfarm.ing/commit/18fe092)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cloud**: deploy as a tenant on the shared stacks box ([417aca4](https://github.com/theopenfarm/openfarm.ing/commit/417aca4)) _(by Chris <chrisbreuer93@gmail.com>)_
- **site**: capability pages, use-case pages and the public API ([1a5843d](https://github.com/theopenfarm/openfarm.ing/commit/1a5843d)) _(by Chris <chrisbreuer93@gmail.com>)_
- **ui**: design system, site chrome and the home page ([4e53993](https://github.com/theopenfarm/openfarm.ing/commit/4e53993)) _(by Chris <chrisbreuer93@gmail.com>)_
- **catalog**: author the capability catalog and the demonstration field ([0ecf7c1](https://github.com/theopenfarm/openfarm.ing/commit/0ecf7c1)) _(by Chris <chrisbreuer93@gmail.com>)_
- **models**: define the Open Farming domain ([cbbc430](https://github.com/theopenfarm/openfarm.ing/commit/cbbc430)) _(by Chris <chrisbreuer93@gmail.com>)_
- **framework**: sync `buddy unpublish:core` from stacksjs/stacks ([f903049](https://github.com/theopenfarm/openfarm.ing/commit/f903049)) _(by Chris <chrisbreuer93@gmail.com>)_
- **framework**: sync `buddy unpublish:core` from stacksjs/stacks ([9a56b09](https://github.com/theopenfarm/openfarm.ing/commit/9a56b09)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🐛 Bug Fixes

- pin production runtime environment ([9943cec](https://github.com/theopenfarm/openfarm.ing/commit/9943cec)) _(by Chris <chrisbreuer93@gmail.com>)_
- **buddy-bot**: point dependency config at this repository ([d523363](https://github.com/theopenfarm/openfarm.ing/commit/d523363)) _(by Chris <chrisbreuer93@gmail.com>)_
- **buddy**: preserve healthy Bun fallback ([561a349](https://github.com/theopenfarm/openfarm.ing/commit/561a349)) _(by Chris <chrisbreuer93@gmail.com>)_
- **theme**: one owner for light/dark, and a favicon that follows it ([9cef6d6](https://github.com/theopenfarm/openfarm.ing/commit/9cef6d6)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: pin one @stacksjs/ts-cloud across the tree ([ee8c056](https://github.com/theopenfarm/openfarm.ing/commit/ee8c056)) _(by Chris <chrisbreuer93@gmail.com>)_
- **models**: keep seeded farms unowned ([ca40e2b](https://github.com/theopenfarm/openfarm.ing/commit/ca40e2b)) _(by Chris <chrisbreuer93@gmail.com>)_
- **i18n**: translate the pricing tiers and the last two headlines ([406aa89](https://github.com/theopenfarm/openfarm.ing/commit/406aa89)) _(by Chris <chrisbreuer93@gmail.com>)_
- **i18n**: the last hardcoded headings ([8d0bcc0](https://github.com/theopenfarm/openfarm.ing/commit/8d0bcc0)) _(by Chris <chrisbreuer93@gmail.com>)_
- **mail**: key the akki alias so it actually forwards ([e4f6d19](https://github.com/theopenfarm/openfarm.ing/commit/e4f6d19)) _(by Chris <chrisbreuer93@gmail.com>)_
- **i18n**: translate the detail pages' badges and breadcrumbs ([db75ee4](https://github.com/theopenfarm/openfarm.ing/commit/db75ee4)) _(by Chris <chrisbreuer93@gmail.com>)_
- **mobile**: a navigation bar a phone can actually use ([e7cbce9](https://github.com/theopenfarm/openfarm.ing/commit/e7cbce9)) _(by Chris <chrisbreuer93@gmail.com>)_
- **meta**: one clean head per page, and a real home-screen icon ([b6c9f45](https://github.com/theopenfarm/openfarm.ing/commit/b6c9f45)) _(by Chris <chrisbreuer93@gmail.com>)_
- **scripts**: run the installed CLI, not the vendored source ([ca3da77](https://github.com/theopenfarm/openfarm.ing/commit/ca3da77)) _(by Chris <chrisbreuer93@gmail.com>)_
- **nav**: stop the mega menu flickering, widen the use-case panel ([9d82770](https://github.com/theopenfarm/openfarm.ing/commit/9d82770)) _(by Chris <chrisbreuer93@gmail.com>)_
- **nav**: restore the mega menu layout, keep the page and theme on a locale switch ([8037dbd](https://github.com/theopenfarm/openfarm.ing/commit/8037dbd)) _(by Chris <chrisbreuer93@gmail.com>)_
- **site**: resolve includes, close the mega menu, and set the share metadata ([734acfb](https://github.com/theopenfarm/openfarm.ing/commit/734acfb)) _(by Chris <chrisbreuer93@gmail.com>)_
- **catalog**: publish content with a buddy command, not a seeder class ([0a9ae9d](https://github.com/theopenfarm/openfarm.ing/commit/0a9ae9d)) _(by Chris <chrisbreuer93@gmail.com>)_
- **framework**: repair `buddy new` and dev-server port claiming ([58453a8](https://github.com/theopenfarm/openfarm.ing/commit/58453a8)) _(by Chris <chrisbreuer93@gmail.com>)_

## ⚡ Performance Improvements

- use a dedicated production server ([7abe76b](https://github.com/theopenfarm/openfarm.ing/commit/7abe76b)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cloud**: use bodyless monitoring probes ([39a589e](https://github.com/theopenfarm/openfarm.ing/commit/39a589e)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cloud**: adopt event-driven dashboard workers ([409e5de](https://github.com/theopenfarm/openfarm.ing/commit/409e5de)) _(by Chris <chrisbreuer93@gmail.com>)_

## ✅ Tests

- **og**: keep every page's share card honest ([5214399](https://github.com/theopenfarm/openfarm.ing/commit/5214399)) _(by Chris <chrisbreuer93@gmail.com>)_

## 💚 Continuous Integration

- make the pipeline test this application, not the framework ([d57109f](https://github.com/theopenfarm/openfarm.ing/commit/d57109f)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deploy**: give the push-to-deploy job the credentials it needs ([f58eeea](https://github.com/theopenfarm/openfarm.ing/commit/f58eeea)) _(by Chris <chrisbreuer93@gmail.com>)_

## 🔧 Chores

- **deps**: update buddy dashboard integration ([05fa56a](https://github.com/theopenfarm/openfarm.ing/commit/05fa56a)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: stacks 0.70.194 ([c915573](https://github.com/theopenfarm/openfarm.ing/commit/c915573)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: update ts-cloud to 0.7.78 ([3841c97](https://github.com/theopenfarm/openfarm.ing/commit/3841c97)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: stx 0.2.110 in both lockfiles ([e1ea964](https://github.com/theopenfarm/openfarm.ing/commit/e1ea964)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: pantry ts-cloud 0.7.63 ([5e3c86f](https://github.com/theopenfarm/openfarm.ing/commit/5e3c86f)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: ts-cloud 0.7.63 (deploy lock + live-release staging) ([a67c4c0](https://github.com/theopenfarm/openfarm.ing/commit/a67c4c0)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: stacks 0.70.190 ([5826b0c](https://github.com/theopenfarm/openfarm.ing/commit/5826b0c)) _(by Chris <chrisbreuer93@gmail.com>)_
- **apple**: document where the domain-association file goes ([a42f514](https://github.com/theopenfarm/openfarm.ing/commit/a42f514)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: stx 0.2.104 ([3b738c0](https://github.com/theopenfarm/openfarm.ing/commit/3b738c0)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([449125b](https://github.com/theopenfarm/openfarm.ing/commit/449125b)) _(by Chris <chrisbreuer93@gmail.com>)_
- wip ([d79c60a](https://github.com/theopenfarm/openfarm.ing/commit/d79c60a)) _(by Chris <chrisbreuer93@gmail.com>)_
- **env**: encrypt .env.production ([a6a8c8c](https://github.com/theopenfarm/openfarm.ing/commit/a6a8c8c)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cloud**: use the plain site keys ts-cloud slug-prefixes on a shared box ([8292bd6](https://github.com/theopenfarm/openfarm.ing/commit/8292bd6)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deps**: stacks 0.70.165 ([d24f0be](https://github.com/theopenfarm/openfarm.ing/commit/d24f0be)) _(by Chris <chrisbreuer93@gmail.com>)_
- **framework**: move to the published @stacksjs packages ([9e79865](https://github.com/theopenfarm/openfarm.ing/commit/9e79865)) _(by Chris <chrisbreuer93@gmail.com>)_
- rebrand the project as Open Farming ([e3827b3](https://github.com/theopenfarm/openfarm.ing/commit/e3827b3)) _(by Chris <chrisbreuer93@gmail.com>)_
- bootstrap Stacks application ([6f058d8](https://github.com/theopenfarm/openfarm.ing/commit/6f058d8)) _(by Chris <chrisbreuer93@gmail.com>)_

## Contributors

- _Chris <chrisbreuer93@gmail.com>_
