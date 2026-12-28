---
title: Notifications, Alerts & Live Activities
description: "When and how Open Farming tells people something: alerts, browser and mobile push, Live Activities, live toasts, SMS, quiet hours and escalation."
---

# Notifications, Alerts & Live Activities

Open Farming delivers operational, agronomic, orchard, and life-safety events across **eight synchronized surfaces** built on Stacks' native `@stacksjs/notifications`, `@stacksjs/push`, and `@stacksjs/email` primitives. This page explains what triggers each message and which channels it takes. [Every email](/guide/emails) shows the emails themselves, exactly as they arrive.

> [!IMPORTANT]
> Life-safety alerts (critical security incidents, perimeter intruders, barn power cuts, concealed duress alarms, Fleet Emergency Halts, and overdue lone-worker check-ins) **always bypass quiet hours, temporary snooze, and per-category opt-outs**. Routine alerts respect both quiet hours and user preferences.

## Delivery Surfaces at a Glance

| Surface | Transport | Best for | Controls |
|---|---|---|---|
| **Top Nav Bell Drawer** | `GET /api/notifications` + `Alt+N` shortcut | Instant triage from any page, tab-title unread counter, optional Web Audio chime | Per-category `in_app` preference |
| **Live SSE Toast Stack** | `GET /api/stream/holding` (`notification.created`) | Real-time banner toasts across all `/dashboard*` pages while logged in | Scoped by holding & role |
| **Dashboard Overview & Center** | `/dashboard` + `/dashboard/notifications` | Inline 1-click Mark Read, cross-holding urgent findings queue, filters, delivery ledger, JSON export | Category filter, search, Mark all read |
| **Browser Web Push** <Badge type="tip" text="RFC 8292 VAPID" /> | AES-128-GCM via `public/sw.js` (`@stacksjs/push`) | Desktop and mobile browser alerts even when the tab is closed | 1-click toggle, up to 10 devices, HTTP 404/410 auto-prune |
| **Native Mobile Push** <Badge type="tip" text="APNs / FCM / Expo" /> | `@stacksjs/push` device tokens | Companion Craft iOS & Android apps + Morning Briefing screen | Per-device registration & removal |
| **Live Activities** <Badge type="warning" text="Lock Screen + Web Dock" /> | Apple ActivityKit APNs (`craftActivityState`) + SSE `live_activity.updated` | Live countdowns & progress bars for lone-worker timers, herding drives, and drone flights | 12-hour rotating APNs tokens, auto-pruned on `Unregistered` |
| **Transactional & Alert Email** | `@stacksjs/email` + persistent SQLite outbox | High-severity findings, security escalations, frost, upkeep, orchard updates, digests, account lifecycle | Localized in `en`, `de`, `nl` with 9-hour exponential backoff |
| **Signed Outbound Webhooks** | HTTPS + HMAC-SHA256 + RFC 9421/9530 | VdS alarm control rooms, FMIS/ERP systems, and custom automation | Auto-pause after 5 consecutive failures |

## Delivery Safeguards & Outbox Resilience

::: tip Automatic Read Sync on Resolution
When a farmer resolves or dismisses a high-severity detection on `/dashboard/detections` or closes an incident on `/dashboard/security`, Open Farming automatically marks the matching unread inbox notifications as read across all affected accounts (`markFindingNotificationsReadForHolding` and `markIncidentNotificationsReadForHolding`).
:::

::: info Persistent Outbox, Retention & Super-Admin Flush
Every email, push, and webhook alert is written to `alerts:outbox` in SQLite before its first attempt (`app/Support/notifications/outbox.ts`). Failed attempts retry up to 9 more times over roughly 9 hours (`30s`, `60s`, `2m`, `5m`, `15m`, `30m`, `1h`, `2h`, `5h`). Push deliveries are enqueued only when the recipient has at least one active push device. Platform super-admins can inspect the pending count and trigger an immediate flush from `/dashboard/notifications#channels` or `POST /api/notifications/flush`. Read notifications and delivery receipts older than 90 days are pruned nightly by `RunRetentionSweep`.
:::

::: warning Quiet Hours & Temporary Snooze
Farmers configure quiet hours (for example `22:00` to `06:00`), a deputy email/phone, and escalation delay (1 to 60 minutes) under `/dashboard/integrations`. They can also pause non-life-safety email and push alerts for 1 hour, 4 hours, or 12 hours via `POST /api/notifications/snooze` from `/dashboard/notifications#channels`.
:::

---

