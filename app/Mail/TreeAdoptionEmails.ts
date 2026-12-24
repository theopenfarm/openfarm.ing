/**
 * Transactional email composers for orchard tree adoption subscriptions.
 *
 * Every user-entered value is HTML-escaped and stripped of em-dashes and
 * separator en-dashes so subjects, plain-text parts, and HTML cards stay safe
 * and consistent across EN, DE, and NL.
 */

import { normalizedAppUrl } from '../Support/formResponse'
import { escapeMarkup } from '../Support/markup'
import type { SiteLocale } from '../Support/translations'

export interface TreeAdoptionEmailMessage {
  subject: string
  text: string
  html: string
}

export interface TreeAdoptionConfirmationInput {
  locale?: SiteLocale
  adopterName: string
  treeName: string
  treeSlug: string
  farmName: string
  cultivar?: string | null
  certificateCode: string
  quantity: number
  formattedPrice: string
  billingInterval: 'year' | 'month'
  shipmentsPerYear: number
  harvestMonths?: string | null
  adoptionNickname?: string | null
}

export interface TreeNewSubscriberNoticeInput {
  locale?: SiteLocale
  farmId: number
  farmName: string
  treeName: string
  adopterName: string
  adopterEmail: string
  certificateCode: string
  quantity: number
  formattedPrice: string
  billingInterval: 'year' | 'month'
  shippingAddress?: string | null
}

export interface TreeShipmentDispatchedInput {
  locale?: SiteLocale
  adopterName: string
  treeName: string
  treeSlug: string
  farmName: string
  seasonLabel: string
  boxWeightKg?: number | null
  carrier?: string | null
  trackingNumber?: string | null
  trackingUrl?: string | null
  tastingNotes?: string | null
}

export interface TreeJournalUpdateInput {
  locale?: SiteLocale
  adopterName: string
  treeName: string
  treeSlug: string
  farmName: string
  seasonLabel?: string | null
  title: string
  body: string
  canopyHealthPct?: number | null
  rainfallMm?: number | null
}

