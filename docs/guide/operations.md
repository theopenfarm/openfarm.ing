---
description: "Day-two operations: commands, SQLite backups, hash-chain verification, GDPR Art. 15 and 17 self-service, and Prometheus alerting."
---

# Production Operations, Backups & Integrity Runbook

This runbook covers day-two operational commands, SQLite WAL backups, cryptographic hash-chain verification, GDPR Art. 15/17 self-service workflows, and Prometheus/OpenMetrics alerting.

## Operator CLI commands

```bash
# Run security readiness drills, GDPR retention purge, and heartbeat check
./buddy security:ops

# Dump the database with a checksummed manifest, keeping the newest DB_BACKUP_RETAIN
./buddy db:backup

# Restore the newest dump into a scratch database and compare it with its manifest
./buddy db:restore-test

# Verify the deploy's newest pre-deploy snapshot: SHA-256 sidecar, integrity and foreign keys
./buddy db:verify-snapshot

# Fold an oversized SQLite write-ahead log back into the database
./buddy db:checkpoint

# Walk every holding's SecurityIncident SHA-256 hash chain for tamper-evidence
./buddy security:verify-chain
```

## Deploys, rollback and restoring a snapshot

A release runs its steps in this order (`config/cloud.ts`): the posture
check, both server bundles, the herding runs, a check that the disk has room
(`cloud/check-backup-space.ts`), then a `pre-deploy-*.sqlite` snapshot of the
database, `db:verify-snapshot` on that snapshot, `ops:readiness`, and only then
`migrate`, `queue:table` and `catalog:sync`. A release that cannot build
stops before the database changes.

If the deploy fails part-way, or the release then fails its readiness probe,
smoke test or cache warmer, CI runs
`buddy deploy:rollback --all --only-if-live <commit>`, which puts every site
this commit made live back on the release it replaced and leaves the others
alone. The one exception is a rerun for a commit that was already live: if that
deploy fails, CI rolls nothing back, because the commit may have been serving
well before it. Look at the run and decide.

A rollback is code only. The previous release then runs against the migrated
database, so a migration must suit both. CI refuses one that drops, rebuilds,
renames or tightens an existing table unless the file says why that is safe:

```sql
-- safe for the previous release: it stopped reading this column in v0.4.0
ALTER TABLE farms DROP COLUMN region;
```

Without such a reason, spread the change over two releases: first stop using
the column, then drop it.

Restoring the snapshot is a separate, deliberate step, because it discards
everything written since the deploy. Only when a migration or `catalog:sync`
damaged data:

1. On the server, note what runs and which release is live, then stop the app:

   ```bash
   cd /var/lib/openfarming
   systemctl list-units 'openfarming-*' --state=active --plain --no-legend | awk '{print $1}' > running-units.txt
   readlink -f /var/www/openfarming-*/current
   systemctl stop $(cat running-units.txt)
   ```

2. List the snapshots. The time in each name is UTC. Choose the last one taken
   **before** the damage. That is not always the newest: a later deploy, or a
   second try at the same one, takes a snapshot of the damaged data.

   ```bash
   ls -1 backups/pre-deploy-*.sqlite
   ```

3. Name it once, and restore that one. The first line stops here when the
   checksum does not match:

   ```bash
   SNAPSHOT=backups/pre-deploy-<time>.sqlite
   sha256sum -c "$SNAPSHOT.sha256" &&
     mv stacks.sqlite "stacks.sqlite.damaged-$(date -u +%Y%m%dT%H%M%SZ)" &&
     rm -f stacks.sqlite-wal stacks.sqlite-shm &&
     cp "$SNAPSHOT" stacks.sqlite
   ```

4. Put the code on the release that ran when the snapshot was taken: the one
   that was live just before that deploy. List the releases, newest first:

   ```bash
   ls -1dt /var/www/openfarming-*/releases/*/
   ```

   If it is already live, because CI rolled the deploy back, only start the
   services again:

   ```bash
   systemctl start $(cat running-units.txt)
   ```

   Otherwise activate it by name, from a checkout with the deploy credentials.
   This also starts the services. Always give the name: without `--to`, a
   second rollback can pick the broken release, because that is the newest one
   that is not live.

   ```bash
   ./buddy deploy:rollback --all --env production --to <release> --dry-run
   ./buddy deploy:rollback --all --env production --to <release>
   ```

Check `/api/health/ready`, and keep the damaged file until the cause is
understood.

## Offsite backups

The newest 14 pre-deploy snapshots stay on the server, none for longer than 30
days except the last one.

Until `DB_BACKUP_DESTINATION` is set, the nightly dumps and the pre-deploy
snapshots all sit on the same disk as the database. Losing that disk or that
server loses the database and every backup of it. Every deploy says so, on the
CI run and in the server's readiness output, but does not stop.

