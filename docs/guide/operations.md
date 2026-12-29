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

A release runs its `preStart` steps in order (`config/cloud.ts`, detailed in
[Deployment](/guide/deployment#prestart)): `bun install --frozen-lockfile` and
release-local Bun 1.4.5 setup, the posture check, `site:discovery`, both server
bundles, the herding runs, a disk-space check (`cloud/check-backup-space.ts`),
a `pre-deploy-*.sqlite` snapshot, `db:verify-snapshot`, `ops:readiness`, and
only then `migrate`, `queue:table`, `catalog:sync`, and `demo:fill`. A release
that cannot build stops before the database changes.

Before a deploy, CI records which release each site serves
(`.github/scripts/deploy/rollback.ts`). If the deploy fails part-way, or the
release then fails its readiness probe, smoke test or cache warmer, CI puts
every site this commit made live back on exactly that release, with
`buddy deploy:rollback <site> --only-if-live <commit> --to <release>`, and leaves
the others alone. A site that served the same commit before the deploy, as on a
rerun, has nothing to go back to and stays as it is. Afterwards CI asks the home
page, `/api/health/ready` and `/docs/`. The rollback step is red, and says why,
when a site could not be put back or does not answer. Then somebody has to look:
the old release may be broken as well.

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

## Tree checkout on production

Use the Stripe account that fulfills the orchard subscriptions. Enable recurring card payments and the Stripe customer portal. Register a live snapshot webhook destination at `https://openfarm.ing/api/payments/webhooks/stripe` for these events.

- `checkout.session.completed` and `checkout.session.expired`
- `customer.subscription.updated` and `customer.subscription.deleted`
- `invoice.paid` and `invoice.payment_failed`

In the GitHub **production** environment, set `STRIPE_SECRET_KEY` to the live server key and `STRIPE_WEBHOOK_SECRET` to that destination's signing secret. Keep both out of source control. The deploy needs read access to the account and webhook destinations. The app uses customers, products, prices, Checkout Sessions, subscriptions and billing portal sessions. Hosted checkout needs no browser key.

Run the CI workflow on `main`. Both values absent keeps new purchases paused. A partial pair, sandbox key, inactive card capability or missing event destination fails the deploy before release. The post-deploy probe checks the catalog and sends a signed ping without creating an order. This checks the secret installed on the server against the one in GitHub. To verify Stripe has the same secret, check delivery of a real Stripe event in Workbench.

The four example trees stay visible for browsing. Publish a real offering with a price, capacity, shipping terms and harvest schedule before taking payments. A successful redirect alone never activates a subscription. If confirmation is delayed, check the event delivery before retrying checkout. Redeliver failed events from Stripe after correcting the cause. Activation and the initial shipment schedule commit together.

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
| `AuthPrune` | Daily `04:05` | Deletes sign-in tokens, codes and links that are over. Replaces the framework's own run, which deletes a password link an hour after it was sent even when it lasts longer |
| `RunRetentionSweep` | Daily `03:30` | Legal-hold-aware GDPR retention sweep across holding security and operational records; deletes recorded errors and failed jobs after 90 days, and camera pictures after their time or, once all of them together pass 6 GiB, those of the oldest flights |
| `PurgeDetachedHoldings` | Daily `03:40` | Deletes the kept records of holdings detached by account erasure on the day each one's legal period ends, and the holding with its last record; a legal hold stays until released |
| `PurgeUnconfirmedSignups` | Daily `03:45` | Deletes waitlist signups whose confirmation link expired unconfirmed (after 7 days) |
| `ReconcileTreeSubscriptions` | Daily `03:55` | Reconciles orchard tree adoption subscriptions and renewal states against Stripe / payment records |
| `ScheduleCapabilityFlights` | Daily `05:30` | Plans due seasonal capability flights for live holdings |
| `PlanHerdMoves` | Daily `06:00` | Proposes rotational grazing moves (avoiding threatened blocks and rival males) |
| `SendWeeklyHoldingDigest` | Mondays `06:30` | Queues a mail to each owner with their holding's flights, findings still open, incidents and permit or battery warnings, and waiting periods ending in the next seven days, in the language they chose. Owners who turned it off, and holdings with nothing to report, get none. The queue worker sends them, and for two days retries the ones the mail provider refused. A digest whose worker died while sending is held for 15 minutes, then sent |
| `RunWave9ComplianceWatchdog` | Daily `06:45` | Audits active PHI/REI & TAMG locks, edge key rotation age, water quotas, CSP spikes, 72-hour EASA occurrences and open airframe groundings, GDPR Art. 33/34 breach deadlines, GDPR Art. 12(3) DSAR SLAs & Art. 18 restrictions, EU AI Act Art. 14 reviews, Kitzrettung unreleased fawns, and holding audit-chain integrity; emails the owner once per escalation stage |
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

A run that hangs is given up inside its lock, and the next one starts at its
usual time: after 4 minutes for `DeliverAlerts` and the five-minute jobs, 9 for
`RefreshAerials`, 25 for the hourly jobs, 30 for those on the queue and 55 for the
rest and the two backup commands (`app/Support/job-time-limit.ts`). It is `failed`
on `/api/health/jobs` at once, and does not count as a run, so a job that hangs
every time is `overdue` after two.

A job whose process died leaves a lock behind that holds back the next run.
Each lock expires by itself: after 5 minutes for `DeliverAlerts`, 10 minutes
for `RefreshAerials` and the five-minute jobs, 30 minutes for the hourly ones,
and an hour for the rest.

## Liveness, readiness & background work probes (`GET /api/health/live`, `/ready`, `/jobs`)

- **`GET /api/health/live`:** Fast `< 5 ms` process liveness probe returning HTTP `200` and a validated `X-Request-Id` correlation header.
- **`GET /api/health/ready`:** Dependency readiness probe verifying SQLite operational store availability, WAL headroom (`< 128 MiB`), and external weather circuit-breaker state (HTTP `200` when `ok`/`degraded`, HTTP `503` when a critical dependency fails). The deploy probes this and rolls a release back on `503`, so a stopped scheduler or queue worker shows only as `degraded`: a new server has run no job yet.
- **`GET /api/health/jobs`:** Background work probe for an outside monitor. HTTP `503` when the scheduler has reported no five-minute job for 15 minutes, no queue worker has reported for a minute, or a job has missed two runs. HTTP `200` with `status: "degraded"` when a job's last run failed or it has not run for the first time yet; `jobs` names each one.

`/ready` answers with one entry per check:

```json
{
  "ok": true,
  "status": "ok",
  "checkedAt": "2026-12-26T21:25:07.710Z",
  "checks": [
    { "name": "sqlite_operational_store", "status": "ok", "critical": true },
    { "name": "primary_database", "status": "ok", "critical": true },
    { "name": "sqlite_wal_headroom", "status": "ok", "critical": false },
    { "name": "weather_upstream", "status": "ok", "critical": false, "detail": "closed" },
    { "name": "scheduled_jobs", "status": "ok", "critical": false },
    { "name": "queue_worker", "status": "ok", "critical": false }
  ]
}
```

A check's `status` is `ok`, `degraded` or `fail`, with the reason in `detail`.
Only the two databases can `fail`. When the state of the scheduler and the queue
cannot be read at all, one `background_work` entry stands in for the last two.

The `Watch production` workflow asks from outside: the home page, `/ready`,
`/jobs` and the docs. After three failures within two minutes it opens a GitHub
issue, which mails whoever watches the repository. It keeps that one issue up to
date while the failure lasts and closes it when the check passes again. It has
to be outside: when the scheduler or the queue worker stops, the alerts that
would say so are sent by those same two processes.

Do not rely on it for speed. It is scheduled every quarter of an hour, but GitHub
delays scheduled runs when it is busy and drops some: in December 2026 there were
four to seven hours between two runs. For an alarm within minutes, point a
monitor of your own at the same addresses.

`Package advisories` keeps such an issue for known vulnerabilities in production
packages, looked for every morning, and `Native app end to end` one for a failing
test of the macOS app.

## OpenMetrics / Prometheus telemetry (`GET /api/health/metrics`)

`METRICS_SCRAPE_TOKEN` is not set in production yet (December 2026), so a
monitoring system is refused and the alerting rules below have nothing to read.
Every deploy warns about it. In production this answers `401` until the token is set in
`.env.production` (a long random value, `openssl rand -hex 32`), except to a
signed-in platform administrator. The scraper sends it as
`Authorization: Bearer <token>`. Pass `?format=json` for a structured JSON
snapshot instead of OpenMetrics text. `/api/health/jobs` needs no token.

Sanitized metrics exported without PII or tenant identifiers:

- `openfarming_uptime_seconds` and `openfarming_rss_bytes`
- `openfarming_sse_subscribers` (active authenticated SSE streams)
- `openfarming_circuit_breaker_open{dependency="weather"}` (`1` when upstream weather tripped)
- `openfarming_webhook_failures_total` (cumulative outbound webhook delivery failures)
- `openfarming_api_keys_active`, `openfarming_webhooks_active`, and `openfarming_sqlite_store_rows`
- `openfarming_sqlite_wal_bytes` (alert if `> 67108864` / 64 MiB and run `./buddy db:checkpoint`)
- `openfarming_slo_error_budget_remaining` and `openfarming_slo_burn_rate`
- `openfarming_canary_triggers_total`, `openfarming_jit_elevations_active`, and `openfarming_key_transparency_epochs`
- `openfarming_job_heartbeat_ok{job="..."}` (`1` healthy, `0` failed or never run)
- `openfarming_job_heartbeat_last_run_timestamp_seconds{job="..."}` (when the job last reported)
- `openfarming_job_heartbeat_stale{job="..."}` (`1` once a job has not reported for twice its schedule, or never has; a stopped scheduler leaves the last status at `1` forever, so alert on this one)

Example Prometheus alerting rules:

```yaml
groups:
  - name: openfarming
    rules:
      - alert: OpenFarmingSqliteWalHigh
        expr: openfarming_sqlite_wal_bytes > 67108864
        for: 10m
      - alert: OpenFarmingJobStale
        expr: openfarming_job_heartbeat_stale == 1
        for: 5m
      - alert: OpenFarmingCanaryTriggered
        expr: increase(openfarming_canary_triggers_total[5m]) > 0
      - alert: OpenFarmingSloBurnFast
        expr: openfarming_slo_burn_rate > 6
        for: 10m
```

## GDPR Art. 15/20 Export & Art. 17 Erasure

- **Data Access & Portability (`GET /api/account/gdpr-export`):** Everything the account holds, read the way deletion reads it (`app/Support/account-export.ts`): every row of every table deletion touches on each holding the account owns, every operational record the erasure policy assigns to those holdings (API keys, webhooks, team grants, audit feed, flight logs, treatment records and the rest), survey files listed with their digest and download link, visit requests, newsletter subscriptions and consents for a verified address, and the access other farmers gave the account. Nothing is capped. Stores that are key material by design (`EXPORT_EXCLUDED_NAMESPACES`, each with its reason) are not read, credential fields are dropped by the words of their names, and a read that fails makes the export fail (503) instead of coming back incomplete. The archive carries a SHA-256 digest.
- **Erasure preview (`POST /api/account/gdpr-erasure`):** Runs the same plan as deletion without changing anything: active Legal Hold locks (GDPR Art. 17(3)(e)), 3-year `PflSchG §11` plant protection records and 7-year `DüV §10` fertiliser records (GDPR Art. 17(3)(b)), returned as a category-by-category plan and SHA-256 receipt.
- **Account deletion (`POST /api/account/delete`, the Delete account section of `/account`):** Same origin, the framework's double-submit CSRF token, an explicit confirmation and re-authentication (the password, or an authenticator or recovery code when two-factor sign-in is on). Then, in `app/Support/account-erasure/`:
  - the operational KV records of every holding the account owns outright are deleted in one transaction (`HOLDING_KV_POLICY` classifies every namespace, and a test fails on an unclassified one); statutory logs stay with the person's address replaced. Grants other farmers gave the person's address are revoked and no longer name them, so the address cannot pick them up again after a new sign-up; the owner still sees that the grant ended. Every row this step touches is kept as it was and put back if the database step below fails, so a failed deletion leaves the account whole;
  - in one database transaction, `disableUser` revokes every session, token, remember cookie, reset link and two-factor challenge, the holdings' rows are deleted, holdings with kept records are detached (no owner, name or region, soft-deleted) and keep only those records and the flights, maps and fields they name (a detached holding's other security incidents are purged in place, not deleted, so the hash chain of the incidents it keeps still verifies; their receipt is marked `gdpr.erasure_purged`), visit requests made with the verified address go, and so do queued and failed jobs and recorded errors that name it, and the framework's `eraseSubject` anonymizes the user row and writes the `gdpr_requests` ledger row. A detached holding keeps its records only for their legal period (`app/Support/statutory-retention.ts`): `PurgeDetachedHoldings` deletes each on the day that ends, and the holding with the last one.
  Holdings the person reaches through another farmer's grant are never touched. The answer is a receipt of what went and what was kept, why and until when.

## Runtime safety guards, compliance watchdogs & operational controls

- **SSE reconnect replay:** The holding SSE ring buffer (`holding_sse_ring`) persists the latest 50 events per holding so `Last-Event-ID` recovery survives deploys.
- **Persistent API key quotas & boot posture:** Sliding-window API key rate budgets (`api_key_quota_hits`) persist in SQLite across restarts, and `app/ProductionServer.ts` refuses to boot in production when `DEBUG` / `APP_DEBUG` or `APP_KEY` checks fail.
- **Request limits across deploys:** The limits on routes and actions ("10 per hour") are counted in `rate-limits.sqlite` beside the database (`app/Support/rate-limit-store.ts`), by both servers together. It holds digests of account ids and addresses, no backup includes it, and it may be deleted while the servers are stopped, which gives everyone a fresh budget. While it cannot be written, each server counts in memory and logs `[rate-limits]`.
- **Feature kill-switches (`GET/POST /api/security/kill-switches`):** Lets operators pause autonomous workflows per holding, or globally (administrators only), without redeploying. The fixed switch set is `autonomous_herding` (herd-move planning and the move gate), `automated_flight_dispatch` (scheduled capability flights), and `night_deterrence` (active perimeter deterrence; when paused, incidents are observed and alerted only). Any other key is refused.
- **Daily Compliance Watchdog (`RunWave9ComplianceWatchdog` & `./buddy ops:audit`):** Scheduled at `06:45 Europe/Berlin` to audit active PHI/REI & TAMG locks, Ed25519 device key age (> 180d SLA), water-permit quotas (>= 80%), CSP violation spikes, 72-hour EASA occurrences, GDPR Art. 33/34 breaches and Art. 12(3) DSARs, pending AI Act Art. 14 reviews, Kitzrettung unreleased fawns, and holding audit-chain integrity.
- **Legal-Hold-aware retention sweep (`RunRetentionSweep`):** Runs daily at `03:30 Europe/Berlin`. Records kept by law (spray and fertiliser records, drone flight logs, veterinary treatment records, automated-decision log) live in one table (`app/Support/statutory-retention.ts`): the sweep retains each for its legal minimum and, on a holding with an owner, up to ten years as the farmer's history.
- **CSP violation collector (`GET/POST /api/security/csp-report`), holding audit feed (`GET /api/account/security-audit`), and session revocation (`POST /api/account/sessions/revoke-others`):** Reads CSP Level 2 (`application/csp-report`) and Reporting API v1 (`application/reports+json`) bodies up to 64 KiB while stripping query parameters and capability tokens, exposes the secret-scrubbed SHA-256 hash-chained holding activity log, and revokes all other farmer sessions in one call.
- **Site & worker safety engines:** Covers slurry-pit/grain-silo/cold-store gas lockouts (`POST /api/security/storage-hazard`; missing or impossible readings return `422` and a silo stays locked until oxygen is measured), epidemic biosecurity (`POST /api/security/biosecurity` for ASF/HPAI/BTV-3 `Sperrzone I/II/III`), magic-byte & lossless JPEG EXIF GPS scrubbing (`POST /api/security/evidence/sanitize`), `Wolfschutz` electric fences (`POST /api/security/fence-energizer`, `>= 4000 V`, earthing `<= 300 V`), hay-barn spontaneous combustion (`POST /api/security/barn-fire`, `>= 70 C` emergency alert + `DIN EN 62305`), SVLFG lone-worker dead-man check-ins (`POST /api/security/lone-worker`), seasonal crew `MiLoG`/`SvEV`/`ArbStV` (`POST /api/security/seasonal-crew`), `BGB §594a`/`ArbZG` governance (`POST /api/security/governance`), overhead `VDE 0105` clearances (`POST /api/fleet/obstacle-clearance`), `TA Lärm` drone noise budgets (`POST /api/fleet/noise-budget`), German `AwSV` diesel/AdBlue tank bunding (`POST /api/fleet/fuel-tank-awsv`), and `StVZO §32/§34/§70` road transport (`POST /api/fleet/road-transport`).
- **Automated documentation wholeness (`./buddy docs:audit`):** Continuously verifies 1:1 parity across commands, models, jobs, capability counts, links, and zero em-dashes.

## Cryptographic trust, edge attestation & access controls

- **Hardened outbound webhooks (`app/Support/integrations/webhooks.ts`):** Enforces SSRF IP/CIDR/IPv6-mapped/CGNAT blocking with DNS-rebinding verification and signs deliveries with RFC 9421 / RFC 9530 `Content-Digest`, `Signature-Input`, and `Signature` alongside `X-OpenFarming-Signature`.
- **Break-glass access & egress DLP (`GET/POST /api/security/break-glass`, `POST /api/security/egress-dlp`):** Only the holding owner can release a legal hold directly; a co-manager can request `legal_hold_release`, which opens for up to 30 minutes once the owner approves (still requiring step-up confirmation, lapsing after a day if unanswered). Egress DLP classifies fields (`public` through `critical_infra`) and redacts fields the destination is not cleared for.
- **Anti-spoofing CIDR guard & explicit-deny ABAC (`POST /api/security/network-threat`, `POST /api/security/abac-evaluate`):** Uses rightmost-untrusted-hop CIDR extraction rather than index-0 `X-Forwarded-For`, scores password spraying and impossible-travel velocity spikes, and enforces geofenced/daytime contractor ABAC rules and open-redirect guards.
- **Merkle audit proofs & Ed25519 Signed Tree Heads (`GET /api/security/merkle-anchor`, `GET/POST /api/security/signed-tree-head`):** Produces compact `O(log N)` inclusion proofs and append-only Ed25519 checkpoints over each holding's audit root to detect rollback or split-view equivocation.
- **Sender-constrained & offline edge credentials:** Covers RFC 9449 Ed25519 DPoP with SQLite `jti` anti-replay (`POST /api/security/dpop-verify`), offline-attenuable HMAC capability Macaroons (`POST /api/security/macaroon`), offline Ed25519 dock/drone entitlements (`POST /api/security/edge-entitlements`), compact base64 Island-Mode Bloom revocation filters (`POST /api/security/bloom-revocation`), and prefix-revocable ephemeral secret leases (`POST /api/security/secret-leases`).
- **Signing, encryption, escrow & attestation:** Covers RFC 7797 Ed25519 detached JWS & SHA-256 chunked manifests (`POST /api/security/detached-jws`), AES-256-GCM KEK/DEK envelope KMS (`POST /api/security/envelope-kms`), chained Ed25519 non-repudiation receipts (`POST /api/security/signed-receipt`), commit-reveal locking (`POST /api/security/commit-reveal`), `GF(256)` Shamir `k`-of-`n` master-key escrow (`POST /api/security/shamir-escrow`), append-only Key Transparency epochs (`GET/POST /api/security/key-transparency`), format-preserving farm-ID pseudonymization & dock attestation (`POST /api/security/fpe-attestation`), Ed25519 firmware/CVE pre-takeoff gates (`POST /api/security/firmware-attest`), edge RTC clock-skew (`<= 5 s`) & X.509 mTLS cert-chain validation (`POST /api/security/clock-cert-guard`, `POST /api/security/mtls-verify`), honey-token canary tripwires (`GET/POST /api/security/canaries`), and SHA-256 File-Integrity Monitoring (`GET /api/security/fim-status`, `./buddy security:fim-audit`).

## Governance, supply-chain integrity & insurer assurance

- **EU AI Act, GDPR consents & SIEM feeds (`GET/POST /api/security/ai-act`, `POST /api/security/consents`, `GET /api/security/siem/export`):** Audits model versions, confidence floors, human-in-the-loop reviews, and hash-chained GDPR Art. 7 consents, and streams OCSF v1.1 NDJSON or ArcSight CEF to external SIEMs.
- **Rolling SLOs, insurer score & `security.txt` (`GET /api/security/slo-quota`, `POST /api/security/insurance-actuarial`, `./buddy ops:resilience`):** Tracks 28-day SLO burn rate, computes an insurer-ready 0-100 (`AAA` to `C`) resilience score anchored to the holding Merkle root, and enforces RFC 9116 `security.txt` freshness in CI.
- **EU CRA SBOM, SLSA provenance & RFC 8594 sunsets (`GET /api/security/sbom`, `POST /api/security/slsa-attest`, `GET /api/security/policy-sunsets`, `./buddy ops:sbom`, `./buddy security:sunset-audit`):** Exports CycloneDX 1.5 JSON SBOMs, verifies Ed25519 in-toto/SLSA v1.0 attestations, and tracks EU CRA, AI Act, F-Gas, and TLS deprecation cutovers with standard `Sunset`/`Deprecation` headers.
- **Privacy-preserving benchmarks, chaos drills & SDK (`POST /api/security/coop-benchmarks`, `POST /api/security/chaos-drill`, `GET /api/sdk/typescript`, `./buddy ops:readiness`):** Suppresses cooperative benchmark cells under `k = 5` with Laplace differential privacy, runs opt-in (`optInConfirmed=true`) cyber-physical failover drills (`gnss_spoof_spike`, `c2_latency_800ms`, `weather_api_503`, `ups_brownout`; missing fallback inputs return `not_assessed`), and serves a zero-dependency typed SDK from `buildOpenApi31Spec()`.

## Operational livestock & fleet calculators

Day-to-day operational checks that share the same fail-closed contract live alongside the farm runbook and are indexed by endpoint in [HTTP API](/guide/api) and [Precision agronomy & compliance](/guide/agronomy-compliance):

- **Livestock & forage:** Poultry density & HPAI housing (`/api/herding/poultry-welfare`), swine welfare & ASF hygiene (`/api/herding/swine-welfare`), BMEL equine welfare (`/api/herding/equine-welfare`), small-ruminant lambing/FAMACHA (`/api/herding/small-ruminant`), calf colostrum Brix & housing (`/api/herding/calf-colostrum`), dairy transition-cow DCAD & ketosis (`/api/herding/transition-cow`), AMS milking robot mastitis (`/api/herding/milking-robot`), winter dry-matter forage balance (`/api/herding/forage-balance`), silage fermentation & `Listeria` (`/api/herding/silage-fermentation`), and pasture liver-fluke `Mt` forecast (`/api/herding/liver-fluke`).
- **Fleet, energy & protocols:** EASA Direct Remote ID (`/api/fleet/remote-id`), ETSI EU868 LoRaWAN duty cycle (`/api/fleet/lorawan-budget`), SAPOS/NTRIP RTK-GNSS (`/api/fleet/rtk-gnss`), multi-drone LiPo battery-swap staging (`/api/fleet/battery-swap`), EU F-Gas 2024/573 leak checks (`/api/fleet/fgas-compliance`), DIN SPEC 91434 Agri-PV microgrid & EEG §51 arbitrage (`/api/fleet/microgrid-agripv`), KTBL / `§24 UStG` Maschinenring settlement (`/api/fleet/machinery-ring`), Hazen-Williams pump hydraulics (`/api/fleet/pump-hydraulics`), and 4WD tractor axle ballast (`/api/fleet/tractor-ballast`).
