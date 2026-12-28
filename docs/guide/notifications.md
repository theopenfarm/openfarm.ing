---
title: Notifications, Alerts & Live Activities
description: "Visual showcase of every email, browser Web Push, mobile push, iOS and Web Live Activity, SSE toast, and escalation message Open Farming sends."
---

# Notifications, Alerts & Live Activities

Open Farming delivers operational, agronomic, orchard, and life-safety events across **eight synchronized surfaces** built on Stacks' native `@stacksjs/notifications`, `@stacksjs/push`, and `@stacksjs/email` primitives. Every message shown on this page uses BunPress live message previews so you see the exact structure, tone, variables, and call-to-action links that reach farmers, team members, deputies, and tree adopters.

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

```email
from: Open Farming <alerts@openfarm.ing>
to: {ownerName} <{ownerEmail}>
subject: High-severity finding: {label} at {farmName}
preheader: A high-severity field detection needs your review on {field}.
---
A high-severity field detection needs your review. Open the detections page to inspect it and decide whether to treat or dismiss.

- **Time:** {occurredAt}
- **Severity:** High
- **Category:** {findingKind}
- **Field:** {field}
- **Finding:** #{findingId}

[Open the console](https://openfarm.ing/dashboard/detections?farm=1&severity=high#detection-412-name)

---
You receive this email as the owner of {farmName} on Open Farming. Quiet hours and the deputy are set under Alerts & connections.
```

Every alert email uses `app/Mail/SecurityAlertEmail.ts` + `resources/emails/security-alert.stx`, with a red strip for an alert and an amber one for a notice. If the design cannot be rendered, the alert goes out as plain text.

::: details Rendered HTML preview (exact output of composeSecurityAlertEmail)
```email-html
from: Open Farming <alerts@openfarm.ing>
to: owner@landgut-weidenhof.de
subject: High-severity finding: Blackgrass outbreak along north headland at Landgut Weidenhof
---
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="stx-build" content="my7umc25dthjhn">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>High-severity finding: Blackgrass outbreak along north headland</title>
<style>
table, td { mso-table-lspace: 0pt; mso-table-rspace: 0pt; }
@media only screen and (max-width: 620px) {
.mail-outer { padding: 20px 12px 28px !important; }
.mail-pad { padding: 28px 22px 30px !important; }
.mail-heading { font-size: 25px !important; }
.mail-button { width: 100% !important; }
.mail-button a { display: block !important; }
}
@media (prefers-color-scheme: dark) {
.mail-page { background-color: #0c0f0b !important; }
.mail-card { background-color: #151a13 !important; border-color: #29321f !important; }
.mail-panel { background-color: #1a2018 !important; border-color: #29321f !important; }
.mail-heading, .mail-strong { color: #e9eee4 !important; }
.mail-text { color: #bcc7b3 !important; }
.mail-muted, .mail-muted a { color: #a3b09a !important; }
.mail-link, .mail-muted .mail-link { color: #ff8b48 !important; }
.mail-rule { border-color: #29321f !important; }
.mail-button td, .mail-button a { background-color: #f0762f !important; color: #180a03 !important; }
}
</style>
</head>
<body class="mail-page" style="margin:0;padding:0;background-color:#f3f5ef;font-family:-apple-system,BlinkMacSystemFont,&#39;Segoe UI&#39;,Roboto,&#39;Helvetica Neue&#39;,Arial,sans-serif;line-height:1.6;color:#10160d;-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:#f3f5ef;mso-hide:all;">A high-severity field detection needs your review. Open the detections page to inspect it and decide whether to treat or dismiss.</div>
<table role="presentation" class="mail-page" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:collapse;background-color:#f3f5ef;">
<tr>
<td class="mail-outer" align="center" style="padding:36px 20px 44px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;max-width:580px;border-collapse:collapse;">
<tr>
<td style="padding:0 4px 20px;text-align:left;">
<a href="https://openfarm.ing" class="mail-strong" style="color:#10160d;text-decoration:none;font-size:18px;font-weight:700;letter-spacing:-0.02em;line-height:34px;"><img src="https://openfarm.ing/images/email/logo.png" width="34" height="34" alt="" style="display:inline-block;width:34px;height:34px;border:0;vertical-align:middle;margin-right:11px;"><span style="vertical-align:middle;">Open Farming</span></a>
</td>
</tr>
<tr>
<td>
<table role="presentation" class="mail-card" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:separate;background-color:#ffffff;border:1px solid #d5ddc9;border-radius:16px;overflow:hidden;">
<tr>
<td height="8" style="height:8px;font-size:0;line-height:0;background-color:#b3201a;border-radius:15px 15px 0 0;">&nbsp;</td>
</tr>
<tr>
<td class="mail-pad" style="padding:36px 40px 38px;text-align:left;">
<p class="mail-muted" style="margin:0 0 6px;color:#525d4a;font-size:14px;line-height:1.6;">Landgut Weidenhof</p>
<h1 class="mail-heading" style="margin:0 0 14px;color:#10160d;font-size:28px;line-height:1.2;font-weight:700;letter-spacing:-0.025em;">High-severity finding: Blackgrass outbreak along north headland</h1>
<p class="mail-strong" style="margin:0 0 20px;color:#10160d;font-size:18px;line-height:1.55;">A high-severity field detection needs your review. Open the detections page to inspect it and decide whether to treat or dismiss.</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;margin:0 0 20px;border-collapse:separate;">
<tr>
<td class="mail-panel" style="padding:16px 18px;background-color:#f3f5ef;border:1px solid #e4e9db;border-radius:10px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:collapse;">
<tr>
<td class="mail-muted mail-rule" width="36%" valign="top" style="width:36%;padding:9px 14px 9px 0;color:#525d4a;font-size:14px;line-height:1.5;">Time</td>
<td class="mail-strong mail-rule" valign="top" style="padding:9px 0;color:#10160d;font-size:15px;line-height:1.5;font-weight:600;overflow-wrap:anywhere;">15 June 2026 at 06:42</td>
</tr>
<tr>
<td class="mail-muted mail-rule" width="36%" valign="top" style="width:36%;padding:9px 14px 9px 0;color:#525d4a;font-size:14px;line-height:1.5;border-top:1px solid #d5ddc9;">Severity</td>
<td class="mail-strong mail-rule" valign="top" style="padding:9px 0;color:#10160d;font-size:15px;line-height:1.5;font-weight:600;overflow-wrap:anywhere;border-top:1px solid #d5ddc9;">High</td>
</tr>
<tr>
<td class="mail-muted mail-rule" width="36%" valign="top" style="width:36%;padding:9px 14px 9px 0;color:#525d4a;font-size:14px;line-height:1.5;border-top:1px solid #d5ddc9;">Category</td>
<td class="mail-strong mail-rule" valign="top" style="padding:9px 0;color:#10160d;font-size:15px;line-height:1.5;font-weight:600;overflow-wrap:anywhere;border-top:1px solid #d5ddc9;">Weeds</td>
</tr>
<tr>
<td class="mail-muted mail-rule" width="36%" valign="top" style="width:36%;padding:9px 14px 9px 0;color:#525d4a;font-size:14px;line-height:1.5;border-top:1px solid #d5ddc9;">Field</td>
<td class="mail-strong mail-rule" valign="top" style="padding:9px 0;color:#10160d;font-size:15px;line-height:1.5;font-weight:600;overflow-wrap:anywhere;border-top:1px solid #d5ddc9;">Nordfeld</td>
</tr>
<tr>
<td class="mail-muted mail-rule" width="36%" valign="top" style="width:36%;padding:9px 14px 9px 0;color:#525d4a;font-size:14px;line-height:1.5;border-top:1px solid #d5ddc9;">Finding</td>
<td class="mail-strong mail-rule" valign="top" style="padding:9px 0;color:#10160d;font-size:15px;line-height:1.5;font-weight:600;overflow-wrap:anywhere;border-top:1px solid #d5ddc9;">#412</td>
</tr>
</table>
</td>
</tr>
</table>
<table role="presentation" class="mail-button" cellpadding="0" cellspacing="0" border="0" style="margin:26px 0;border-collapse:separate;">
<tr>
<td align="center" style="background-color:#a84011;border-radius:10px;">
<a href="https://openfarm.ing/dashboard/detections?farm=1&amp;severity=high#detection-412-name" style="display:inline-block;padding:15px 28px;background-color:#a84011;color:#ffffff;border-radius:10px;font-size:16px;font-weight:600;line-height:1.25;text-align:center;text-decoration:none;">Open the console</a>
</td>
</tr>
</table>
<p class="mail-muted" style="margin:0 0 0;color:#525d4a;font-size:14px;line-height:1.6;">You receive this email as the owner of Landgut Weidenhof on Open Farming. Quiet hours and the deputy are set under Alerts &amp; connections.</p>
</td>
</tr>
</table>
</td>
</tr>
<tr>
<td class="mail-muted" style="padding:22px 4px 0;text-align:left;color:#525d4a;font-size:13px;line-height:1.7;">
&copy; 2026 Open Farming &nbsp;&middot;&nbsp;
<a href="https://openfarm.ing" style="color:#525d4a;text-decoration:underline;">openfarm.ing</a> &nbsp;&middot;&nbsp;
<a href="https://openfarm.ing/contact" style="color:#525d4a;text-decoration:underline;">Contact</a> &nbsp;&middot;&nbsp;
<a href="https://openfarm.ing/privacy" style="color:#525d4a;text-decoration:underline;">Privacy</a>
</td>
</tr>
</table>
</td>
</tr>
</table>
</body>
</html>
```
:::