To copy each nightly dump to an S3 bucket:

1. Create a private bucket in another location than the server, with versioning
   on and replaced versions expiring after 30 days. Make an access key that may
   only list that bucket and read, write and delete objects in it, without
   `s3:DeleteObjectVersion`: a stolen key can then not erase a backup for good.
2. Put the credentials in `.env.production`. Each command reads the value from
   standard input and stores it encrypted:

   ```bash
   ./buddy env:set AWS_ACCESS_KEY_ID --stdin --file .env.production
   ./buddy env:set AWS_SECRET_ACCESS_KEY --stdin --file .env.production
   ./buddy env:set AWS_REGION --stdin --file .env.production
   ```

3. Make the encryption key, and keep a copy somewhere other than the backups.
   Without it an offsite dump cannot be restored:

   ```bash
   ./buddy db:backup-key | ./buddy env:set DB_BACKUP_KEY --stdin --file .env.production
   ```

4. Set the destination last, because a destination without its key stops the
   deploy:

   ```bash
   printf 's3://<bucket>/openfarming' | ./buddy env:set DB_BACKUP_DESTINATION --stdin --file .env.production
   ```

5. Commit `.env.production` and deploy. After the next `04:15` run, prove the
   copy restores, from a checkout with the production key (the scheduler does
   the same every night at `05:00`):

   ```bash
   APP_ENV=production ./buddy db:restore-test --from s3://<bucket>/openfarming/nightly/latest
   ```

The nightly dumps go to `nightly/` under the destination and the dump each
deploy takes goes to the destination itself. Each keeps its newest 14, so a day
of many deploys does not push out the nights.

A provider other than AWS also needs its `endpoint` in the `s3` section of
`config/filesystems.ts`, which the backup reads.

## Who is told

A failed nightly backup or restore test, and a broken Key Transparency log, is
mailed to `OPS_ALERT_EMAIL`: one address, or several with commas, in
`.env.production`. Without it, alerts go to `hello@openfarm.ing`, and every
deploy warns that they do. The setting lives in `config/notification.ts`.

## Scheduled jobs (`app/Scheduler.ts`)

Every critical background job records a live heartbeat visible on `GET /api/health/metrics`:

| Job | Schedule (`Europe/Berlin`) | Purpose |
|---|---|---|
| `AuditIntegrityAndEnergy` | Daily `01:30` | Verifies incident hash chains, truncates the SQLite write-ahead log and warns when it stays above 64 MiB, checks off-grid solar dock autonomy, and mails the alert recipients when the disk has no room for the night's backup |
| `db:backup` (framework command) | Daily `04:15`, in production | After the night's purges, dumps the database to `/var/lib/openfarming/backups/nightly` (newest 14 kept) and, when `DB_BACKUP_DESTINATION` is set, copies it to `nightly/` there, encrypted with `DB_BACKUP_KEY` |
| `db:restore-test` (framework command) | Daily `05:00`, in production | Restores the newest dump, the offsite copy when there is one, into a scratch database and fails if its checksum or any row count differs from the manifest |
| `RunSecurityReadinessDrill` | Weekly `03:00` | Silent UPS, failover, fence, privacy mask, SORA, and TPM/OTA readiness audit |
| `RunRetentionSweep` | Daily `03:30` | Legal-hold-aware GDPR retention sweep across holding security and operational records; deletes recorded errors and failed jobs after 90 days, and camera pictures after their time or, once all of them together pass 6 GiB, those of the oldest flights |
| `PurgeDetachedHoldings` | Daily `03:40` | Deletes the kept records of holdings detached by account erasure on the day each one's legal period ends, and the holding with its last record; a legal hold stays until released |
| `PurgeUnconfirmedSignups` | Daily `03:45` | Deletes waitlist signups whose confirmation link expired unconfirmed (after 7 days) |
| `ScheduleCapabilityFlights` | Daily `05:30` | Plans due seasonal capability flights for live holdings |
| `PlanHerdMoves` | Daily `06:00` | Proposes rotational grazing moves (avoiding threatened blocks and rival males) |
| `SendWeeklyHoldingDigest` | Mondays `06:30` | Queues a mail to each owner with their holding's flights, findings still open, incidents and permit or battery warnings, and waiting periods ending in the next seven days, in the language they chose. Owners who turned it off, and holdings with nothing to report, get none. The queue worker sends them, and for two days retries the ones the mail provider refused. A digest whose worker died while sending is held for 15 minutes, then sent |
| `RunWave9ComplianceWatchdog` | Daily `06:45` | Audits active PHI/REI & TAMG locks, edge key rotation age, water quotas, and CSP spikes; emails the owner once about each point they can act on |
| `CheckSecurityExpiries` | Daily `07:00` | Flags SORA permit expiries and low sensor/UPS batteries, and emails the owner once at each stage |
| `WarnFrostNights` | Hourly, looks from `14:00` to `19:00` in March to May | Emails the owner of a holding with frost protection on or requested when the coming night may freeze, once per night |
| `WatchDrones` | Hourly | Marks connected drones that have been silent for a day as offline, closes flights without a result after a day so they are booked again, and emails the owner once when a drone went quiet, waits for something only a person can do, or has papers running out within 14 days |
| `RefreshAerials` | Every 10 minutes | Fetches the aerial photo of each holding's fields that is missing, from the survey authority of the place (`app/Support/aerial/sources.ts`), 24 at most per run. A photo is renewed after a year; where an authority has none it is asked again after 30 days, and after an hour when it did not answer |
| `PurgeExpiredSecurityClips` | Hourly | Purges GDPR-expired incident payloads while preserving Legal Hold rows, and deletes gate passes 30 days after they expired or were revoked (the longest incident window a zone can set) |
| `MonitorSecurityHeartbeats` | Every 5 minutes | Flags offline perimeter sensors and raises multi-sensor jamming alerts |
| `MonitorLoneWorkerCheckIns` | Every 5 minutes | Raises the alarm for overdue lone-worker check-ins: owner email, webhooks, and the live stream |
| `DeliverAlerts` | Every minute | Sends the alert emails and webhooks that are due, retries the ones not accepted, and passes unanswered alerts on to the deputy and the control room |
| `MonitorHerdDrives` | Every 5 minutes | Raises `herd_move.overdue` for a drone drive still flying 10 minutes past its longest allowed time, and never changes the move: a person has to find the mob and report it |

