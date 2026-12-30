---
description: "Connecting Open Farming to EU farm portals (InVeKoS, FIONA, ELAN, iBALIS), alarm control rooms, Agrirouter and farm teams, without sharing database access."
---

# Integrations, Live Streams, Team Access & Parcel Imports

Open Farming connects cleanly with European farm portals (`InVeKoS`, `FIONA`, `ELAN`, `iBALIS`), VdS alarm control rooms, Agrirouter / FMIS software, and multi-person farm teams without exposing raw database credentials or weakening multi-tenant isolation.

## IACS / InVeKoS GeoJSON & KML parcel import (`/dashboard/fields`)

Paste or post a GeoJSON `Polygon` / `FeatureCollection` or KML `<Polygon>` to `POST /api/dashboard/fields/import-geo`. The importer:

1. Validates WGS84 bounds and rejects self-intersecting (bowtie) geometries or oversized vertex rings (`> 500` vertices).
2. Computes geodesic parcel area in hectares and WGS84 centroid coordinates.
3. Leaves out a parcel the holding already has, whatever order its corners are in, and names it under `skipped`, so the same file can be sent again.
4. Projects the boundary into normalized `[0..1]` field space for Open Farming maps, survey previews, and herding corridors.

## Holding-scoped Live Operations Stream (`GET /api/stream/holding`)

Everybody with a role on the holding can open a Server-Sent Events (SSE) stream.
What it carries follows the role: security events need `security:read`, herd moves
`herding:read`, flights `flights:read`, tree orders `fields:write`. Somebody whose
access is limited to some fields hears only what is addressed to them, because
these events concern the whole holding. A lone worker always sees their own shift.
`?lang=en|de|nl` picks the language of Live Activity texts; without it, the
language of the account is used.

- Supports reconnect replay via the `Last-Event-ID` header or `?lastEventId=` query parameter from a bounded 50-event per-holding ring buffer.
- Sends `retry: 5000` and 25-second `: keep-alive` comments for rural LTE NAT traversal, with a 15-minute per-connection cap ending in `: reconnect-required`.
- Enforces a cap of 25 concurrent streams per holding, and 5 per account or API key on one holding (`HTTP 429` if exceeded).

```text
retry: 5000
id: 42
event: security.mode_changed
data: {"farmId":1,"mode":"night_armed","at":"2026-04-18T21:00:00.000Z"}

: keep-alive
```

## Signed outbound webhooks (`/dashboard/integrations`)

Register HTTPS webhooks via `POST /api/integrations/webhooks` for all events (`*`) or any of these:

| Event | Sent when |
|---|---|
| `incident.created` | A critical or high security incident is raised |
| `incident.updated` | An incident's record changes in another way: a response, or a legal hold |
| `incident.escalated` | An incident is passed to the control room, by a person or because nobody answered |
| `incident.resolved`, `incident.dismissed` | An incident is closed |
| `emergency.halt` | The Fleet Emergency Halt is used |
| `security.mode_changed` | The operating mode changes |
| `perimeter.zone_updated` | A perimeter zone's settings change without a mode change |
| `flight.completed` | A drone finishes a flight, a herd drive included |
| `herd_move.aborted`, `herd_move.overdue` | A herd move is stopped, or a drive never reported back |
| `herd.animals_missing` | A head count found fewer animals than the herd should have |
| `sensor.offline` | Sensors went quiet |
| `lone_worker.overdue` | A lone worker missed a check-in |

A webhook registered without a list of events gets `incident.created`, `incident.escalated`, `emergency.halt`, `lone_worker.overdue`, `herd_move.aborted`, `herd_move.overdue`, `herd.animals_missing` and `sensor.offline`. When a webhook is paused, because deliveries kept failing or because the person who set it up left the holding, its waiting deliveries are dropped and the owner is told by email. It stays paused until somebody who may manage webhooks resumes it.