### Frost Night Warning (`frost`) <Badge type="warning" text="Weather" /> <Badge type="tip" text="In-App + Email + Push" />

Triggered by `WarnFrostNights` (`app/Support/agronomy/frost-warning.ts`) when a mapped parcel's overnight forecast drops near or below `0.0 °C`. Also surfaces as a frost banner at the top of `/dashboard/weather`.

```email
from: Open Farming <alerts@openfarm.ing>
to: {ownerEmail}
subject: Frost forecast at {farmName}
preheader: Sub-zero temperatures expected overnight on {fieldCount} parcel(s).
---
The forecast drops to freezing or near freezing overnight on one or more of your mapped fields. Check the weather page to plan frost protection or delay spraying.

- **Südhang Orchard:** -1.8 °C around 05:00
- **Nordfeld:** 0.4 °C around 05:00
- **Additional fields:** {moreFields}

[Open the console](https://openfarm.ing/dashboard/weather)

---
You receive this email as the owner of {farmName} on Open Farming.
```

### Weekly Holding Digest (`WeeklyHoldingDigest`) <Badge type="info" text="Weekly Summary" />

Dispatched every Monday by `SendWeeklyHoldingDigest` (`app/Mail/WeeklyHoldingDigest.ts` + `resources/emails/weekly-digest.stx`) when the holding has recorded activity, open findings, expiring permits/sensor batteries, or upcoming PHI/REI/veterinary waiting period releases. Suppressed automatically when there is no news (`digestHasNews() === false`).

```email
from: Open Farming <hello@openfarm.ing>
to: {recipientName} <{ownerEmail}>
subject: Weekly summary for {farmName} ({date})
preheader: Completed flights, open detections, security status, and upcoming waiting periods.
---
Hello {recipientName}, here is what your holding recorded this week on Open Farming.

- **Flights completed:** {flightsCompleted}
- **Open detections:** {openDetections}
- **Open security incidents:** {openSecurityIncidents}
- **Security mode:** {securityMode}

**Needs attention:**

- Sensor Gate-North battery at 14%
- Flight permit expires in 12 days

**Waiting periods ending this week:**

- Nordfeld PHI clearance (18 June 2026 at 06:00)

[Open the console](https://openfarm.ing/dashboard)

---
Change your digest setting on `/account` or unsubscribe with one click.
```