The daily planning, clean-up and notice jobs run on the queue, whose worker tries
them again after a failure. When the scheduler starts in production it queues each
daily or weekly job whose last planned start passed while it was down, and the
weekly digest when its last run failed and the queue has given up on it. An owner
whose digest already went out that week does not get it twice.

A job whose process died leaves a lock behind that holds back the next run.
Each lock expires by itself: after 10 minutes for `RefreshAerials` and the five-minute jobs, 30
minutes for the hourly ones and an hour for the rest.

## Liveness, readiness & background work probes (`GET /api/health/live`, `/ready`, `/jobs`)

- **`GET /api/health/live`:** Fast `< 5 ms` process liveness probe returning HTTP `200` and a validated `X-Request-Id` correlation header.
- **`GET /api/health/ready`:** Dependency readiness probe verifying SQLite operational store availability, WAL headroom (`< 128 MiB`), and external weather circuit-breaker state (HTTP `200` when `ok`/`degraded`, HTTP `503` when a critical dependency fails). The deploy probes this and rolls a release back on `503`, so a stopped scheduler or queue worker shows only as `degraded`: a new server has run no job yet.
- **`GET /api/health/jobs`:** Background work probe for an outside monitor. HTTP `503` when the scheduler has reported no five-minute job for 15 minutes, no queue worker has reported for a minute, or a job has missed two runs. HTTP `200` with `status: "degraded"` when a job's last run failed or it has not run for the first time yet; `jobs` names each one.

The `Watch production` workflow asks from outside every quarter of an hour: the
home page, `/ready`, `/jobs` and the docs. After three failures within two
minutes it opens a GitHub issue, which mails whoever watches the repository, and
it closes the issue when the check passes again. It has to be outside: when the
scheduler or the queue worker stops, the alerts that would say so are sent by
those same two processes. GitHub can start a scheduled run late, so for alarms
within a minute point a monitor of your own at the same addresses.

`Package advisories` does the same every morning for known vulnerabilities in
production packages.

## OpenMetrics / Prometheus telemetry (`GET /api/health/metrics`)

In production this answers `401` until `METRICS_SCRAPE_TOKEN` is set in
`.env.production` (a long random value, `openssl rand -hex 32`), except to a
signed-in platform administrator. The scraper sends it as
`Authorization: Bearer <token>`. `/api/health/jobs` needs no token.

Sanitized metrics exported without PII or tenant identifiers:

- `openfarming_uptime_seconds` and `openfarming_rss_bytes`
- `openfarming_sse_subscribers` (active authenticated SSE streams)
- `openfarming_circuit_breaker_open{dependency="weather"}` (`1` when upstream weather tripped)
- `openfarming_webhook_failures_total` (cumulative outbound webhook delivery failures)
- `openfarming_sqlite_wal_bytes` (alert if `> 67108864` / 64 MiB and run `./buddy db:checkpoint`)
- `openfarming_job_heartbeat_ok{job="..."}` (`1` healthy, `0` failed or never run)
- `openfarming_job_heartbeat_last_run_timestamp_seconds{job="..."}` (when the job last reported)
- `openfarming_job_heartbeat_stale{job="..."}` (`1` once a job has not reported for twice its schedule, or never has; a stopped scheduler leaves the last status at `1` forever, so alert on this one)

