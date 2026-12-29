import { mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { config, overridesReady } from '@stacksjs/config'
import { mail } from '@stacksjs/email'
import type { AlertFacts, AlertRecipient } from '../app/Mail/SecurityAlertEmail'
import type { SiteLocale } from '../app/Support/translations'
import { composeAddressChangedEmail, composeAddressChangeEmail, composePasswordChangedEmail, composePasswordEmail, sendAccountExistsEmail, sendAddressConfirmationEmail, sendStaffInvitationEmail, sendTeamInvitationEmail, sendWelcomeEmail } from '../app/Mail/AccountEmails'
import { answerNotice, claimCodeNotice, claimDecisionNotice, questionNotice, renderFarmNotice, reportNotice } from '../app/Mail/FarmEmails'
import { composeSecurityAlertEmail } from '../app/Mail/SecurityAlertEmail'
import { sendSubscriptionConfirmation } from '../app/Mail/SubscriptionConfirmation'
import { sendSubscriptionConfirmRequest } from '../app/Mail/SubscriptionConfirmRequest'
import { composeTestNotification } from '../app/Mail/TestNotification'
import { composeTreeAdoptionConfirmation, composeTreeJournalUpdateEmail, composeTreeNewSubscriberNotice, composeTreeShipmentDispatchedEmail } from '../app/Mail/TreeAdoptionEmails'
import { composeVisitBookingNotice } from '../app/Mail/VisitBookingNotice'
import { composeWeeklyHoldingDigest } from '../app/Mail/WeeklyHoldingDigest'
import { consoleUrl } from '../app/Support/notifications/alerts'

/**
 * Writes the emails shown in `docs/guide/emails.md`.
 *
 * Each one is composed by the code that sends it, with made-up facts, and
 * stored as a page under `docs/public/emails/`. Every page has a folder of its
 * own, because the live site finds `name/index.html` but not `name.html`. The
 * guide names that page in a `preview:` line; the sender, subject and text
 * around it are filled in here too, so nothing about an email is typed by hand.
 *
 * Run it after a change to an email, its text or the shared design:
 * `bun run build:email-previews`. With `--check` it writes nothing and fails
 * when the guide shows something else than what would be sent. A test runs that.
 */
const ROOT = join(import.meta.dir, '..')
const GUIDE = join(ROOT, 'docs/guide/emails.md')
const FOLDER = join(ROOT, 'docs/public/emails')
const SITE = 'https://openfarm.ing'
const FROM = 'Open Farming <hello@openfarm.ing>'

/** The moment every sample is written at, so building twice gives the same files. */
const NOW = '2026-06-15T05:40:00Z'

const FARM = 'Landgut Weidenhof'
const FARM_ID = 1
const OWNER = 'henrik@landgut-weidenhof.example'
const DEPUTY = 'maren@landgut-weidenhof.example'
const VISITOR = 'greta@mail.example'
const ADOPTER = 'clara@mail.example'

interface Email {
  subject: string
  text: string
  html?: string
}

interface Sample {
  to: string
  compose: () => Promise<Email>
}

export interface EmailPreview {
  to: string
  subject: string
  text: string
  html: string
}

function alert(facts: Record<string, unknown> & { kind: AlertFacts['kind'] }, { recipient = 'owner', locale = 'en' }: { recipient?: AlertRecipient, locale?: SiteLocale } = {}): Sample {
  const full = { occurredAt: NOW, ...facts } as AlertFacts
  return {
    to: recipient === 'deputy' ? DEPUTY : OWNER,
    compose: () => composeSecurityAlertEmail({ facts: full, farmName: FARM, recipient, locale, consoleUrl: consoleUrl(FARM_ID, full, locale) }),
  }
}

type Sender = typeof mail.send

/** What a sender would have handed to the mail provider. Nothing leaves this process. */
async function caught(send: () => Promise<void>): Promise<Email> {
  const outbox = mail as unknown as Record<'send' | 'sendOrFail', Sender>
  const { send: realSend, sendOrFail: realSendOrFail } = outbox
  let message: Email | undefined
  outbox.send = outbox.sendOrFail = (async (sent: Email) => {
    message = sent
    return { success: true }
  }) as unknown as Sender
  try {
    await send()
  }
  finally {
    outbox.send = realSend
    outbox.sendOrFail = realSendOrFail
  }
  if (!message)
    throw new Error('The sender sent nothing.')
  return message
}

const incident = { kind: 'incident', incidentId: 91, threatKind: 'intruder', severity: 'critical', zone: 'North yard gate' } as const
const frost = {
  kind: 'frost',
  fields: [{ name: 'Südhang', lowestC: -2.5, lowestAt: '2026-06-16T03:00:00Z' }, { name: 'Nordfeld', lowestC: 0.4, lowestAt: '2026-06-16T03:00:00Z' }],
  moreFields: 2,
} as const
const tree = { locale: 'en' as const, adopterName: 'Clara Meyer', treeName: 'Navelina Orange #14', treeSlug: 'navelina-orange-14', farmName: 'Finca Sol del Valle' }
const question = 'Do you still have Boskoop apples in January?\nWe would come by on a Saturday.'
const passwordLink = `${SITE}/reset-password?token=example`

/** Every email the site sends. The key is the folder's name, and what `preview:` in the guide points at. */
const SAMPLES: Record<string, Sample> = {
  'finding': alert({ kind: 'finding', findingId: 412, field: 'Nordfeld', findingKind: 'weed', severity: 'high', label: 'Blackgrass along the north headland' }),
  'frost': alert(frost),
  'frost-de': alert(frost, { locale: 'de' }),
  'frost-nl': alert(frost, { locale: 'nl' }),
  'weekly': {
    to: OWNER,
    compose: () => composeWeeklyHoldingDigest({
      locale: 'en',
      recipientName: 'Henrik',
      farmName: FARM,
      week: '2026-06-15',
      flightsCompleted: 4,
      openDetections: 9,
      securityMode: 'night_armed',
      openSecurityIncidents: 1,
      expiryWarnings: [
        { kind: 'sensor_battery', severity: 'warning', message: '', sensor: 'Gate North', batteryPercent: 14 },
        { kind: 'sora_permit', severity: 'warning', message: '', daysLeft: 12 },
      ] as Parameters<typeof composeWeeklyHoldingDigest>[0]['expiryWarnings'],
      waitingPeriods: [{ summary: 'Nordfeld: harvest allowed again', startsAt: '2026-06-18T04:00:00Z' }],
      dashboardUrl: `${SITE}/dashboard?farm=${FARM_ID}`,
      accountUrl: `${SITE}/account#your-details`,
      unsubscribeUrl: `${SITE}/unsubscribe?token=example`,
    }),
  },
  'incident': alert(incident),
  'incident-deputy': alert(incident, { recipient: 'deputy' }),
  'duress': alert({ kind: 'duress' }, { recipient: 'deputy' }),
  'halt': alert({ kind: 'halt', stoppedMoves: 1, cancelledFlights: 3 }),
  'lone-worker': alert({ kind: 'lone_worker', worker: 'Jonas Weber', task: 'forestry_chainsaw', place: 'Südhang, lower block', dueAt: '2026-06-15T05:30:00Z' }),
  'sensors-offline': alert({ kind: 'sensors_offline', sensors: ['Gate North', 'Barn camera 2'] }),
  'move-aborted': alert({ kind: 'move_aborted', moveId: 38, underWay: true }),
  'move-overdue': alert({ kind: 'move_overdue', moveId: 39, startedAt: '2026-06-15T04:15:00Z' }),
  'animals-missing': alert({ kind: 'animals_missing', herd: 'Suckler herd', field: 'Westweide', counted: 38, expected: 40 }),
  'upkeep': alert({
    kind: 'upkeep',
    items: [
      { code: 'permit', daysLeft: 12 },
      { code: 'battery', sensor: 'Gate North', percent: 8 },
      { code: 'drone_papers', drone: 'Scout-01', until: '2026-06-30' },
      { code: 'easa_occurrence', occurrenceId: 'OCC-19', assetSerial: 'SN-000123', overdue: false, hoursLeft: 18 },
      { code: 'webhook_paused', webhook: 'Alarm centre', creatorLeft: false },
    ],
  }),
  'tree-adopted': {
    to: ADOPTER,
    compose: () => composeTreeAdoptionConfirmation({ ...tree, cultivar: 'Navelina', certificateCode: 'OF-TREE-00014', quantity: 2, formattedPrice: '€89.00', billingInterval: 'year', shipmentsPerYear: 2, harvestMonths: 'Nov, Feb', adoptionNickname: 'Sunny' }),
  },
  'tree-subscriber': {
    to: 'lucia@finca-sol.example',
    compose: () => composeTreeNewSubscriberNotice({ ...tree, farmId: 4, adopterEmail: ADOPTER, certificateCode: 'OF-TREE-00014', quantity: 2, formattedPrice: '€89.00', billingInterval: 'year', shippingAddress: 'Orchard Lane 4, 10115 Berlin' }),
  },
  'tree-journal': {
    to: ADOPTER,
    compose: () => composeTreeJournalUpdateEmail({ ...tree, seasonLabel: 'Blossom', title: 'Spring bloom', body: 'Heavy blossom across all south branches. We hung two more bee hotels next to your row this week.', canopyHealthPct: 95, rainfallMm: 18 }),
  },
  'tree-shipped': {
    to: ADOPTER,
    compose: () => composeTreeShipmentDispatchedEmail({ ...tree, seasonLabel: 'Winter 2026', boxWeightKg: 5.5, carrier: 'DHL GoGreen', trackingNumber: 'JJD000390007882', tastingNotes: 'Sweet and very juicy.\nKeep them cool, they last three weeks.' }),
  },
  'farm-code': {
    to: 'info@hof-gruenwald.example',
    compose: () => renderFarmNotice(claimCodeNotice('', 'en', { farm: 'Hof Grünwald', code: '482913' })),
  },
  'farm-claim-approved': {
    to: 'olga@hof-gruenwald.example',
    compose: () => renderFarmNotice(claimDecisionNotice('', 'en', { farm: 'Hof Grünwald', slug: 'hof-gruenwald', farmId: 7, approved: true })),
  },
  'farm-claim-declined': {
    to: 'olga@hof-gruenwald.example',
    compose: () => renderFarmNotice(claimDecisionNotice('', 'en', { farm: 'Hof Grünwald', slug: 'hof-gruenwald', farmId: 7, approved: false })),
  },
  'farm-question': {
    to: 'olga@hof-gruenwald.example',
    compose: () => renderFarmNotice(questionNotice('', 'en', { farm: 'Hof Grünwald', farmId: 7, person: 'Greta G.', question })),
  },
  'farm-answer': {
    to: VISITOR,
    compose: () => renderFarmNotice(answerNotice('', 'en', { farm: 'Hof Grünwald', slug: 'hof-gruenwald', questionId: 12, question: 'Do you still have Boskoop apples in January?', answer: 'Yes, until the end of February. The farm shop is open on Saturdays from 9:00 to 13:00.' })),
  },
  'farm-report': {
    to: VISITOR,
    compose: () => renderFarmNotice(reportNotice('', 'en', { farm: 'Hof Grünwald', upheld: true })),
  },
  'team-invitation': {
    to: 'anna@mail.example',
    compose: () => caught(() => sendTeamInvitationEmail({ to: 'anna@mail.example', locale: 'en', holding: FARM, inviter: OWNER, role: 'agronomist', expiresAt: '2026-12-31T12:00:00Z', hasAccount: false })),
  },
  'admin-invitation': {
    to: 'anna@mail.example',
    compose: () => caught(() => sendStaffInvitationEmail({ to: 'anna@mail.example', locale: 'en', inviter: 'team@openfarm.example', expiresAt: '2026-06-22T12:00:00Z' })),
  },
  'welcome': {
    to: 'anna@mail.example',
    compose: () => caught(() => sendWelcomeEmail({ to: 'anna@mail.example', name: 'Anna', locale: 'en' })),
  },
  'verify-address': {
    to: 'anna@mail.example',
    compose: () => caught(() => sendAddressConfirmationEmail({ to: 'anna@mail.example', name: 'Anna', url: `${SITE}/api/auth/verify-email/1/example`, expireMinutes: 1440, locale: 'en' })),
  },
  'account-exists': {
    to: 'anna@mail.example',
    compose: () => caught(() => sendAccountExistsEmail({ to: 'anna@mail.example', locale: 'en' })),
  },
  'password-reset': {
    to: 'anna@mail.example',
    compose: () => composePasswordEmail({ purpose: 'reset', url: passwordLink, email: 'anna@mail.example', expireMinutes: 60, name: '', administrator: false, locale: 'en' }),
  },
  'password-first': {
    to: 'anna@mail.example',
    compose: () => composePasswordEmail({ purpose: 'setup', url: passwordLink, email: 'anna@mail.example', expireMinutes: 2880, name: 'Anna', administrator: false, locale: 'en' }),
  },
  'password-administrator': {
    to: 'anna@mail.example',
    compose: () => composePasswordEmail({ purpose: 'setup', url: passwordLink, email: 'anna@mail.example', expireMinutes: 2880, name: 'Anna', administrator: true, locale: 'en' }),
  },
  'password-changed': {
    to: 'anna@mail.example',
    compose: () => composePasswordChangedEmail('en'),
  },
  'address-change': {
    to: 'anna@new.example',
    compose: () => composeAddressChangeEmail({ name: 'Anna', url: `${SITE}/api/account/email/confirm/example`, expireMinutes: 1440, locale: 'en' }),
  },
  'address-changed': {
    to: 'anna@mail.example',
    compose: () => composeAddressChangedEmail('anna@new.example', 'en'),
  },
  'waitlist-confirm': {
    to: VISITOR,
    compose: () => caught(() => sendSubscriptionConfirmRequest({ to: VISITOR, locale: 'en' })),
  },
  'waitlist-welcome': {
    to: VISITOR,
    compose: () => caught(() => sendSubscriptionConfirmation({ to: VISITOR, locale: 'en' })),
  },
  'visit': {
    to: 'the Open Farming team',
    compose: () => composeVisitBookingNotice({ name: 'Jan Jansen', email: 'jan@jansen-fruit.example', farmName: 'Jansen Fruit', segment: 'Orchard', hectares: 42, message: 'We grow apples and pears.\nCould you come in February?', source: '/contact' }),
  },
  'test': {
    to: OWNER,
    compose: () => composeTestNotification('en', `${SITE}/dashboard/notifications`),
  },
}

/** Signed links differ on every machine and every run. */
const steady = (value: string): string => value.replace(/([?&]token=)[^"&\s<)]+/g, '$1example')

/** The words of the message, without the logo line and footer that every designed email repeats. */
function words(text: string): string {
  const lines = steady(text).split('\n').map(line => line.trim())
  const from = lines[0]?.startsWith('Open Farming (') ? 1 : 0
  const footer = lines.findIndex(line => line.startsWith('(c) '))
  return lines.slice(from, footer < 0 ? undefined : footer).join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

/** The email as a page of its own. Links do nothing in the frame, and search engines pass it by. The build stamp is new on every run. */
function page(html: string): string {
  const lines = html.replace(/<meta name="stx-build"[^>]*>/, '').split('\n').map(line => line.trim()).filter(Boolean).join('\n')
  return `${lines.replace(/<head>/i, '<head>\n<base target="_blank">\n<meta name="robots" content="noindex">')}\n`
}

export async function buildEmailPreviews(): Promise<Map<string, EmailPreview>> {
  await overridesReady
  // The samples show the live site, whatever this machine is set up as.
  const app = config.app as { name?: string, url?: string, timezone?: string }
  const own = { name: app.name, url: app.url, timezone: app.timezone }
  const sender = config.email.from
  config.email.from = { name: 'Open Farming', address: 'hello@openfarm.ing' }
  Object.assign(app, { name: 'Open Farming', url: SITE, timezone: 'Europe/Berlin' })
  // Some emails print the current time, and all of them the year.
  const RealDate = Date
  const now = RealDate.parse(NOW)
  globalThis.Date = new Proxy(RealDate, {
    construct: (target, args) => args.length ? Reflect.construct(target, args) : new RealDate(now),
    get: (target, key) => key === 'now' ? () => now : Reflect.get(target, key),
  })
  const previews = new Map<string, EmailPreview>()
  try {
    for (const [name, { to, compose }] of Object.entries(SAMPLES)) {
      const { subject, text, html } = await compose()
      if (!html)
        throw new Error(`The email "${name}" came out without its design.`)
      previews.set(name, { to, subject, text: words(text), html: page(steady(html)) })
    }
  }
  finally {
    globalThis.Date = RealDate
    Object.assign(app, own)
    config.email.from = sender
  }
  return previews
}

const FENCE = /^```email\n([\s\S]*?)^```$/gm
const PREVIEW = /^preview: \/emails\/([a-z-]+)\/index\.html$/m

/** The guide with every email's sender, subject and text filled in, and the emails it shows. */
export function fillGuide(markdown: string, previews: ReadonlyMap<string, EmailPreview>): { markdown: string, shown: string[] } {
  const shown: string[] = []
  const filled = markdown.replace(FENCE, (fence: string, body: string) => {
    const name = body.match(PREVIEW)?.[1]
    if (!name)
      return fence
    const email = previews.get(name)
    if (!email)
      throw new Error(`The guide shows "${name}", which is not an email in scripts/build-email-previews.ts.`)
    shown.push(name)
    return ['```email', `from: ${FROM}`, `to: ${email.to}`, `subject: ${email.subject}`, `preview: /emails/${name}/index.html`, '---', email.text, '```'].join('\n')
  })
  return { markdown: filled, shown }
}

if (import.meta.main) {
  const check = process.argv.includes('--check')
  const previews = await buildEmailPreviews()
  const current = await Bun.file(GUIDE).text()
  const { markdown, shown } = fillGuide(current, previews)
  const problems: string[] = []
  for (const name of previews.keys()) {
    const times = shown.filter(other => other === name).length
    if (times !== 1)
      problems.push(`docs/guide/emails.md shows "${name}" ${times} times instead of once`)
  }
  if (markdown !== current)
    problems.push('docs/guide/emails.md does not match the emails')
  await mkdir(FOLDER, { recursive: true })
  for (const [name, { html }] of previews) {
    const file = Bun.file(join(FOLDER, name, 'index.html'))
    if (await file.exists() && await file.text() === html)
      continue
    if (check)
      problems.push(`docs/public/emails/${name}/index.html is out of date`)
    else
      await Bun.write(file, html)
  }
  for (const file of await readdir(FOLDER)) {
    if (previews.has(file))
      continue
    if (check)
      problems.push(`docs/public/emails/${file} belongs to no email`)
    else
      await rm(join(FOLDER, file), { recursive: true })
  }
  if (!check)
    await Bun.write(GUIDE, markdown)
  const open = check ? problems : problems.filter(problem => problem.includes(' times '))
  for (const problem of open)
    process.stderr.write(`${problem}\n`)
  if (open.length)
    process.stderr.write('Run `bun run build:email-previews` and commit what changes.\n')
  else
    process.stdout.write(`${previews.size} emails ${check ? 'match the guide' : 'written'}\n`)
  process.exit(open.length ? 1 : 0)
}