- **SSRF & transport guards:** Requires standard HTTPS port 443 (`fetchPublicUrl`), rejects embedded URL credentials, loopback (`127.0.0.1`, `::1`), RFC 1918 (`10/8`, `172.16/12`, `192.168/16`), CGNAT (`100.64/10`), link-local (`169.254/16`), `.local`, `.internal`, and DNS rebinding. Each holding can register up to 12 webhooks.
- **HMAC-SHA256 & RFC 9421/9530 signatures:** Every delivery includes `X-OpenFarming-Event`, `X-OpenFarming-Delivery`, `X-OpenFarming-Timestamp`, `X-OpenFarming-Signature: v1=<hex>[,v1_prev=<hex>]`, RFC 9530 `Content-Digest`, and RFC 9421 `Signature-Input` / `Signature`. Rotating a secret keeps the previous secret active for a 24-hour overlap window (`previousSecretExpiresAt`) so receivers roll over with zero downtime.

```ts
import { createHmac, timingSafeEqual } from 'node:crypto'

export function verifyOpenFarmingWebhook(rawBody: string, headers: Headers, secret: string): boolean {
  const ts = headers.get('x-openfarming-timestamp') ?? ''
  const sigHeader = headers.get('x-openfarming-signature') ?? ''
  const expected = createHmac('sha256', secret).update(`${ts}.${rawBody}`).digest('hex')
  const candidates = sigHeader.split(',').map(part => part.split('=')[1]).filter(Boolean) as string[]
  return candidates.some(hex => hex.length === expected.length && timingSafeEqual(Buffer.from(hex), Buffer.from(expected)))
}
```
- **Retries:** A delivery that is not accepted is repeated up to nine more times over about nine hours. Every attempt of one delivery carries the same `X-OpenFarming-Delivery` id, so a receiver can drop a repeat.
- **Automatic pause and resume:** An endpoint is paused after 5 different deliveries in a row fail. **Resume** switches it on again, and so does a live test the endpoint accepts. The ledger keeps the reason for the pause and the result of each attempt.
- **Who set it up:** A webhook is paused when the person who set it up may no longer manage the holding's webhooks: at once when their access is revoked, within a day when it runs out. Whoever may manage webhooks can check the address and resume it, and answers for it from then on.
- **Secrets at rest:** Signing secrets are encrypted with the application key. Secrets saved before that are encrypted on the next run of `DeliverAlerts`.
- **Control room:** The control-room webhook under Farm security uses the same signature with a secret of its own, which the owner can show on this page after confirming their password or code.

## Alert routing (`/dashboard/integrations`)