## GDPR Art. 15/20 Export & Art. 17 Erasure

- **Data Access & Portability (`GET /api/account/gdpr-export`):** Everything the account holds, read the way deletion reads it (`app/Support/account-export.ts`): every row of every table deletion touches on each holding the account owns, every operational record the erasure policy assigns to those holdings (API keys, webhooks, team grants, audit feed, flight logs, treatment records and the rest), survey files listed with their digest and download link, visit requests, newsletter subscriptions and consents for a verified address, and the access other farmers gave the account. Nothing is capped. Stores that are key material by design (`EXPORT_EXCLUDED_NAMESPACES`, each with its reason) are not read, credential fields are dropped by the words of their names, and a read that fails makes the export fail (503) instead of coming back incomplete. The archive carries a SHA-256 digest.
- **Erasure preview (`POST /api/account/gdpr-erasure`):** Runs the same plan as deletion without changing anything: active Legal Hold locks (GDPR Art. 17(3)(e)), 3-year `PflSchG §11` plant protection records and 7-year `DüV §10` fertiliser records (GDPR Art. 17(3)(b)), returned as a category-by-category plan and SHA-256 receipt.
- **Account deletion (`POST /api/account/delete`, the Delete account section of `/account`):** Same origin, the framework's double-submit CSRF token, an explicit confirmation and re-authentication (the password, or an authenticator or recovery code when two-factor sign-in is on). Then, in `app/Support/account-erasure/`:
  - the operational KV records of every holding the account owns outright are deleted in one transaction (`HOLDING_KV_POLICY` classifies every namespace, and a test fails on an unclassified one); statutory logs stay with the person's address replaced. Grants other farmers gave the person's address are revoked and no longer name them, so the address cannot pick them up again after a new sign-up; the owner still sees that the grant ended. Every row this step touches is kept as it was and put back if the database step below fails, so a failed deletion leaves the account whole;
  - in one database transaction, `disableUser` revokes every session, token, remember cookie, reset link and two-factor challenge, the holdings' rows are deleted, holdings with kept records are detached (no owner, name or region, soft-deleted) and keep only those records and the flights, maps and fields they name (a detached holding's other security incidents are purged in place, not deleted, so the hash chain of the incidents it keeps still verifies; their receipt is marked `gdpr.erasure_purged`), visit requests made with the verified address go, and so do queued and failed jobs and recorded errors that name it, and the framework's `eraseSubject` anonymizes the user row and writes the `gdpr_requests` ledger row. A detached holding keeps its records only for their legal period (`app/Support/statutory-retention.ts`): `PurgeDetachedHoldings` deletes each on the day that ends, and the holding with the last one.
  Holdings the person reaches through another farmer's grant are never touched. The answer is a receipt of what went and what was kept, why and until when.

## Persistent Replay Safety, Storage Gas Hazards, CSP Telemetry & Audit Trail