::: details Rendered HTML preview (exact output of composeWeeklyHoldingDigest)
```email-html
from: Open Farming <hello@openfarm.ing>
to: Henrik <owner@landgut-weidenhof.de>
subject: Landgut Weidenhof: your week up to 15 Jun 2026
---
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="stx-build" content="my7umc25dthjhn">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>Your week up to 15 Jun 2026</title>
<style>
table, td { mso-table-lspace: 0pt; mso-table-rspace: 0pt; }
@media only screen and (max-width: 620px) {
.mail-outer { padding: 20px 12px 28px !important; }
.mail-pad { padding: 28px 22px 30px !important; }
.mail-heading { font-size: 25px !important; }
.mail-button { width: 100% !important; }
.mail-button a { display: block !important; }
}
@media (prefers-color-scheme: dark) {
.mail-page { background-color: #0c0f0b !important; }
.mail-card { background-color: #151a13 !important; border-color: #29321f !important; }
.mail-panel { background-color: #1a2018 !important; border-color: #29321f !important; }
.mail-heading, .mail-strong { color: #e9eee4 !important; }
.mail-text { color: #bcc7b3 !important; }
.mail-muted, .mail-muted a { color: #a3b09a !important; }
.mail-link, .mail-muted .mail-link { color: #ff8b48 !important; }
.mail-rule { border-color: #29321f !important; }
.mail-button td, .mail-button a { background-color: #f0762f !important; color: #180a03 !important; }
}
</style>
</head>
<body class="mail-page" style="margin:0;padding:0;background-color:#f3f5ef;font-family:-apple-system,BlinkMacSystemFont,&#39;Segoe UI&#39;,Roboto,&#39;Helvetica Neue&#39;,Arial,sans-serif;line-height:1.6;color:#10160d;-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:#f3f5ef;mso-hide:all;">&#123;&#8288;&#123; farm }}: &#123;&#8288;&#123; intro }}</div>
<table role="presentation" class="mail-page" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:collapse;background-color:#f3f5ef;">
<tr>
<td class="mail-outer" align="center" style="padding:36px 20px 44px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;max-width:580px;border-collapse:collapse;">
<tr>
<td style="padding:0 4px 20px;text-align:left;">
<a href="https://openfarm.ing" class="mail-strong" style="color:#10160d;text-decoration:none;font-size:18px;font-weight:700;letter-spacing:-0.02em;line-height:34px;"><img src="https://openfarm.ing/images/email/logo.png" width="34" height="34" alt="" style="display:inline-block;width:34px;height:34px;border:0;vertical-align:middle;margin-right:11px;"><span style="vertical-align:middle;">Open Farming</span></a>
</td>
</tr>
<tr>
<td>
<table role="presentation" class="mail-card" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:separate;background-color:#ffffff;border:1px solid #d5ddc9;border-radius:16px;overflow:hidden;">
<tr>
<td style="font-size:0;line-height:0;background-color:#93a386;border-radius:15px 15px 0 0;"><img src="https://openfarm.ing/images/email/orchard.jpg" width="580" alt="" style="display:block;width:100%;height:auto;border:0;border-radius:15px 15px 0 0;"></td>
</tr>
<tr>
<td class="mail-pad" style="padding:36px 40px 38px;text-align:left;">
<p class="mail-muted" style="margin:0 0 6px;color:#525d4a;font-size:14px;line-height:1.6;">Landgut Weidenhof</p>
<h1 class="mail-heading" style="margin:0 0 14px;color:#10160d;font-size:28px;line-height:1.2;font-weight:700;letter-spacing:-0.025em;">Your week up to 15 Jun 2026</h1>
<p class="mail-text" style="margin:0 0 12px;color:#3b4436;font-size:16px;line-height:1.6;">Hello Henrik, here is what your holding recorded this week.</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;margin:0 0 24px;border-collapse:collapse;">
<tr>
<td class="mail-text mail-rule" style="padding:12px 16px 12px 0;color:#3b4436;font-size:15px;line-height:1.45;border-bottom:1px solid #e4e9db;">Flights completed this week</td>
<td class="mail-strong mail-rule" align="right" style="padding:12px 0;color:#10160d;font-size:20px;line-height:1.3;font-weight:700;text-align:right;border-bottom:1px solid #e4e9db;">4</td>
</tr>
<tr>
<td class="mail-text mail-rule" style="padding:12px 16px 12px 0;color:#3b4436;font-size:15px;line-height:1.45;border-bottom:1px solid #e4e9db;">Findings from these flights still open</td>
<td class="mail-strong mail-rule" align="right" style="padding:12px 0;color:#10160d;font-size:20px;line-height:1.3;font-weight:700;text-align:right;border-bottom:1px solid #e4e9db;">9</td>
</tr>
<tr>
<td class="mail-text mail-rule" style="padding:12px 16px 12px 0;color:#3b4436;font-size:15px;line-height:1.45;border-bottom:1px solid #e4e9db;">Open security incidents</td>
<td class="mail-strong mail-rule" align="right" style="padding:12px 0;color:#10160d;font-size:20px;line-height:1.3;font-weight:700;text-align:right;border-bottom:1px solid #e4e9db;">0</td>
</tr>
<tr>
<td class="mail-text mail-rule" style="padding:12px 16px 12px 0;color:#3b4436;font-size:15px;line-height:1.45;border-bottom:1px solid #e4e9db;">Security mode</td>
<td class="mail-strong mail-rule" align="right" style="padding:12px 0;color:#10160d;font-size:20px;line-height:1.3;font-weight:700;text-align:right;border-bottom:1px solid #e4e9db;">Night armed</td>
</tr>
</table>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;margin:0 0 20px;border-collapse:separate;">
<tr>
<td class="mail-panel" style="padding:16px 18px;background-color:#f3f5ef;border:1px solid #e4e9db;border-radius:10px;">
<h2 class="mail-strong" style="margin:0 0 6px;color:#10160d;font-size:16px;line-height:1.4;font-weight:700;">Needs your attention</h2>
<p class="mail-text" style="margin:6px 0 0;color:#3b4436;font-size:15px;line-height:1.5;overflow-wrap:anywhere;">The battery of sensor Gate-North is at 14%.</p>
</td>
</tr>
</table>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;margin:0 0 20px;border-collapse:separate;">
<tr>
<td class="mail-panel" style="padding:16px 18px;background-color:#f3f5ef;border:1px solid #e4e9db;border-radius:10px;">
<h2 class="mail-strong" style="margin:0 0 6px;color:#10160d;font-size:16px;line-height:1.4;font-weight:700;">Waiting periods ending in the next seven days</h2>
<p class="mail-text" style="margin:6px 0 0;color:#3b4436;font-size:15px;line-height:1.5;overflow-wrap:anywhere;">Nordfeld: harvest allowed again (18 June 2026 at 06:00)</p>
<p class="mail-muted" style="margin:10px 0 0;color:#525d4a;font-size:13px;line-height:1.5;">Check the label or the prescription before you harvest or deliver.</p>
</td>
</tr>
</table>
<table role="presentation" class="mail-button" cellpadding="0" cellspacing="0" border="0" style="margin:26px 0;border-collapse:separate;">
<tr>
<td align="center" style="background-color:#a84011;border-radius:10px;">
<a href="https://openfarm.ing/dashboard?farm=1" style="display:inline-block;padding:15px 28px;background-color:#a84011;color:#ffffff;border-radius:10px;font-size:16px;font-weight:600;line-height:1.25;text-align:center;text-decoration:none;">Open my holding</a>
</td>
</tr>
</table>
<p class="mail-muted" style="margin:0 0 0;color:#525d4a;font-size:14px;line-height:1.6;"><a href="https://openfarm.ing/account#your-details" class="mail-link" style="color:#a84011;">Change language or stop this email</a> &nbsp;&middot;&nbsp; <a href="https://openfarm.ing/unsubscribe" class="mail-link" style="color:#a84011;">Unsubscribe</a></p>
</td>
</tr>
</table>
</td>
</tr>
<tr>
<td class="mail-muted" style="padding:22px 4px 0;text-align:left;color:#525d4a;font-size:13px;line-height:1.7;">
&copy; 2026 Open Farming &nbsp;&middot;&nbsp;
<a href="https://openfarm.ing" style="color:#525d4a;text-decoration:underline;">openfarm.ing</a> &nbsp;&middot;&nbsp;
<a href="https://openfarm.ing/contact" style="color:#525d4a;text-decoration:underline;">Contact</a> &nbsp;&middot;&nbsp;
<a href="https://openfarm.ing/privacy" style="color:#525d4a;text-decoration:underline;">Privacy</a>
</td>
</tr>
</table>
</td>
</tr>
</table>
</body>
</html>
```
:::