## 1. Agronomy, Field Scouting & Weather Alerts

### High-Severity Field Finding (`finding`) <Badge type="warning" text="Findings" /> <Badge type="tip" text="In-App + Email + Push + SSE" />

Triggered by `notifyHighSeverityFinding()` whenever a drone flight result (`app/Support/flight-results.ts`) or manual report (`DetectionAddAction.ts`) records a `high` or `critical` weed, disease, pest, irrigation, or compaction finding. Deep-links straight to `/dashboard/detections?farm={farmId}&severity=high#detection-{id}-name`.

See the email: [finding](/guide/emails#serious-finding-in-a-field).

Every alert email uses `app/Mail/SecurityAlertEmail.ts` + `resources/emails/security-alert.stx`, with a red strip for an alert and an amber one for a notice. If the design cannot be rendered, the alert goes out as plain text.

### Frost Night Warning (`frost`) <Badge type="warning" text="Weather" /> <Badge type="tip" text="In-App + Email + Push" />

Triggered by `WarnFrostNights` (`app/Support/agronomy/frost-warning.ts`) when a mapped parcel's overnight forecast drops near or below `0.0 °C`. Also surfaces as a frost banner at the top of `/dashboard/weather`.

See the email: [frost warning](/guide/emails#frost-tonight).

### Weekly Holding Digest (`WeeklyHoldingDigest`) <Badge type="info" text="Weekly Summary" />

Dispatched every Monday by `SendWeeklyHoldingDigest` (`app/Mail/WeeklyHoldingDigest.ts` + `resources/emails/weekly-digest.stx`) when the holding has recorded activity, open findings, expiring permits/sensor batteries, or upcoming PHI/REI/veterinary waiting period releases. Suppressed automatically when there is no news (`digestHasNews() === false`).

See the email: [weekly summary](/guide/emails#weekly-summary).

---

## 2. Farm Security & Life-Safety Alerts

### Security Incident (`incident`) <Badge type="danger" text="Life-Safety · Bypasses Quiet Hours" />

Triggered by `fanOutSecurityEvent('incident.created' | 'incident.escalated')` for `high`/`critical` incidents, perimeter intruders, or barn power cuts. If the owner does not answer within `escalate_minutes`, the exact incident escalates automatically to the holding's deputy and VdS control room.

See the email [to the owner and to the deputy](/guide/emails#security-incident).

### Concealed Duress / Coercion Alarm (`duress`) <Badge type="danger" text="Deputy Only · Zero On-Site Trace" />

> [!CAUTION]
> A concealed duress alarm (`DURESS_THREAT`) is routed **exclusively to the deputy and external control room**. It is **never** written to the owner's in-app inbox, **never** queued for browser push on site, **never** broadcast to `GET /api/stream/holding`, and **never** listed in `pendingOutboxCount`.

See the email: [duress alarm](/guide/emails#silent-duress-alarm).

### Fleet Emergency Halt (`halt`) <Badge type="danger" text="Life-Safety" />

Sent when any authorised operator triggers the Fleet Emergency Halt from `/dashboard/security`, the API, or the mobile app.

See the email: [emergency stop](/guide/emails#emergency-stop-for-all-drones).

### Overdue Lone-Worker Check-In (`lone_worker`) <Badge type="danger" text="Life-Safety + Live Activity" />

Triggered by `MonitorLoneWorkerCheckIns` when a worker's shift check-in timer expires without confirmation. Also pushes an overdue warning state to the worker's and owner's **Live Activity** (Lock Screen + Web Dock).

See the email: [missed check-in](/guide/emails#missed-check-in-by-a-lone-worker).

### Sensors Offline (`sensors_offline`) <Badge type="warning" text="Security" />

Raised by `MonitorSecurityHeartbeats` when one or more perimeter cameras, acoustic nodes, or gate sensors stop sending heartbeats.

See the email: [sensor notice](/guide/emails#sensors-stopped-reporting).

---

## 3. Herding & Livestock Alerts

### Herd Move Aborted (`move_aborted`) & Overdue (`move_overdue`) <Badge type="warning" text="Herding + Live Activity" />

Raised by `LogHerdMoveAlert` and `MonitorHerdDrives` whenever a live drive is aborted mid-flight or fails to report completion within its authorised window.

See the emails: [stopped move](/guide/emails#a-herd-move-was-stopped), [overdue move](/guide/emails#a-herd-move-is-overdue).

### Animals Missing After Head Count (`animals_missing`) <Badge type="danger" text="Livestock Welfare" />

Raised when a post-move or routine aerial/manual head count records fewer animals than registered for the herd.

See the email: [missing animals alert](/guide/emails#animals-are-missing-after-a-count).

---

## 4. Holding Upkeep & Regulatory Compliance (`upkeep`)

Triggered daily by `CheckSecurityExpiries`, `WatchDrones`, and `RunWave9ComplianceWatchdog` (`app/Support/notifications/upkeep.ts`). Several items become one notice:

| Upkeep Code | Meaning |
|---|---|
| `permit` | Flight permit expired or expiring soon |
| `battery` | Security sensor battery below threshold |
| `water` | Irrigation withdrawal approaching annual water permit ceiling |
| `device_key` | Edge hardware Ed25519 key due for rotation |
| `audit_chain` | Tamper-evident hash chain verification warning |
| `vet_dates` | Livestock veterinary treatment withdrawal dates missing or due |
| `drone_silent` | Connected aircraft stopped checking in |
| `drone_papers` | Drone operator registration, insurance, or permit expiring |
| `drone_held` | Drone grounded by airworthiness or black-box telemetry hold |
| `easa_occurrence` | EASA 72-hour mandatory occurrence report due or overdue |
| `gdpr_breach` | GDPR Art. 33 supervisory authority 72-hour breach window or Art. 34 subject notice pending |
| `gdpr_dsar` | GDPR Art. 15-22 data-subject request approaching 30-day statutory deadline |
| `webhook_paused` | Outbound webhook paused after repeated failures |
| `api_key` | API key about to expire |

See the email: [upkeep notice](/guide/emails#something-needs-looking-after).

---

## 5. Orchard Tree Adoption & Harvest Box Notifications

Implemented in `app/Mail/TreeAdoptionEmails.ts` (+ `resources/emails/details-notice.stx`) and `app/Support/trees/notifications.ts`. Every orchard lifecycle event delivers **email + in-app inbox + browser/mobile push** (and a live holding SSE toast to the farmer on new subscribers). All of them use the language the recipient chose.

### Tree Adoption Confirmation (`tree.adopted`) <Badge type="tip" text="Adopter · Email + In-App + Push" />

See the email: [confirmation](/guide/emails#adoption-confirmed).

### New Tree Subscriber Notice (`tree.new_subscriber`) <Badge type="tip" text="Farmer · Email + In-App + Push + SSE" />

See the email: [notice to the farm](/guide/emails#new-subscriber-to-the-farm).

### Seasonal Orchard Journal Update (`tree.journal_update`) <Badge type="info" text="Adopter · Email + In-App + Push" />

See the email: [journal update](/guide/emails#news-from-the-orchard).

### Harvest Box Shipped (`tree.shipment_dispatched`) <Badge type="tip" text="Adopter · Email + In-App + Push" />

See the email: [shipping notice](/guide/emails#harvest-box-shipped).

---

## 6. Team Access & Contractor Work Ticket Notifications

### Team Holding Invitation (`team.access_granted`) <Badge type="info" text="Email + In-App + Push" />

Sent by `TeamGrantAction` (`app/Actions/Team/TeamAccessAction.ts` + `resources/emails/team-invitation.stx`). When the recipient already holds a verified Open Farming account, they also receive an instant in-app inbox and push notification.

See the email: [invitation](/guide/emails#to-work-with-a-farm).

### Maschinenring Contractor Work Tickets (`contractor.ticket_dispatched` & `contractor.ticket_completed`) <Badge type="info" text="In-App + Push + SSE" />

- **On dispatch (`ContractorTicketCreateAction`):** Verified contractors receive an in-app + push alert (`New work ticket: {fieldName}`, `{plannedHectares} ha`, in the language they chose) linking directly to their `/dashboard?farm={farmId}` ticket form.
- **On completion (`ContractorTicketCompleteAction`):** The holding owner receives an in-app + push + live SSE toast (`Work ticket finished` at `info` severity, or `Please check this work ticket` at `high` severity when reported hectares, geofence, or wind compliance fall outside ticket terms).

### Public farm pages (`farm.*`) <Badge type="info" text="Email + In-App" />

What happens on a [farm page](/guide/farm-pages) reaches the people it concerns:

| Event | Who is told |
|---|---|
| `farm.post` | Everybody who follows the farm, through `NotifyFarmFollowers` |
| `farm.review` | The farm, about a new or changed review |
| `farm.review_reply` | Whoever wrote the review, when the farm answers |
| `farm.question` | Everybody who runs the page, in the app and by email |
| `farm.answer` | Whoever asked, when the farm answers, by email too unless they turned it off |
| `farm.claim` | The claimant, when staff decide |
| `farm.listing` | Whoever suggested a farm, when staff decide |
| `farm.report` | Whoever reported something, when staff decide: in the app when signed in, by email when they left an address |
| `farm.removed` | The farm, when staff take down its page or something on it |
| `farm.staff` | Staff, when a claim, a suggestion or a report waits for them |

Emails go out through `SendFarmEmail` (`app/Mail/FarmEmails.ts` + `resources/emails/farm-notice.stx`),
in the language the person uses: the 6-digit claim code, a question to the farm,
the decision on a claim, and the outcome of a report.

A question goes to the owner and to team members who may edit the page, once
each and only to confirmed addresses. Everybody can turn it off with **Email**
for **Operations** in the notification center. While somebody has their
notifications snoozed, the email waits until that ends. A question that has been
answered, put aside or taken back by then is not sent.

See the emails: [claim code](/guide/emails#code-to-claim-a-farm), [question](/guide/emails#somebody-asked-the-farm-a-question).

---

## 7. Account, Authentication, Newsletter & Visit Booking Emails

Every account email renders from `resources/emails/*.stx` in the user's locale (`en`, `de`, or `nl`):

### Welcome (`welcome.stx`) & Email Verification (`email-verification.stx`) <Badge type="info" text="Onboarding" />

See the emails: [welcome](/guide/emails#welcome), [address confirmation](/guide/emails#confirm-your-address).

### Account Exists (`account-exists.stx`), Password Reset (`password-reset.stx`) & Password Changed (`password-changed.stx`) <Badge type="warning" text="Account Security" />

See the emails: [notice about an existing account](/guide/emails#somebody-signed-up-with-your-address), [password link](/guide/emails#reset-your-password), [password change notice](/guide/emails#your-password-was-changed).

### Newsletter Double Opt-In (`SubscriptionConfirmRequest`) & Welcome (`SubscriptionConfirmation`) <Badge type="info" text="Updates" />

See the emails: [signup confirmation](/guide/emails#confirm-your-signup), [waitlist welcome](/guide/emails#you-are-on-the-list).

### Visit Booking Notice (`VisitBookingNotice`) & End-to-End Test Alert (`notification.test`) <Badge type="info" text="Operations" />

Both use `resources/emails/details-notice.stx`. The booking notice goes to the team in English.

See the emails: [booking notice](/guide/emails#somebody-booked-a-visit), [test email](/guide/emails#test-email).

---

## 8. Real-Time Push, Live Activities & SSE Payloads

Open Farming fans out high-priority events to Browser Web Push (`@stacksjs/push` RFC 8292 VAPID), Apple ActivityKit Live Activities (`craftActivityState`), Holding Live SSE Streams (`GET /api/stream/holding`), and Signed Webhooks in parallel.

::: code-group

```json [Web Push (VAPID)]
{
  "title": "High-severity finding: Blackgrass outbreak",
  "body": "Nordfeld (14.2 ha) · Landgut Weidenhof",
  "url": "/dashboard/detections?farm=1&severity=high#detection-412-name",
  "tag": "detection.high_severity:412",
  "severity": "high",
  "category": "findings",
  "icon": "/icon-192.png",
  "badge": "/icon-192.png"
}
```

```json [Apple Live Activity (APNs)]
{
  "aps": {
    "timestamp": 1781506920,
    "event": "update",
    "relevance-score": 75,
    "content-state": {
      "status": "Working alone",
      "detail": "Slurry pit work · Nordfeld",
      "detailAccent": "Timer running",
      "detailAccentTone": "positive",
      "progress": 0.62,
      "trailingText": "14 min left",
      "timerEndsAt": 1781507780000,
      "actions": [
        { "label": "Check in", "deepLink": "/dashboard?farm=1" }
      ]
    }
  }
}
```

```text [SSE Stream (/api/stream/holding)]
id: 108
event: notification.created
data: {"title":"High-severity finding: Blackgrass outbreak","body":"Nordfeld · Landgut Weidenhof","href":"/dashboard/detections?farm=1&severity=high#detection-412-name","severity":"high","category":"findings"}

id: 109
event: live_activity.updated
data: {"id":"1:lone_worker:lw-42","farmId":1,"kind":"lone_worker","event":"update","title":"Landgut Weidenhof · Nordfeld","state":{"status":"Working alone","progress":0.62,"trailingText":"14 min left"}}
```

```json [Signed Webhook (HMAC + RFC 9421)]
{
  "event": "incident.created",
  "delivery": "incident.created:42:wh_1",
  "farmId": 1,
  "payload": {
    "id": 42,
    "threat_kind": "intruder",
    "severity": "critical",
    "zone_label": "Machinery Barn North",
    "created_at": "2026-06-15T22:14:00.000Z"
  }
}
```

:::

### Live Activity Kinds Supported

A Live Activity is stored as facts and put into words for each reader, so the console and each phone show it in the language of their account. A phone gets updates only while its owner may still see the activity: shifts need `security:read` or must be the worker's own, herd moves `herding:read`, flights `flights:read`.

| Kind | Entity | Live Web Dock & iOS Dynamic Island Shows |
|---|---|---|
| `lone_worker` | Active lone-worker shift | Live second-by-second countdown timer (`data-live-timer-end`), task & location, warning accent if overdue, 1-click **Check in** link. Strictly scoped so colleagues without `security:read` never see another worker's location |
| `herd_move` | Authorised or active herd drive | Drive status, herd name, headcount, the step it is at, and direct link to `/dashboard/herding` (including immediate abort) |
| `flight` | In-progress or scheduled drone flight | Field name, what the flight is for, the step it is at, and direct link to `/dashboard/flights` |

---

## 9. Concise Field Escalation & SMS Copy Standard

When holdings forward webhooks or deputy alerts to SMS gateways or on-call pagers, Open Farming keeps operational copy within single-segment GSM-7 limits (no Unicode dashes or bloat):

```sms
from: Open Farming
to: {deputyPhone}
---
ALERT Landgut Weidenhof: Missed lone-worker check-in (Hanna K., Silo yard, due 16:45). Open https://openfarm.ing/dashboard/security
---
> On my way to the yard now.
---
Confirmed. Update the shift on /dashboard/security once Hanna is safe.
```

---

## 10. Languages

Alerts, emails and pushes use the language the person chose on the site: English,
German or Dutch, with matching dates, decimal commas and links (`/de/...`,
`/nl/...`). The [frost warning in all three](/guide/emails#three-languages) shows it.
The two emails about a changed address and the notice after a password reset are
the exception, they arrive in English for now.

---

## 11. Notification & Live Activity HTTP API Reference

| Endpoint | Method | Purpose |
|---|---|---|
| `/api/notifications` | `GET` | List inbox items (`?limit=`, `?unread=1`, `?severity=urgent`, `?category=`), `urgentUnreadCount`, live holding attention counts, preferences, snooze status, push devices, Live Activities, recent delivery ledger, and `pendingOutboxCount` |
| `/api/notifications/read` | `POST` | Mark one notification (`id`), a whole category (`category`), or all notifications (`all=1`) as read |
| `/api/notifications/delete` | `POST` | Dismiss/delete a single notification (`id`) or clear all read items (`clear_read=1`) from the signed-in user's inbox |
| `/api/notifications/preferences` | `POST` | Update per-category (`findings`, `security`, `herding`, `weather`, `operations`) `in_app`, `email`, and `push` booleans |
| `/api/notifications/snooze` | `POST` | Temporarily pause non-life-safety email & push alerts (`minutes`: `15..1440`, or `0` to clear) |
| `/api/notifications/push/vapid-key` | `GET` | Fetch the installation's RFC 8292 VAPID public key for `PushManager.subscribe()` |
| `/api/notifications/push/subscribe` | `POST` | Register a browser Web Push subscription or native `expo` / `fcm` / `apns` device token |
| `/api/notifications/push/unsubscribe` | `POST` | Remove a registered push device |
| `/api/notifications/test` | `POST` | Fire a live end-to-end test notification across inbox, verified email, and push devices |
| `/api/notifications/export` | `GET` | Download the signed-in user's notification inbox and delivery receipts as JSON |
| `/api/notifications/flush` | `POST` | Platform `super-admin` only: immediately flush due deliveries from `alerts:outbox` |
| `/api/live-activities` | `GET` | Fetch active `lone_worker`, `herd_move`, and `flight` Live Activities plus registered APNs tokens |
| `/api/live-activities/register` | `POST` | Register a Craft iOS rotating ActivityKit push token (12-hour TTL) |
| `/api/live-activities/unregister` | `POST` | Remove an ActivityKit push token |
| `/api/live-activities/demo` | `POST` | Start (`op=start`) or end (`op=end`) an example flight in the Web Dock. Only the person who started it sees it, marked as an example |