- **SSE Reconnect Replay:** The holding SSE ring buffer (`holding_sse_ring`) persists the latest 50 events per holding so `Last-Event-ID` recovery survives deploys.
- **Slurry-Pit (`Guellegrube`), Grain-Silo & Cold-Store Guard (`POST /api/security/storage-hazard`):** Enforces immediate human-entry lockout and forced ventilation when slurry `H2S >= 10 ppm`, `CH4 >= 10% LEL`, or `O2 < 19.5%`, and alerts on grain-silo mycotoxin/self-heating (`CO >= 25 ppm` or rapid temperature climb) or cold-store drift. A pit needs H2S and O2 readings, a silo grain moisture, temperature, weekly rise and CO, a cold store its temperature and target band; a missing or impossible reading is refused with a 422 and never counts as clean air. A silo stays locked for people until its oxygen was measured too.
- **CSP Violation Collector (`GET/POST /api/security/csp-report`):** Reads the CSP Level 2 (`application/csp-report`) and Reporting API v1 (`application/reports+json`) bodies browsers send, up to 64 KiB, while stripping query parameters and capability tokens from URIs before aggregating buckets.
- **Holding Security Audit Feed & Session Revocation (`GET /api/account/security-audit`, `POST /api/account/sessions/revoke-others`):** Provides a secret-scrubbed, SHA-256 hash-chained holding activity log and one-click invalidation of all other active farmer sessions.
- **Epidemic Biosecurity Quarantine (`POST /api/security/biosecurity`):** Enforces official `Sperrzone I/II/III` protocols for African Swine Fever (`ASP`), Avian Influenza (`Aufstallungspflicht`), and Bluetongue (`BTV-3`), from the animals kept, the disease and the distance to the outbreak, all three required. Inside a zone, a protection that is not confirmed counts as a gap.
- **Evidence Magic-Byte & EXIF GPS Scrubber (`POST /api/security/evidence/sanitize`):** Verifies uploaded binary magic signatures, blocks polyglot HTML/SVG scripts, strips JPEG EXIF APP1 metadata before public sharing, and returns RFC 9457 `application/problem+json` on rejection.
- **Daily Compliance Watchdog (`RunWave9ComplianceWatchdog` & `./buddy ops:audit`):** Scheduled at `06:45 Europe/Berlin` to audit active PHI/REI & TAMG locks, Ed25519 device key age (> 180d SLA), water-permit quotas (>= 80%), CSP violation spikes, and holding audit-chain integrity.
- **Persistent Scoped API Key Rate Quotas:** Sliding-window API key rate budgets (`api_key_quota_hits`) persist in SQLite across restarts, preventing quota resets during deploys.
- **Edge Firmware Attestation (`POST /api/security/firmware-attest`) & Governance (`POST /api/security/governance`):** Verifies Ed25519-signed dock/drone firmware manifests against CVE blocklists and minimum semver floors before takeoff, tracks German `BGB §594a` 2-year land-lease notice deadlines, and checks seasonal harvest-crew shifts against `ArbZG` daily/rest ceilings.
- **Overhead Power-Line (`VDE 0105`) Clearance (`POST /api/fleet/obstacle-clearance`) & Feature Kill-Switches (`GET/POST /api/security/kill-switches`):** Blocks booms and spray drones from violating `VDE 0105` high-voltage clearances (3-5 m) and lets operators pause autonomous workflows per holding, or globally (administrators only), without redeploying. The switches are a fixed set, each checked by its workflow: `autonomous_herding` (herd-move planning and the move gate), `automated_flight_dispatch` (scheduled capability flights) and `night_deterrence` (active perimeter deterrence; paused, incidents are observed and alerted only). Any other key is refused.
- **Production Boot Posture Check:** `app/ProductionServer.ts` evaluates `DEBUG` / `APP_DEBUG` and `APP_KEY` strength at production startup and refuses to boot on critical failures.
- **Honey-Token Canary Tripwires (`GET/POST /api/security/canaries`) & Dock mTLS Pinning (`POST /api/security/mtls-verify`):** Presenting a planted `of_canary_...` token immediately logs a critical holding intrusion audit event while returning generic HTTP 401; mTLS pins verify dock SHA-256 certificates with 21-day renewal warnings.
- **Drone `TA Lärm` Noise Budget (`POST /api/fleet/noise-budget`) & Auto-Generated TypeScript SDK (`GET /api/sdk/typescript`):** Enforces the daytime and night `dB(A)` limits of each area type, adds the 6 dB surcharge for resting hours (the longer Sunday hours unless `sundayOrHoliday` is false; none in village areas), names the distance at which the flight complies, and serves a zero-dependency typed SDK directly from `buildOpenApi31Spec()`.

## Poultry Welfare, Agri-PV Microgrid, Maschinenring, Lone-Worker Safety, AI Act & SIEM Operations

- **Hardened Outbound Webhooks (`app/Support/integrations/webhooks.ts`):** Enforces SSRF IP/CIDR/IPv6-mapped/CGNAT blocking with DNS-rebinding verification and adds RFC 9421 / RFC 9530 `Content-Digest`, `Signature-Input`, and `Signature` headers alongside `X-OpenFarming-Signature`.
- **Break-glass access and egress DLP (`GET/POST /api/security/break-glass`, `POST /api/security/egress-dlp`):** Only the owner of a holding can release a legal hold. A co-manager can ask for `legal_hold_release`; once the owner approves, it opens to that person for up to 30 minutes, and releasing still asks them to confirm their password or code. A request nobody answers lapses after a day. The DLP check classifies fields (`public` through `critical_infra`) and redacts what the destination is not cleared for.
- **EU AI Act Decision Ledger, GDPR Consent Ledger & OCSF/CEF SIEM Export (`GET/POST /api/security/ai-act`, `POST /api/security/consents`, `GET /api/security/siem/export`):** Audits model versions, confidence floors, human-in-the-loop reviews, hash-chained GDPR Art. 7 consents, and streams OCSF v1.1 NDJSON or ArcSight CEF to external SIEMs.
- **Rolling SLO Error Budget & Legal-Hold Retention Sweep (`GET /api/security/slo-quota`, `GET /api/health/metrics`, `RunRetentionSweep`):** Exposes SLO burn-rate, canary triggers, and active break-glass grants in OpenMetrics and runs a daily legal-hold-aware GDPR retention sweep at `03:30 Europe/Berlin`. Records a law keeps (spray and fertiliser records, drone flight logs, veterinary treatment records, the automated-decision log) have their period and basis in one table, `app/Support/statutory-retention.ts`: the sweep keeps each for its legal minimum and, on a holding with an owner, as the farmer's history for up to ten years.
- **Poultry Welfare, Agri-PV Microgrid, Maschinenring Settlement & Lone-Worker Safety:** Covers EU Dir. 2007/43 poultry density & HPAI `Aufstallungspflicht`, DIN SPEC 91434 Agri-PV & EEG §51 negative-price arbitrage, KTBL / `§24 UStG` cooperative machinery billing, and SVLFG/ArbZG lone-worker dead-man check-ins.