---

## 2. Farm Security & Life-Safety Alerts

### Security Incident (`incident`) <Badge type="danger" text="Life-Safety · Bypasses Quiet Hours" />

Triggered by `fanOutSecurityEvent('incident.created' | 'incident.escalated')` for `high`/`critical` incidents, perimeter intruders, or barn power cuts. If the owner does not answer within `escalate_minutes`, the exact incident escalates automatically to the holding's deputy and VdS control room.

```email
from: Open Farming <alerts@openfarm.ing>
to: {ownerEmail}
subject: Perimeter intruder at {farmName}
preheader: Critical security alert in {zone} (#{incidentId}).
---
A security incident was raised on your holding and needs attention.

- **Time:** {occurredAt}
- **Severity:** Critical
- **Zone:** {zone}
- **Incident:** #{incidentId}

[Open the console](https://openfarm.ing/dashboard/security)

---
You receive this email as the owner of {farmName} on Open Farming.
```

When escalated to the deputy after `escalate_minutes` unanswered:

```email
from: Open Farming <alerts@openfarm.ing>
to: {deputyEmail}
subject: Perimeter intruder at {farmName}
preheader: Unanswered escalation from {farmName}.
---
**Nobody at the holding answered this alert in time, so it has been passed to you as deputy.**

A security incident was raised on your holding and needs attention.

- **Time:** {occurredAt}
- **Severity:** Critical
- **Zone:** {zone}
- **Incident:** #{incidentId}

---
You receive this email as the named deputy for {farmName} on Open Farming.
```

### Concealed Duress / Coercion Alarm (`duress`) <Badge type="danger" text="Deputy Only · Zero On-Site Trace" />

> [!CAUTION]
> A concealed duress alarm (`DURESS_THREAT`) is routed **exclusively to the deputy and external control room**. It is **never** written to the owner's in-app inbox, **never** queued for browser push on site, **never** broadcast to `GET /api/stream/holding`, and **never** listed in `pendingOutboxCount`.

```email
from: Open Farming <alerts@openfarm.ing>
to: {deputyEmail}
subject: Silent duress alarm at {farmName}
preheader: Immediate off-site assistance requested. Do not call the site directly.
---
A silent duress alarm was triggered at {farmName}. Do not display or repeat this alert on site; follow your agreed emergency protocol.

- **Time:** {occurredAt}

---
You receive this email as the named deputy for {farmName} on Open Farming.
```

### Fleet Emergency Halt (`halt`) <Badge type="danger" text="Life-Safety" />

Sent when any authorised operator triggers the Fleet Emergency Halt from `/dashboard/security`, the API, or the mobile app.

