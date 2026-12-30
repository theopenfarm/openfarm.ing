---
title: Every Email We Send
description: "Every email Open Farming sends, exactly as it arrives: field and security alerts, tree adoption, farm pages, invitations, accounts and the weekly summary."
---

# Every email we send

These are the emails Open Farming sends, exactly as they arrive. Each one comes from
the code that sends it, filled with made-up farms and people, so the wording,
colors and buttons are the real ones.

- **Dark version:** switch these docs to dark and the emails follow, as they do in a mail app set to dark.
- **On a phone:** the emails adapt to a narrow screen. Open this page on one to see it.
- **As text:** open **Message copy** under an email to read or copy its words. Mail apps that show no design get the same words.

For push notifications, live activities, quiet hours and what happens when a
message cannot be delivered, see [Notifications & alerts](/guide/notifications).

## At a glance

| Emails | Who gets them | Can be turned off |
|---|---|---|
| [Security and safety](#security-and-safety) | The owner, then the deputy when nobody answers an alarm | Not when a life may be at risk |
| [Fields and weather](#fields-and-weather) | The owner | Yes |
| [Herds](#herds) | The owner, then the deputy when a move stays overdue | Not when a life may be at risk |
| [Upkeep and the weekly summary](#upkeep-and-the-weekly-summary) | The owner | Yes |
| [Tree adoption](#tree-adoption) | Whoever adopted a tree, and the farm | No |
| [Farm pages](#farm-pages) | People who run, claim, ask or report | The question and answer emails |
| [Invitations](#invitations) | Whoever was invited | No |
| [Accounts and passwords](#accounts-and-passwords) | The account holder | No |
| [Waitlist](#waitlist) | Whoever signed up | Yes, in every email |
| [Our own team](#our-own-team) | The Open Farming team | No |

Alerts about an intruder, a power cut, a critical incident, a lone worker, an
emergency stop, a running or overdue herd move or missing animals always go out. No setting, pause or quiet
hours hold them back. The others can be turned off in the notification settings.

People get their emails in the language they use on the site: English, German or
Dutch. The [frost warning](#three-languages) shows all three.

## Security and safety

A red strip on top marks an alert. These have no photo, so the message comes
first. What to do now stands in larger type.

### Security incident

Somebody is on the farm at night, the power is cut in a barn, or another serious
incident is raised.

```email
from: Open Farming <hello@openfarm.ing>
to: henrik@landgut-weidenhof.example
subject: Intruder at Landgut Weidenhof
preview: /emails/incident/index.html
---
Intruder at Landgut Weidenhof

Open the security console to see what the sensors reported and to respond.

Time: 15 June 2026 at 07:40
Severity: Critical
Zone: North yard gate
Incident: #91

Open the console: https://openfarm.ing/dashboard/security?farm=1

You receive this email as the owner of Landgut Weidenhof on Open Farming. Quiet hours and the deputy are set under Alerts & connections.
```

If the owner does not answer in time, the same alert goes to the deputy. It says
why it reached them.

```email
from: Open Farming <hello@openfarm.ing>
to: maren@landgut-weidenhof.example
subject: Intruder at Landgut Weidenhof
preview: /emails/incident-deputy/index.html
---
Intruder at Landgut Weidenhof

Nobody at the farm has answered this alert, so it is now sent to you as their deputy.

Open the security console to see what the sensors reported and to respond.

Time: 15 June 2026 at 07:40
Severity: Critical
Zone: North yard gate
Incident: #91

Open the console: https://openfarm.ing/dashboard/security?farm=1

You receive this email because Landgut Weidenhof named you as its deputy for alerts on Open Farming.
```

### Silent duress alarm

Sent when somebody is forced to switch the security off and uses the silent code.

::: danger Only the deputy gets this
Nothing about it appears on the farm: no notification, no push and no entry in
the owner's inbox. The email has no button, because opening it on the farm would
give the alarm away.
:::

```email
from: Open Farming <hello@openfarm.ing>
to: maren@landgut-weidenhof.example
subject: Silent coercion alarm at Landgut Weidenhof
preview: /emails/duress/index.html
---
Silent coercion alarm at Landgut Weidenhof

Somebody disarmed the farm's security with the silent alarm code, which means they may be under threat. Call the police. Do not call the farm or go there: whoever is threatening them does not know about this alarm.

Time: 15 June 2026 at 07:40

You receive this email because Landgut Weidenhof named you as its deputy for alerts on Open Farming.
```

### Missed check-in by a lone worker

```email
from: Open Farming <hello@openfarm.ing>
to: henrik@landgut-weidenhof.example
subject: Lone worker overdue at Landgut Weidenhof
preview: /emails/lone-worker/index.html
---
Lone worker overdue at Landgut Weidenhof

The check-in did not come. Call the worker now. If they do not answer, go to them or call the emergency services.

Time: 15 June 2026 at 07:40
Worker: Jonas Weber
Task: Chainsaw work in the woods
Place: Südhang, lower block
Check-in due: 15 June 2026 at 07:30

Open the console: https://openfarm.ing/dashboard/security?farm=1

You receive this email as the owner of Landgut Weidenhof on Open Farming. Quiet hours and the deputy are set under Alerts & connections.
```

### Emergency stop for all drones

```email
from: Open Farming <hello@openfarm.ing>
to: henrik@landgut-weidenhof.example
subject: Emergency halt at Landgut Weidenhof
preview: /emails/halt/index.html
---
Emergency halt at Landgut Weidenhof

Someone with access pressed the emergency halt. Stopped across every holding it covered: herd moves 1, flights 3. The standing schedules are paused too. Animals that were being moved may be between two blocks: check on them.

Time: 15 June 2026 at 07:40

Open the console: https://openfarm.ing/dashboard/security?farm=1

You receive this email as the owner of Landgut Weidenhof on Open Farming. Quiet hours and the deputy are set under Alerts & connections.
```

### Sensors stopped reporting

```email
from: Open Farming <hello@openfarm.ing>
to: henrik@landgut-weidenhof.example
subject: Sensors offline at Landgut Weidenhof
preview: /emails/sensors-offline/index.html
---
Sensors offline at Landgut Weidenhof

These sensors stopped reporting. Until they are back, nothing watches their area.

Time: 15 June 2026 at 07:40
Sensors: Gate North, Barn camera 2

Open the console: https://openfarm.ing/dashboard/security?farm=1

You receive this email as the owner of Landgut Weidenhof on Open Farming. Quiet hours and the deputy are set under Alerts & connections.
```

## Fields and weather

### Serious finding in a field

A flight or a person reported weeds, disease, pests, dry spots or compaction
that should not wait.

```email
from: Open Farming <hello@openfarm.ing>
to: henrik@landgut-weidenhof.example
subject: High-severity finding: Blackgrass along the north headland at Landgut Weidenhof
preview: /emails/finding/index.html
---
High-severity finding: Blackgrass along the north headland at Landgut Weidenhof

A high-severity field detection needs your review. Open the detections page to inspect it and decide whether to treat or dismiss.

Time: 15 June 2026 at 07:40
Severity: Urgent
Category: Weeds
Field: Nordfeld
Finding: #412

Open the console: https://openfarm.ing/dashboard/detections?farm=1#detection-412-name

You receive this email as the owner of Landgut Weidenhof on Open Farming. Quiet hours and the deputy are set under Alerts & connections.
```

### Frost tonight

An amber strip marks a notice: something is ahead, and there is time to act.

```email
from: Open Farming <hello@openfarm.ing>
to: henrik@landgut-weidenhof.example
subject: Frost expected tonight at Landgut Weidenhof
preview: /emails/frost/index.html
---
Frost expected tonight at Landgut Weidenhof

This is the forecast for the air 2 m above the ground. In a hollow, and close to the ground, it can be several degrees colder on a clear, calm night.

Südhang: -2.5 °C at about 05:00
Nordfeld: 0.4 °C at about 05:00
Further fields: 2

Open the console: https://openfarm.ing/dashboard/weather?farm=1

You receive this email as the owner of Landgut Weidenhof on Open Farming. Quiet hours and the deputy are set under Alerts & connections.
```

### Three languages

The same warning in German:

```email
from: Open Farming <hello@openfarm.ing>
to: henrik@landgut-weidenhof.example
subject: Frost heute Nacht erwartet: Landgut Weidenhof
preview: /emails/frost-de/index.html
---
Frost heute Nacht erwartet: Landgut Weidenhof

Das ist die Vorhersage für die Luft in 2 m Höhe. In Senken und in Bodennähe kann es in klaren, windstillen Nächten mehrere Grad kälter sein.

Südhang: -2,5 °C gegen 05:00
Nordfeld: 0,4 °C gegen 05:00
Weitere Schläge: 2

Konsole öffnen: https://openfarm.ing/de/dashboard/weather?farm=1

Sie erhalten diese E-Mail, weil Landgut Weidenhof auf Open Farming Ihnen gehört. Ruhezeiten und Vertretung stellen Sie unter Alarme & Anbindungen ein.
```

And in Dutch:

```email
from: Open Farming <hello@openfarm.ing>
to: henrik@landgut-weidenhof.example
subject: Vannacht vorst verwacht: Landgut Weidenhof
preview: /emails/frost-nl/index.html
---
Vannacht vorst verwacht: Landgut Weidenhof

Dit is de verwachting voor de lucht op 2 m hoogte. In een laagte en dicht bij de grond kan het in een heldere, windstille nacht enkele graden kouder zijn.

Südhang: -2,5 °C rond 05:00
Nordfeld: 0,4 °C rond 05:00
Overige percelen: 2

Console openen: https://openfarm.ing/nl/dashboard/weather?farm=1

U ontvangt deze e-mail als eigenaar van Landgut Weidenhof op Open Farming. Stille uren en de vervanger stelt u in onder Meldingen & koppelingen.
```

## Herds

### A herd move was stopped

```email
from: Open Farming <hello@openfarm.ing>
to: henrik@landgut-weidenhof.example
subject: Herd move aborted at Landgut Weidenhof
preview: /emails/move-aborted/index.html
---
Herd move aborted at Landgut Weidenhof

The drive stopped on the way. The herd may be between two blocks: go and check on it, then confirm where it is in the console.

Time: 15 June 2026 at 07:40
Move: #38

Open the console: https://openfarm.ing/dashboard/herding?farm=1

You receive this email as the owner of Landgut Weidenhof on Open Farming. Quiet hours and the deputy are set under Alerts & connections.
```

### A herd move is overdue

```email
from: Open Farming <hello@openfarm.ing>
to: henrik@landgut-weidenhof.example
subject: No report from a herd drive at Landgut Weidenhof
preview: /emails/move-overdue/index.html
---
No report from a herd drive at Landgut Weidenhof

The drive started but never reported back. Go and find the herd and the aircraft.

Time: 15 June 2026 at 07:40
Move: #39
Started: 15 June 2026 at 06:15

Open the console: https://openfarm.ing/dashboard/herding?farm=1

You receive this email as the owner of Landgut Weidenhof on Open Farming. Quiet hours and the deputy are set under Alerts & connections.
```

### Animals are missing after a count

```email
from: Open Farming <hello@openfarm.ing>
to: henrik@landgut-weidenhof.example
subject: Animals missing at Landgut Weidenhof
preview: /emails/animals-missing/index.html
---
Animals missing at Landgut Weidenhof

A count found fewer animals than the herd should have. Check the fences and the roads nearby, and count again. Record a new count when they are found.

Time: 15 June 2026 at 07:40
Herd: Suckler herd
Place: Westweide
Counted: 38 of 40

Open the console: https://openfarm.ing/dashboard/fields?farm=1

You receive this email as the owner of Landgut Weidenhof on Open Farming. Quiet hours and the deputy are set under Alerts & connections.
```

## Upkeep and the weekly summary

### Something needs looking after

Permits, batteries, drone papers and legal deadlines are collected, so several of
them make one email.

```email
from: Open Farming <hello@openfarm.ing>
to: henrik@landgut-weidenhof.example
subject: Something needs looking after at Landgut Weidenhof
preview: /emails/upkeep/index.html
---
Something needs looking after at Landgut Weidenhof

Our daily check found this on your holding. You get one email about each point, and another only if it gets worse or comes back.

Night flight permit: The night flight permit expires in 12 days.
Sensor battery: Gate North: 8% left
Scout-01: Insurance or flight permit runs out on 30 Jun 2026. After that it stays on the ground.
Aviation occurrence (72 h): Occurrence OCC-19 (SN-000123) has 18 h left to file with ECCAIRS 2.
Webhook paused: Alarm centre: five deliveries in a row failed, so it gets no more alerts. Check the address, then resume it under Integrations.

Open the console: https://openfarm.ing/dashboard?farm=1

You receive this email as the owner of Landgut Weidenhof on Open Farming. Quiet hours and the deputy are set under Alerts & connections.
```

### Weekly summary

Goes out on Monday morning, and only when there is something to report.

```email
from: Open Farming <hello@openfarm.ing>
to: henrik@landgut-weidenhof.example
subject: Landgut Weidenhof: your week up to 15 Jun 2026
preview: /emails/weekly/index.html
---
Landgut Weidenhof: your week up to 15 Jun 2026

Hello Henrik,
here is what your holding recorded this week.

- Flights completed this week: 4
- Findings from these flights still open: 9
- Open security incidents: 1
- Security mode: Night watch

Needs your attention
- The battery of sensor Gate North is at 14%.
- The night flight permit expires in 12 days.

Waiting periods ending in the next seven days
- Nordfeld: harvest allowed again (18 June 2026 at 06:00)
Check the label or the prescription before you harvest or deliver.

Open my holding: https://openfarm.ing/dashboard?farm=1
Change language or stop this email: https://openfarm.ing/account#your-details
Unsubscribe: https://openfarm.ing/unsubscribe?token=example
```

## Tree adoption

### Adoption confirmed

```email
from: Open Farming <hello@openfarm.ing>
to: clara@mail.example
subject: Your tree adoption is active: Navelina Orange #14
preview: /emails/tree-adopted/index.html
---
Your orchard tree adoption is active

Hi Clara Meyer, thank you for adopting Navelina Orange #14 from Finca Sol del Valle. You can follow seasonal notes and track upcoming harvest boxes from your profile.

Tree: Navelina Orange #14 (Navelina)
Orchard: Finca Sol del Valle
Certificate code: OF-TREE-00014
Subscription: €89.00 / year x2
Boxes per year: 2
Harvest window: Nov, Feb
Tree nickname: Sunny

Open your tree profile: https://openfarm.ing/trees/navelina-orange-14

Manage shipping details or subscription renewals anytime in My Trees.
```

### New subscriber, to the farm

```email
from: Open Farming <hello@openfarm.ing>
to: lucia@finca-sol.example
subject: New tree subscriber: Navelina Orange #14
preview: /emails/tree-subscriber/index.html
---
New orchard tree subscription

A new adopter just subscribed to Navelina Orange #14 on Finca Sol del Valle. Their initial harvest shipment boxes have been scheduled automatically.

Adopter: Clara Meyer (clara@mail.example)
Certificate code: OF-TREE-00014
Subscription: €89.00 / year x2
Shipping destination: Orchard Lane 4, 10115 Berlin

Manage orchard subscriptions: https://openfarm.ing/dashboard/trees?farm=4

Open Farming automatically updates available tree spots and schedules annual harvest boxes.
```

### News from the orchard

```email
from: Open Farming <hello@openfarm.ing>
to: clara@mail.example
subject: Orchard journal from Navelina Orange #14: Spring bloom
preview: /emails/tree-journal/index.html
---
Spring bloom

Hi Clara Meyer, Finca Sol del Valle posted a new seasonal update for Navelina Orange #14.

Season: Blossom
Canopy health: 95%
Rainfall: 18 mm

Heavy blossom across all south branches. We hung two more bee hotels next to your row this week.

Read full tree journal: https://openfarm.ing/trees/navelina-orange-14

You are receiving this update because you have an active adoption for this tree.
```

### Harvest box shipped

```email
from: Open Farming <hello@openfarm.ing>
to: clara@mail.example
subject: Harvest box shipped: Navelina Orange #14 (Winter 2026)
preview: /emails/tree-shipped/index.html
---
Your harvest box is on its way

Hi Clara Meyer, Finca Sol del Valle has shipped your harvest box from Navelina Orange #14.

Harvest season: Winter 2026
Box weight: 5.5 kg
Carrier: DHL GoGreen
Tracking number: JJD000390007882

Sweet and very juicy.
Keep them cool, they last three weeks.

View shipment in My Trees: https://openfarm.ing/my-trees

Enjoy the harvest and thank you for supporting direct orchard farming.
```

## Farm pages

These belong to the public [farm pages](/guide/farm-pages).

### Code to claim a farm

Goes to the address in the farm's listing, to show that whoever claims the farm can
read its mail.

```email
from: Open Farming <hello@openfarm.ing>
to: info@hof-gruenwald.example
subject: Your code for Hof Grünwald on Open Farming
preview: /emails/farm-code/index.html
---
Your code for Hof Grünwald on Open Farming

Somebody says that Hof Grünwald is theirs and wants to run its page on Open Farming. If that is you, enter this code on the page where you started:

482913

The code is valid for 30 minutes. We will never ask you for it by phone or email. If nobody at your farm asked for it, do not pass it on, and nothing will change.

You get this email because this address was given on openfarm.ing.
```

### Claim confirmed

```email
from: Open Farming <hello@openfarm.ing>
to: olga@hof-gruenwald.example
subject: Hof Grünwald is yours to run on Open Farming
preview: /emails/farm-claim-approved/index.html
---
Hof Grünwald is yours to run on Open Farming

Your claim on Hof Grünwald is confirmed.

You can now add photos, opening hours and news. The page shows that we have verified it.

Edit the page (https://openfarm.ing/dashboard/profile?farm=7)

You get this email because this address was given on openfarm.ing.
```

### Claim turned down

When staff write a reason, it takes the place of the second paragraph.

```email
from: Open Farming <hello@openfarm.ing>
to: olga@hof-gruenwald.example
subject: Your claim on Hof Grünwald
preview: /emails/farm-claim-declined/index.html
---
Your claim on Hof Grünwald

We could not confirm your claim on Hof Grünwald.

You can try again with more details about how you are connected to the farm.

Try again (https://openfarm.ing/farms/claim?farm=hof-gruenwald)

You get this email because this address was given on openfarm.ing.
```

### Somebody asked the farm a question

```email
from: Open Farming <hello@openfarm.ing>
to: olga@hof-gruenwald.example
subject: A question for Hof Grünwald
preview: /emails/farm-question/index.html
---
A question for Hof Grünwald

Greta G. asked this on the page of Hof Grünwald on Open Farming:

Do you still have Boskoop apples in January?
We would come by on a Saturday.

Only the people who run the page can see it for now. Your answer puts both on the page, without the person's name, and we tell them. Please answer there, because a reply to this email does not reach them.

Answer the question (https://openfarm.ing/dashboard/profile?farm=7#questions)

You get this email because you run the page of Hof Grünwald. To stop these emails, untick Email for Work on the farm in your settings. Notification settings (https://openfarm.ing/dashboard/notifications#channels)
```

### The farm answered

```email
from: Open Farming <hello@openfarm.ing>
to: greta@mail.example
subject: Hof Grünwald answered your question
preview: /emails/farm-answer/index.html
---
Hof Grünwald answered your question

You asked on Open Farming: “Do you still have Boskoop apples in January?”

Yes, until the end of February. The farm shop is open on Saturdays from 9:00 to 13:00.

Your question and this answer are on the page of the farm now, without your name.

See it on the page (https://openfarm.ing/farms/hof-gruenwald#question-12)

You get this email because this address was given on openfarm.ing.
```

### What came of a report

```email
from: Open Farming <hello@openfarm.ing>
to: greta@mail.example
subject: Your report about Hof Grünwald
preview: /emails/farm-report/index.html
---
Your report about Hof Grünwald

We looked into your report about Hof Grünwald on Open Farming and acted on it. Thank you.

If you think that is wrong, tell us through the contact page and a person will look at it again.

You get this email because this address was given on openfarm.ing.
```

## Invitations

### To work with a farm

```email
from: Open Farming <hello@openfarm.ing>
to: anna@mail.example
subject: You have access to Landgut Weidenhof on Open Farming
preview: /emails/team-invitation/index.html
---
You have been given access to a farm

henrik@landgut-weidenhof.example has given you access to Landgut Weidenhof on Open Farming.

Your role: Agronomist
Access ends on 31 Dec 2026.

Create an account with this email address, anna@mail.example, and confirm it. Then Landgut Weidenhof appears in your dashboard.

Create an account (https://openfarm.ing/register)

If you do not know the sender, you can ignore this email.
```

### To become an administrator

```email
from: Open Farming <hello@openfarm.ing>
to: anna@mail.example
subject: You are invited to help run Open Farming
preview: /emails/admin-invitation/index.html
---
You are invited to help run Open Farming

team@openfarm.example invited you to become an administrator of Open Farming.

Open the page and sign in with anna@mail.example, or create an account with it and choose your own password. You then turn on two-factor sign-in and accept. The invitation is open until 22 Jun 2026.

Open the invitation (https://openfarm.ing/account/admin-invitation)

If you do not know the sender, you can ignore this email. Nothing happens unless you accept.
```

## Accounts and passwords

### Welcome

```email
from: Open Farming <hello@openfarm.ing>
to: anna@mail.example
subject: Welcome to Open Farming
preview: /emails/welcome/index.html
---
Your account is ready

Hi Anna, thank you for signing up. A separate email asks you to confirm your address; please do that first.

Your dashboard is where your holding, fields, flights and herds will live. Until your first flight, it shows the demonstration field as an example of what arrives after one.

Open my dashboard (https://openfarm.ing/dashboard)

Want us to look at a field with you? Register your farm for early access (https://openfarm.ing/contact) and we will be in touch.

If you did not create an Open Farming account, reply to this email and we will remove it.
```

### Confirm your address

```email
from: Open Farming <hello@openfarm.ing>
to: anna@mail.example
subject: Confirm your Open Farming email address
preview: /emails/verify-address/index.html
---
Confirm your email address

Hi Anna, please confirm this is your address. Until you do, your account cannot show your field visits, accept a holding someone shares with you, or link a Google or Apple sign-in.

Confirm my email (https://openfarm.ing/api/auth/verify-email/1/example)

The link works once and expires in 24 hours. You can ask for a new one on your account page.

If you did not create an Open Farming account, ignore this email and nothing will happen.

If the button does not work, paste this address into your browser:

https://openfarm.ing/api/auth/verify-email/1/example
```

### Somebody signed up with your address

The sign-up page does not say that an account exists, since that would tell
strangers. The account holder hears it instead.

```email
from: Open Farming <hello@openfarm.ing>
to: anna@mail.example
subject: You already have a Open Farming account
preview: /emails/account-exists/index.html
---
You already have an account

Somebody, hopefully you, tried to create a new Open Farming account with this address. It already has one, so nothing was created or changed.

Sign in (https://openfarm.ing/login)

Forgot your password, or always signed in with Google or Apple? Choose a new password. (https://openfarm.ing/forgot-password)

If this was not you, you can ignore this email. Whoever tried was not told that the account exists.
```

### Reset your password

```email
from: Open Farming <hello@openfarm.ing>
to: anna@mail.example
subject: Reset your Open Farming password
preview: /emails/password-reset/index.html
---
Reset your password

Somebody, hopefully you, asked to reset the password for your Open Farming account. Choose a new one with the button below.

Choose a new password (https://openfarm.ing/reset-password?token=example)

The link works once and expires in 60 minutes.

If you did not ask for this, ignore this email. Your password stays as it is.

If the button does not work, paste this address into your browser:

https://openfarm.ing/reset-password?token=example
```

### Choose your first password

For an account that somebody else created.

```email
from: Open Farming <hello@openfarm.ing>
to: anna@mail.example
subject: Choose your Open Farming password
preview: /emails/password-first/index.html
---
Choose your password

Hello Anna,

An account was created for you on Open Farming. Choose your password with the button below.

You sign in with this address

anna@mail.example

Choose my password (https://openfarm.ing/reset-password?token=example)

The link works once and expires in 48 hours.

If you were not expecting this, ignore this email.

If the button does not work, paste this address into your browser:

https://openfarm.ing/reset-password?token=example
```

### First password for an administrator

```email
from: Open Farming <hello@openfarm.ing>
to: anna@mail.example
subject: Choose your Open Farming password
preview: /emails/password-administrator/index.html
---
Choose your password

Hello Anna,

You are now an administrator of Open Farming. Choose a password and you can sign in.

You sign in with this address

anna@mail.example

Choose my password (https://openfarm.ing/reset-password?token=example)

Administrators can see other people's farms, so a password alone is not enough. Once you are signed in, please turn on two-factor sign-in (https://openfarm.ing/two-factor/setup).

The link works once and expires in 48 hours.

If you were not expecting this, ignore this email.

If the button does not work, paste this address into your browser:

https://openfarm.ing/reset-password?token=example
```

### Your password was changed

Sent after a change on the account page and after a reset.

```email
from: Open Farming <hello@openfarm.ing>
to: anna@mail.example
subject: Your Open Farming password was changed
preview: /emails/password-changed/index.html
---
Your password was changed

The password for your Open Farming account was changed on 15 June 2026 at 07:40. Every other device was signed out.

If this was not you, reset your password now and write to hello@openfarm.ing.

Reset my password (https://openfarm.ing/forgot-password)
```

### Confirm your new address

Goes to the address an account wants to move to. Nothing changes until its link
is used.

```email
from: Open Farming <hello@openfarm.ing>
to: anna@new.example
subject: Confirm your new Open Farming email address
preview: /emails/address-change/index.html
---
Confirm your new email address

Hi Anna, please confirm that your Open Farming account should use this address from now on. Until you do, it keeps the old one.

Use this address (https://openfarm.ing/api/account/email/confirm/example)

The link works once and expires in 24 hours. You can ask for a new one on your account page.

If you did not ask for this, ignore this email and nothing will change.

If the button does not work, paste this address into your browser:

https://openfarm.ing/api/account/email/confirm/example
```

### Your address was changed

Goes to the old address, so nobody can move an account away unnoticed.

```email
from: Open Farming <hello@openfarm.ing>
to: anna@mail.example
subject: Your Open Farming email address was changed
preview: /emails/address-changed/index.html
---
Your email address was changed

Your Open Farming account now uses anna@new.example. Sign in with that address from now on.

If this was not you, write to hello@openfarm.ing straight away. Somebody else may have access to your account.

Contact us (https://openfarm.ing/contact)

If you made this change, there is nothing left to do.
```

### Test email

Sent from the notification settings, to check that emails arrive.

```email
from: Open Farming <hello@openfarm.ing>
to: henrik@landgut-weidenhof.example
subject: Test notification from Open Farming
preview: /emails/test/index.html
---
Test notification from Open Farming

Your in-app inbox, email delivery, and connected push devices are wired up and ready.

https://openfarm.ing/dashboard/notifications
```

## Waitlist

### Confirm your signup

```email
from: Open Farming <hello@openfarm.ing>
to: greta@mail.example
subject: Confirm your Open Farming waitlist signup
preview: /emails/waitlist-confirm/index.html
---
Confirm your email address

Somebody, hopefully you, asked to join the Open Farming waitlist with greta@mail.example. Confirm the address and we will write when rollout opens, along with seasonal field notes.

Confirm my address (https://openfarm.ing/subscribe/confirm?token=example)

The link works for 7 days.

If this was not you, ignore this email. Nothing is sent to this address unless it is confirmed.
```

### You are on the list

```email
from: Open Farming <hello@openfarm.ing>
to: greta@mail.example
subject: You are on the Open Farming waitlist
preview: /emails/waitlist-welcome/index.html
---
You are on the early access waitlist

We will write as Open Farming opens its first launch regions, along with seasonal field notes and updates to the open hardware and software build guides.

While you wait, you can read the full demonstration field report or browse all 21 capabilities and build guides.

Read the field report (https://openfarm.ing/field-report)

Capabilities (https://openfarm.ing/features)  -  Build guides (https://openfarm.ing/docs/)  -  Register your farm (https://openfarm.ing/contact)

You received this email because greta@mail.example joined the waitlist at https://openfarm.ing. Unsubscribe (https://openfarm.ing/unsubscribe?token=example)
```

## Our own team

### Somebody booked a visit

```email
from: Open Farming <hello@openfarm.ing>
to: the Open Farming team
subject: Visit booked: Jan Jansen (Jansen Fruit)
preview: /emails/visit/index.html
---
Visit booked: Jan Jansen (Jansen Fruit)

Name: Jan Jansen
Email: jan@jansen-fruit.example
Farm: Jansen Fruit
Segment: Orchard
Hectares: 42
Booked from: /contact

We grow apples and pears.
Could you come in February?

Reply to this email to answer the farmer directly.
```

## Changing an email

1. Edit the wording in `resources/translations/`, the design in `resources/components/Email/` or the email in `resources/emails/` and `app/Mail/`.
2. Run `bun run build:email-previews`. It composes every email again and updates this page.
3. Commit what changed. A test fails when this page and the emails differ.

A new email also needs an entry in `scripts/build-email-previews.ts` and a place on
this page. Emails are only composed for this page, never sent.

<script src="/email-previews.js" defer></script>