## Merkle Audit Proofs, Anti-Spoofing CIDR Guard, Offline Edge Entitlements, Swine, Forage & Hydraulics

- **Anti-Spoofing Trusted-Proxy CIDR Guard & Login Anomaly Detection (`POST /api/security/network-threat`, `app/Support/security/holding-audit.ts`):** Replaces index-0 `X-Forwarded-For` parsing with rightmost-untrusted-hop CIDR extraction and scores distributed password spraying and impossible-travel velocity spikes.
- **SHA-256 Merkle Selective-Disclosure Audit Proofs (`GET /api/security/merkle-anchor`):** Produces compact `O(log N)` Merkle inclusion proofs over holding audit trails so regulators and insurers can verify individual events against an anchored root.
- **Offline Ed25519 Edge Capability Entitlements & Commit-Reveal Locking (`POST /api/security/edge-entitlements`, `POST /api/security/commit-reveal`):** Signs hardware-bound offline capability manifests for Island Mode docks/drones and locks SHA-256 mission/bid commitments for verifiable reveal.
- **Cyber-Physical Insurance Resilience Score & RFC 9116 `security.txt` Gate (`POST /api/security/insurance-actuarial`, `buddy ops:resilience`):** Computes an insurer-ready 0-100 score (`AAA` to `C`), estimated annual premium discount, Merkle root anchor, and enforces RFC 9116 `security.txt` freshness in CI.
- **Swine Welfare (EU 2008/120 & SchwHaltHygV), Winter Forage Balance & Irrigation Pump Hydraulics:** Guards pig pen density/gases/ASF hygiene locks and names the husbandry form (`outdoorAccess`, `runAreaM2`, `organicCertified`), forecasts winter dry-matter forage days-of-cover, and detects Hazen-Williams mainline pipe bursts or dry-run cavitation.

## Shamir Key Escrow, Key Transparency, ABAC, Robotics & Live UI Upgrades

- **Live Security Console & Agronomy Playground Upgrades (`dashboard/security.stx`, `playground/agronomy.stx`):** Surfaces Actuarial Insurance Resilience Grade, Merkle Audit Root, Key Transparency epochs, AI Act HITL reviews, SLO budget, canaries, break-glass grants, 1-click OCSF/CEF/SDK downloads, and live deterministic playground cards.
- **GF(256) Shamir Master-Key Escrow & Key Transparency Log (`POST /api/security/shamir-escrow`, `GET/POST /api/security/key-transparency`):** Splits offline recovery keys into `k`-of-`n` multi-party shares and audits edge Ed25519 key history against silent equivocation.
- **Explicit-Deny ABAC Policy Engine, Open-Redirect Guard & Readiness (`POST /api/security/abac-evaluate`, `buddy ops:readiness`):** Enforces geofenced/daytime contractor rules, protects legal-hold records, and consolidates pre-deploy readiness checks.
- **BMEL Equine Welfare, AMS Milking Robot & Tractor Axle Ballast (`POST /api/herding/equine-welfare`, `POST /api/herding/milking-robot`, `POST /api/fleet/tractor-ballast`):** Guards horse stall sizing and fructan laminitis risk, detects early clinical mastitis via quarter conductivity, and optimizes 4WD axle weight splits.

## RFC 9449 DPoP, Bloom Revocation, FIM, EASA Remote ID, LoRaWAN, RTK-GNSS & Live Dashboard Upgrades