```email
from: Open Farming <alerts@openfarm.ing>
to: {ownerEmail}
subject: Fleet emergency halt at {farmName}
preheader: {moves} active herd move(s) stopped and {flights} scheduled flight(s) cancelled.
---
The Fleet Emergency Halt was activated. {moves} active herd move(s) were stopped and {flights} flight(s) were cancelled. No aircraft may take off until the halt is cleared.

- **Time:** {occurredAt}

[Open the console](https://openfarm.ing/dashboard/security)
```

### Overdue Lone-Worker Check-In (`lone_worker`) <Badge type="danger" text="Life-Safety + Live Activity" />

Triggered by `MonitorLoneWorkerCheckIns` when a worker's shift check-in timer expires without confirmation. Also pushes an overdue warning state to the worker's and owner's **Live Activity** (Lock Screen + Web Dock).

```email
from: Open Farming <alerts@openfarm.ing>
to: {ownerEmail}
subject: Missed lone-worker check-in at {farmName}
preheader: {worker} missed check-in at {place}.
---
A lone worker missed their scheduled check-in. Contact them right away or send someone to check on them.

- **Time:** {occurredAt}
- **Worker:** {worker}
- **Task:** {task}
- **Place:** {place}
- **Check-in due:** {dueAt}

[Open the console](https://openfarm.ing/dashboard/security)
```

### Sensors Offline (`sensors_offline`) <Badge type="warning" text="Security" />

Raised by `MonitorSecurityHeartbeats` when one or more perimeter cameras, acoustic nodes, or gate sensors stop sending heartbeats.

```email
from: Open Farming <alerts@openfarm.ing>
to: {ownerEmail}
subject: Security sensors offline at {farmName}
preheader: No heartbeat received from {sensors}.
---
One or more security sensors stopped reporting. Check power, mobile signal, or tamper alerts for the affected nodes.

- **Time:** {occurredAt}
- **Sensors:** {sensors}

[Open the console](https://openfarm.ing/dashboard/security)
```

---

## 3. Herding & Livestock Alerts

### Herd Move Aborted (`move_aborted`) & Overdue (`move_overdue`) <Badge type="warning" text="Herding + Live Activity" />

Raised by `LogHerdMoveAlert` and `MonitorHerdDrives` whenever a live drive is aborted mid-flight or fails to report completion within its authorised window.

```email
from: Open Farming <alerts@openfarm.ing>
to: {ownerEmail}
subject: Herd move aborted at {farmName}
preheader: Herd drive #{moveId} was halted while under way.
---
A herd move was aborted while the drone was under way. Check the pasture and confirm the herd is calm and fenced in.

- **Time:** {occurredAt}
- **Move:** #{moveId}

[Open the console](https://openfarm.ing/dashboard/herding)
```

```email
from: Open Farming <alerts@openfarm.ing>
to: {ownerEmail}
subject: Herd move overdue at {farmName}
preheader: Herd drive #{moveId} has not reported back since {startedAt}.
---
A herd drive started at {startedAt} has not reported back within its expected window. Check the aircraft and the animals.

- **Time:** {occurredAt}
- **Move:** #{moveId}
- **Started:** {startedAt}

[Open the console](https://openfarm.ing/dashboard/herding)
```

### Animals Missing After Head Count (`animals_missing`) <Badge type="danger" text="Livestock Welfare" />

Raised when a post-move or routine aerial/manual head count records fewer animals than registered for the herd.

```email
from: Open Farming <alerts@openfarm.ing>
to: {ownerEmail}
subject: Missing animals in head count at {farmName}
preheader: Counted {counted} of {expected} in {herd}.
---
A head count found fewer animals than expected. Inspect fence lines and adjacent paddocks.

- **Time:** {occurredAt}
- **Herd:** {herd}
- **Place:** {field}
- **Counted:** {counted} of {expected}

[Open the console](https://openfarm.ing/dashboard/herding)
```

---

## 4. Holding Upkeep & Regulatory Compliance (`upkeep`)

Triggered daily by `CheckSecurityExpiries`, `WatchDrones`, and `RunWave9ComplianceWatchdog` (`app/Support/notifications/upkeep.ts`). Aggregates up to **12 actionable compliance and hardware items** into a single daily notice so farmers are never spammed:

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

```email
from: Open Farming <alerts@openfarm.ing>
to: {ownerEmail}
subject: Upkeep needed at {farmName}
preheader: Permits, drone papers, EASA/GDPR deadlines, or sensor maintenance need attention.
---
The following items on your holding need attention before they block operations or compliance:

- **Flight permit:** Expires in 9 days
- **Scout-01 (SN-000123):** Insurance or papers expire on 31 March 2027
- **EASA 72-hour occurrence:** Occurrence OCC-19 on SN-000123 due in 18 hours
- **GDPR data-subject request:** Request DSAR-4 (access) due in 4 days

[Open the console](https://openfarm.ing/dashboard)
```

---

## 5. Orchard Tree Adoption & Harvest Box Notifications

Implemented in `app/Mail/TreeAdoptionEmails.ts` (+ `resources/emails/details-notice.stx`) and `app/Support/trees/notifications.ts`. Every orchard lifecycle event delivers **email + in-app inbox + browser/mobile push** (and a live holding SSE toast to the farmer on new subscribers). All of them use the language the recipient chose.

### Tree Adoption Confirmation (`tree.adopted`) <Badge type="tip" text="Adopter · Email + In-App + Push" />

```email
from: Open Farming <hello@openfarm.ing>
to: {adopterName} <{adopterEmail}>
subject: Welcome to your adopted tree: {treeName} at {farmName}
preheader: Adoption certificate {certificateCode} is active.
---
Thank you, {adopterName}! Your adoption of **{treeName}** ({cultivar}) at **{farmName}** is now active.

- **Certificate:** {certificateCode}
- **Quantity:** {quantity}x ({formattedPrice}/{billingInterval})
- **Harvest boxes per year:** {shipmentsPerYear} ({harvestMonths})

[View my trees](https://openfarm.ing/my-trees)
```

