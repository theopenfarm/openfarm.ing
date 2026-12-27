# Changelog

[Compare changes](https://github.com/theopenfarm/openfarm.ing/compare/v1.0.0-rc.2...v1.0.0-rc.3)

## ✨ Features

- **i18n**: tree and work ticket notices in the reader's language ([e522a2a](https://github.com/theopenfarm/openfarm.ing/commit/e522a2a)) _(by Chris)_
- **security**: accept triggers signed by an enrolled edge device ([fe94a53](https://github.com/theopenfarm/openfarm.ing/commit/fe94a53)) _(by Chris)_
- **live**: show live activities by role and in the reader's language ([b05c42c](https://github.com/theopenfarm/openfarm.ing/commit/b05c42c)) _(by Chris)_
- **native**: translate the macOS desktop app ([fec993f](https://github.com/theopenfarm/openfarm.ing/commit/fec993f)) _(by Chris)_
- **native**: translate the mobile app's screens ([640e549](https://github.com/theopenfarm/openfarm.ing/commit/640e549)) _(by Chris)_
- **native**: show native app text in the device language ([363ea6c](https://github.com/theopenfarm/openfarm.ing/commit/363ea6c)) _(by Chris)_
- **i18n**: count nested reads like i18n.native.fleet.title in the audit ([b3eac91](https://github.com/theopenfarm/openfarm.ing/commit/b3eac91)) _(by Chris)_
- **notifications**: add urgent filter, KPI strip, and shortcuts modal ([091f689](https://github.com/theopenfarm/openfarm.ing/commit/091f689)) _(by Chris)_
- **live-activities**: stream herding and in-flight drone updates ([4c71438](https://github.com/theopenfarm/openfarm.ing/commit/4c71438)) _(by Chris)_
- **console**: add notification UI, Live Activity dock, search, and PWA ([ea4c2de](https://github.com/theopenfarm/openfarm.ing/commit/ea4c2de)) _(by Chris)_
- **notifications**: add inbox, Web Push, Live Activities, and APIs ([7e98f82](https://github.com/theopenfarm/openfarm.ing/commit/7e98f82)) _(by Chris)_
- **auth**: add audited read-only super-admin support view ([89fd079](https://github.com/theopenfarm/openfarm.ing/commit/89fd079)) _(by Chris)_
- **demo**: enrich demonstration holdings and seed local admin accounts ([442c88c](https://github.com/theopenfarm/openfarm.ing/commit/442c88c)) _(by Chris)_
- **ops**: wire compliance and audit-chain checks into ops:readiness ([299e7d4](https://github.com/theopenfarm/openfarm.ing/commit/299e7d4)) _(by Chris)_
- **compliance**: audit prescription checks and surface EU 2023/564 UI ([ea994f0](https://github.com/theopenfarm/openfarm.ing/commit/ea994f0)) _(by Chris)_
- **compliance**: enforce SORA and EASA holds in herding and dispatch ([6ee58f2](https://github.com/theopenfarm/openfarm.ing/commit/6ee58f2)) _(by Chris)_
- **trees**: add Atom feed, bulk dispatch, delivery confirm and search ([c097126](https://github.com/theopenfarm/openfarm.ing/commit/c097126)) _(by Chris)_
- **ui**: add inline ECCAIRS, breach, DSAR, and fawn release controls ([d4c2641](https://github.com/theopenfarm/openfarm.ing/commit/d4c2641)) _(by Chris)_
- **compliance**: deepen scorecard, watchdog, and compliance:audit CLI ([197c13e](https://github.com/theopenfarm/openfarm.ing/commit/197c13e)) _(by Chris)_
- **compliance**: add Art. 18 alert guard, export audit, and v2 archive ([1d1e0c0](https://github.com/theopenfarm/openfarm.ing/commit/1d1e0c0)) _(by Chris)_
- **compliance**: enforce EASA holds and SORA checks in preflight ([00cd5d8](https://github.com/theopenfarm/openfarm.ing/commit/00cd5d8)) _(by Chris)_
- **ui**: add regulatory compliance panels, fawn release UI, and i18n ([9b6af41](https://github.com/theopenfarm/openfarm.ing/commit/9b6af41)) _(by Chris)_
- **compliance**: wire watchdog alerts and GDPR Art. 18 digest guard ([e1bd07b](https://github.com/theopenfarm/openfarm.ing/commit/e1bd07b)) _(by Chris)_
- **compliance**: add ECCAIRS 2, BDSG HTML signage, and audit chaining ([abe96ff](https://github.com/theopenfarm/openfarm.ing/commit/abe96ff)) _(by Chris)_
- **trees**: add harvest calendar feed, JSON-LD and dashboard card ([d988d68](https://github.com/theopenfarm/openfarm.ing/commit/d988d68)) _(by Chris)_
- **trees**: add daily tree subscription reconciliation job ([5f9bcb4](https://github.com/theopenfarm/openfarm.ing/commit/5f9bcb4)) _(by Chris)_
- **trees**: add transactional adoption, update and shipment emails ([2daa3e7](https://github.com/theopenfarm/openfarm.ing/commit/2daa3e7)) _(by Chris)_
- **nav**: make signed-in top nav role-aware with tree badge ([85ba8d0](https://github.com/theopenfarm/openfarm.ing/commit/85ba8d0)) _(by Chris)_
- **trees**: upgrade tree views, certificate and farmer console ([9a15739](https://github.com/theopenfarm/openfarm.ing/commit/9a15739)) _(by Chris)_
- **trees**: add shipment CSV export, status toggle and SVG telemetry ([15ee0e6](https://github.com/theopenfarm/openfarm.ing/commit/15ee0e6)) _(by Chris)_
- **nav**: show workspace top navigation for signed-in users ([7643145](https://github.com/theopenfarm/openfarm.ing/commit/7643145)) _(by Chris)_
- **trees**: add tree directory, profile, adopter and farmer views ([5969330](https://github.com/theopenfarm/openfarm.ing/commit/5969330)) _(by Chris)_
- **trees**: add tree adoption billing service and API routes ([26047e8](https://github.com/theopenfarm/openfarm.ing/commit/26047e8)) _(by Chris)_
- **trees**: add orchard tree adoption models and automated migrations ([8a96f68](https://github.com/theopenfarm/openfarm.ing/commit/8a96f68)) _(by Chris)_
- **compliance**: wire Round 7 routes, OpenAPI and EU sunsets ([ef28724](https://github.com/theopenfarm/openfarm.ing/commit/ef28724)) _(by Chris)_
- **gdpr**: add Art. 28 subprocessor and retention conflict gates ([38dcd15](https://github.com/theopenfarm/openfarm.ing/commit/38dcd15)) _(by Chris)_
- **welfare**: add BienSeuchV apiary and small-ruminant audits ([e81641b](https://github.com/theopenfarm/openfarm.ing/commit/e81641b)) _(by Chris)_
- **agronomy**: add Plant Passport, biocontrol and WSG gates ([b10043a](https://github.com/theopenfarm/openfarm.ing/commit/b10043a)) _(by Chris)_
- **aviation**: add VdS 3103 battery fire and SORA GRB gates ([f9f96c0](https://github.com/theopenfarm/openfarm.ing/commit/f9f96c0)) _(by Chris)_
- **compliance**: wire Round 6 statutory routes and OpenAPI 3.1 ([a701a21](https://github.com/theopenfarm/openfarm.ing/commit/a701a21)) _(by Chris)_
- **gdpr**: add EU Data Act and NIS2 incident coordination gates ([5b1c4db](https://github.com/theopenfarm/openfarm.ing/commit/5b1c4db)) _(by Chris)_
- **welfare**: add outdoor pasture and wildlife mowing gates ([1319bfa](https://github.com/theopenfarm/openfarm.ing/commit/1319bfa)) _(by Chris)_
- **agronomy**: add KrWG PPP disposal and EU CAP GAEC gates ([21d987c](https://github.com/theopenfarm/openfarm.ing/commit/21d987c)) _(by Chris)_
- **aviation**: add CAMP LLP airworthiness and icing/Kp gates ([b7c679a](https://github.com/theopenfarm/openfarm.ing/commit/b7c679a)) _(by Chris)_
- **compliance**: wire Round 5 statutory routes and OpenAPI 3.1 ([4eb1453](https://github.com/theopenfarm/openfarm.ing/commit/4eb1453)) _(by Chris)_
- **gdpr**: add TDDDG cookie, EU AI Act and SORA warning checks ([f1e1f92](https://github.com/theopenfarm/openfarm.ing/commit/f1e1f92)) _(by Chris)_
- **welfare**: add TierHaltKennzG, TAMG and biosecurity gates ([9927209](https://github.com/theopenfarm/openfarm.ing/commit/9927209)) _(by Chris)_
- **agronomy**: add EU MRL residue and DueV red-zone gates ([623df9d](https://github.com/theopenfarm/openfarm.ing/commit/623df9d)) _(by Chris)_
- **aviation**: add STS/PDRA and LuftVO CTR airspace permit gates ([3d16b60](https://github.com/theopenfarm/openfarm.ing/commit/3d16b60)) _(by Chris)_
- **compliance**: add scorecard, watchdog, CLI audit and routes ([c630f7a](https://github.com/theopenfarm/openfarm.ing/commit/c630f7a)) _(by Chris)_

## 🐛 Bug Fixes

- **release**: lint with the rules CI uses ([1f262f6](https://github.com/theopenfarm/openfarm.ing/commit/1f262f6)) _(by Chris)_
- **desktop**: show times in the Mac's own time zone ([f1ffc98](https://github.com/theopenfarm/openfarm.ing/commit/f1ffc98)) _(by Chris)_
- **native**: let the Mac app copy the detections digest ([c2e3e9c](https://github.com/theopenfarm/openfarm.ing/commit/c2e3e9c)) _(by Chris)_
- **native**: write numbers and times without Intl ([5841c16](https://github.com/theopenfarm/openfarm.ing/commit/5841c16)) _(by Chris)_
- **console**: offer the server parts list to administrators only ([3a2e68f](https://github.com/theopenfarm/openfarm.ing/commit/3a2e68f)) _(by Chris)_
- **herding**: round without the ** operator ([f0583e7](https://github.com/theopenfarm/openfarm.ing/commit/f0583e7)) _(by Chris)_
- **ops**: only a broken audit chain fails the resilience report ([6d6f330](https://github.com/theopenfarm/openfarm.ing/commit/6d6f330)) _(by Chris)_
- **console**: name incident subjects and flight times in plain words ([c938c94](https://github.com/theopenfarm/openfarm.ing/commit/c938c94)) _(by Chris)_
- **herding**: let a mob leave a sprayed block ([3a4e89b](https://github.com/theopenfarm/openfarm.ing/commit/3a4e89b)) _(by Chris)_
- **dates**: take months and days on the holding's clock ([bfe9e49](https://github.com/theopenfarm/openfarm.ing/commit/bfe9e49)) _(by Chris)_
- **agronomy**: give no frost verdict on a guessed inversion ([c58c70a](https://github.com/theopenfarm/openfarm.ing/commit/c58c70a)) _(by Chris)_
- **herding**: average grazing nitrogen over the holding's year ([b07f190](https://github.com/theopenfarm/openfarm.ing/commit/b07f190)) _(by Chris)_
- **fleet**: ask how a battery pack travels ([b67e499](https://github.com/theopenfarm/openfarm.ing/commit/b67e499)) _(by Chris)_
- **herding**: compare cubicles and troughs before rounding ([2ad476b](https://github.com/theopenfarm/openfarm.ing/commit/2ad476b)) _(by Chris)_
- **security**: ask for what a privacy audit turns on ([f0ca2af](https://github.com/theopenfarm/openfarm.ing/commit/f0ca2af)) _(by Chris)_
- **herding**: one set of transport rules, and ask what a check needs ([c306bf9](https://github.com/theopenfarm/openfarm.ing/commit/c306bf9)) _(by Chris)_
- **fleet**: ask for the facts an operation check turns on ([e13cef1](https://github.com/theopenfarm/openfarm.ing/commit/e13cef1)) _(by Chris)_
- **agronomy**: ask for the facts a plant-protection answer turns on ([35d9a4f](https://github.com/theopenfarm/openfarm.ing/commit/35d9a4f)) _(by Chris)_
- **prescriptions**: verify nitrogen maps against their approved need ([1ee0c64](https://github.com/theopenfarm/openfarm.ing/commit/1ee0c64)) _(by Chris)_
- **agronomy**: check red areas with the slurry gate's closed periods ([1bc6228](https://github.com/theopenfarm/openfarm.ing/commit/1bc6228)) _(by Chris)_
- **agronomy**: send doubtful allergen names to a person ([4afb3e4](https://github.com/theopenfarm/openfarm.ing/commit/4afb3e4)) _(by Chris)_
- **ci**: ask production before checking out the scripts ([cc19078](https://github.com/theopenfarm/openfarm.ing/commit/cc19078)) _(by Chris)_
- **api**: publish the fields each endpoint requires ([8821ceb](https://github.com/theopenfarm/openfarm.ing/commit/8821ceb)) _(by Chris)_
- **api**: keep request limits across a restart ([efc8b76](https://github.com/theopenfarm/openfarm.ing/commit/efc8b76)) _(by Chris)_
- **jobs**: give up on a scheduled job that hangs ([4bb5d16](https://github.com/theopenfarm/openfarm.ing/commit/4bb5d16)) _(by Chris)_
- **release**: publish to the registry only after TestFlight accepts ([057b310](https://github.com/theopenfarm/openfarm.ing/commit/057b310)) _(by Chris)_
- **ops**: keep one damaged AI Act ledger from stopping every deploy ([e3ffac5](https://github.com/theopenfarm/openfarm.ing/commit/e3ffac5)) _(by Chris)_
- **ci**: keep an open issue while the native app test fails ([95754ec](https://github.com/theopenfarm/openfarm.ing/commit/95754ec)) _(by Chris)_
- **ci**: find, update and close the open outage issue ([7ee3164](https://github.com/theopenfarm/openfarm.ing/commit/7ee3164)) _(by Chris)_
- **ci**: roll a failed deploy back to the exact release it replaced ([3cbfe80](https://github.com/theopenfarm/openfarm.ing/commit/3cbfe80)) _(by Chris)_
- **access**: tell a holding when staff export its findings ([80e6137](https://github.com/theopenfarm/openfarm.ing/commit/80e6137)) _(by Chris)_
- **console**: plain words, kept forms and nothing hidden below a cut ([7e6595f](https://github.com/theopenfarm/openfarm.ing/commit/7e6595f)) _(by Chris)_
- **console**: score, record and offer only what is really there ([56f02ce](https://github.com/theopenfarm/openfarm.ing/commit/56f02ce)) _(by Chris)_
- **access**: act only on the holding a request names ([2fc7b8e](https://github.com/theopenfarm/openfarm.ing/commit/2fc7b8e)) _(by Chris)_
- **detections**: refuse a bulk close with a filter it cannot read ([3016e0b](https://github.com/theopenfarm/openfarm.ing/commit/3016e0b)) _(by Chris)_
- **security**: say whether the emergency PIN would reach anybody ([bdf9628](https://github.com/theopenfarm/openfarm.ing/commit/bdf9628)) _(by Chris)_
- **security**: ask again before an account export or predator dossier ([35764c3](https://github.com/theopenfarm/openfarm.ing/commit/35764c3)) _(by Chris)_
- **auth**: close the gaps of the support view ([da2eb8b](https://github.com/theopenfarm/openfarm.ing/commit/da2eb8b)) _(by Chris)_
- **auth**: let someone with their last recovery code back in ([7c8a0f1](https://github.com/theopenfarm/openfarm.ing/commit/7c8a0f1)) _(by Chris)_
- **security**: leave silent coercion alarms out of the incident API ([e00fd1e](https://github.com/theopenfarm/openfarm.ing/commit/e00fd1e)) _(by Chris)_
- **security**: note where a change came from in every audit entry ([de9d551](https://github.com/theopenfarm/openfarm.ing/commit/de9d551)) _(by Chris)_
- **alerts**: lose no alert and tell the owner when one cannot go out ([bc19cc6](https://github.com/theopenfarm/openfarm.ing/commit/bc19cc6)) _(by Chris)_
- **security**: read slurry gas and water trough sensors ([3ae0725](https://github.com/theopenfarm/openfarm.ing/commit/3ae0725)) _(by Chris)_
- **trees**: keep position, addresses private, and boxes in season ([cf2718c](https://github.com/theopenfarm/openfarm.ing/commit/cf2718c)) _(by Chris)_
- **desktop**: build with the pinned Craft on every machine ([3e29b89](https://github.com/theopenfarm/openfarm.ing/commit/3e29b89)) _(by Chris)_
- **desktop**: build the Mac app with a Craft that can open its session ([69e0704](https://github.com/theopenfarm/openfarm.ing/commit/69e0704)) _(by Chris)_
- **native**: use typographic quotes in the detection notices ([033f22f](https://github.com/theopenfarm/openfarm.ing/commit/033f22f)) _(by Chris)_
- **desktop**: run the Mac app on the single home binary ([83bfab3](https://github.com/theopenfarm/openfarm.ing/commit/83bfab3)) _(by Chris)_
- **deploy**: make the docs release readable before it goes live ([f9e0595](https://github.com/theopenfarm/openfarm.ing/commit/f9e0595)) _(by Chris)_
- **desktop**: build the Mac host from the engine's own source ([bd0a855](https://github.com/theopenfarm/openfarm.ing/commit/bd0a855)) _(by Chris)_

## ⚡ Performance Improvements

- **playground**: work out robustness proofs at deploy, and never block the server for one ([5690110](https://github.com/theopenfarm/openfarm.ing/commit/5690110)) _(by Chris)_
- **herding**: read only the drives a rest or a due date depends on ([4435cbf](https://github.com/theopenfarm/openfarm.ing/commit/4435cbf)) _(by Chris)_
- **dashboard**: read findings through their own farm index ([794a6fd](https://github.com/theopenfarm/openfarm.ing/commit/794a6fd)) _(by Chris)_
- **db**: index the expiry sweep, consent and evidence lookups, drop four covered indexes ([9740439](https://github.com/theopenfarm/openfarm.ing/commit/9740439)) _(by Chris)_
- **store**: read one holding's operational rows by key range ([c68a3c1](https://github.com/theopenfarm/openfarm.ing/commit/c68a3c1)) _(by Chris)_
- **jobs**: read every holding's security posture in one pass ([e35a630](https://github.com/theopenfarm/openfarm.ing/commit/e35a630)) _(by Chris)_
- **tenancy**: scope detections and treatment maps by holding ([0302e93](https://github.com/theopenfarm/openfarm.ing/commit/0302e93)) _(by Chris)_
- **images**: add a 1080w candidate and recompress the 1344w photos ([4672511](https://github.com/theopenfarm/openfarm.ing/commit/4672511)) _(by Chris)_
- **herding**: spread spatial grid cells across the hash table ([a82eed6](https://github.com/theopenfarm/openfarm.ing/commit/a82eed6)) _(by Chris)_
- **catalog**: keep the demonstration field's report per process ([c6a7d41](https://github.com/theopenfarm/openfarm.ing/commit/c6a7d41)) _(by Chris)_
- **dashboard**: drop the fallbacks that loaded every mission and finding ([0323d07](https://github.com/theopenfarm/openfarm.ing/commit/0323d07)) _(by Chris)_
- **herding**: load each farm once when planning herd moves ([115817d](https://github.com/theopenfarm/openfarm.ing/commit/115817d)) _(by Chris)_
- **catalog**: serve capability and use-case pages from the cached catalog ([841f057](https://github.com/theopenfarm/openfarm.ing/commit/841f057)) _(by Chris)_
- **home**: paint the hero headline at full opacity on the first frame ([e1f62cb](https://github.com/theopenfarm/openfarm.ing/commit/e1f62cb)) _(by Chris)_

## ♻️ Code Refactoring

- **security**: drop functions only their tests called ([ad1ff6f](https://github.com/theopenfarm/openfarm.ing/commit/ad1ff6f)) _(by Chris)_
- **native**: split the app client by subject ([dd46a38](https://github.com/theopenfarm/openfarm.ing/commit/dd46a38)) _(by Chris)_
- **herding**: split the pilot into smaller modules ([9cf84f4](https://github.com/theopenfarm/openfarm.ing/commit/9cf84f4)) _(by Chris)_
- **actions**: name the Wave actions after what they do ([0849008](https://github.com/theopenfarm/openfarm.ing/commit/0849008)) _(by Chris)_
- **security**: split the incidents module by stage ([81c0ac0](https://github.com/theopenfarm/openfarm.ing/commit/81c0ac0)) _(by Chris)_
- **security**: remove the SMS and voice ladder that nothing ran ([626e818](https://github.com/theopenfarm/openfarm.ing/commit/626e818)) _(by Chris)_
- **agronomy**: share the frost verdict type and drop two guards the request schemas replaced ([d98f053](https://github.com/theopenfarm/openfarm.ing/commit/d98f053)) _(by Chris)_
- **api**: let a signed-in calculator add its quota headers to a refusal ([f681e7a](https://github.com/theopenfarm/openfarm.ing/commit/f681e7a)) _(by Chris)_
- **herding**: split the move lifecycle into one file per stage ([eec2e3a](https://github.com/theopenfarm/openfarm.ing/commit/eec2e3a)) _(by Chris)_
- **security**: remove safety checks that nothing but their tests called ([3936ab7](https://github.com/theopenfarm/openfarm.ing/commit/3936ab7)) _(by Chris)_
- log failures that empty catch blocks hid ([72c2233](https://github.com/theopenfarm/openfarm.ing/commit/72c2233)) _(by Chris)_
- **geo**: measure every distance with one great-circle function ([9112a10](https://github.com/theopenfarm/openfarm.ing/commit/9112a10)) _(by Chris)_
- escape every page, email, SVG and XML export with one function ([400fa2e](https://github.com/theopenfarm/openfarm.ing/commit/400fa2e)) _(by Chris)_
- **security**: move the event fan-out out of app/Listeners ([351daa1](https://github.com/theopenfarm/openfarm.ing/commit/351daa1)) _(by Chris)_
- **i18n**: read diagram and unit text from the translations ([905f935](https://github.com/theopenfarm/openfarm.ing/commit/905f935)) _(by Chris)_
- **console**: copy and reload through shared helpers ([fd808b9](https://github.com/theopenfarm/openfarm.ing/commit/fd808b9)) _(by Chris)_
- **console**: share one no-holding and one signed-out state ([c91d1c5](https://github.com/theopenfarm/openfarm.ing/commit/c91d1c5)) _(by Chris)_
- **ops**: read ops:fim-audit --update-baseline from its parsed options ([205608e](https://github.com/theopenfarm/openfarm.ing/commit/205608e)) _(by Chris)_
- **jobs**: run the capability schedule on a given day ([2f1c0be](https://github.com/theopenfarm/openfarm.ing/commit/2f1c0be)) _(by Chris)_
- **i18n**: pick singular and plural through the shared countText ([a6fe104](https://github.com/theopenfarm/openfarm.ing/commit/a6fe104)) _(by Chris)_
- **account**: use the shared query fallback and day formatter ([549778f](https://github.com/theopenfarm/openfarm.ing/commit/549778f)) _(by Chris)_
- **drone**: type the planning preview the wire parser validates ([b2b34a5](https://github.com/theopenfarm/openfarm.ing/commit/b2b34a5)) _(by Chris)_
- **db**: create holdings, import parcels and publish the catalog in typed transactions ([a6e69a3](https://github.com/theopenfarm/openfarm.ing/commit/a6e69a3)) _(by Chris)_
- **auth**: read the two-factor challenge through the typed primary builder ([538a56c](https://github.com/theopenfarm/openfarm.ing/commit/538a56c)) _(by Chris)_
- **herding**: expire moves and build reports with the typed builder ([20f404d](https://github.com/theopenfarm/openfarm.ing/commit/20f404d)) _(by Chris)_
- **support**: share the query fallback and day helpers ([4c13e0d](https://github.com/theopenfarm/openfarm.ing/commit/4c13e0d)) _(by Chris)_
- **imagery**: name the remote URL pattern instead of silencing the linter ([f163267](https://github.com/theopenfarm/openfarm.ing/commit/f163267)) _(by Chris)_
- **herding**: judge herd moves due against one injected instant ([b45c29e](https://github.com/theopenfarm/openfarm.ing/commit/b45c29e)) _(by Chris)_

## 📝 Documentation

- **site**: refresh the public API index ([99cf750](https://github.com/theopenfarm/openfarm.ing/commit/99cf750)) _(by Chris)_
- **ops**: show the readiness answer the code gives ([67c92c8](https://github.com/theopenfarm/openfarm.ing/commit/67c92c8)) _(by Chris)_
- **ci**: describe the workflows and jobs that exist ([ddc287a](https://github.com/theopenfarm/openfarm.ing/commit/ddc287a)) _(by Chris)_
- **api**: count and list the security incident address ([755fb9e](https://github.com/theopenfarm/openfarm.ing/commit/755fb9e)) _(by Chris)_
- **notifications**: add trilingual previews, shortcuts, and quickstart ([49267b4](https://github.com/theopenfarm/openfarm.ing/commit/49267b4)) _(by Chris)_
- **catalog**: update capability, build, robotics, and guide references ([d0e0a26](https://github.com/theopenfarm/openfarm.ing/commit/d0e0a26)) _(by Chris)_
- **notifications**: showcase all alerts in BunPress with live previews ([491686c](https://github.com/theopenfarm/openfarm.ing/commit/491686c)) _(by Chris)_
- **compliance**: add EU 2023/564 test and sync API/compliance docs ([2a85de5](https://github.com/theopenfarm/openfarm.ing/commit/2a85de5)) _(by Chris)_
- document regulatory console flows, exports, and parity updates ([4141b71](https://github.com/theopenfarm/openfarm.ing/commit/4141b71)) _(by Chris)_
- **compliance**: document VdS 3103, GRB, WSG, BienSeuchV and Art. 28 ([5cded39](https://github.com/theopenfarm/openfarm.ing/commit/5cded39)) _(by Chris)_
- **compliance**: document CAMP, GAEC, Data Act and NIS2 gates ([6da4e6f](https://github.com/theopenfarm/openfarm.ing/commit/6da4e6f)) _(by Chris)_
- **compliance**: document STS/PDRA, MRL, DueV, TAMG and AI Act ([fc615fa](https://github.com/theopenfarm/openfarm.ing/commit/fc615fa)) _(by Chris)_
- **compliance**: document EU aviation, PflSchG, TierSchG and GDPR ([83ec065](https://github.com/theopenfarm/openfarm.ing/commit/83ec065)) _(by Chris)_
- **guide**: describe the console pages as they are now ([4e874b9](https://github.com/theopenfarm/openfarm.ing/commit/4e874b9)) _(by Chris)_
- **operations**: keep offsite backups recoverable from a stolen key ([f206bf1](https://github.com/theopenfarm/openfarm.ing/commit/f206bf1)) _(by Chris)_
- describe the checks, API and operations as they are now ([1c58757](https://github.com/theopenfarm/openfarm.ing/commit/1c58757)) _(by Chris)_
- **testing**: list the console chart tests ([66093ad](https://github.com/theopenfarm/openfarm.ing/commit/66093ad)) _(by Chris)_
- **replay**: describe replays, drone recordings and demo:fill ([e19adc7](https://github.com/theopenfarm/openfarm.ing/commit/e19adc7)) _(by Chris)_
- **drones**: describe how a drone connects and what is checked before a flight ([26194e3](https://github.com/theopenfarm/openfarm.ing/commit/26194e3)) _(by Chris)_
- **architecture**: count the two new models in the overview ([1f342ca](https://github.com/theopenfarm/openfarm.ing/commit/1f342ca)) _(by Chris)_
- **api**: name both battery transport numbers and refresh the site listings ([25ecb52](https://github.com/theopenfarm/openfarm.ing/commit/25ecb52)) _(by Chris)_
- **guide**: describe the corrected tank, noise, transport and animal space rules ([b64d57c](https://github.com/theopenfarm/openfarm.ing/commit/b64d57c)) _(by Chris)_
- **ops**: restore the snapshot from before the damage, and name the release to go back to ([ae8757a](https://github.com/theopenfarm/openfarm.ing/commit/ae8757a)) _(by Chris)_
- state the merged API size, and shorten the security page's description ([983515f](https://github.com/theopenfarm/openfarm.ing/commit/983515f)) _(by Chris)_
- list the account preference model, and refresh the discovery files ([32b1a8d](https://github.com/theopenfarm/openfarm.ing/commit/32b1a8d)) _(by Chris)_
- **api**: describe the account forms and the digest unsubscribe ([38ab841](https://github.com/theopenfarm/openfarm.ing/commit/38ab841)) _(by Chris)_
- **i18n**: keep the wording of the pass refusal ([a5b1ccf](https://github.com/theopenfarm/openfarm.ing/commit/a5b1ccf)) _(by Chris)_
- **security**: say how alerts are really sent ([4834860](https://github.com/theopenfarm/openfarm.ing/commit/4834860)) _(by Chris)_
- **agronomy**: say that every calculator on the page needs its deciding inputs ([e305fb8](https://github.com/theopenfarm/openfarm.ing/commit/e305fb8)) _(by Chris)_
- say what the zone, outbreak, CSP and billing endpoints read, and cover booking checks ([e8b091b](https://github.com/theopenfarm/openfarm.ing/commit/e8b091b)) _(by Chris)_
- list the folders that exist, and the gate sensor endpoint that does ([f8dfd7e](https://github.com/theopenfarm/openfarm.ing/commit/f8dfd7e)) _(by Chris)_
- **events**: say what the herd move listener does ([eb37f96](https://github.com/theopenfarm/openfarm.ing/commit/eb37f96)) _(by Chris)_
- **env**: list every variable the server reads in .env.example ([5a9a423](https://github.com/theopenfarm/openfarm.ing/commit/5a9a423)) _(by Chris)_
- **testing**: name every test file by area, and fail when one is left out ([47a6348](https://github.com/theopenfarm/openfarm.ing/commit/47a6348)) _(by Chris)_
- **agents**: map the repository as it is ([0ef1c9f](https://github.com/theopenfarm/openfarm.ing/commit/0ef1c9f)) _(by Chris)_
- count four sites and 24 commands, and keep the folder lists honest ([3c87f70](https://github.com/theopenfarm/openfarm.ing/commit/3c87f70)) _(by Chris)_
- **api**: say which zone and permit version is in force ([a739323](https://github.com/theopenfarm/openfarm.ing/commit/a739323)) _(by Chris)_
- **account**: describe how account deletion works ([e70ec37](https://github.com/theopenfarm/openfarm.ing/commit/e70ec37)) _(by Chris)_
- **catalog**: give fieldReport one doc comment ([c689b34](https://github.com/theopenfarm/openfarm.ing/commit/c689b34)) _(by Chris)_
- retake the interface screenshots and caption what they show ([72ca5e0](https://github.com/theopenfarm/openfarm.ing/commit/72ca5e0)) _(by Chris)_
- **ops**: describe the backup, restore-test and checkpoint commands as they run ([e22b97a](https://github.com/theopenfarm/openfarm.ing/commit/e22b97a)) _(by Chris)_
- **api**: say how many use cases a capability resolves ([4d38fd8](https://github.com/theopenfarm/openfarm.ing/commit/4d38fd8)) _(by Chris)_
- keep bold spans on one line so the markdown lint passes clean ([a1e192b](https://github.com/theopenfarm/openfarm.ing/commit/a1e192b)) _(by Chris)_
- **security**: drop the PGP key the policy inherited from the template ([b5b694f](https://github.com/theopenfarm/openfarm.ing/commit/b5b694f)) _(by Chris)_
- **changelog**: merge the two v1.0.0-rc.1 sections ([10b7842](https://github.com/theopenfarm/openfarm.ing/commit/10b7842)) _(by Chris)_
- **auth**: describe the login CSRF guard on the sign-in routes ([7e2cf40](https://github.com/theopenfarm/openfarm.ing/commit/7e2cf40)) _(by Chris)_
- **readme**: say what catalog:sync replaces instead of that it truncates ([1dc1801](https://github.com/theopenfarm/openfarm.ing/commit/1dc1801)) _(by Chris)_
- **api**: quote the current OpenAPI operation and path counts ([f7b810e](https://github.com/theopenfarm/openfarm.ing/commit/f7b810e)) _(by Chris)_
- say which endpoints are public and list the new command and job tests ([268bb1b](https://github.com/theopenfarm/openfarm.ing/commit/268bb1b)) _(by Chris)_
- **agents**: describe cloud/ as it is and add the project rules ([c44fd83](https://github.com/theopenfarm/openfarm.ing/commit/c44fd83)) _(by Chris)_

## 💄 Styles

- settle the lint findings from the merged branches ([cb62f90](https://github.com/theopenfarm/openfarm.ing/commit/cb62f90)) _(by Chris)_
- **integrations**: sort the classes of the rights list ([4c25c0d](https://github.com/theopenfarm/openfarm.ing/commit/4c25c0d)) _(by Chris)_

## ✅ Tests

- **native**: give the Mac window its size on a small screen ([ecb15b5](https://github.com/theopenfarm/openfarm.ing/commit/ecb15b5)) _(by Chris)_
- **native**: print the whole screen when a Mac app step fails ([9ca5d8f](https://github.com/theopenfarm/openfarm.ing/commit/9ca5d8f)) _(by Chris)_
- stop two tests failing by chance or after midnight ([75852e8](https://github.com/theopenfarm/openfarm.ing/commit/75852e8)) _(by Chris)_
- match hidden subscriber names and the watched-holding scorecard ([6d78e9c](https://github.com/theopenfarm/openfarm.ing/commit/6d78e9c)) _(by Chris)_
- **ci**: test the issue script where it lives now ([ce550b8](https://github.com/theopenfarm/openfarm.ing/commit/ce550b8)) _(by Chris)_
- **i18n**: notices follow the reader's language, tree forms keep values ([f172174](https://github.com/theopenfarm/openfarm.ing/commit/f172174)) _(by Chris)_
- **native**: print the app's log when the Mac app test fails ([c4e2bb7](https://github.com/theopenfarm/openfarm.ing/commit/c4e2bb7)) _(by Chris)_
- **native**: expect typographic quotes in the marked-detection notice ([9a88a9b](https://github.com/theopenfarm/openfarm.ing/commit/9a88a9b)) _(by Chris)_
- **native**: check the native strings exist in every language ([6d4784b](https://github.com/theopenfarm/openfarm.ing/commit/6d4784b)) _(by Chris)_
- **planning**: read page wording from the translations ([308dd02](https://github.com/theopenfarm/openfarm.ing/commit/308dd02)) _(by Chris)_
- **notifications**: cover inbox, push, Live Activities, and SW ([1ffdff1](https://github.com/theopenfarm/openfarm.ing/commit/1ffdff1)) _(by Chris)_
- **trees**: cover Atom feed, bulk dispatch, delivery confirm and search ([f7f27be](https://github.com/theopenfarm/openfarm.ing/commit/f7f27be)) _(by Chris)_
- **compliance**: add E2E tests and update regulatory docs ([f6a66e0](https://github.com/theopenfarm/openfarm.ing/commit/f6a66e0)) _(by Chris)_
- **compliance**: add E2E tests for exports, watchdog, and release ([17f2ee8](https://github.com/theopenfarm/openfarm.ing/commit/17f2ee8)) _(by Chris)_
- **trees**: cover emails, reconciliation job, calendar and JSON-LD ([2f5c963](https://github.com/theopenfarm/openfarm.ing/commit/2f5c963)) _(by Chris)_
- **trees**: cover renewals, CSV export, telemetry SVG and role nav ([bb36350](https://github.com/theopenfarm/openfarm.ing/commit/bb36350)) _(by Chris)_
- **trees**: add tree adoption, billing and signed-in nav tests ([9300c95](https://github.com/theopenfarm/openfarm.ing/commit/9300c95)) _(by Chris)_
- **agronomy**: file requests for the seed and water zone checks ([02263ef](https://github.com/theopenfarm/openfarm.ing/commit/02263ef)) _(by Chris)_
- **compliance**: add Round 7 EU statutory compliance unit tests ([3fc207b](https://github.com/theopenfarm/openfarm.ing/commit/3fc207b)) _(by Chris)_
- **api**: file two new calculator requests and drop a repeated count ([c25aa63](https://github.com/theopenfarm/openfarm.ing/commit/c25aa63)) _(by Chris)_
- **compliance**: add Round 6 EU statutory compliance unit tests ([b534648](https://github.com/theopenfarm/openfarm.ing/commit/b534648)) _(by Chris)_
- **agronomy**: file a request for each new compliance calculator ([c7bedf9](https://github.com/theopenfarm/openfarm.ing/commit/c7bedf9)) _(by Chris)_
- **planning**: expect the planner's new result heading ([e618428](https://github.com/theopenfarm/openfarm.ing/commit/e618428)) _(by Chris)_
- **compliance**: add Round 5 EU statutory compliance unit tests ([0139f1f](https://github.com/theopenfarm/openfarm.ing/commit/0139f1f)) _(by Chris)_
- **compliance**: add EU regulatory compliance unit test suite ([407c034](https://github.com/theopenfarm/openfarm.ing/commit/407c034)) _(by Chris)_
- **fleet**: expect the solar heading in plain words ([31357f7](https://github.com/theopenfarm/openfarm.ing/commit/31357f7)) _(by Chris)_
- **drone**: match the survey to its field revision ([2b52b63](https://github.com/theopenfarm/openfarm.ing/commit/2b52b63)) _(by Chris)_
- **drone**: damage the stored survey file where it is kept now ([583e5be](https://github.com/theopenfarm/openfarm.ing/commit/583e5be)) _(by Chris)_
- give every fixture its own app key ([4172a05](https://github.com/theopenfarm/openfarm.ing/commit/4172a05)) _(by Chris)_
- share the database fixture setup ([34452dc](https://github.com/theopenfarm/openfarm.ing/commit/34452dc)) _(by Chris)_
- name the Wave suites after what they cover ([32593c1](https://github.com/theopenfarm/openfarm.ing/commit/32593c1)) _(by Chris)_
- **surveys**: wait for the owned fields before reading the list ([12c85fb](https://github.com/theopenfarm/openfarm.ing/commit/12c85fb)) _(by Chris)_
- **planning**: wait for the field list to be filled before reading it ([2890813](https://github.com/theopenfarm/openfarm.ing/commit/2890813)) _(by Chris)_
- **drones**: expect a bearer header beside a sign-in cookie to need the CSRF token ([d09a4d2](https://github.com/theopenfarm/openfarm.ing/commit/d09a4d2)) _(by Chris)_
- **drones**: play a farmer and a drone through setup, flights and trouble ([ab0b0b7](https://github.com/theopenfarm/openfarm.ing/commit/ab0b0b7)) _(by Chris)_
- **herds**: check that a recounted drive is in the herd's history ([b483c8d](https://github.com/theopenfarm/openfarm.ing/commit/b483c8d)) _(by Chris)_
- **dashboard**: stop asking for the incident map that was taken off the page ([d90f2ac](https://github.com/theopenfarm/openfarm.ing/commit/d90f2ac)) _(by Chris)_
- bring the merged branches' tests in line with each other ([eec3737](https://github.com/theopenfarm/openfarm.ing/commit/eec3737)) _(by Chris)_
- **rescue**: compare refusals without their request ID ([c8f61e9](https://github.com/theopenfarm/openfarm.ing/commit/c8f61e9)) _(by Chris)_
- **dashboard**: cover the overview timer and who may ask for break-glass access ([c31c057](https://github.com/theopenfarm/openfarm.ing/commit/c31c057)) _(by Chris)_
- **dashboard**: give the review findings their holding ([3914f45](https://github.com/theopenfarm/openfarm.ing/commit/3914f45)) _(by Chris)_
- **scheduler**: follow the merged schedule, alert emails and digest rules ([3e80b07](https://github.com/theopenfarm/openfarm.ing/commit/3e80b07)) _(by Chris)_
- **account**: check the page after a digest unsubscribe ([942eae0](https://github.com/theopenfarm/openfarm.ing/commit/942eae0)) _(by Chris)_
- **pages**: pin that a capability page does not repeat itself ([b6880b8](https://github.com/theopenfarm/openfarm.ing/commit/b6880b8)) _(by Chris)_
- **account**: cover the account forms end to end ([2e4b539](https://github.com/theopenfarm/openfarm.ing/commit/2e4b539)) _(by Chris)_
- **flights**: type the refused days ([ef579ad](https://github.com/theopenfarm/openfarm.ing/commit/ef579ad)) _(by Chris)_
- **agronomy**: pin that half a position, reading, bee check or field block is refused ([b089ccd](https://github.com/theopenfarm/openfarm.ing/commit/b089ccd)) _(by Chris)_
- **weather**: pin that the stand-in forecast reports frost as not assessed ([ef763d9](https://github.com/theopenfarm/openfarm.ing/commit/ef763d9)) _(by Chris)_
- **security**: render the break-glass and PIN forms ([03f7e9f](https://github.com/theopenfarm/openfarm.ing/commit/03f7e9f)) _(by Chris)_
- **native**: cover the native write endpoints, refusals across holdings included ([0bc0c16](https://github.com/theopenfarm/openfarm.ing/commit/0bc0c16)) _(by Chris)_

## 👷 Build System

- **typecheck**: typecheck the release scripts in cloud/ ([33dbdfc](https://github.com/theopenfarm/openfarm.ing/commit/33dbdfc)) _(by Chris)_

## 💚 Continuous Integration

- **native**: fetch the engine with the Mac's own Git ([3b6ff02](https://github.com/theopenfarm/openfarm.ing/commit/3b6ff02)) _(by Chris)_
- run the checks, tests and advisories as separate watched jobs ([26fe6f0](https://github.com/theopenfarm/openfarm.ing/commit/26fe6f0)) _(by Chris)_
- refresh the discovery files, and give two tests what a clean runner lacks ([a593f69](https://github.com/theopenfarm/openfarm.ing/commit/a593f69)) _(by Chris)_
- **release**: deliver only when both builds reported success ([d5e2903](https://github.com/theopenfarm/openfarm.ing/commit/d5e2903)) _(by Chris)_
- build the tagged commit, install first, run checks in parallel and roll back partial deploys ([8ff9c6f](https://github.com/theopenfarm/openfarm.ing/commit/8ff9c6f)) _(by Chris)_
- **security**: flag integrity-watched files a pull request changes ([37bb54c](https://github.com/theopenfarm/openfarm.ing/commit/37bb54c)) _(by Chris)_
- **release**: pin the Pantry action to the same commit as every other workflow ([85d530a](https://github.com/theopenfarm/openfarm.ing/commit/85d530a)) _(by Chris)_
- **deploy**: require the SSH key and Hetzner token before deploying ([1e0e658](https://github.com/theopenfarm/openfarm.ing/commit/1e0e658)) _(by Chris)_
- **boot**: boot the bundles after the same release steps production runs ([97c96b1](https://github.com/theopenfarm/openfarm.ing/commit/97c96b1)) _(by Chris)_
- fail when the committed discovery files are stale ([9a46952](https://github.com/theopenfarm/openfarm.ing/commit/9a46952)) _(by Chris)_
- reuse Bun's package cache and the built drone worker between runs ([76890a3](https://github.com/theopenfarm/openfarm.ing/commit/76890a3)) _(by Chris)_
- **deps**: run CI on buddy-bot pull requests and keep its token to its own steps ([63dcbc5](https://github.com/theopenfarm/openfarm.ing/commit/63dcbc5)) _(by Chris)_
- deploy from a manual run only when it is on main ([018d787](https://github.com/theopenfarm/openfarm.ing/commit/018d787)) _(by Chris)_
- **release**: build a release only from a commit CI passed on main ([b3915cb](https://github.com/theopenfarm/openfarm.ing/commit/b3915cb)) _(by Chris)_
- **release**: refuse to release unsigned or without the iOS build ([b6a1b1d](https://github.com/theopenfarm/openfarm.ing/commit/b6a1b1d)) _(by Chris)_
- **security**: renew security.txt from a monthly workflow before it expires ([0b6dd12](https://github.com/theopenfarm/openfarm.ing/commit/0b6dd12)) _(by Chris)_
- **release**: pin pantry and zig-js, and bound the remaining jobs ([6d5eff5](https://github.com/theopenfarm/openfarm.ing/commit/6d5eff5)) _(by Chris)_
- **buddy-bot**: grant the update job read access to Actions, not write ([d9816bf](https://github.com/theopenfarm/openfarm.ing/commit/d9816bf)) _(by Chris)_
- drop the unused id-token permission from the deploy job ([cfd2bae](https://github.com/theopenfarm/openfarm.ing/commit/cfd2bae)) _(by Chris)_
- pin actions/checkout to the v6.1.0 commit ([e1d53fe](https://github.com/theopenfarm/openfarm.ing/commit/e1d53fe)) _(by Chris)_
- build the docs the way the deploy does and prove pages were written ([1753d96](https://github.com/theopenfarm/openfarm.ing/commit/1753d96)) _(by Chris)_
- typecheck the test suite and repo scripts ([f26d1a1](https://github.com/theopenfarm/openfarm.ing/commit/f26d1a1)) _(by Chris)_
- cold-boot the production bundles before deploying, and smoke-test after ([6de0dd1](https://github.com/theopenfarm/openfarm.ing/commit/6de0dd1)) _(by Chris)_

## 🔧 Chores

- **deps**: move to bun-query-builder 0.6.17 ([5ea85d1](https://github.com/theopenfarm/openfarm.ing/commit/5ea85d1)) _(by Chris)_
- **check**: run the quick contract tests before every push ([08f2ae0](https://github.com/theopenfarm/openfarm.ing/commit/08f2ae0)) _(by Chris)_
- **email**: keep initial password policy for chris mailbox ([9454d2c](https://github.com/theopenfarm/openfarm.ing/commit/9454d2c)) _(by Chris)_
- **deps**: upgrade stacks to 0.76.8 and adopt payments core helpers ([eadefe3](https://github.com/theopenfarm/openfarm.ing/commit/eadefe3)) _(by Chris)_
- **framework**: refresh the managed config and types from 0.76.5 ([98b2190](https://github.com/theopenfarm/openfarm.ing/commit/98b2190)) _(by Chris)_
- **buddy**: refresh the launcher and bootstrap from stacks 0.76.5 ([6bef824](https://github.com/theopenfarm/openfarm.ing/commit/6bef824)) _(by Chris)_
- ignore the agent skills setup:ai generates ([a83dde7](https://github.com/theopenfarm/openfarm.ing/commit/a83dde7)) _(by Chris)_
- **deps**: move to stacks 0.76.5 ([752d5a3](https://github.com/theopenfarm/openfarm.ing/commit/752d5a3)) _(by Chris)_
- **content**: refresh demo figures, share cards and site index ([0e2af58](https://github.com/theopenfarm/openfarm.ing/commit/0e2af58)) _(by Chris)_
- **lint**: keep request types when fixing ([f2633be](https://github.com/theopenfarm/openfarm.ing/commit/f2633be)) _(by Chris)_
- **deps**: move to stacks 0.76.2, stx 0.2.1078 and bunpress 0.2.43 ([96d2f43](https://github.com/theopenfarm/openfarm.ing/commit/96d2f43)) _(by Chris)_
- **commands**: give four checks names Stacks does not use itself ([6b55180](https://github.com/theopenfarm/openfarm.ing/commit/6b55180)) _(by Chris)_
- **security**: record the reviewed staff gates in the integrity baseline ([59cb656](https://github.com/theopenfarm/openfarm.ing/commit/59cb656)) _(by Chris)_
- **discovery**: regenerate the public discovery files ([010bced](https://github.com/theopenfarm/openfarm.ing/commit/010bced)) _(by Chris)_
- list the photo picker helper among the auto-imports ([7a0e7cc](https://github.com/theopenfarm/openfarm.ing/commit/7a0e7cc)) _(by Chris)_
- log or explain every error that was swallowed silently ([163ce22](https://github.com/theopenfarm/openfarm.ing/commit/163ce22)) _(by Chris)_
- list the file picker helper among the auto-imports ([ea2d594](https://github.com/theopenfarm/openfarm.ing/commit/ea2d594)) _(by Chris)_
- **types**: rebuild the generated lists after merging the improvement branches ([ab77eb4](https://github.com/theopenfarm/openfarm.ing/commit/ab77eb4)) _(by Chris)_
- **deps**: move fast-uri to 3.1.9 for its seven advisories ([33df0eb](https://github.com/theopenfarm/openfarm.ing/commit/33df0eb)) _(by Chris)_
- **types**: list the new model and actions for auto-import ([52e993f](https://github.com/theopenfarm/openfarm.ing/commit/52e993f)) _(by Chris)_
- **types**: regenerate the database types ([c67f33a](https://github.com/theopenfarm/openfarm.ing/commit/c67f33a)) _(by Chris)_
- **docs**: regenerate the public discovery files ([594daaf](https://github.com/theopenfarm/openfarm.ing/commit/594daaf)) _(by Chris)_
- **lint**: reject var and lint the test fixtures ([21e038a](https://github.com/theopenfarm/openfarm.ing/commit/21e038a)) _(by Chris)_
- **security**: record the reviewed server header rules in the integrity baseline ([2d55b85](https://github.com/theopenfarm/openfarm.ing/commit/2d55b85)) _(by Chris)_
- **geo**: remove the unused extractXmlTagBodies helper ([9544cee](https://github.com/theopenfarm/openfarm.ing/commit/9544cee)) _(by Chris)_
- remove the template's counter functions ([184832e](https://github.com/theopenfarm/openfarm.ing/commit/184832e)) _(by Chris)_
- **cloud**: drop the template's staging and development environments ([0a12050](https://github.com/theopenfarm/openfarm.ing/commit/0a12050)) _(by Chris)_
- **cloud**: remove the Dockerfile that could not run the app ([8669bc2](https://github.com/theopenfarm/openfarm.ing/commit/8669bc2)) _(by Chris)_
- **discovery**: list GET /api/csrf in llms.txt ([6325583](https://github.com/theopenfarm/openfarm.ing/commit/6325583)) _(by Chris)_
- **auto-imports**: export the agronomy text and API domain types ([3cfb411](https://github.com/theopenfarm/openfarm.ing/commit/3cfb411)) _(by Chris)_
- **discovery**: refresh the committed llms index ([73adbe8](https://github.com/theopenfarm/openfarm.ing/commit/73adbe8)) _(by Chris)_
- **newsletter**: drop the database import the purge no longer uses ([5c2813c](https://github.com/theopenfarm/openfarm.ing/commit/5c2813c)) _(by Chris)_
- **security**: record the reviewed server config in the integrity baseline ([f7e75fe](https://github.com/theopenfarm/openfarm.ing/commit/f7e75fe)) _(by Chris)_
- **assets**: regenerate the share cards from the current copy ([7a42584](https://github.com/theopenfarm/openfarm.ing/commit/7a42584)) _(by Chris)_
- **deps**: pin buddy-bot as an exact dev dependency ([431e012](https://github.com/theopenfarm/openfarm.ing/commit/431e012)) _(by Chris)_
- **cloud**: remove the AWS-only blocks from the Hetzner deploy config ([b9030c2](https://github.com/theopenfarm/openfarm.ing/commit/b9030c2)) _(by Chris)_
- **env**: bring .env.example in line with what the app reads ([10ff675](https://github.com/theopenfarm/openfarm.ing/commit/10ff675)) _(by Chris)_
- **deps**: remove the stx version overrides ([384407e](https://github.com/theopenfarm/openfarm.ing/commit/384407e)) _(by Chris)_
- **deps**: drop the template's hello-world workspaces ([5cedcac](https://github.com/theopenfarm/openfarm.ing/commit/5cedcac)) _(by Chris)_
- **github**: remove the Probot stale config and the template's blog link ([b93743e](https://github.com/theopenfarm/openfarm.ing/commit/b93743e)) _(by Chris)_
- **discovery**: regenerate llms.txt for the current API ([e47097c](https://github.com/theopenfarm/openfarm.ing/commit/e47097c)) _(by Chris)_
- **security**: record the reviewed server config in the integrity baseline ([32b8356](https://github.com/theopenfarm/openfarm.ing/commit/32b8356)) _(by Chris)_
- **auto-imports**: register the use-case rail functions ([4e10c1a](https://github.com/theopenfarm/openfarm.ing/commit/4e10c1a)) _(by Chris)_
- **security**: record the reviewed server config in the integrity baseline ([53500a1](https://github.com/theopenfarm/openfarm.ing/commit/53500a1)) _(by Chris)_
- **deps**: match buddy-bot's strategy to the workflow and skip framework manifests ([5357656](https://github.com/theopenfarm/openfarm.ing/commit/5357656)) _(by Chris)_
- **cloud**: remove the unused AWS serverless deploy class ([002d607](https://github.com/theopenfarm/openfarm.ing/commit/002d607)) _(by Chris)_
- **cloud**: drop the AWS template examples from the deploy config ([62d4f1a](https://github.com/theopenfarm/openfarm.ing/commit/62d4f1a)) _(by Chris)_
- **lint**: skip the build entry points buddy generates ([2fc9562](https://github.com/theopenfarm/openfarm.ing/commit/2fc9562)) _(by Chris)_
- **assets**: remove an aerial thumbnail nothing references ([6240e36](https://github.com/theopenfarm/openfarm.ing/commit/6240e36)) _(by Chris)_
- **site**: describe the theme and dismiss scripts where they live ([ba8ec57](https://github.com/theopenfarm/openfarm.ing/commit/ba8ec57)) _(by Chris)_

## ⏪ Reverts

- **agronomy**: leave the habitat share to the shared eco-scheme rule on the other agronomy branch ([70185bb](https://github.com/theopenfarm/openfarm.ing/commit/70185bb)) _(by Chris)_

## Contributors

- _Chris_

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

- **images**: add 720w mobile WebP variants and responsive srcset across marketing views ([f93ee87](https://github.com/theopenfarm/openfarm.ing/commit/f93ee87)) _(by Chris)_
- **team**: index delegated grants by email ([1bfb020](https://github.com/theopenfarm/openfarm.ing/commit/1bfb020)) _(by Chris)_
- **frontend**: split console and playground CSS bundles and harden cache and SW headers ([4be07cb](https://github.com/theopenfarm/openfarm.ing/commit/4be07cb)) _(by Chris)_
- **images,i18n**: add WebP siblings with <picture> fallbacks and localized metadata on marketing views ([5c9b1d5](https://github.com/theopenfarm/openfarm.ing/commit/5c9b1d5)) _(by Chris)_
- **herding**: optimize SpatialGrid, acoustics, distress, CBF, and sim hot loops (~1.8x faster cold runs, 40% lower RSS) ([f618dc3](https://github.com/theopenfarm/openfarm.ing/commit/f618dc3)) _(by Chris)_
- **site**: optimize Lighthouse performance, contrast, a11y and favicon ([e870b89](https://github.com/theopenfarm/openfarm.ing/commit/e870b89)) _(by Chris)_
- import the production server directly ([d8bad96](https://github.com/theopenfarm/openfarm.ing/commit/d8bad96)) _(by Chris <chrisbreuer93@gmail.com>)_
- bypass the CLI in production ([a81cf8a](https://github.com/theopenfarm/openfarm.ing/commit/a81cf8a)) _(by Chris <chrisbreuer93@gmail.com>)_
- use a dedicated production server ([7abe76b](https://github.com/theopenfarm/openfarm.ing/commit/7abe76b)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cloud**: use bodyless monitoring probes ([39a589e](https://github.com/theopenfarm/openfarm.ing/commit/39a589e)) _(by Chris <chrisbreuer93@gmail.com>)_
- **cloud**: adopt event-driven dashboard workers ([409e5de](https://github.com/theopenfarm/openfarm.ing/commit/409e5de)) _(by Chris <chrisbreuer93@gmail.com>)_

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
- theme the documentation in Open Farming's colours ([4eac489](https://github.com/theopenfarm/openfarm.ing/commit/4eac489)) _(by Chris <chrisbreuer93@gmail.com>)_
- photograph the interface and put the pictures in the documentation ([9d9eb87](https://github.com/theopenfarm/openfarm.ing/commit/9d9eb87)) _(by Chris <chrisbreuer93@gmail.com>)_
- replace the framework boilerplate with Open Farming's own documentation ([f407d7a](https://github.com/theopenfarm/openfarm.ing/commit/f407d7a)) _(by Chris <chrisbreuer93@gmail.com>)_
- note that imagery bounds need the equals form ([9b54478](https://github.com/theopenfarm/openfarm.ing/commit/9b54478)) _(by Chris <chrisbreuer93@gmail.com>)_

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
- cover the field map imagery layer ([53f922c](https://github.com/theopenfarm/openfarm.ing/commit/53f922c)) _(by Chris <chrisbreuer93@gmail.com>)_
- **og**: keep every page's share card honest ([5214399](https://github.com/theopenfarm/openfarm.ing/commit/5214399)) _(by Chris <chrisbreuer93@gmail.com>)_

## 💚 Continuous Integration

- **release**: add Pantry desktop publisher script and guard App Store delivery check ([d2358f8](https://github.com/theopenfarm/openfarm.ing/commit/d2358f8)) _(by Chris)_
- **buddy-bot**: use Bun for setup and CLI execution ([edb82c1](https://github.com/theopenfarm/openfarm.ing/commit/edb82c1)) _(by Chris)_
- run Pantry tool setup under checksum-pinned Bun ([f1439f2](https://github.com/theopenfarm/openfarm.ing/commit/f1439f2)) _(by Chris)_
- **release**: provision Bun with Pantry for macOS and iOS ([e65f787](https://github.com/theopenfarm/openfarm.ing/commit/e65f787)) _(by Chris)_
- **release**: add Pantry registry, TestFlight, and v1.0.0-rc.1 native release pipeline ([e7b281a](https://github.com/theopenfarm/openfarm.ing/commit/e7b281a)) _(by Chris)_
- drop the framework's own workflows from a userland app ([1dfa454](https://github.com/theopenfarm/openfarm.ing/commit/1dfa454)) _(by Chris <chrisbreuer93@gmail.com>)_
- pin the pantry action to the build that retries a dropped socket ([f055ded](https://github.com/theopenfarm/openfarm.ing/commit/f055ded)) _(by Chris <chrisbreuer93@gmail.com>)_
- make the pipeline test this application, not the framework ([d57109f](https://github.com/theopenfarm/openfarm.ing/commit/d57109f)) _(by Chris <chrisbreuer93@gmail.com>)_
- **deploy**: give the push-to-deploy job the credentials it needs ([f58eeea](https://github.com/theopenfarm/openfarm.ing/commit/f58eeea)) _(by Chris <chrisbreuer93@gmail.com>)_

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