- **Live Fleet & Sustainability Dashboard Upgrades (`dashboard/fleet.stx`, `dashboard/sustainability.stx`):** Surfaces DIN SPEC 91434 Agri-PV dispatch, `TA Lärm` noise budget, RTK-GNSS accuracy, tractor axle ballast, GHG Scope 3 carbon intensity, EBC biochar, rainwater autonomy, and EU CRCF net issuable carbon units.
- **RFC 9449 DPoP, Island-Mode Bloom Revocation & FIM (`POST /api/security/dpop-verify`, `POST /api/security/bloom-revocation`, `GET /api/security/fim-status`, `buddy security:fim-audit`):** Enforces sender-constrained Ed25519 DPoP tokens with SQLite `jti` anti-replay, packs revoked credentials into compact base64 Bloom filters for offline docks, and hashes critical config/middleware files.
- **EU Hardware Protocols (`POST /api/fleet/remote-id`, `POST /api/fleet/lorawan-budget`, `POST /api/fleet/rtk-gnss`):** Validates EASA Direct Remote ID (`prEN 4709-002`) frames, ETSI EN 300 220 1% LoRaWAN EU868 duty cycles, and RTK-GNSS/SAPOS precision lockouts.
- **Small-Ruminant Welfare (`POST /api/herding/small-ruminant`):** Guards sheep/goat lambing hypothermia, FAMACHA targeted deworming (`1-5`), footrot risk, and pre-summer shearing deadlines.

## EU CRA SBOM, SLSA Provenance, K-Anonymity, F-Gas, Calf Colostrum & Final Dashboard Upgrades

- **Live Integrations, Fields & Portfolio Dashboard Upgrades (`integrations.stx`, `fields.stx`, `portfolio.stx`):** Completes the modern console rollout across all farmer dashboards with RFC 9421/DPoP/SBOM/SDK cards, CTF/compaction/BNatSchG §39 field intelligence, and `k >= 5` differentially-private cooperative portfolio benchmarks.
- **EU CRA CycloneDX 1.5 SBOM, SLSA v1.0 Provenance & Secret Leases (`GET /api/security/sbom`, `POST /api/security/slsa-attest`, `POST /api/security/secret-leases`, `buddy ops:sbom`):** Exports CycloneDX 1.5 JSON SBOMs, signs Ed25519 in-toto/SLSA attestations, and issues prefix-revocable ephemeral leases.
- **K-Anonymized Cooperative Benchmarks (`POST /api/security/coop-benchmarks`):** Suppresses regional benchmark cells under `k = 5` holdings and applies calibrated Laplace differential-privacy noise.
- **Calf Colostrum Immunity, Drone Battery-Swap Staging & EU F-Gas 2024/573 (`POST /api/herding/calf-colostrum`, `POST /api/fleet/battery-swap`, `POST /api/fleet/fgas-compliance`):** Guards colostrum Brix/IgG transfer and TierSchNutztV group housing and floor space by `liveWeightKg`, sizes LiPo pools with 15 min thermal cool-down, and audits stationary refrigerant leak-checks and high-GWP refill bans.

## Macaroons, Signed Tree Heads, Chaos Drills, Electric Fences, Barn Fire & Crew Compliance

- **Offline-Attenuable Contractor Macaroons (`POST /api/security/macaroon`):** Mints holding-scoped HMAC-chained capability tokens that contractors or advisors can narrow offline (`parcel=...`, `action=...`, `expires_before=...`) without contacting the server; tampering or stripping caveats invalidates the MAC.
- **Ed25519 Signed Tree Heads (`GET /api/security/signed-tree-head`):** Signs append-only Ed25519 checkpoints over each holding's audit Merkle root (detecting rollback or split-view equivocation). A signed sensor request cannot be replayed for another reason: its signature covers the time it was sent, and it is accepted once.
- **Opt-In Cyber-Physical Chaos Readiness Drills (`POST /api/security/chaos-drill`):** Runs deterministic failover simulations (`gnss_spoof_spike`, `c2_latency_800ms`, `weather_api_503`, `ups_brownout`) only when `optInConfirmed=true` is explicitly set. Each scenario is judged on what the holding falls back on (`hasSecondaryImu`, `hasHeartbeatDeadMan`, `hasLocalFailSafeCache`, `upsRuntimeMinutes`); without it the result is `not_assessed`, never `passed`.
- **Electric Fence `Wolfschutz` Audit (`POST /api/security/fence-energizer`):** Verifies perimeter loop voltage (`>= 4000 V` German `Wolfschutz Grundschutz`), earthing rod voltage loss (`<= 300 V`), vegetation leakage (`mA`), and energizer Joules.
- **Hay-Barn Spontaneous-Combustion & `DIN EN 62305` Guard (`POST /api/security/barn-fire`):** Flags hay/straw stack core probes at `55-69 C` (2-hour monitoring) and `>= 70 C` (immediate Feuerwehr 112 alert without moving bales), plus rooftop PV Type 1+2 SPD and lightning-rod inspection intervals.
- **Seasonal Harvest-Crew `MiLoG` & `ArbStV` Audit (`POST /api/security/seasonal-crew`):** Audits effective piece-rate hourly pay against statutory `MiLoG` floors, `SvEV` housing deduction caps, and `ArbStV` bunkroom area (`>= 6.0 m^2/worker`) and sanitary ratios.
- **Live Overview & Account Posture UI:** `/dashboard` surfaces live Executive Cyber-Physical & Compliance Posture (Actuarial Resilience Grade, EU AI Act HITL queue, rolling SLO budget, Merkle Audit Root), and `/account` exposes Cryptography, Native Stacks 2FA (`/two-factor/setup`), Key Transparency epochs, and GDPR Art. 7/15/17 controls.