### New Tree Subscriber Notice (`tree.new_subscriber`) <Badge type="tip" text="Farmer · Email + In-App + Push + SSE" />

```email
from: Open Farming <hello@openfarm.ing>
to: {ownerEmail}
subject: New tree subscriber: {treeName} ({certificateCode})
preheader: {adopterName} adopted {quantity}x {treeName}.
---
Good news for **{farmName}**! **{adopterName}** ({adopterEmail}) just adopted **{quantity}x {treeName}**.

- **Certificate:** {certificateCode}
- **Plan:** {formattedPrice}/{billingInterval}
- **Shipping address:** {shippingAddress}

[Manage orchard subscriptions](https://openfarm.ing/dashboard/trees?farm=1)
```

### Seasonal Orchard Journal Update (`tree.journal_update`) <Badge type="info" text="Adopter · Email + In-App + Push" />

```email
from: Open Farming <hello@openfarm.ing>
to: {adopterName} <{adopterEmail}>
subject: Orchard update for {treeName}: {title}
preheader: New {seasonLabel} note from {farmName}.
---
**{farmName}** posted a new **{seasonLabel}** journal update for your adopted tree **{treeName}**:

> {body}

- **Canopy health:** {canopyHealthPct}%
- **Recent rainfall:** {rainfallMm} mm

[Read tree journal](https://openfarm.ing/trees/navelina-orange-14)
```

### Harvest Box Shipped (`tree.shipment_dispatched`) <Badge type="tip" text="Adopter · Email + In-App + Push" />

```email
from: Open Farming <hello@openfarm.ing>
to: {adopterName} <{adopterEmail}>
subject: Harvest box shipped: {treeName} ({seasonLabel})
preheader: Your {boxWeightKg} kg harvest box from {farmName} is on the way.
---
Your **{seasonLabel}** harvest box from **{treeName}** at **{farmName}** has been dispatched!

- **Box weight:** {boxWeightKg} kg
- **Carrier:** {carrier}
- **Tracking number:** {trackingNumber}
- **Farmer tasting notes:** {tastingNotes}

[Track in My Trees](https://openfarm.ing/my-trees)
```

