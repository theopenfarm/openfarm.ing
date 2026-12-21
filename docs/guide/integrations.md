---
description: "Connecting Open Farming to EU farm portals (InVeKoS, FIONA, ELAN, iBALIS), alarm control rooms, Agrirouter and farm teams, without sharing database access."
---

# Integrations, Live Streams, Team Access & Parcel Imports

Open Farming connects cleanly with European farm portals (`InVeKoS`, `FIONA`, `ELAN`, `iBALIS`), VdS alarm control rooms, Agrirouter / FMIS software, and multi-person farm teams without exposing raw database credentials or weakening multi-tenant isolation.

## IACS / InVeKoS GeoJSON & KML parcel import (`/dashboard/fields`)

Paste or post a GeoJSON `Polygon` / `FeatureCollection` or KML `<Polygon>` to `POST /api/dashboard/fields/import-geo`. The importer:

1. Validates WGS84 bounds and rejects self-intersecting (bowtie) geometries or oversized vertex rings (`> 500` vertices).
2. Computes geodesic parcel area in hectares and WGS84 centroid coordinates.
3. Projects the boundary into normalized `[0..1]` field space for Open Farming maps, survey previews, and herding corridors.

## Holding-scoped Live Operations Stream (`GET /api/stream/holding`)

Authenticated holding owners can subscribe to a zero-dependency Server-Sent Events (SSE) stream delivering real-time security alerts, operating mode changes, Emergency Fleet Halts, and herding state changes.

- Supports `Last-Event-ID` reconnect replay from a bounded 50-event per-holding ring buffer.
- Emits 25-second `: keep-alive` comments for rural LTE NAT traversal.
- Enforces a cap of 25 concurrent streams per holding, and 5 per account or API key on one holding (`HTTP 429` if exceeded).

## Signed outbound webhooks (`/dashboard/integrations`)

Register HTTPS webhooks via `POST /api/integrations/webhooks` for events including `incident.created`, `incident.escalated`, `emergency.halt`, `security.mode_changed`, `flight.completed`, `prescription.ready`, `herd_move.aborted`, and `sensor.offline`.

- **SSRF protection:** Rejects non-HTTPS, loopback (`127.0.0.1`, `::1`), RFC 1918 (`10/8`, `172.16/12`, `192.168/16`), link-local (`169.254/16`), `.local`, and `.internal` URLs.
- **HMAC-SHA256 dual-secret rotation:** Signs every payload with `X-OpenFarming-Timestamp` and `X-OpenFarming-Signature: v1=<hex>[,v1_prev=<hex>]` so receivers can rotate secrets with zero downtime.
- **Automatic circuit-breaker pause:** Endpoints failing 5 consecutive deliveries are automatically paused with a recorded reason in the delivery ledger.

## Scoped machine API keys (`of_live_...`)

Mint least-privilege machine tokens from `/dashboard/integrations` or `POST /api/account/api-keys` scoped to `edge:ingest`, `fmis:read`, `prescriptions:read`, `security:read`, `calendar:read`, or `fleet:read`. Only the display prefix and SHA-256 hash are stored; rotation preserves a 60-minute overlap grace window for unattended edge docks.

## Multi-user farm team delegation (`/dashboard/team`)

Grant explicit, optional field-scoped and time-bounded roles to collaborators:

| Role | Permitted operations |
|---|---|
| `owner` | Full holding administration |
| `co_manager` | Fields, flights, detections, herding authorisation, security, sustainability, fleet |
| `agronomist` | Read fields & sustainability, triage detections, download signed prescriptions |
| `contractor` | Field-scoped read access to flights, signed ISOXML prescriptions, and fleet summary |
| `night_watch` | Security console read/respond and Fleet Emergency Halt |

## OpenAPI 3.1 explorer (`/api-docs`)

Visit [https://openfarm.ing/api-docs](https://openfarm.ing/api-docs) or fetch `GET /api/openapi.json` (`ETag` cached) for the complete machine-readable HTTP contract.

## Crash-safe SQLite persistence & scoped Bearer auth

All operational registries (webhooks, delivery receipts, alert routing, scoped `of_live_...` API keys, delegated team grants, Kitzrettung rescue confirmations, `Idempotency-Key` records, and job heartbeats) persist in `operational_kv_store` (`0000000167-create-wave6-operational-tables.sql`) so state survives deploys and restarts cleanly.

Machine clients authenticate directly with `Authorization: Bearer of_live_...` or `X-API-Key: of_live_...` on `POST /api/security/triggers` and `POST /api/security/heartbeats` (`edge:ingest`), `GET /api/security` (`security:read`), `GET /api/prescriptions/{fieldId}/isoxml` (`prescriptions:read`), `GET /api/fleet/summary` (`fleet:read`), and `GET /api/calendar/holding.ics` (`calendar:read`), receiving standard `X-RateLimit-*` quota headers.

## EU U-Space (ED-269) & First-Responder (`Feuerwehr`) emergency passes

- **`POST /api/security/uspace-check`:** Evaluates EUROCAE ED-269 European U-Space geographical zone JSON (`PROHIBITED`, `REQ_AUTHORISATION`, `CONDITIONAL`) against flight coordinates and reports maximum AGL ceilings.
- **`POST /api/security/emergency-pass` & `GET /api/security/emergency-pass/{token}`:** Issues a pass (4 hours by default, up to 12) for the fire brigade (`Feuerwehr`), an emergency vet or the police, opened at `/emergency/{token}`. It shows the gate the farmer named with its coordinates, and the farmer's own notes on water, the chemical store and battery isolation; a note left empty shows as not recorded. The pass is stored, so `POST /api/security/emergency-pass/{passId}/revoke` ends it early and erasing the holding removes it.

## Flight black-box logbook & Regional Rural-Watch advisories

- **`GET/POST /api/fleet/blackbox`:** Ingests post-flight drone/rover telemetry summaries (accepting `edge:ingest` scoped API keys), flags voltage sag (`> 0.35 V/cell`), ESC thermal delta (`> 14 C`), RMS vibration (`> 35 m/s^2`), and RTK fix loss (`> 15%`), and seals SHA-256 `EASA AMC1 UAS.SPEC.050` logbook records in SQLite, one row per flight. Every entry is kept for the operator's three years (Reg. (EU) 2019/947 UAS.SPEC.050(1)(g) and EASA's AMC), and on a holding with an owner for up to ten; no number of later flights pushes one out.
- **`GET/POST /api/security/regional-advisory`:** Neighbourhood advisories kept for 7 days in precision-5 Geohash cells (~4.9 km, read as 9-cell neighbourhoods). Posting needs `security:write` on a holding, and an advisory is placed within 10 km of one of that holding's mapped fields, never at an arbitrary point. Emails, phone numbers and number plates are removed; the rest of the text is shared as written. Each holding keeps at most 3 live advisories per cell, so one holding cannot push out its neighbours' warnings.