## Detached JWS, Format-Preserving Pseudonymization, Attestation, Policy Sunsets, DCAD & AwSV

- **RFC 7797 Detached JWS & SHA-256 Chunked Manifests (`POST /api/security/detached-jws`):** Signs large ISOXML archives and multi-chunk orthomosaic manifests using Ed25519 detached JWS (`header..signature`) without base64-inflating binary payloads.
- **Format-Preserving Farm ID Pseudonymization & Hardware Attestation (`POST /api/security/fpe-attestation`):** Deterministically pseudonymizes `Betriebsnummer` and animal ear-tag identifiers for zero-PII cooperative analytics and enforces minimum semver, PCR allowlist, secure-boot, and JTAG-lock attestation policies on edge docks.
- **RFC 8594 Policy Sunset Audit (`GET /api/security/policy-sunsets` & `./buddy security:sunset-audit`):** Tracks scheduled EU CRA, EU AI Act, EU F-Gas, and TLS deprecation cutovers with standard `Sunset` and `Deprecation` headers.
- **Dairy Transition-Cow (`Trockensteher`) DCAD & Ketosis Guard (`POST /api/herding/transition-cow`):** Targets `-50` to `-150 mEq/kg DM` close-up DCAD to prevent hypocalcemia (`Milchfieber`) and triages post-calving blood `BHB` ketosis (`>= 1.2` subclinical, `>= 3.0 mmol/L` clinical).
- **German `AwSV` Diesel & AdBlue Tank Bunding (`POST /api/fleet/fuel-tank-awsv`):** Audits `WGK 2` double-wall leak indicators, `>= 100%` bund capacity, water protection zones (`waterProtectionZone`: no tank in zones I and II, limits in III), `Sachverstaendiger` inspection intervals by `installation` (above ground or underground), and AdBlue `-11 C` frost protection.
- **Live Herding, Flights & Team Console Upgrades:** `/dashboard/herding`, `/dashboard/flights`, and `/dashboard/team` now surface live grazing PHI/TAMG/`Wolfschutz` readiness, EASA Remote ID / RTK / inversion pre-flight posture, and JIT Break-Glass / Macaroon / `MiLoG` crew compliance.

## Envelope KMS, Signed Receipts, Clock/Cert Guard, Silage, Liver Fluke & StVZO Road Safety

- **AES-256-GCM Envelope KMS & Ed25519 Signed Receipts (`POST /api/security/envelope-kms`, `POST /api/security/signed-receipt`):** Wraps sensitive holding evidence under per-record 256-bit DEKs sealed by versioned KEKs (`kek-v1`) and issues chained Ed25519 non-repudiation action receipts.
- **Edge RTC Clock-Skew & X.509 mTLS Certificate Validator (`POST /api/security/clock-cert-guard`):** Enforces edge device RTC clock bounds (`<= 5 s`) and validates dock/NTRIP X.509 PEM chains for `>= 30 days` expiry headroom and SAN/CN hostname match.
- **Silage & Haylage Fermentation Audit (`POST /api/herding/silage-fermentation`):** Evaluates `pH`, `NH3-N %`, butyric acid, lactic/acetic ratio, and yeast/heating to flag clostridial spoilage and `Listeria` risk in high-pH baled forage.
- **Pasture Liver-Fluke (`Fasciola hepatica`) Ollerenshaw Forecast (`POST /api/herding/liver-fluke`):** Computes monthly wetness index `Mt` to flag wet-margin mud-snail contamination risk and guide targeted grazing avoidance.
- **Agricultural Road-Transport `StVZO §32/§34` Guard (`POST /api/fleet/road-transport`):** Validates gross combination weight (`<= 40 t`), single-axle limits (`<= 11.5 t`), over-width `§70 StVZO` permits (`> 3.0 m`), load height (farm produce may stand over 4 m, `loadIsFarmProduce`, but not on motorways, `usesMotorway`), escort vehicles (`> 3.5 m`), and warning beacons.
- **Live Detections & Capabilities Console Upgrades:** `/dashboard/detections` and `/dashboard/capabilities` now surface active spray PHI/REI lockouts, `BienenschutzV` B1-B4, copper caps, `Phytobac` wash-pad checks, and `PflSchG §18` statutory clamp summaries.
- **Automated Documentation Wholeness (`./buddy docs:audit`):** Continuously verifies 1:1 parity across commands, models, jobs, capability counts, links, and zero em-dashes.