::: details Rendered HTML preview (exact output of composeTreeShipmentDispatchedEmail)
```email-html
from: Open Farming <hello@openfarm.ing>
to: Clara Meyer <clara@example.com>
subject: Harvest box shipped: Navelina Orange #14 (Winter 2026 Harvest)
---
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="stx-build" content="my7vnb9l4cr9rs">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>Your harvest box is on its way</title>
<style>
table, td { mso-table-lspace: 0pt; mso-table-rspace: 0pt; }
@media only screen and (max-width: 620px) {
.mail-outer { padding: 20px 12px 28px !important; }
.mail-pad { padding: 28px 22px 30px !important; }
.mail-heading { font-size: 25px !important; }
.mail-button { width: 100% !important; }
.mail-button a { display: block !important; }
}
@media (prefers-color-scheme: dark) {
.mail-page { background-color: #0c0f0b !important; }
.mail-card { background-color: #151a13 !important; border-color: #29321f !important; }
.mail-panel { background-color: #1a2018 !important; border-color: #29321f !important; }
.mail-heading, .mail-strong { color: #e9eee4 !important; }
.mail-text { color: #bcc7b3 !important; }
.mail-muted, .mail-muted a { color: #a3b09a !important; }
.mail-link, .mail-muted .mail-link { color: #ff8b48 !important; }
.mail-rule { border-color: #29321f !important; }
.mail-button td, .mail-button a { background-color: #f0762f !important; color: #180a03 !important; }
}
</style>
</head>
<body class="mail-page" style="margin:0;padding:0;background-color:#f3f5ef;font-family:-apple-system,BlinkMacSystemFont,&#39;Segoe UI&#39;,Roboto,&#39;Helvetica Neue&#39;,Arial,sans-serif;line-height:1.6;color:#10160d;-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:#f3f5ef;mso-hide:all;">Hi Clara Meyer, Finca Sol del Valle has shipped your harvest box from Navelina Orange #14.</div>
<table role="presentation" class="mail-page" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:collapse;background-color:#f3f5ef;">
<tr>
<td class="mail-outer" align="center" style="padding:36px 20px 44px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;max-width:580px;border-collapse:collapse;">
<tr>
<td style="padding:0 4px 20px;text-align:left;">
<a href="https://openfarm.ing" class="mail-strong" style="color:#10160d;text-decoration:none;font-size:18px;font-weight:700;letter-spacing:-0.02em;line-height:34px;"><img src="https://openfarm.ing/images/email/logo.png" width="34" height="34" alt="" style="display:inline-block;width:34px;height:34px;border:0;vertical-align:middle;margin-right:11px;"><span style="vertical-align:middle;">Open Farming</span></a>
</td>
</tr>
<tr>
<td>
<table role="presentation" class="mail-card" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:separate;background-color:#ffffff;border:1px solid #d5ddc9;border-radius:16px;overflow:hidden;">
<tr>
<td style="font-size:0;line-height:0;background-color:#93a386;border-radius:15px 15px 0 0;"><img src="https://openfarm.ing/images/email/orchard.jpg" width="580" alt="" style="display:block;width:100%;height:auto;border:0;border-radius:15px 15px 0 0;"></td>
</tr>
<tr>
<td class="mail-pad" style="padding:36px 40px 38px;text-align:left;">
<p class="mail-muted" style="margin:0 0 6px;color:#525d4a;font-size:14px;line-height:1.6;">Finca Sol del Valle</p>
<h1 class="mail-heading" style="margin:0 0 14px;color:#10160d;font-size:28px;line-height:1.2;font-weight:700;letter-spacing:-0.025em;">Your harvest box is on its way</h1>
<p class="mail-text" style="margin:0 0 20px;color:#3b4436;font-size:16px;line-height:1.6;">Hi Clara Meyer, Finca Sol del Valle has shipped your harvest box from Navelina Orange #14.</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;margin:0 0 20px;border-collapse:separate;">
<tr>
<td class="mail-panel" style="padding:16px 18px;background-color:#f3f5ef;border:1px solid #e4e9db;border-radius:10px;">
<p class="mail-strong" style="margin:0;color:#10160d;font-size:16px;line-height:1.6;white-space:pre-line;overflow-wrap:anywhere;">Bright citrus, picked at dawn.</p>
</td>
</tr>
</table>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;margin:0 0 24px;border-collapse:collapse;">
<tr>
<td class="mail-muted mail-rule" width="36%" valign="top" style="width:36%;padding:11px 14px 11px 0;color:#525d4a;font-size:14px;line-height:1.5;border-bottom:1px solid #e4e9db;">Harvest season</td>
<td class="mail-strong mail-rule" valign="top" style="padding:11px 0;color:#10160d;font-size:15px;line-height:1.5;font-weight:600;overflow-wrap:anywhere;border-bottom:1px solid #e4e9db;">Winter 2026 Harvest</td>
</tr>
<tr>
<td class="mail-muted mail-rule" width="36%" valign="top" style="width:36%;padding:11px 14px 11px 0;color:#525d4a;font-size:14px;line-height:1.5;border-bottom:1px solid #e4e9db;">Box weight</td>
<td class="mail-strong mail-rule" valign="top" style="padding:11px 0;color:#10160d;font-size:15px;line-height:1.5;font-weight:600;overflow-wrap:anywhere;border-bottom:1px solid #e4e9db;">5 kg</td>
</tr>
<tr>
<td class="mail-muted mail-rule" width="36%" valign="top" style="width:36%;padding:11px 14px 11px 0;color:#525d4a;font-size:14px;line-height:1.5;border-bottom:1px solid #e4e9db;">Carrier</td>
<td class="mail-strong mail-rule" valign="top" style="padding:11px 0;color:#10160d;font-size:15px;line-height:1.5;font-weight:600;overflow-wrap:anywhere;border-bottom:1px solid #e4e9db;">DHL GoGreen</td>
</tr>
<tr>
<td class="mail-muted mail-rule" width="36%" valign="top" style="width:36%;padding:11px 14px 11px 0;color:#525d4a;font-size:14px;line-height:1.5;border-bottom:1px solid #e4e9db;">Tracking number</td>
<td class="mail-strong mail-rule" valign="top" style="padding:11px 0;color:#10160d;font-size:15px;line-height:1.5;font-weight:600;overflow-wrap:anywhere;border-bottom:1px solid #e4e9db;">JJD000390007882</td>
</tr>
</table>
<table role="presentation" class="mail-button" cellpadding="0" cellspacing="0" border="0" style="margin:26px 0;border-collapse:separate;">
<tr>
<td align="center" style="background-color:#a84011;border-radius:10px;">
<a href="https://openfarm.ing/my-trees" style="display:inline-block;padding:15px 28px;background-color:#a84011;color:#ffffff;border-radius:10px;font-size:16px;font-weight:600;line-height:1.25;text-align:center;text-decoration:none;">View shipment in My Trees</a>
</td>
</tr>
</table>
<p class="mail-muted" style="margin:0 0 0;color:#525d4a;font-size:14px;line-height:1.6;">Enjoy the harvest and thank you for supporting direct orchard farming.</p>
</td>
</tr>
</table>
</td>
</tr>
<tr>
<td class="mail-muted" style="padding:22px 4px 0;text-align:left;color:#525d4a;font-size:13px;line-height:1.7;">
&copy; 2026 Open Farming &nbsp;&middot;&nbsp;
<a href="https://openfarm.ing" style="color:#525d4a;text-decoration:underline;">openfarm.ing</a> &nbsp;&middot;&nbsp;
<a href="https://openfarm.ing/contact" style="color:#525d4a;text-decoration:underline;">Contact</a> &nbsp;&middot;&nbsp;
<a href="https://openfarm.ing/privacy" style="color:#525d4a;text-decoration:underline;">Privacy</a>
</td>
</tr>
</table>
</td>
</tr>
</table>
</body>
</html>
```
:::

---

## 6. Team Access & Contractor Work Ticket Notifications

### Team Holding Invitation (`team.access_granted`) <Badge type="info" text="Email + In-App + Push" />

Sent by `TeamGrantAction` (`app/Actions/Team/TeamAccessAction.ts` + `resources/emails/team-invitation.stx`). When the recipient already holds a verified Open Farming account, they also receive an instant in-app inbox and push notification.

```email
from: Open Farming <hello@openfarm.ing>
to: {email}
subject: You were given access to {holding} on Open Farming
preheader: {inviter} granted you the {role} role on {holding}.
---
**{inviter}** granted you **{role}** access to **{holding}** on Open Farming.

- **Role:** {role}
- **Valid until:** {until}

[Open holding dashboard](https://openfarm.ing/dashboard?farm=1)
```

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

```email
from: Open Farming <hello@openfarm.ing>
to: {listing email}
subject: Your code for {farm} on Open Farming
---
Somebody says that **{farm}** is theirs and wants to run its page on Open Farming. If that is you, enter this code on the page where you started:

**{code}**

The code is valid for 30 minutes. If nobody at your farm asked for it, do not pass it on, and nothing will change.
```

```email
from: Open Farming <hello@openfarm.ing>
to: {everybody who runs the page}
subject: A question for {farm}
---
{person} asked this on the page of **{farm}** on Open Farming:

> {question}

Only the people who run the page can see it for now. Your answer puts both on the page, without the person's name, and we tell them. Please answer there, because a reply to this email does not reach them.

[Answer the question](https://openfarm.ing/dashboard/profile?farm=1#questions)
```