## Zero-Trust Edge Hardware, Battery ADR UN3481 & Maschinenring Tickets

- **Zero-Trust Edge Onboarding (`GET /api/security/devices`, `POST /api/security/devices/bootstrap`, `/enroll`, `/rotate`):** Replaces static shared secrets with 15-minute single-use `of_boot_...` bootstrap tokens, Ed25519 challenge-response proof of possession, SHA-256 SPKI fingerprint pinning, dual-key rotation grace windows, and instant revocation.
- **LiPo Battery SoH & ADR UN3481 Manifest (`POST /api/fleet/battery-adr`):** Predicts pack State-of-Health from cycle count, measured capacity, and cell internal resistance (`mOhm`), blocks swollen/damaged packs under ADR SV 376, and emits an ADR Special Provision 188 / UN3481 road-transport manifest.
- **Maschinenring Contractor Work Tickets (`GET/POST /api/fleet/contractor-tickets`, `POST /api/fleet/contractor-tickets/complete`):** Dispatches scoped custom-contractor jobs, verifies geotagged completion with SHA-256 proof-of-work receipts, and exports formula-safe CSV billing sheets.
- **Agri-PV & `EPEX SPOT` Energy Optimizer (`POST /api/fleet/energy-optimize`):** Schedules deferrable farm electrical loads (drone docks, grain dryers, pumps, cold stores) into cheapest PV surplus and hourly EPEX SPOT slots while preserving a >= 40% emergency security UPS reserve. Send the holding's `loads`, hourly `slots` (price and solar surplus) and `upsBatterySocPct`; none is assumed. Savings are against the same loads started at the window's first hour at the same prices, and each load uses its exact energy, a part hour included. A load longer than the window, or shed for the UPS reserve, is returned with an `unscheduledReason`.
- **Native Desktop & iOS Parity (`resources/native/openfarm-client.ts`, `resources/native/mobile/Briefing.stx`):** Native apps fetch live cited morning briefings, PHI/REI & TAMG clearances, anonymized Regional Watch advisories, and 4-hour Feuerwehr emergency passes.
- **ISOBUS Machinery Efficiency (`POST /api/fleet/machinery-efficiency`):** Evaluates tractor wheel slip (> 15%), CTIS field tire-pressure reduction, idle ratio, and combine sieve/walker grain loss (> 1.5% EUR/ha impact).
- **Multi-Field Swarm Route & Crosswind Track Planner (`POST /api/fleet/swarm-route`):** Sequences multi-field drone visits via nearest-neighbor + 2-opt TSP refinement, estimates battery swaps, and computes crosswind-aligned track headings.

## Auto-Generated TypeScript SDK, SIEM, DPoP, Macaroons & Supply-Chain Integrity

- **Zero-Dependency TypeScript Client SDK (`GET /api/sdk/typescript`):** Generated live from `buildOpenApi31Spec()` with `ETag` caching so external FMIS, ERP, and tractor-terminal integrators always get a strictly typed client covering every registered endpoint.
- **SIEM & Observability Feeds (`GET /api/security/siem/export`, `GET /api/security/slo-quota`):** Streams holding audit trails as OCSF v1.1 NDJSON or ArcSight CEF and exposes rolling SLO availability and holding quota utilization.
- **Sender-Constrained Tokens & Offline Delegation (`POST /api/security/dpop-verify`, `POST /api/security/macaroon`, `POST /api/security/secret-leases`):** Supports RFC 9449 Ed25519 DPoP proof-of-possession, offline-attenuable contractor Macaroons (`parcel=...`, `action=...`, `expires_before=...`), and prefix-revocable ephemeral secret leases.
- **Detached JWS, Envelope KMS & Signed Receipts (`POST /api/security/detached-jws`, `POST /api/security/envelope-kms`, `POST /api/security/signed-receipt`):** Signs large ISOXML and chunked orthomosaic manifests via RFC 7797 detached Ed25519 JWS, wraps evidence blobs with AES-256-GCM KEK/DEK envelope encryption, and issues chained non-repudiation action receipts.
- **EU CRA SBOM, SLSA Provenance, K-Anonymity & RFC 8594 Sunsets (`GET /api/security/sbom`, `POST /api/security/slsa-attest`, `POST /api/security/coop-benchmarks`, `GET /api/security/policy-sunsets`):** Publishes CycloneDX v1.5 SBOMs, verifies Ed25519 SLSA v1.0 provenance, protects cooperative benchmarks with `k >= 5` + Laplace differential privacy, and emits RFC 8594 `Sunset`/`Deprecation` schedules.