function cleanLine(value: string | null | undefined, max = 160): string {
  return String(value ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\u2014\u2013]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

function cleanBody(value: string | null | undefined, max = 2000): string {
  return String(value ?? '')
    .replace(/[\u2014\u2013]/g, '-')
    .trim()
    .slice(0, max)
}

function safeHref(raw: string | null | undefined): string | null {
  const value = String(raw ?? '').trim()
  if (!value)
    return null
  try {
    const parsed = new URL(value)
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:')
      return parsed.toString()
  }
  catch {
    return null
  }
  return null
}

function sitePath(path: string, locale: SiteLocale): string {
  const base = normalizedAppUrl().replace(/\/+$/, '')
  const cleanPath = path.startsWith('/') ? path : `/${path}`
  if (locale === 'en')
    return `${base}${cleanPath}`
  return `${base}/${locale}${cleanPath}`
}

function renderCard(params: {
  heading: string
  intro: string
  rows: Array<[string, string]>
  body?: string | null
  ctaLabel: string
  ctaUrl: string
  footer: string
}): { text: string, html: string } {
  const textParts = [
    params.heading,
    '',
    params.intro,
    '',
    ...params.rows.map(([label, value]) => `${label}: ${value}`),
    ...(params.body ? ['', params.body] : []),
    '',
    `${params.ctaLabel}: ${params.ctaUrl}`,
    '',
    params.footer,
  ]

  const htmlRows = params.rows
    .map(([label, value]) => `<tr><td style="padding:4px 14px 4px 0;color:#4b5543;font-weight:600;vertical-align:top;">${escapeMarkup(label)}</td><td style="padding:4px 0;color:#10160d;">${escapeMarkup(value)}</td></tr>`)
    .join('')

  const html = [
    '<div style="font-family:system-ui,-apple-system,sans-serif;max-width:620px;margin:0 auto;color:#10160d;line-height:1.5;">',
    `<h2 style="margin:0 0 10px;font-size:20px;line-height:1.25;">${escapeMarkup(params.heading)}</h2>`,
    `<p style="margin:0 0 14px;">${escapeMarkup(params.intro)}</p>`,
    `<table role="presentation" style="border-collapse:collapse;margin:0 0 16px;">${htmlRows}</table>`,
    ...(params.body ? [`<p style="margin:0 0 16px;white-space:pre-wrap;background:#f4f7f1;border-left:3px solid #2f6b2e;padding:10px 12px;">${escapeMarkup(params.body)}</p>`] : []),
    `<p style="margin:0 0 18px;"><a href="${escapeMarkup(params.ctaUrl)}" style="display:inline-block;background:#1f4f24;color:#ffffff;text-decoration:none;font-weight:600;padding:10px 16px;border-radius:6px;">${escapeMarkup(params.ctaLabel)}</a></p>`,
    `<p style="margin:0;font-size:13px;color:#4b5543;">${escapeMarkup(params.footer)}</p>`,
    '</div>',
  ].join('')

  return { text: textParts.join('\n'), html }
}

const CONFIRM_COPY: Record<SiteLocale, {
  subject: (tree: string) => string
  heading: string
  intro: (name: string, tree: string, farm: string) => string
  tree: string
  farm: string
  certificate: string
  subscription: string
  shipments: string
  harvest: string
  nickname: string
  perYear: string
  perMonth: string
  cta: string
  footer: string
}> = {
  en: {
    subject: tree => `Your tree adoption is active: ${tree}`,
    heading: 'Your orchard tree adoption is active',
    intro: (name, tree, farm) => `Hi ${name}, thank you for adopting ${tree} from ${farm}. You can follow seasonal notes and track upcoming harvest boxes from your profile.`,
    tree: 'Tree',
    farm: 'Orchard',
    certificate: 'Certificate code',
    subscription: 'Subscription',
    shipments: 'Boxes per year',
    harvest: 'Harvest window',
    nickname: 'Tree nickname',
    perYear: 'year',
    perMonth: 'month',
    cta: 'Open your tree profile',
    footer: 'Manage shipping details or subscription renewals anytime in My Trees.',
  },
  de: {
    subject: tree => `Deine Baumpatenschaft ist aktiv: ${tree}`,
    heading: 'Deine Baumpatenschaft ist aktiv',
    intro: (name, tree, farm) => `Hallo ${name}, danke fuer deine Patenschaft fuer ${tree} auf ${farm}. Du kannst saisonale Updates und kommende Erntekisten direkt im Profil verfolgen.`,
    tree: 'Baum',
    farm: 'Obstgarten',
    certificate: 'Zertifikatscode',
    subscription: 'Abo',
    shipments: 'Kisten pro Jahr',
    harvest: 'Erntezeitraum',
    nickname: 'Baumname',
    perYear: 'Jahr',
    perMonth: 'Monat',
    cta: 'Baumprofil oeffnen',
    footer: 'Lieferadresse und Abo kannst du jederzeit unter Meine Baeume verwalten.',
  },
  nl: {
    subject: tree => `Je boomadoptie is actief: ${tree}`,
    heading: 'Je boomadoptie is actief',
    intro: (name, tree, farm) => `Hallo ${name}, bedankt voor je adoptie van ${tree} bij ${farm}. Volg seizoensupdates en oogstpakketten direct op je boomprofiel.`,
    tree: 'Boom',
    farm: 'Boomgaard',
    certificate: 'Certificaatcode',
    subscription: 'Abonnement',
    shipments: 'Pakketten per jaar',
    harvest: 'Oogstperiode',
    nickname: 'Boomnaam',
    perYear: 'jaar',
    perMonth: 'maand',
    cta: 'Open boomprofiel',
    footer: 'Beheer je bezorgadres en abonnement op elk moment via Mijn bomen.',
  },
}

export function composeTreeAdoptionConfirmation(input: TreeAdoptionConfirmationInput): TreeAdoptionEmailMessage {
  const locale: SiteLocale = input.locale ?? 'en'
  const copy = CONFIRM_COPY[locale]
  const treeName = cleanLine(input.treeName, 120)
  const farmName = cleanLine(input.farmName, 120)
  const adopterName = cleanLine(input.adopterName || 'Grower', 80)
  const cultivar = cleanLine(input.cultivar, 80)
  const intervalLabel = input.billingInterval === 'month' ? copy.perMonth : copy.perYear
  const qty = Math.max(1, Math.round(input.quantity))
  const rows: Array<[string, string]> = [
    [copy.tree, cultivar ? `${treeName} (${cultivar})` : treeName],
    [copy.farm, farmName],
    [copy.certificate, cleanLine(input.certificateCode, 60)],
    [copy.subscription, `${cleanLine(input.formattedPrice, 40)} / ${intervalLabel}${qty > 1 ? ` x${qty}` : ''}`],
    [copy.shipments, String(Math.max(1, Math.round(input.shipmentsPerYear)))],
  ]
  const harvest = cleanLine(input.harvestMonths, 80)
  if (harvest)
    rows.push([copy.harvest, harvest])
  const nickname = cleanLine(input.adoptionNickname, 80)
  if (nickname)
    rows.push([copy.nickname, nickname])

  const rendered = renderCard({
    heading: copy.heading,
    intro: copy.intro(adopterName, treeName, farmName),
    rows,
    ctaLabel: copy.cta,
    ctaUrl: sitePath(`/trees/${encodeURIComponent(input.treeSlug)}`, locale),
    footer: copy.footer,
  })
  return { subject: copy.subject(treeName), ...rendered }
}

const FARMER_NOTICE_COPY: Record<SiteLocale, {
  subject: (tree: string) => string
  heading: string
  intro: (tree: string, farm: string) => string
  adopter: string
  certificate: string
  plan: string
  shipping: string
  perYear: string
  perMonth: string
  cta: string
  footer: string
}> = {
  en: {
    subject: tree => `New tree subscriber: ${tree}`,
    heading: 'New orchard tree subscription',
    intro: (tree, farm) => `A new adopter just subscribed to ${tree} on ${farm}. Their initial harvest shipment boxes have been scheduled automatically.`,
    adopter: 'Adopter',
    certificate: 'Certificate code',
    plan: 'Subscription',
    shipping: 'Shipping destination',
    perYear: 'year',
    perMonth: 'month',
    cta: 'Manage orchard subscriptions',
    footer: 'Open Farming automatically updates available tree spots and schedules annual harvest boxes.',
  },
  de: {
    subject: tree => `Neuer Baumpate: ${tree}`,
    heading: 'Neue Baumpatenschaft',
    intro: (tree, farm) => `Ein neuer Pate hat ${tree} auf ${farm} abonniert. Die ersten Erntekisten wurden automatisch eingeplant.`,
    adopter: 'Pate',
    certificate: 'Zertifikatscode',
    plan: 'Abo',
    shipping: 'Lieferadresse',
    perYear: 'Jahr',
    perMonth: 'Monat',
    cta: 'Baumpatenschaften verwalten',
    footer: 'Open Farming aktualisiert freie Baumplaetze und plant Erntekisten automatisch ein.',
  },
  nl: {
    subject: tree => `Nieuwe boomadoptant: ${tree}`,
    heading: 'Nieuwe boomadoptie',
    intro: (tree, farm) => `Een nieuwe adoptant heeft zich aangemeld voor ${tree} bij ${farm}. De eerste oogstpakketten zijn automatisch ingepland.`,
    adopter: 'Adoptant',
    certificate: 'Certificaatcode',
    plan: 'Abonnement',
    shipping: 'Bezorgadres',
    perYear: 'jaar',
    perMonth: 'maand',
    cta: 'Beheer boomadopties',
    footer: 'Open Farming werkt beschikbare bomen bij en plant jaarlijkse oogstpakketten automatisch in.',
  },
}

export function composeTreeNewSubscriberNotice(input: TreeNewSubscriberNoticeInput): TreeAdoptionEmailMessage {
  const locale: SiteLocale = input.locale ?? 'en'
  const copy = FARMER_NOTICE_COPY[locale]
  const treeName = cleanLine(input.treeName, 120)
  const farmName = cleanLine(input.farmName, 120)
  const adopterName = cleanLine(input.adopterName, 80)
  const adopterEmail = cleanLine(input.adopterEmail, 160)
  const adopterLabel = adopterName ? `${adopterName} (${adopterEmail})` : adopterEmail
  const intervalLabel = input.billingInterval === 'month' ? copy.perMonth : copy.perYear
  const qty = Math.max(1, Math.round(input.quantity))
  const rows: Array<[string, string]> = [
    [copy.adopter, adopterLabel],
    [copy.certificate, cleanLine(input.certificateCode, 60)],
    [copy.plan, `${cleanLine(input.formattedPrice, 40)} / ${intervalLabel}${qty > 1 ? ` x${qty}` : ''}`],
  ]
  const shipping = cleanLine(input.shippingAddress, 240)
  if (shipping)
    rows.push([copy.shipping, shipping])

  const rendered = renderCard({
    heading: copy.heading,
    intro: copy.intro(treeName, farmName),
    rows,
    ctaLabel: copy.cta,
    ctaUrl: sitePath(`/dashboard/trees?farm=${input.farmId}`, locale),
    footer: copy.footer,
  })
  return { subject: copy.subject(treeName), ...rendered }
}

const SHIPMENT_COPY: Record<SiteLocale, {
  subject: (tree: string, season: string) => string
  heading: string
  intro: (name: string, tree: string, farm: string) => string
  season: string
  weight: string
  carrier: string
  tracking: string
  ctaTrack: string
  ctaProfile: string
  footer: string
}> = {
  en: {
    subject: (tree, season) => `Harvest box shipped: ${tree} (${season})`,
    heading: 'Your harvest box is on its way',
    intro: (name, tree, farm) => `Hi ${name}, ${farm} has shipped your harvest box from ${tree}.`,
    season: 'Harvest season',
    weight: 'Box weight',
    carrier: 'Carrier',
    tracking: 'Tracking number',
    ctaTrack: 'Track parcel',
    ctaProfile: 'View shipment in My Trees',
    footer: 'Enjoy the harvest and thank you for supporting direct orchard farming.',
  },
  de: {
    subject: (tree, season) => `Erntekiste versendet: ${tree} (${season})`,
    heading: 'Deine Erntekiste ist unterwegs',
    intro: (name, tree, farm) => `Hallo ${name}, ${farm} hat deine Erntekiste von ${tree} versendet.`,
    season: 'Erntesaison',
    weight: 'Kistengewicht',
    carrier: 'Versanddienst',
    tracking: 'Sendungsnummer',
    ctaTrack: 'Sendung verfolgen',
    ctaProfile: 'Lieferung in Meine Baeume ansehen',
    footer: 'Lass dir die Ernte schmecken und danke fuer deine Unterstuetzung.',
  },
  nl: {
    subject: (tree, season) => `Oogstpakket verzonden: ${tree} (${season})`,
    heading: 'Je oogstpakket is onderweg',
    intro: (name, tree, farm) => `Hallo ${name}, ${farm} heeft je oogstpakket van ${tree} verzonden.`,
    season: 'Oogstseizoen',
    weight: 'Gewicht',
    carrier: 'Vervoerder',
    tracking: 'Track-and-trace',
    ctaTrack: 'Volg pakket',
    ctaProfile: 'Bekijk levering in Mijn bomen',
    footer: 'Geniet van de oogst en bedankt voor je steun aan directe landbouw.',
  },
}

export function composeTreeShipmentDispatchedEmail(input: TreeShipmentDispatchedInput): TreeAdoptionEmailMessage {
  const locale: SiteLocale = input.locale ?? 'en'
  const copy = SHIPMENT_COPY[locale]
  const treeName = cleanLine(input.treeName, 120)
  const farmName = cleanLine(input.farmName, 120)
  const adopterName = cleanLine(input.adopterName || 'Grower', 80)
  const season = cleanLine(input.seasonLabel, 80)
  const rows: Array<[string, string]> = [[copy.season, season]]
  if (input.boxWeightKg != null && Number.isFinite(input.boxWeightKg) && input.boxWeightKg > 0)
    rows.push([copy.weight, `${input.boxWeightKg} kg`])
  const carrier = cleanLine(input.carrier, 80)
  if (carrier)
    rows.push([copy.carrier, carrier])
  const trackingNumber = cleanLine(input.trackingNumber, 120)
  if (trackingNumber)
    rows.push([copy.tracking, trackingNumber])

  const trackingUrl = safeHref(input.trackingUrl)
  const rendered = renderCard({
    heading: copy.heading,
    intro: copy.intro(adopterName, treeName, farmName),
    rows,
    body: cleanBody(input.tastingNotes, 800) || null,
    ctaLabel: trackingUrl ? copy.ctaTrack : copy.ctaProfile,
    ctaUrl: trackingUrl ?? sitePath('/my-trees', locale),
    footer: copy.footer,
  })
  return { subject: copy.subject(treeName, season), ...rendered }
}

const UPDATE_COPY: Record<SiteLocale, {
  subject: (tree: string, title: string) => string
  heading: (title: string) => string
  intro: (name: string, tree: string, farm: string) => string
  season: string
  health: string
  rainfall: string
  cta: string
  footer: string
}> = {
  en: {
    subject: (tree, title) => `Orchard journal from ${tree}: ${title}`,
    heading: title => title,
    intro: (name, tree, farm) => `Hi ${name}, ${farm} posted a new seasonal update for ${tree}.`,
    season: 'Season',
    health: 'Canopy health',
    rainfall: 'Rainfall',
    cta: 'Read full tree journal',
    footer: 'You are receiving this update because you have an active adoption for this tree.',
  },
  de: {
    subject: (tree, title) => `Tagebuch von ${tree}: ${title}`,
    heading: title => title,
    intro: (name, tree, farm) => `Hallo ${name}, ${farm} hat ein neues Update fuer ${tree} veroeffentlicht.`,
    season: 'Saison',
    health: 'Kronenzustand',
    rainfall: 'Niederschlag',
    cta: 'Zum Baumtagebuch',
    footer: 'Du erhaeltst diese Nachricht wegen deiner aktiven Patenschaft fuer diesen Baum.',
  },
  nl: {
    subject: (tree, title) => `Boomgaardupdate van ${tree}: ${title}`,
    heading: title => title,
    intro: (name, tree, farm) => `Hallo ${name}, ${farm} heeft een nieuwe seizoensupdate geplaatst voor ${tree}.`,
    season: 'Seizoen',
    health: 'Bladerdak',
    rainfall: 'Neerslag',
    cta: 'Lees boomdagboek',
    footer: 'Je ontvangt deze update omdat je een actieve adoptie hebt voor deze boom.',
  },
}

export function composeTreeJournalUpdateEmail(input: TreeJournalUpdateInput): TreeAdoptionEmailMessage {
  const locale: SiteLocale = input.locale ?? 'en'
  const copy = UPDATE_COPY[locale]
  const treeName = cleanLine(input.treeName, 120)
  const farmName = cleanLine(input.farmName, 120)
  const adopterName = cleanLine(input.adopterName || 'Grower', 80)
  const title = cleanLine(input.title, 140)
  const rows: Array<[string, string]> = []
  const season = cleanLine(input.seasonLabel, 80)
  if (season)
    rows.push([copy.season, season])
  if (input.canopyHealthPct != null && Number.isFinite(input.canopyHealthPct))
    rows.push([copy.health, `${Math.round(input.canopyHealthPct)}%`])
  if (input.rainfallMm != null && Number.isFinite(input.rainfallMm))
    rows.push([copy.rainfall, `${Math.round(input.rainfallMm)} mm`])

  const rendered = renderCard({
    heading: copy.heading(title),
    intro: copy.intro(adopterName, treeName, farmName),
    rows,
    body: cleanBody(input.body, 1600),
    ctaLabel: copy.cta,
    ctaUrl: sitePath(`/trees/${encodeURIComponent(input.treeSlug)}`, locale),
    footer: copy.footer,
  })
  return { subject: copy.subject(treeName, title), ...rendered }
}