`POST /api/integrations/alert-routing` saves `quiet_start` and `quiet_end` (`HH:MM`), `deputy_email`, `deputy_phone`, `escalate_minutes` (1 to 60) and `locale` (`en`, `de` or `nl`). A field left out keeps its value. The deputy is alerted by email only. [Who is told](/guide/farm-security#who-is-told) describes the order.

## Scoped machine API keys (`of_live_...`)

Mint least-privilege machine tokens from `/dashboard/integrations` or `POST /api/account/api-keys` scoped to any of the 10 supported scopes: `edge:ingest`, `fmis:read`, `fmis:write`, `prescriptions:read`, `security:read`, `security:write`, `calendar:read`, `fleet:read`, `fleet:write`, and `flights:write`. Each holding may hold up to 25 active keys (default expiry 90 days, maximum 365 days). Only the display prefix and SHA-256 hash are stored; rotation preserves a 60-minute overlap grace window for unattended edge docks. Creating or rotating a key needs a password or code given in this session within the last 5 minutes (`403` with `step_up_required` otherwise, see [Farm security](/guide/farm-security)). A key that ended is listed for another year.

## Multi-user farm team delegation (`/dashboard/team`)

Grant explicit, optional field-scoped and time-bounded roles to collaborators:

| Role | Permitted operations |
|---|---|
| `owner` | Full holding administration |
| `co_manager` | Fields, flights, detections, herding authorisation, security (including Fleet Emergency Halt; releasing a legal hold needs the owner's break-glass approval), sustainability, fleet & contractor tickets (`fleet:ticket`), webhook management (`webhooks:manage`), and the holding's [public page](/guide/farm-pages) (`profile:write`) |
| `agronomist` | Read fields & sustainability, triage detections, download signed prescriptions |
| `contractor` | Field-scoped read access to fields, detections, flights, signed ISOXML prescriptions, fleet summary, and reporting outcomes on assigned contractor tickets (`fleet:ticket`) |
| `night_watch` | Security console read/respond and Fleet Emergency Halt |

Every role can also run the lone-worker timer for their own shift, from the overview page or the apps, including people invited to some fields only.

The same roles decide what the API answers, for the native app and for a browser session. A field-scoped grant reaches the records on its fields and no others. Team access, API keys, the holding's profile and its audit trail stay with the owner.

## OpenAPI 3.1 explorer (`/api-docs`)

Visit [https://openfarm.ing/api-docs](https://openfarm.ing/api-docs) or fetch `GET /api/openapi.json` (`ETag` cached) for the complete machine-readable HTTP contract.

## Crash-safe SQLite persistence & scoped Bearer auth

All operational registries (webhooks, delivery receipts, alert routing, scoped `of_live_...` API keys, delegated team grants, Kitzrettung rescue confirmations, `Idempotency-Key` records, and job heartbeats) persist in `operational_kv_store` (`0000000167-create-wave6-operational-tables.sql`) so state survives deploys and restarts cleanly.

Machine clients authenticate directly with `Authorization: Bearer of_live_...` or `X-API-Key: of_live_...` across holding-scoped endpoints via `requireScopedHolding()`, receiving standard `X-RateLimit-*` quota headers:

- `edge:ingest`: `POST /api/security/triggers`, `POST /api/security/heartbeats`, `POST /api/fleet/blackbox`
- `flights:write`: `GET /api/operator/flights`, `POST /api/operator/flights/{id}/results`
- `prescriptions:read`: `GET /api/prescriptions/{fieldId}/isoxml`
- `security:read` / `security:write`: `GET /api/security`, `GET /api/stream/holding`, security inspection and write actions
- `fleet:read` / `fleet:write`: `GET /api/fleet/summary`, `GET/POST /api/fleet/blackbox`, and fleet compliance checks
- `fmis:read` / `fmis:write`: agronomy, spray journal, and FMIS parcel/compliance endpoints
- `calendar:read`: `GET /api/calendar/holding.ics`

## EU U-Space (ED-269) & First-Responder (`Feuerwehr`) emergency passes

- **`POST /api/security/uspace-check`:** Evaluates EUROCAE ED-269 European U-Space geographical zone JSON (`PROHIBITED`, `REQ_AUTHORISATION`, `CONDITIONAL`) against flight coordinates and reports maximum AGL ceilings. Send 1 to 500 `flightPoints` as `[longitude, latitude]` and 1 to 200 polygon `zones`. A zone that cannot be read refuses the request, so `CLEAR` always covers every zone sent; it says nothing about zones that were not, or about the line between two points.
- **`POST /api/security/emergency-pass` & `GET /api/security/emergency-pass/{token}`:** Issues a pass (4 hours by default, up to 12) for the fire brigade (`Feuerwehr`), an emergency vet or the police, opened at `/emergency/{token}`. It shows the gate the farmer named with its coordinates, the contact name and phone number when given (`contact_name`, `contact_phone`), and the farmer's own notes on water, the chemical store and battery isolation; a note left empty shows as not recorded. The pass is stored, so `POST /api/security/emergency-pass/{passId}/revoke` ends it early and erasing the holding removes it.

## Reporting a flight's results

Whoever flies for a holding reports each flight with an API key that has the `flights:write` scope. The holding's owner creates that key and can revoke it at any time.

1. `GET /api/operator/flights` lists the open flights, each with its field's name, area, position and boundary.
2. `POST /api/operator/flights/{id}/results` closes one flight. The flight, its findings and its treatment map are saved together, or not at all.

```json
{
  "outcome": "complete",
  "flown_at": "2026-04-18T06:40:00.000Z",
  "hectares_covered": 12.4,
  "duration_minutes": 21,
  "findings": [
    { "kind": "weed", "label": "Creeping thistle", "confidence": 0.91, "severity": "medium", "area_m2": 38, "x": 0.42, "y": 0.17 }
  ],
  "treatment_map": {
    "product": "Herbicide", "rate_per_hectare": 140, "treated_hectares": 1.2,
    "zones": [{ "x": 0.4, "y": 0.1, "w": 0.1, "h": 0.1, "rate": 140 }]
  }
}
```

- `outcome` is `complete`, `weather_cancelled` or `failed`. Only a completed flight can have findings or a map; send `"findings": []` when it found nothing.
- `x` and `y` are positions on the field from 0 to 1. `latitude`, `longitude`, `resolution_cm` and `summary` are optional.
- `hectares_covered` is in hectares and may be less than the field for a flight that was cut short. Far more than the field's own area is refused, since that is usually square metres or acres.
- A finding with a confidence below 0.6 is saved as `review` until a person confirms or dismisses it.
- A treatment map waits for the farmer's approval. Nothing is applied from here.
- A flight can be closed once; a second report answers `409`. Send an `Idempotency-Key` header to retry safely.

## Connecting a drone

The farmer enters the setup code printed on the drone at `/dashboard/drone` and is done. A printed QR code can open `/dashboard/drone?code=K7M29QXD`, which fills the code in. Everything else is between the drone and these two requests, so its onboard software has to speak them.

**The key.** On its first start the drone makes a random secret of 32 to 256 characters, keeps it, and sends it as `Authorization: Bearer <secret>` from then on. Only a hash is stored. Before anyone enters its code, the key opens nothing.

**`POST /api/drones/check-in`**, repeated for as long as it is on:

```json
{
  "setup_code": "K7M29QXD",
  "serial": "SN-000123",
  "model": "Scout 2",
  "payload": "multispectral",
  "state": "docked",
  "battery_percent": 96,
  "latitude": 48.137,
  "longitude": 11.575,
  "flight_hours": 12.4,
  "hours_since_inspection": 4,
  "battery_cycles": 30,
  "papers": {
    "operator_registration_id": "DEU...",
    "insurance_until": "2027-03-31",
    "flight_permit": "LBA-...",
    "flight_permit_until": "2027-03-31"
  }
}
```

- `state` is `docked`, `charging`, `in_flight` or `maintenance`. In the air, send the `mission_id` as well.
- `setup_code` is 8 letters and digits without I, L, O and U. The drone and the farmer may come first in either order.
- The code is printed on the drone, so somebody else may have read it. When a second drone announces the same code, neither is connected: the page lists both by model and serial number, and the farmer picks theirs. Every connected drone shows its serial number, too.
- What is left out keeps its last value. Papers it does not bring are asked of the farmer, once.
- The answer has `status` (`waiting` or `connected`), `nextCheckInSeconds`, and once connected either a `flight` with the field's outline and the lines to fly, or a `hold` naming the one thing it waits for. A thermal camera waits with `midday` while the sun has warmed the ground, and a multispectral one while the sun is too low. `returnHome: true` means turn back now.
- The same flight is handed out again until its result arrives, so a lost answer costs nothing.
- `field.outline.holes` are the places it may not fly over: holes in the field and the no-fly areas drawn on the map. The lines leave them out. Where the straight way from one line to the next would cross one, `route.detours` has the points to pass first, as `{ "beforeLine": 4, "via": [[lon, lat]] }`; `beforeLine` one past the last line is the way home.
- A field can take more than one battery. Send `lines_flown` with the `mission_id`, counted from the flight's first line, and after recharging the drone is handed only the rest. `route.flown` says how many lines came before the ones in `route.lines`, so the next count starts there. Without `lines_flown` it is handed the whole route again.
- Taking a drone off the holding ends its key at once; its next check-in is refused. In the air it has to land first, unless it has been silent for ten minutes.
- A flight is handed out only when its route fits in the daylight left, and `returnHome` turns true ten minutes before sunset.

**`POST /api/drones/flights/{missionId}/results`** takes the body described above, plus `telemetry` for the logbook on every flight that took place: `max_cell_voltage_sag_v`, `max_motor_temp_delta_c`, `rms_vibration_ms2`, `rtk_fix_loss_percent` and `min_battery_reserve_percent`. A reading out of bounds grounds the drone until it is released under Fleet.

### What the drone recorded

After landing the drone sends what the farmer can play back later. Both requests use the drone's own key, work for its own flights once they have left, and may be repeated after a lost answer. They may come before or after the results.

**`POST /api/drones/flights/{missionId}/track`**

```json
{
  "started_at": "2026-06-01T06:00:00.000Z",
  "points": [[0, 48.137, 11.575, 0, 90, 96], [1, 48.13701, 11.57502, 4, 90, 96]],
  "mob_points": [[0, 48.138, 11.576]]
}
```

A point is seconds since `started_at`, latitude, longitude, height above ground in metres, heading in degrees and battery in percent; the last two may be `null`. Seconds rise from point to point, at most 5400 points. `mob_points` is where the middle of the mob was on a herd drive. A longer track replaces a shorter one, never the other way round.

**`POST /api/drones/flights/{missionId}/frames`**, one picture per request:

```json
{ "sequence": 1, "offset_seconds": 50, "latitude": 48.1371, "longitude": 11.5752, "altitude_m": 60, "heading_deg": 90, "jpeg_base64": "..." }
```

`sequence` runs from 1 to 240. A picture is a JPEG of at most 300 KB; its EXIF data is removed. The answer is `201` when it was stored, `200` when it was there already, and `409` when that number holds a different picture. Pictures are deleted after 60 days, or earlier when a holding has more than 200 MB of them, the oldest flights first.

**What is checked before a flight is handed over:** the holding's stop switch, the logbook, registration, insurance, permit, inspection, battery, distance (5 km), daylight and live weather. Anything unknown counts as no. **What is not:** airspace restrictions, temporary flight bans, other traffic and obstacles are not known here. The drone or its operator must check those before every take-off and report the flight as `failed` when it may not fly.

## Flight black-box logbook & Regional Rural-Watch advisories

- **`GET/POST /api/fleet/blackbox`:** Ingests post-flight drone/rover telemetry summaries (accepting `edge:ingest` scoped API keys), flags voltage sag (`> 0.35 V/cell`), ESC thermal delta (`> 14 C`), RMS vibration (`> 35 m/s^2`), and RTK fix loss (`> 15%`), and seals SHA-256 `EASA AMC1 UAS.SPEC.050` logbook records in SQLite, one row per flight. Every entry is kept for the operator's three years (Reg. (EU) 2019/947 UAS.SPEC.050(1)(g) and EASA's AMC), and on a holding with an owner for up to ten; no number of later flights pushes one out.
- **`GET/POST /api/security/regional-advisory`:** Neighbourhood advisories kept for 7 days in precision-5 Geohash cells (~4.9 km, read as 9-cell neighbourhoods). Posting needs `security:write` on a holding, and an advisory is placed within 10 km of one of that holding's mapped fields, never at an arbitrary point. Emails, phone numbers and number plates are removed; the rest of the text is shared as written. Each holding keeps at most 3 live advisories per cell, so one holding cannot push out its neighbours' warnings. Posting needs a confirmed email address and a holding at least three days old, and the page says that nobody checked the warning. `POST /api/security/regional-advisory/{id}/action` with `op=remove` takes back one's own, and `op=report` reports a neighbour's as wrong: the reporter no longer sees it, and after three holdings nobody does.

## Zero-Trust Edge Hardware, Battery ADR Transport & Maschinenring Tickets

- **Zero-Trust Edge Onboarding (`GET /api/security/devices`, `POST /api/security/devices/bootstrap`, `/enroll`, `/rotate`):** 15-minute single-use `of_boot_...` bootstrap tokens, Ed25519 challenge-response proof of possession, SHA-256 SPKI fingerprint pinning, dual-key rotation grace windows, and instant revocation. An enrolled device signs its triggers and heartbeats with its own key: `X-OpenFarming-Device: <device id>`, `X-OpenFarming-Timestamp: <unix seconds>` and `X-OpenFarming-Signature: ed25519=<base64url>` over `<timestamp>.<raw body>`. Once it is revoked, those are refused. Revoking a device does not end an API key or the holding's shared key it may also hold; revoke or replace those as well.
- **LiPo Battery SoH & ADR Manifest (`POST /api/fleet/battery-adr`):** Predicts pack State-of-Health from cycle count, measured capacity, and cell internal resistance (`mOhm`), blocks swollen/damaged packs under ADR SV 376, and emits an ADR Special Provision 188 road-transport manifest: `UN3480` for packs that travel alone, `UN3481` for packs with or in equipment (`carriage`, `alone` when left out).
- **Maschinenring Contractor Work Tickets (`GET/POST /api/fleet/contractor-tickets`, `POST /api/fleet/contractor-tickets/complete`):** Dispatches scoped custom-contractor jobs, records the outcome the contractor declares with a SHA-256 receipt, and exports formula-safe CSV billing sheets. `GET /api/fleet/summary?format=csv` bills the completed tickets at their agreed rate.
- **Agri-PV & `EPEX SPOT` Energy Optimizer (`POST /api/fleet/energy-optimize`):** Schedules deferrable farm electrical loads (drone docks, grain dryers, pumps, cold stores) into cheapest PV surplus and hourly EPEX SPOT slots while preserving a >= 40% emergency security UPS reserve. Send the holding's `loads`, hourly `slots` (price and solar surplus) and `upsBatterySocPct`; none is assumed. Savings are against the same loads started at the window's first hour at the same prices, and each load uses its exact energy, a part hour included. A load longer than the window, or shed for the UPS reserve, is returned with an `unscheduledReason`.
- **Native Desktop & iOS Parity (`resources/native/openfarm-client.ts`, `resources/native/mobile/Briefing.stx`, `FirePass.stx`):** Native apps fetch live cited morning briefings, PHI/REI & TAMG clearances, anonymized Regional Watch advisories, and 4-hour Feuerwehr emergency passes.
- **ISOBUS Machinery Efficiency (`POST /api/fleet/machinery-efficiency`):** Evaluates tractor wheel slip (> 15%), CTIS field tire-pressure reduction, idle ratio, and combine sieve/walker grain loss (> 1.5% EUR/ha impact).
- **Multi-Field Swarm Route & Crosswind Track Planner (`POST /api/fleet/swarm-route`):** Sequences multi-field drone visits via nearest-neighbor + 2-opt TSP refinement, estimates battery swaps, and computes crosswind-aligned track headings. One route covers at most 40 fields; a longer list, or a field without coordinates, is refused rather than cut short.

## Native macOS & iOS apps, Web Push, and Live Activities

The companion macOS (Craft AppKit) and iOS apps under `app/Desktop/` and
`resources/native/` talk to the same holding-scoped HTTP API as the web console:

- **Made for the field, not for the office:** Both apps open on what needs doing today (`resources/native/native-today.ts`), most pressing first, each with one sentence and one button. The phone has five tabs (My farm, Problems, Fields, Security, More) and the Mac app the same pages in its sidebar, plus Drone flights. Herd moves, the morning check, drones and the fire brigade pass are under More. Anything that flies, stops, cancels or signs out asks for a second tap. Server addresses, tokens and folder scans are in the Mac app's settings under For technicians.
- **Native session & offline safety:** Tokens are stored in the platform keychain and renewed via single-use `POST /api/auth/refresh`. Writes go through `/api/native/flights`, `/api/native/detections/{id}`, and `/api/native/capabilities` with explicit holding ids; queued herding aborts are preserved across reconnects and report clearly if an abort fails to reach the server. On macOS, `app/Desktop/local-discovery.ts` answers only its own window and never scans local folders until asked.
- **Browser Web Push & native mobile push (`@stacksjs/push`):** `GET /api/notifications/push/vapid-key` serves the installation's RFC 8292 VAPID public key (from `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` or an auto-generated, AES-256-GCM sealed keypair in SQLite). Clients register browser subscriptions or native `expo` / `fcm` / `apns` device tokens via `POST /api/notifications/push/subscribe` (up to 10 devices per user); expired HTTP 404/410 endpoints and dead tokens are pruned automatically.
- **Craft iOS ActivityKit & Web Live Activity Dock (`/api/live-activities/*`):** Mobile clients register rotating hexadecimal Apple Live Activity push tokens (12-hour TTL, up to 12 per user) for `lone_worker`, `herd_move`, or `flight` operations. State updates push to iOS Lock Screen / Dynamic Island via `@stacksjs/push` and simultaneously stream to `/dashboard/notifications` and the Web Live Activity Dock over `GET /api/stream/holding` (`live_activity.updated`). See [Notifications, alerts & Live Activities](/guide/notifications) for live visual previews of every email, push, Live Activity, and webhook format.

## Auto-Generated TypeScript SDK, SIEM, DPoP, Macaroons & Supply-Chain Integrity

- **Zero-Dependency TypeScript Client SDK (`GET /api/sdk/typescript`):** Generated live from `buildOpenApi31Spec()` with `ETag` caching so external FMIS, ERP, and tractor-terminal integrators always get a strictly typed client covering every registered endpoint:

```ts
// Save once: curl -s https://openfarm.ing/api/sdk/typescript -o openfarm-sdk.ts
import { OpenFarmClient } from './openfarm-sdk'

const client = new OpenFarmClient({
  baseUrl: 'https://openfarm.ing',
  apiKey: process.env.OPENFARM_API_KEY, // of_live_...
})
const summary = await client.get('/api/fleet/summary')
```
- **SIEM & Observability Feeds (`GET /api/security/siem/export`, `GET /api/security/slo-quota`):** Streams holding audit trails as OCSF v1.1 NDJSON or ArcSight CEF and exposes rolling SLO availability.
- **Sender-Constrained Tokens & Offline Delegation (`POST /api/security/dpop-verify`, `POST /api/security/macaroon`, `POST /api/security/secret-leases`):** Supports RFC 9449 Ed25519 DPoP proof-of-possession, offline-attenuable contractor Macaroons (`parcel=...`, `action=...`, `expires_before=...`), and prefix-revocable ephemeral secret leases.
- **Detached JWS, Envelope KMS & Signed Receipts (`POST /api/security/detached-jws`, `POST /api/security/envelope-kms`, `POST /api/security/signed-receipt`):** Signs large ISOXML and chunked orthomosaic manifests via RFC 7797 detached Ed25519 JWS, wraps evidence blobs with AES-256-GCM KEK/DEK envelope encryption, and issues chained non-repudiation action receipts.
- **EU CRA SBOM, SLSA Provenance, K-Anonymity & RFC 8594 Sunsets (`GET /api/security/sbom`, `POST /api/security/slsa-attest`, `POST /api/security/coop-benchmarks`, `GET /api/security/policy-sunsets`):** Publishes CycloneDX v1.5 SBOMs, verifies Ed25519 SLSA v1.0 provenance, protects cooperative benchmarks with `k >= 5` + Laplace differential privacy, and emits RFC 8594 `Sunset`/`Deprecation` schedules.