---

## 7. Account, Authentication, Newsletter & Visit Booking Emails

Every account email renders from `resources/emails/*.stx` in the user's locale (`en`, `de`, or `nl`):

### Welcome (`welcome.stx`) & Email Verification (`email-verification.stx`) <Badge type="info" text="Onboarding" />

```email
from: Open Farming <hello@openfarm.ing>
to: {name} <{email}>
subject: Welcome to Open Farming
preheader: Your farmer account is ready.
---
Welcome, {name}! Your Open Farming account is ready. Connect your first field, explore the demonstration farm, or configure your notification channels.

[Open your dashboard](https://openfarm.ing/dashboard)
```

```email
from: Open Farming <hello@openfarm.ing>
to: {email}
subject: Confirm your email address on Open Farming
preheader: Verify your email to enable team invites, digests, and alert mail.
---
Please confirm that **{email}** belongs to you. Once verified, you can receive holding alerts, weekly digests, and team invitations.

[Verify email address](https://openfarm.ing/api/auth/verify-email/1/token)
```

### Account Exists (`account-exists.stx`), Password Reset (`password-reset.stx`) & Password Changed (`password-changed.stx`) <Badge type="warning" text="Account Security" />

```email
from: Open Farming <hello@openfarm.ing>
to: {email}
subject: Someone tried to register with your address on Open Farming
preheader: No duplicate account was created.
---
Someone just submitted the sign-up form using your email address. Because an account already exists, nothing was changed. If this was you, sign in or request a password reset.

[Sign in](https://openfarm.ing/login)
```

```email
from: Open Farming <hello@openfarm.ing>
to: {email}
subject: Reset your Open Farming password
preheader: Single-use link valid for {expireMinutes} minutes.
---
Use the button below to choose a new password for your Open Farming account. This single-use link expires in **{expireMinutes} minutes**.

[Choose a new password](https://openfarm.ing/reset-password?token=example)
```

```email
from: Open Farming <hello@openfarm.ing>
to: {email}
subject: Your Open Farming password was changed
preheader: Changed on {changedAt}.
---
Your Open Farming password was changed on **{changedAt}**. If you did not make this change, reset your password right away and contact {supportEmail}.
```

### Newsletter Double Opt-In (`SubscriptionConfirmRequest`) & Welcome (`SubscriptionConfirmation`) <Badge type="info" text="Updates" />

```email
from: Open Farming <hello@openfarm.ing>
to: {email}
subject: Confirm your Open Farming updates subscription
preheader: Click to confirm within {days} days.
---
You asked to receive Open Farming updates at **{email}**. Confirm on the next page within **{days} days** to join. Ignore this email to decline.

[Confirm subscription](https://openfarm.ing/subscribe/confirm?token=example)
```

```email
from: Open Farming <hello@openfarm.ing>
to: {email}
subject: You are subscribed to Open Farming updates
preheader: Explore the demonstration field report, capabilities, and build guides.
---
Thanks for confirming! You will receive major releases, field-report updates, and open hardware build notes.

- [Read the field report](https://openfarm.ing/field-report)
- [Browse all 21 capabilities](https://openfarm.ing/features)
- [Open hardware build guides](https://openfarm.ing/docs/build/)

---
One-click RFC 8058 `List-Unsubscribe` header included on every newsletter email.
```

### Visit Booking Notice (`VisitBookingNotice`) & End-to-End Test Alert (`notification.test`) <Badge type="info" text="Operations" />

Both use `resources/emails/details-notice.stx`. The booking notice goes to the team in English.

```email
from: Open Farming <hello@openfarm.ing>
to: team@openfarm.ing
subject: Visit booked: {name} ({farmName})
preheader: {segment} holding ({hectares} ha) requested a site visit.
---
- **Name:** {name}
- **Email:** {email}
- **Farm:** {farmName}
- **Segment:** {segment}
- **Hectares:** {hectares}
- **Booked from:** {source}

{message}

---
Reply to this email to answer the farmer directly.
```

```email
from: Open Farming <hello@openfarm.ing>
to: {farmerEmail}
subject: Open Farming test notification
preheader: End-to-end check across inbox, email, and browser/mobile push.
---
This test alert confirms that your in-app inbox, verified email address, and connected browser or mobile push devices are receiving notifications from Open Farming.

[Open Notification Center](https://openfarm.ing/dashboard/notifications)
```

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

## 10. Trilingual Localization (`en`, `de`, `nl`)

Every holding alert and account email renders in the holding's or user's configured language (`en`, `de`, or `nl`), with localized dates, decimal commas, and localized deep links (`/de/...`, `/nl/...`). Here is the exact same overnight frost alert across all three languages:

```email
from: Open Farming <alerts@openfarm.ing>
to: {ownerEmail}
subject: Frost forecast tonight at {farmName}
---
The forecast drops to freezing overnight on one or more mapped fields:

- **Südhang Orchard:** -2.5 °C around 05:00

[Open the console](https://openfarm.ing/dashboard/weather)
```

```email
from: Open Farming <alerts@openfarm.ing>
to: {ownerEmail}
subject: Frost heute Nacht erwartet auf {farmName}
---
Die Vorhersage fällt heute Nacht auf einem oder mehreren Ihrer Felder unter den Gefrierpunkt:

- **Südhang Obstbau:** -2,5 °C gegen 05:00

[Konsole öffnen](https://openfarm.ing/de/dashboard/weather)
```

```email
from: Open Farming <alerts@openfarm.ing>
to: {ownerEmail}
subject: Vorst verwacht vannacht op {farmName}
---
De weersverwachting daalt vannacht onder het vriespunt op een of meer percelen:

- **Südhang Boomgaard:** -2,5 °C rond 05:00

[Console openen](https://openfarm.ing/nl/dashboard/weather)
```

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
