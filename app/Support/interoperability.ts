import type { FawnPin } from './wildlife/kitzrettung'
import { assessmentRequestSchema, requiresBody } from './assessment-schemas'
import { escapeMarkup } from './markup'

/**
 * FMIS Interoperability & Safe Serialization (#17-#21, #28):
 * - RFC 4180 CSV with DDE formula-injection protection
 * - OpenAPI 3.1 live specification builder
 * - GPX 1.1 & KML 2.2 waypoint exporters (Garmin / Gaia GPS / Google Earth)
 * - RFC 5545 iCalendar (`.ics`) holding schedule & permit renewal feed
 */

const FORMULA_PREFIX = /^[=+\-@\t\r]/
/** A plain decimal number, signed or not: a spreadsheet reads it as a value, never a formula. */
const PLAIN_NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i

export function sanitizeCsvCell(value: unknown): string {
  if (value === null || value === undefined)
    return ''
  let str = String(value)
  // A number keeps its sign: prefixing -3.5 would turn it into text.
  if (PLAIN_NUMBER.test(str))
    return str
  if (FORMULA_PREFIX.test(str) || FORMULA_PREFIX.test(str.trimStart()))
    str = `'${str}`
  if (/[",\r\n]/.test(str))
    return `"${str.replace(/"/g, '""')}"`
  return str
}

export function toSafeCsv(headers: readonly string[], rows: readonly (readonly unknown[])[]): string {
  return [
    headers.map(h => sanitizeCsvCell(h)).join(','),
    ...rows.map(row => row.map(c => sanitizeCsvCell(c)).join(',')),
  ].join('\n')
}

/** What the camera saw at a find, leaving out a temperature it did not record. */
function pinSummary(pin: FawnPin): string {
  const confidence = `${Math.round(pin.confidence * 100)}%`
  return pin.thermalDeltaC === null ? `Confidence ${confidence}` : `Thermal +${pin.thermalDeltaC} C (${confidence})`
}

export function buildKitzrettungGpx(fieldName: string, pins: readonly FawnPin[]): string {
  const waypoints = pins.map(pin => [
    `  <wpt lat="${pin.lat.toFixed(6)}" lon="${pin.lon.toFixed(6)}">`,
    `    <name>${escapeMarkup(pin.label)}</name>`,
    `    <desc>${escapeMarkup(`${pinSummary(pin)} - ${pin.rescued ? 'RESCUED' : 'OPEN'}`)}</desc>`,
    `  </wpt>`,
  ].join('\n')).join('\n')

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="Open Farming Kitzrettung" xmlns="http://www.topografix.com/GPX/1/1">',
    `  <metadata><name>${escapeMarkup(`Kitzrettung: ${fieldName}`)}</name></metadata>`,
    waypoints,
    '</gpx>',
  ].join('\n')
}

export function buildKitzrettungKml(fieldName: string, pins: readonly FawnPin[]): string {
  const placemarks = pins.map(pin => [
    '    <Placemark>',
    `      <name>${escapeMarkup(pin.label)}</name>`,
    `      <description>${escapeMarkup(pinSummary(pin))}</description>`,
    `      <Point><coordinates>${pin.lon.toFixed(6)},${pin.lat.toFixed(6)},0</coordinates></Point>`,
    '    </Placemark>',
  ].join('\n')).join('\n')

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<kml xmlns="http://www.opengis.net/kml/2.2">',
    '  <Document>',
    `    <name>${escapeMarkup(`Kitzrettung: ${fieldName}`)}</name>`,
    placemarks,
    '  </Document>',
    '</kml>',
  ].join('\n')
}

function formatIcsDate(iso: string): string {
  return `${iso.replace(/[-:]/g, '').slice(0, 15)}Z`
}

function escapeIcs(value: string): string {
  return String(value ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n')
}

export interface CalendarEventItem {
  uid: string
  summary: string
  description?: string
  startsAt: string
  endsAt?: string
  /** The event covers whole days: `startsAt` is the first and `endsAt` the last. */
  allDay?: boolean
}

/** RFC 5545 Section 3.1: fold content lines to <= 75 UTF-8 octets using CRLF + single space. */
function foldIcsLine(line: string): string {
  const encoder = new TextEncoder()
  if (encoder.encode(line).length <= 75)
    return line
  const parts: string[] = []
  let current = ''
  let currentBytes = 0
  let limit = 75
  for (const ch of line) {
    const chBytes = encoder.encode(ch).length
    if (currentBytes + chBytes > limit && current.length > 0) {
      parts.push(current)
      current = ` ${ch}`
      currentBytes = 1 + chBytes
      limit = 75
    }
    else {
      current += ch
      currentBytes += chBytes
    }
  }
  if (current.length > 0)
    parts.push(current)
  return parts.join('\r\n')
}

function sanitizeIcsUid(uid: unknown): string {
  const cleaned = String(uid ?? '').replace(/[^A-Za-z0-9._-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '')
  return cleaned.slice(0, 128) || 'event'
}

export function buildHoldingCalendarIcs(farmName: string, events: readonly CalendarEventItem[]): string {
  const dtstamp = formatIcsDate(new Date().toISOString())
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Open Farming//Holding Operations//EN',
    foldIcsLine(`X-WR-CALNAME:${escapeIcs(`Open Farming - ${farmName}`)}`),
    // How often a calendar that subscribes should look again.
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
  ]
  for (const ev of events) {
    const startDate = new Date(ev.startsAt)
    if (Number.isNaN(startDate.getTime()))
      continue
    const startMs = startDate.getTime()
    const start = formatIcsDate(new Date(startMs).toISOString())
    const parsedEndMs = ev.endsAt ? new Date(ev.endsAt).getTime() : Number.NaN
    const endMs = Number.isFinite(parsedEndMs) ? Math.max(startMs + 60_000, parsedEndMs) : startMs + 3_600_000
    const end = formatIcsDate(new Date(endMs).toISOString())
    lines.push(
      'BEGIN:VEVENT',
      foldIcsLine(`UID:${sanitizeIcsUid(ev.uid)}@openfarm.ing`),
      `DTSTAMP:${dtstamp}`,
      ...(ev.allDay
        // The end of an all-day event is the day after its last one.
        ? [`DTSTART;VALUE=DATE:${start.slice(0, 8)}`, `DTEND;VALUE=DATE:${formatIcsDate(new Date(Math.max(startMs, Number.isFinite(parsedEndMs) ? parsedEndMs : startMs) + 86_400_000).toISOString()).slice(0, 8)}`]
        : [`DTSTART:${start}`, `DTEND:${end}`]),
      foldIcsLine(`SUMMARY:${escapeIcs(ev.summary)}`),
      foldIcsLine(`DESCRIPTION:${escapeIcs(ev.description ?? '')}`),
      'END:VEVENT',
    )
  }
  lines.push('END:VCALENDAR', '')
  return lines.join('\r\n')
}

export function buildOpenApi31Spec(baseUrl = 'https://openfarm.ing'): Record<string, unknown> {
  const rawPaths: Record<string, Record<string, { summary: string, public?: boolean }>> = {
      '/api/csrf': { get: { summary: 'Set the CSRF cookie before an unsafe request (204, no body)' } },
      '/api/features': { get: { summary: 'List all 21 capabilities (ETag cached)' } },
      '/api/features/{slug}': { get: { summary: 'Get one capability with related use cases' } },
      '/api/use-cases': { get: { summary: 'List all 16 agricultural use cases' } },
      '/api/use-cases/{slug}': { get: { summary: 'Get one agricultural use case with capabilities' } },
      '/api/field-report': { get: { summary: 'Deterministic demonstration field report (ETag cached)' } },
      '/api/openapi.json': { get: { summary: 'Live OpenAPI 3.1 HTTP specification (ETag cached)' } },
      '/api/demo-requests': { post: { summary: 'Submit field-visit enquiry' } },
      '/api/email/subscribe/confirm': { post: { summary: 'Confirm a pending waitlist signup with the signed token from its confirmation email' } },
      '/api/agriculture/planning-fields': { get: { summary: 'List owned fields eligible for survey planning' } },
      '/api/agriculture/planning-preview': { post: { summary: 'Generate CSRF-protected metric survey preview' } },
      '/api/agriculture/survey-evidence/fields/{farmId}/{fieldId}': { get: { summary: 'List verified survey receipts for a field' } },
      '/api/agriculture/survey-evidence/{evidenceId}': { get: { summary: 'Read survey receipt metadata and file manifest' } },
      '/api/agriculture/survey-evidence/{evidenceId}/files/{fileId}': { get: { summary: 'Download byte-verified private survey original file' } },
      '/api/herding': { get: { summary: 'List holding herding moves and welfare envelopes' } },
      '/api/herding/preflight': { post: { summary: 'Evaluate herding pre-flight welfare envelope' } },
      '/api/herding/plan': { post: { summary: 'Propose a rotational grazing move' } },
      '/api/herding/{id}/authorise': { post: { summary: 'Human-in-the-loop move authorisation' } },
      '/api/herding/{id}/start': { post: { summary: 'Start an authorised herding move' } },
      '/api/herding/{id}/complete': { post: { summary: 'Record move completion outcome' } },
      '/api/herding/{id}/reject': { post: { summary: 'Decline a planned herding move' } },
      '/api/herding/{id}/abort': { post: { summary: 'Abort an active or authorised herding move' } },
      '/api/herding/{id}/audit': { get: { summary: 'Download TierSchG sec. 3 Stockmanship compliance audit JSON, or the animals\' planned route as GPX, for a herding move' } },
      '/api/herding/export': { get: { summary: 'Export completed farm herding moves as a formula-safe TierSchG CSV or Audit JSON archive' } },
      '/api/herding/playground/robustness': { get: { summary: 'Return cached deterministic multi-seed Monte Carlo robustness proof for a public herding playground scenario' } },
      '/api/herding/register-export': { get: { summary: 'Export HI-Tier / VVVO livestock pasture movement register (CSV/JSON)' } },
      '/api/herding/{id}/welfare-report': { get: { summary: 'Export signed animal-welfare audit report for a herding move' } },
      '/api/account/onboarding': { post: { summary: 'Self-service 30-second holding creation for newly registered farmers' } },
      '/api/dashboard/capability': { post: { summary: 'Enable, pause, reschedule, or disable a capability' } },
      '/api/dashboard/drone/connect': { post: { summary: 'Connect a drone by the setup code printed on it, or take the code back' } },
      '/api/dashboard/drone/status': { get: { summary: 'State of the holding\'s connected drones, and whether one is still awaited' } },
      '/api/dashboard/drone/{id}/papers': { post: { summary: 'Record the registration, insurance and flight permit of a connected drone' } },
      '/api/dashboard/drone/{id}/disconnect': { post: { summary: 'Take a drone off the holding, keeping its flights and logbook' } },
      '/api/drones/check-in': { post: { summary: 'A drone reports its state and gets its next flight, or why it waits' } },
      '/api/drones/flights/{id}/results': { post: { summary: 'A drone closes its flight with the outcome, findings and logbook readings' } },
      '/api/drones/flights/{id}/track': { post: { summary: 'A drone sends where it was during a flight' } },
      '/api/drones/flights/{id}/frames': { post: { summary: 'A drone sends one picture its onboard camera took during a flight' } },
      '/api/aerials/{id}': { get: { summary: 'An aerial photo of the ground a holding\'s fields lie on (JPEG; size=small for a small one)' } },
      '/api/aerials/{id}/marked': { get: { summary: 'The same photo with the fields outlined and named, as one SVG file' } },
      '/api/flights/{id}/replay': { get: { summary: 'A flight ready to play back: track, pictures and findings' } },
      '/api/flights/{id}/frames/{sequence}': { get: { summary: 'Show one picture from the onboard camera' } },
      '/api/flights/{id}/frames/remove': { post: { summary: 'Delete the pictures of a flight and keep its track' } },
      '/api/herding/moves/{id}/replay': { get: { summary: 'A herd drive ready to play back' } },
      '/api/dashboard/flight': { post: { summary: 'Schedule an ad-hoc flight' } },
      '/api/dashboard/flight-cancel': { post: { summary: 'Cancel a scheduled flight' } },
      '/api/dashboard/detection': { post: { summary: 'Resolve, dismiss, or reopen a single detection' } },
      '/api/dashboard/detections': { post: { summary: 'Add a finding by hand, with an optional position and photo' } },
      '/api/dashboard/detections/{id}/photo': { get: { summary: 'Show the photo of a finding' } },
      '/api/dashboard/detections/{id}/photo/remove': { post: { summary: 'Delete the photo of a finding' } },
      '/api/dashboard/detections/bulk': { post: { summary: 'Bulk mark up to 100 listed detections, or every open one of a holding, treated or dismissed' } },
      '/api/dashboard/detections/export': { get: { summary: 'Export holding detections as safe CSV or GeoJSON' } },
      '/api/dashboard/fields': { post: { summary: 'Create a field parcel on an owned holding' } },
      '/api/dashboard/fields/{id}': { post: { summary: 'Update an owned field parcel' } },
      '/api/dashboard/fields/{id}/gates': { post: { summary: 'Record a gate between two fields at a latitude and longitude, or remove one' } },
      '/api/dashboard/fields/import-geo': { post: { summary: 'Import GeoJSON or KML (IACS/InVeKoS) parcel polygons' } },
      '/api/trees': { get: { summary: 'List active adoptable orchard trees across participating farms', public: true } },
      '/api/trees/calendar.ics': { get: { summary: 'Export upcoming harvest boxes for the signed-in adopter as an iCalendar (.ics) feed' } },
      '/api/trees/{slug}': { get: { summary: 'Get one adoptable orchard tree profile and its seasonal updates', public: true } },
      '/api/trees/{slug}/updates.xml': { get: { summary: 'Atom 1.0 XML feed of seasonal orchard journal updates for an adoptable tree', public: true } },
      '/api/trees/{slug}/notes': { post: { summary: 'Save a private note or public comment on a listed tree, or remove your own entry' } },
      '/api/trees/{slug}/adopt': { post: { summary: 'Subscribe to rent an orchard tree through Stacks payments billing' } },
      '/api/trees/adoptions/{id}/cancel': { post: { summary: 'Cancel an adopted tree subscription at period end' } },
      '/api/trees/adoptions/{id}/resume': { post: { summary: 'Resume a canceling tree adoption subscription' } },
      '/api/trees/adoptions/{id}/profile': { post: { summary: 'Update tree nickname, dedication, or delivery address' } },
      '/api/trees/shipments/{id}/delivered': { post: { summary: 'Confirm receipt of a shipped harvest box as the signed-in adopter' } },
      '/api/trees/billing-portal': { post: { summary: 'Create a single-use Stripe Customer Billing Portal session for tree subscriptions' } },
      '/api/dashboard/trees': { post: { summary: 'Create an adoptable orchard tree offering on a holding' } },
      '/api/dashboard/trees/{id}': { post: { summary: 'Update an adoptable orchard tree offering on a holding' } },
      '/api/dashboard/trees/{id}/status': { post: { summary: 'Pause, reactivate, or archive an orchard tree offering' } },
      '/api/dashboard/trees/{id}/updates': { post: { summary: 'Publish a seasonal orchard update to an adoptable tree profile' } },
      '/api/dashboard/trees/shipments': { post: { summary: 'Schedule a harvest shipment box for an adopted tree subscription' } },
      '/api/dashboard/trees/shipments/bulk': { post: { summary: 'Bulk-advance open harvest boxes on a holding to packed or shipped' } },
      '/api/dashboard/trees/shipments/export': { get: { summary: 'Export holding harvest shipments as a formula-safe CSV shipping manifest' } },
      '/api/dashboard/trees/shipments/{id}': { post: { summary: 'Update harvest, packing, or carrier tracking status of a tree shipment' } },
      '/api/farm-profiles': { get: { summary: 'Search the public farm directory by name, product, region, practice, offer, rating or opening hours', public: true } },
      '/api/farm-map/overview.svg': { get: { summary: 'Drawn map around the farms a directory search finds, as SVG', public: true } },
      '/api/farm-map/tiles.json': { get: { summary: 'TileJSON of the farm map', public: true } },
      '/api/farm-map/tiles/{z}/{x}/{y}': { get: { summary: 'One vector tile of the farm map', public: true } },
      '/api/farm-profiles/suggest': { post: { summary: 'Suggest a farm for the directory, to be checked before it is listed' } },
      '/api/farm-profiles/claims/{id}/verify': { post: { summary: 'Prove an open claim on a farm with the emailed code or the file on its website' } },
      '/api/farm-profiles/claims/{id}/withdraw': { post: { summary: 'Withdraw your own open claim on a farm' } },
      '/api/farm-profiles/{slug}': { get: { summary: 'Get one farm\'s public page with its products, photos, posts and reviews', public: true } },
      '/api/farm-profiles/{slug}/updates.xml': { get: { summary: 'Atom 1.0 XML feed of what a farm posted', public: true } },
      '/api/farm-profiles/{slug}/events.ics': { get: { summary: 'A farm\'s coming events as an iCalendar file, or one of them with post', public: true } },
      '/api/farm-profiles/{slug}/share.jpg': { get: { summary: 'The picture shown with a link to a farm\'s page, as JPEG', public: true } },
      '/api/farm-profiles/{slug}/visits': { post: { summary: 'Count a look at a farm\'s page, or a use of its directions, contact details or links', public: true } },
      '/api/farm-profiles/{slug}/questions': { post: { summary: 'Ask a farm something' } },
      '/api/farm-profiles/{slug}/questions/{id}/remove': { post: { summary: 'Take back your own question to a farm' } },
      '/api/farm-profiles/{slug}/qr.svg': { get: { summary: 'QR code that leads to a farm\'s public page, as SVG', public: true } },
      '/api/farm-profiles/{slug}/photos/{id}': { get: { summary: 'A picture from a farm\'s public page, as JPEG (width=320, 640, 960 or 1280 for a smaller one, as WebP)', public: true } },
      '/api/farm-profiles/{slug}/cover.svg': { get: { summary: 'Drawn landscape for a farm without a cover photo, as SVG', public: true } },
      '/api/farm-profiles/{slug}/map.svg': { get: { summary: 'Drawn map around a farm, or around the area it is in, as SVG', public: true } },
      '/api/farm-profiles/{slug}/claim': { post: { summary: 'Claim a listed farm by email code, website file or a check by our team' } },
      '/api/farm-profiles/{slug}/follow': { post: { summary: 'Follow a farm, or stop with following=0' } },
      '/api/farm-profiles/{slug}/reviews': { post: { summary: 'Review a farm or one of its products, or change your own review' } },
      '/api/farm-profiles/{slug}/reviews/{id}/helpful': { post: { summary: 'Say that a review was helpful, or take that back with helpful=0' } },
      '/api/farm-profiles/{slug}/reviews/remove': { post: { summary: 'Remove your own review of a farm or one of its products' } },
      '/api/farm-profiles/{slug}/report': { post: { summary: 'Report a farm page, or a photo, post, product, review or answered question on it, with or without an account', public: true } },
      '/api/dashboard/profile': { post: { summary: 'Save one section of a holding\'s public page' } },
      '/api/dashboard/profile/start': { post: { summary: 'Start the public page of a holding as a draft' } },
      '/api/dashboard/profile/publish': { post: { summary: 'Put a holding\'s public page online, or take it offline with published=0' } },
      '/api/dashboard/profile/location': { post: { summary: 'Put a holding on the map exactly or as an area, look up its address, or take it off' } },
      '/api/dashboard/profile/products': { post: { summary: 'Add a product to a holding\'s public page, or change one' } },
      '/api/dashboard/profile/products/{id}/remove': { post: { summary: 'Take a product off a holding\'s public page' } },
      '/api/dashboard/profile/photos': { post: { summary: 'Add a cover, logo or gallery photo to a holding\'s public page' } },
      '/api/dashboard/profile/photos/{id}': { post: { summary: 'Caption or remove a photo on a holding\'s public page' } },
      '/api/dashboard/profile/posts': { post: { summary: 'Post news, a harvest, an offer or an event and tell the followers' } },
      '/api/dashboard/profile/posts/{id}/remove': { post: { summary: 'Remove a post from a holding\'s public page' } },
      '/api/dashboard/profile/reviews/{id}/reply': { post: { summary: 'Answer a review of a holding, or take the answer back' } },
      '/api/dashboard/profile/questions/{id}/answer': { post: { summary: 'Answer a question somebody asked a holding, or put it aside with dismiss=1' } },
      '/api/dashboard/community/claims/{id}': { post: { summary: 'Approve or reject a claim on a farm, as an administrator' } },
      '/api/dashboard/community/listings/{id}': { post: { summary: 'Put a suggested farm online, decline it, or hide or restore a page, as an administrator' } },
      '/api/dashboard/community/reports/{id}': { post: { summary: 'Settle a report about a farm page, as an administrator' } },
      '/api/dashboard/requests/{id}': { post: { summary: 'Write down where a visit request stands, as an administrator' } },
      '/api/dashboard/people/{id}/password-link': { post: { summary: 'Email somebody a link to choose a password, as an administrator' } },
      '/api/dashboard/staff/invitations': { post: { summary: 'Invite somebody by email to become an administrator' } },
      '/api/dashboard/staff/invitations/{id}/withdraw': { post: { summary: 'Take back an invitation to become an administrator' } },
      '/api/dashboard/staff/{id}/remove': { post: { summary: 'Take administrator access from somebody' } },
      '/api/account/admin-invitation/accept': { post: { summary: 'Accept an invitation to become an administrator' } },
      '/api/payments/webhooks/stripe': { post: { summary: 'Verify and reconcile signed Stripe Checkout and subscription webhooks', public: true } },
      '/api/dashboard/seasons': { post: { summary: 'Add a crop season (yield, price, costs) to a field' } },
      '/api/dashboard/seasons/{id}': { post: { summary: 'Change a crop season' } },
      '/api/dashboard/seasons/{id}/delete': { post: { summary: 'Delete a crop season' } },
      '/api/dashboard/herds': { post: { summary: 'Create a livestock herd on an owned holding' } },
      '/api/dashboard/herds/{id}/count': { post: { summary: 'Record a head count and alert the holding to missing animals' } },
      '/api/dashboard/herds/{id}': { post: { summary: 'Rename, move, house or archive a herd, or change its count or welfare flags' } },
      '/api/account/farm': { post: { summary: 'Update holding profile metadata' } },
      '/api/account/name': { post: { summary: 'Change the name on the signed-in account' } },
      '/api/account/email': { post: { summary: 'Send a confirmation link to a new email address (current password required); nothing changes until it is followed' } },
      '/api/account/email/confirm/{token}': { get: { summary: 'Move the account to the new address from the link sent there, and tell the old one' } },
      '/api/account/password': { post: { summary: 'Change the password (current password required) and end every other session' } },
      '/api/account/preferences': { post: { summary: 'Choose the language of account mail and whether the weekly digest is sent' } },
      '/api/account/api-keys': { post: { summary: 'Create, rotate, or revoke scoped machine API keys' } },
      '/api/account/gdpr-export': { get: { summary: 'GDPR Art. 15/20 self-service personal data export (secret-redacted + SHA-256)' } },
      '/api/account/gdpr-erasure': { post: { summary: 'GDPR Art. 17 erasure preview: what deleting the account would keep under Legal Hold and statutory retention' } },
      '/api/account/delete': { post: { summary: 'GDPR Art. 17 account deletion (CSRF token, confirmation and password or authenticator code required); returns the erasure receipt' } },
      '/api/team': { get: { summary: 'List farm team role grants and permission matrix' } },
      '/api/team/grants': { post: { summary: 'Grant scoped role access to a team member or contractor' } },
      '/api/team/grants/{id}/revoke': { post: { summary: 'Revoke a farm team access grant' } },
      '/api/stream/holding': { get: { summary: 'Authenticated holding-scoped Server-Sent Events live stream' } },
      '/api/integrations/webhooks': { get: { summary: 'List outbound webhooks, receipts, and alert routing' }, post: { summary: 'Register an SSRF-guarded signed HTTPS outbound webhook' } },
      '/api/integrations/webhooks/{id}/action': { post: { summary: 'Test, resume, rotate the secret of, or delete an owned webhook' } },
      '/api/integrations/alert-routing': { post: { summary: 'Save quiet hours, the deputy to email, the escalation delay and the alert language' } },
      '/api/calendar/holding.ics': { get: { summary: 'RFC 5545 iCalendar feed of holding flights, herd moves, waiting periods, and permit renewals' } },
      '/api/calendar/feed/{token}': { get: { summary: 'The same calendar through a private link, for a calendar app that cannot sign in', public: true } },
      '/api/calendar/links': { post: { summary: 'Create your private calendar link, ending the one you had' } },
      '/api/calendar/links/revoke': { post: { summary: 'End your private calendar link' } },
      '/api/native/dashboard': { get: { summary: 'Native desktop & iOS holding dashboard snapshot' } },
      '/api/native/detections/{id}': { post: { summary: 'Native detection triage mutation' } },
      '/api/native/flights': { post: { summary: 'Native flight booking mutation' } },
      '/api/native/flights/{id}/cancel': { post: { summary: 'Native flight cancellation mutation' } },
      '/api/native/capabilities': { post: { summary: 'Native capability toggle mutation' } },
      '/api/prescriptions/{fieldId}/isoxml': { get: { summary: 'Download safety-clamped, Ed25519-signed ISOXML (TASKDATA.XML) and GeoJSON, or the zones as a zipped shapefile' } },
      '/api/sustainability': { get: { summary: 'Holding input savings, CO2e, and Düngeverordnung ledger (JSON or CSV)' } },
      '/api/agronomy/assess': { post: { summary: 'Evaluate frost inversion, CWSI irrigation, soil compaction trafficability, and carbon MRV' } },
      '/api/agronomy/weather-window': { post: { summary: 'Evaluate live/cached Open-Meteo weather, Delta-T spray drift, and BienSchV B1-B4 bee gate' } },
      '/api/agronomy/mission-split': { post: { summary: 'Split large field prescriptions into tank-mix & >=25% reserve sorties' } },
      '/api/agronomy/resistance-check': { post: { summary: 'Evaluate HRAC herbicide Mode-of-Action resistance rotation risk' } },
      '/api/agronomy/nutrient-balance': { post: { summary: 'Compute the farm-gate nitrogen and phosphate balance and check the 170 kg organic N ceiling' } },
      '/api/agronomy/bbch-forecast': { post: { summary: 'Forecast BBCH 00-99 crop growth stage and BienSchV flowering lock from GDD' } },
      '/api/agronomy/buffer-check': { post: { summary: 'Measure the distance from a field to waterways, organic neighbours, homes and reserves against their spray buffers' } },
      '/api/agronomy/gross-margin': { post: { summary: 'Compare blanket vs. Open Farming spot-targeted gross margin (Deckungsbeitrag EUR/ha)' } },
      '/api/agronomy/gap-subsidy': { post: { summary: 'Estimate annual EU CAP / German GAP Oeko-Regelungen eco-scheme payments' } },
      '/api/agronomy/disease-risk': { post: { summary: 'Evaluate weather-driven Septoria, Fusarium, Phytophthora, and pollen beetle risk' } },
      '/api/agronomy/water-balance': { post: { summary: 'Compute FAO-56 Hargreaves ET0 and soil nFK deficit irrigation schedule' } },
      '/api/agronomy/soil-lab': { post: { summary: 'Evaluate VDLUFA soil classes (A-E), CaO liming, and DueV P/K/Mg recommendations' } },
      '/api/agronomy/spectral': { post: { summary: 'Compute NDVI/NDRE/NDWI/EVI/SAVI spectral indices and Sentinel-2 anomaly priority queue' } },
      '/api/agronomy/damage-claim': { post: { summary: 'Generate SHA-256 sealed Wildschaden (BJagdG §29/§34) or hail loss-adjustment claim dossier' } },
      '/api/agronomy/briefing': { post: { summary: 'Compose zero-hallucination cited farm morning briefing from deterministic engines' } },
      '/api/agronomy/phi-rei': { get: { summary: 'Check active PHI/REI spray lockouts and field entry/grazing/harvest clearance' }, post: { summary: 'Record statutory spray REI/PHI/grazing lockout on a parcel' } },
      '/api/agronomy/phi-rei/{id}/void': { post: { summary: 'Void a spray lockout entered by mistake, with a reason; it stays on record. One cited by the spray journal cannot be voided' } },
      '/api/agronomy/lots': { get: { summary: 'List or verify EU EC 178/2002 seed-to-silo traceability lots' }, post: { summary: 'Record a SHA-256 chained harvest, silo, or buyer delivery lot event with PHI check' } },
      '/api/herding/thermal-welfare': { post: { summary: 'Evaluate livestock THI heat-stress and wind-chill grazing/herding welfare gate' } },
      '/api/fleet/battery-adr': { post: { summary: 'Predict LiPo battery SoH degradation and build an ADR road-transport manifest, UN3480 for packs on their own and UN3481 with equipment' } },
      '/api/fleet/contractor-tickets': { get: { summary: 'List Maschinenring contractor tickets (JSON or formula-safe CSV)' }, post: { summary: 'Dispatch a scoped Machinery Ring / contractor work ticket' } },
      '/api/fleet/contractor-tickets/complete': { post: { summary: 'Record the area worked and the contractor\'s declarations, with a SHA-256 receipt of what was declared' } },
      '/api/fleet/contractor-tickets/review': { post: { summary: 'Settle a ticket outside its terms: accept it for billing or reject it' } },
      '/api/security/storage-hazard': { post: { summary: 'Evaluate slurry-pit H2S/CH4/O2, grain-silo mycotoxin/fire, and cold-store drift hazards' } },
      '/api/security/devices': { get: { summary: 'List enrolled zero-trust edge hardware nodes and pinned Ed25519 fingerprints' } },
      '/api/security/devices/bootstrap': { post: { summary: 'Issue 15-minute single-use bootstrap token for edge hardware onboarding' } },
      '/api/security/devices/enroll': { post: { summary: 'Exchange bootstrap token and Ed25519 CSR proof to pin edge hardware identity' } },
      '/api/security/devices/rotate': { post: { summary: 'Rotate or revoke an enrolled edge device Ed25519 key with grace window' } },
      '/api/security/csp-report': { get: { summary: 'Read deduplicated CSP violation buckets' }, post: { summary: 'Ingest browser CSP Level 2 and Reporting API v1 violation reports' } },
      '/api/account/security-audit': { get: { summary: 'Inspect hash-chained holding security audit feed and chain verification' } },
      '/api/account/sessions/revoke-others': { post: { summary: 'Revoke all active sessions on other devices for the signed-in farmer' } },
      '/api/agronomy/seeding-plan': { post: { summary: 'Compute TKG variable-rate seeding kg/ha, seed bags, and zone plan' } },
      '/api/agronomy/tank-mix': { post: { summary: 'Verify tank-mix compatibility, WALES order, water conditioning, and JKI anti-drift nozzles' } },
      '/api/agronomy/eudr-carbon': { post: { summary: 'Generate SHA-256 sealed EU EUDR 2023/1115 geolocation DDS and soil carbon credits' } },
      '/api/agronomy/orchard-frost': { post: { summary: 'Evaluate winter chill hours and size spring orchard/vineyard frost protection' } },
      '/api/agronomy/water-permits': { get: { summary: 'List Wasserrechtliche Erlaubnis irrigation permit quotas' }, post: { summary: 'Log irrigation pump volume against annual water-abstraction permit ceiling' } },
      '/api/herding/grazing-plan': { post: { summary: 'Plan rotational pasture grazing days, GVE/ha density, and DueV 170 kg N compliance' } },
      '/api/herding/veterinary': { get: { summary: 'Check TAMG veterinary milk/meat withdrawal clearance and 6-month therapy frequency' }, post: { summary: 'Record TAMG veterinary/antibiotic treatment withdrawal lock' } },
      '/api/herding/veterinary/{id}/void': { post: { summary: 'Void a veterinary treatment entered by mistake, with a reason; it stays on record' } },
      '/api/security/biosecurity': { post: { summary: 'Evaluate ASF/HPAI/BTV-3 Sperrzone biosecurity quarantine protocols' } },
      '/api/security/evidence/sanitize': { post: { summary: 'Verify binary magic bytes, reject polyglot scripts, and strip JPEG EXIF GPS metadata (files up to 750 kB)' } },
      '/api/fleet/energy-optimize': { post: { summary: 'Optimize deferrable farm electrical loads across Agri-PV surplus and EPEX SPOT tariffs' } },
      '/api/agronomy/slurry-gate': { post: { summary: 'Check slurry spreading against the German DueV: closed periods, red areas, incorporation, technique, slope and water distance' } },
      '/api/agronomy/crop-rotation': { post: { summary: 'Audit multi-year Fruchtfolge break-crop intervals and EU GAEC 7 compliance' } },
      '/api/agronomy/grain-drying': { post: { summary: 'Compute grain drying shrinkage, thermal kWh/EUR cost, and safe EMC aeration gate' } },
      '/api/agronomy/silage-biogas': { post: { summary: 'Evaluate Fahrsilo silage compaction density, aerobic feed-out speed, and biogas CH4 yield' } },
      '/api/herding/dairy-tank': { post: { summary: 'Verify dairy bulk-tank SCC/TBC/freezing point/cooling curve and TAMG milk withdrawal clearance' } },
      '/api/fleet/machinery-efficiency': { post: { summary: 'Evaluate ISOBUS tractor wheel-slip, tire pressure, fuel burn, and combine sieve grain loss' } },
      '/api/fleet/swarm-route': { post: { summary: 'Optimize multi-field drone visit order (TSP + 2-opt) and crosswind-aligned track heading' } },
      '/api/security/firmware-attest': { post: { summary: 'Verify Ed25519-signed edge firmware manifest, SHA-256 digest, and CVE blocklist before takeoff' } },
      '/api/security/governance': { post: { summary: 'Audit BGB §594a land-lease notice deadlines and ArbZG harvest-crew shift limits' } },
      '/api/agronomy/greenhouse-vpd': { post: { summary: 'Evaluate greenhouse VPD, Botrytis dew-point margin, and CO2 enrichment dosing' } },
      '/api/agronomy/apiary': { post: { summary: 'Evaluate Varroa mite drop threshold, organic treatment, and 48h beekeeper spray notice' } },
      '/api/agronomy/organic-audit': { post: { summary: 'Audit EU Bio-VO 2018/848 conversion timeline and FiBL organic input compliance' } },
      '/api/agronomy/hofladen-recall': { post: { summary: 'Build LMIV (EU 1169/2011) 14-allergen label or 1-click SHA-256 lot recall manifest' } },
      '/api/agronomy/drainage-nitrate': { post: { summary: 'Evaluate tile-drainage nitrate against EU 50 mg/L directive and controlled-weir retention' } },
      '/api/agronomy/parametric-insurance': { post: { summary: 'Evaluate drought and heatwave parametric weather-index insurance payouts' } },
      '/api/herding/feed-ration': { post: { summary: 'Evaluate dairy/beef TMR balance, SARA risk, and enteric CH4 intensity' } },
      '/api/fleet/obstacle-clearance': { post: { summary: 'Verify VDE 0105 overhead power-line electrical clearance and headland turn safety' } },
      '/api/security/kill-switches': { get: { summary: 'List active holding feature gates and kill-switches' }, post: { summary: 'Toggle a per-holding or global emergency feature kill-switch' } },
      '/api/agronomy/soil-erosion': { post: { summary: 'Evaluate ABAG/RUSLE soil loss and GAEC 5 (KWasser1/2) slope plowing rules' } },
      '/api/agronomy/forestry': { post: { summary: 'Evaluate bark-beetle swarming, timber volume (Fm), and wildfire index WBI 1-5' } },
      '/api/agronomy/viticulture': { post: { summary: 'Evaluate grape Oechsle Praedikat readiness and Peronospora downy mildew risk' } },
      '/api/agronomy/strip-trial': { post: { summary: 'Run paired t-test yield significance and net ROI analysis on split-field strip trials' } },
      '/api/agronomy/fertigation': { post: { summary: 'Verify drip fertigation EC/pH and enforce Tank A/B precipitation separation' } },
      '/api/sdk/typescript': { get: { summary: 'Download auto-generated zero-dependency TypeScript SDK derived from OpenAPI 3.1' } },
      '/api/herding/transport-check': { post: { summary: 'Verify EU Reg. 1/2005 livestock transport space, journey hours, and heat ban' } },
      '/api/herding/aquaculture': { post: { summary: 'Monitor farm pond dissolved oxygen and unionized toxic NH3' } },
      '/api/fleet/noise-budget': { post: { summary: 'Evaluate drone fleet TA Lärm dB(A) dwelling attenuation and quiet hours' } },
      '/api/security/canaries': { get: { summary: 'List active honey-token canary tripwires' }, post: { summary: 'Mint an inert honey-token canary credential (of_canary_...)' } },
      '/api/security/mtls-verify': { post: { summary: 'Verify a dock or rover client X.509 mTLS certificate SHA-256 pin' } },
      '/api/agronomy/soil-compaction': { post: { summary: 'Evaluate Terranimo-style topsoil contact pressure and 35 cm subsoil compaction risk' } },
      '/api/agronomy/compost-biochar': { post: { summary: 'Verify German BioAbfV compost hygienization and EBC/Puro biochar CO2e removal' } },
      '/api/agronomy/cold-storage': { post: { summary: 'Monitor potato and root-crop CA cold storage for acrylamide sweetening, CO2, and dew point' } },
      '/api/agronomy/seed-passport': { post: { summary: 'Validate EU Reg. 2016/2031 Plant Passport (Part A-D), Nachbau compliance, and PLS seeding rate' } },
      '/api/agronomy/flood-hydrology': { post: { summary: 'Compute USDA SCS Curve-Number runoff, levee breach ETA, and floodplain herd evacuation alert' } },
      '/api/agronomy/irrigation-salinity': { post: { summary: 'Compute FAO-29 SAR infiltration risk, leaching fraction, and drip-emitter fouling hazard' } },
      '/api/herding/poultry-welfare': { post: { summary: 'Verify EU Dir. 2007/43 and TierSchNutztV poultry stocking, NH3/CO2, and HPAI housing compliance' } },
      '/api/fleet/microgrid-agripv': { post: { summary: 'Optimize DIN SPEC 91434 Agri-PV, Leistungspreis peak-shaving, and EEG §51 negative-price dispatch' } },
      '/api/fleet/machinery-ring': { post: { summary: 'Compute Maschinenring/KTBL cooperative settlement with German §24 UStG vs. 19% VAT' } },
      '/api/security/lone-worker': { post: { summary: 'Start SVLFG lone-worker dead-man session, check overdue workers, or evaluate ArbZG/WBGT labor safety' } },
      '/api/security/break-glass': { get: { summary: 'List JIT break-glass elevation grants for the holding' }, post: { summary: 'Ask the owner for break-glass access to release a legal hold, or approve or revoke it' } },
      '/api/security/egress-dlp': { post: { summary: 'Classify payload sensitivity and enforce clearance-gated egress DLP policy redaction' } },
      '/api/security/ai-act': { get: { summary: 'Inspect EU AI Act (Reg. 2024/1689) decision audit ledger and HITL compliance summary' }, post: { summary: 'Log an automated AI decision or record human-in-the-loop sign-off' } },
      '/api/security/consents': { post: { summary: 'Record or verify GDPR Art. 7 hash-chained consent state for farm privacy purposes' } },
      '/api/security/siem/export': { get: { summary: 'Export holding security audit feed as OCSF v1.1 NDJSON or ArcSight CEF' } },
      '/api/security/slo-quota': { get: { summary: 'Inspect platform SLO error-budget burn rate' } },
      '/api/agronomy/decarbonization-scope3': { post: { summary: 'Compute GHG Protocol Scope 1/2/3 farm-gate carbon intensity and HVO100 savings' } },
      '/api/agronomy/cold-chain': { post: { summary: 'Evaluate EN 12830 reefer cold-chain excursions, MKT, and HACCP lot quarantine' } },
      '/api/agronomy/mycotoxin': { post: { summary: 'Audit grain DON/ZEA/OTA and ergot sclerotia against EU Reg. 2023/915' } },
      '/api/agronomy/weed-threshold': { post: { summary: 'Compute Cousens hyperbolic IPM weed threshold and mechanical vs. spot-spray strategy' } },
      '/api/agronomy/cover-crop': { post: { summary: 'Estimate cover-crop N-fixation, nitrate catch uptake, EU GAEC 6 cover, and soil biology' } },
      '/api/agronomy/grain-hedging': { post: { summary: 'Evaluate MATIF/Euronext forward-contract margin, pre-harvest washout risk, and liquidity buffer' } },
      '/api/herding/swine-welfare': { post: { summary: 'Verify EU Dir. 2008/120, German TierSchNutztV swine welfare, and SchwHaltHygV ASF lock' } },
      '/api/herding/forage-balance': { post: { summary: 'Calculate winter forage dry-matter reserve, days of cover, and feed purchase hedge' } },
      '/api/fleet/pump-hydraulics': { post: { summary: 'Compute Hazen-Williams head loss, pump efficiency, and mainline pipe-burst detection' } },
      '/api/security/merkle-anchor': { get: { summary: 'Compute SHA-256 Merkle root and O(log N) inclusion proof over holding audit entries' } },
      '/api/security/network-threat': { post: { summary: 'Evaluate trusted-proxy XFF extraction, CIDR policy, and impossible-travel login risk' } },
      '/api/security/edge-entitlements': { post: { summary: 'Sign or verify offline Ed25519 hardware-bound drone and dock capability tokens' } },
      '/api/security/commit-reveal': { post: { summary: 'Lock a SHA-256 commitment or verify reveal for mission plans and sealed bids' } },
      '/api/security/insurance-actuarial': { post: { summary: 'Compute Cyber-Physical Insurance Resilience Score (0-100), grade, and Merkle root' } },
      '/api/agronomy/hops-trellis': { post: { summary: 'Evaluate hop-garden trellis wind-load safety, downy mildew, and drift buffer' } },
      '/api/agronomy/sugar-beet': { post: { summary: 'Evaluate Ruebenmiete beet clamp respiration loss, fleece frost trigger, and truckloads' } },
      '/api/agronomy/rainwater-harvest': { post: { summary: 'Size roof rainwater harvesting catchment, first-flush diverter, and cistern autonomy' } },
      '/api/agronomy/csa-farmbox': { post: { summary: 'Balance SoLaWi/CSA farm-box subscriber allocations, cold-pack autonomy, and margin' } },
      '/api/agronomy/land-valuation': { post: { summary: 'Compute German Bodenpunkte agricultural land valuation and Pachtobergrenze rent cap' } },
      '/api/herding/equine-welfare': { post: { summary: 'Verify BMEL equine stall sizing, pasture fructan laminitis risk, ragwort, and FEC deworming' } },
      '/api/herding/milking-robot': { post: { summary: 'Evaluate AMS milking robot saturation, quarter mastitis conductivity, and fetch-cow alerts' } },
      '/api/fleet/tractor-ballast': { post: { summary: 'Optimize 4WD tractor static front/rear weight split, ballast kg, and diesel savings' } },
      '/api/security/shamir-escrow': { post: { summary: 'Split or reconstruct holding recovery seeds with GF(256) Shamir Secret Sharing' } },
      '/api/security/key-transparency': { get: { summary: 'Verify append-only holding Key Transparency log against equivocation' }, post: { summary: 'Append edge device public-key registration, rotation, or revocation' } },
      '/api/security/abac-evaluate': { post: { summary: 'Evaluate explicit-deny holding ABAC policy and validate safe redirect URLs' } },
      '/api/agronomy/ctf-tramline': { post: { summary: 'Plan Controlled-Traffic Farming (CTF) tramline alignment and wheeled soil area' } },
      '/api/agronomy/biogas-fermenter': { post: { summary: 'Monitor biogas digester FOS/TAC acidosis, H2S desulfurization, and flare safety' } },
      '/api/agronomy/woodchip-biomass': { post: { summary: 'Grade ISO 17225-4 wood chips, compute kWh/Srm, and detect pile self-heating' } },
      '/api/agronomy/farm-vending': { post: { summary: 'Audit Regiomat/Milchtankstelle > 7 C cold-lock, JuSchG age-gate, and restock' } },
      '/api/agronomy/plastics-recycling': { post: { summary: 'Track LDPE/ERDE agricultural plastics recycling and EN 17033 microplastic risk' } },
      '/api/agronomy/crcf-mrv': { post: { summary: 'Audit carbon farming against EU CRCF (Reg. 2024/3012) QU.A.L.ITY criteria and buffer' } },
      '/api/herding/small-ruminant': { post: { summary: 'Evaluate sheep/goat lambing hypothermia, FAMACHA worming, footrot, and shearing' } },
      '/api/fleet/remote-id': { post: { summary: 'Validate and build EASA Direct Remote ID (prEN 4709-002 / ASTM F3411) frames' } },
      '/api/fleet/lorawan-budget': { post: { summary: 'Verify LoRaWAN EU868 ETSI <= 1% duty cycle, link margin, and battery years' } },
      '/api/fleet/rtk-gnss': { post: { summary: 'Evaluate RTK-GNSS/SAPOS NTRIP precision, PDOP, and auto-steer lockout' } },
      '/api/security/dpop-verify': { post: { summary: 'Verify RFC 9449 Ed25519 DPoP proof-of-possession JWT with jti replay guard' } },
      '/api/security/bloom-revocation': { post: { summary: 'Build compact base64 Island-Mode Bloom revocation snapshot for edge docks' } },
      '/api/security/fim-status': { get: { summary: 'Inspect SHA-256 File-Integrity Monitor (FIM) digests over critical security files' } },
      '/api/agronomy/gypsum-lime': { post: { summary: 'Prescribe variable-rate gypsum (CaSO4), dolomite, or burnt lime for subsoil acidity/sodicity' } },
      '/api/agronomy/soft-fruit-tunnel': { post: { summary: 'Monitor polytunnel heat sterility, Botrytis humidity pressure, and picker-crew staffing' } },
      '/api/agronomy/manure-separator': { post: { summary: 'Partition raw slurry/digestate into exportable P-rich cake and N-rich liquid fraction' } },
      '/api/agronomy/biodiversity': { post: { summary: 'Enforce German BNatSchG §39 hedgerow pruning ban and pollinator corridor connectivity' } },
      '/api/agronomy/succession-dscr': { post: { summary: 'Run Hofübergabe generational handover DSCR stress test and Altenteil check' } },
      '/api/herding/calf-colostrum': { post: { summary: 'Evaluate calf colostrum Brix/IgG immunity, weaning readiness, and TierSchNutztV housing' } },
      '/api/fleet/battery-swap': { post: { summary: 'Size multi-drone LiPo battery packs, charger kW capacity, cool-down, and ha/h throughput' } },
      '/api/fleet/fgas-compliance': { post: { summary: 'Audit farm chillers and cold rooms under EU F-Gas Regulation (EU 2024/573)' } },
      '/api/security/sbom': { get: { summary: 'Export EU Cyber Resilience Act (CRA) CycloneDX v1.5 JSON Software Bill of Materials' } },
      '/api/security/slsa-attest': { post: { summary: 'Create or verify Ed25519 in-toto / SLSA v1.0 build provenance attestations' } },
      '/api/security/coop-benchmarks': { post: { summary: 'Publish k-anonymized (k >= 5) and differentially-private cooperative farm benchmarks' } },
      '/api/security/secret-leases': { post: { summary: 'Issue ephemeral holding secret leases or bulk-revoke active leases by prefix' } },
      '/api/agronomy/soil-sensor-cal': { post: { summary: 'Calibrate TDR/capacitance soil-moisture probes via Topp equation and compute PAW%' } },
      '/api/agronomy/pome-fruit': { post: { summary: 'Compute apple/pear Streif Ripeness Index, bitter-pit (Stippe) risk, and Mills scab warning' } },
      '/api/agronomy/seed-potato': { post: { summary: 'Evaluate Myzus persicae aphid pressure, PVY isolation, and SaatkartoffelV haulm-kill deadline' } },
      '/api/agronomy/grain-quality': { post: { summary: 'Classify German milling wheat grade (E/A/B/C/Feed), Hagberg Falling Number, and net EUR/t' } },
      '/api/fleet/nozzle-calibration': { post: { summary: 'Check boom sprayer nozzle flow against JKI +/-10% wear limit and swath CV% <= 10%' } },
      '/api/security/fence-energizer': { post: { summary: 'Audit electric fence loop voltage (>= 4000 V Wolfschutz), earthing loss, leakage, and Joules' } },
      '/api/security/barn-fire': { post: { summary: 'Monitor hay-barn spontaneous-combustion probe (>= 70 C) and DIN EN 62305 lightning/PV SPD' } },
      '/api/security/seasonal-crew': { post: { summary: 'Audit seasonal harvest crew MiLoG wage floor, SvEV housing cap, and ArbStV quarters' } },
      '/api/security/macaroon': { post: { summary: 'Mint, offline-attenuate, or verify HMAC-chained holding contractor capability macaroons' } },
      '/api/security/signed-tree-head': {
        get: { summary: 'Read the latest persisted Ed25519 Signed Tree Head checkpoint over the holding audit Merkle root' },
        post: { summary: 'Issue and persist a fresh Ed25519 Signed Tree Head checkpoint over the holding audit Merkle root' },
      },
      '/api/security/chaos-drill': { post: { summary: 'Execute an opt-in deterministic cyber-physical chaos readiness drill' } },
      '/api/agronomy/thermal-inversion': { post: { summary: 'Detect nocturnal/dawn radiation temperature inversions and Delta-T spray drift lockouts' } },
      '/api/agronomy/tile-drainage': { post: { summary: 'Audit subsurface tile-drainage iron-ochre clogging, flow loss, and controlled-drainage weir' } },
      '/api/agronomy/asparagus-ridge': { post: { summary: 'Manage asparagus ridge soil temp, foil flips, Stemphylium, and Johanni harvest cutoff' } },
      '/api/agronomy/oilseed-rape': { post: { summary: 'Audit winter oilseed rape rosette readiness, flea-beetle counts, and Phoma threshold' } },
      '/api/agronomy/bee-protection': { post: { summary: 'Enforce German Bienenschutzverordnung (B1-B4) pollinator rules and tank-mix B1 escalation' } },
      '/api/agronomy/slurry-storage': { post: { summary: 'Audit farm slurry and digestate capacity against German DueV §12 6-to-9-month reserve' } },
      '/api/herding/transition-cow': { post: { summary: 'Evaluate close-up dry-cow DCAD anion balance, milk-fever risk, and post-calving BHB ketosis' } },
      '/api/fleet/fuel-tank-awsv': { post: { summary: 'Audit farm diesel, heating oil, and AdBlue tanks under German AwSV (WGK 2)' } },
      '/api/security/detached-jws': { post: { summary: 'Sign or verify RFC 7797 detached JWS payloads and SHA-256 chunked survey manifests' } },
      '/api/security/fpe-attestation': { post: { summary: 'Pseudonymize farm/ear-tag identifiers (format-preserving) or evaluate edge attestation policies' } },
      '/api/security/policy-sunsets': { get: { summary: 'Inspect RFC 8594 API and EU regulatory policy sunset deadlines (CRA, AI Act, F-Gas)' } },
      '/api/agronomy/copper-cap': { post: { summary: 'Track metallic copper fungicide applications against EU Reg. 2018/1981 7-year and organic caps' } },
      '/api/agronomy/silo-co2': { post: { summary: 'Detect grain silo spoilage via headspace CO2 and gate cooling aeration by ambient dew point' } },
      '/api/agronomy/washpad': { post: { summary: 'Size Phytobac/biobed substrate and verify German WHG zero-discharge sprayer wash-pad compliance' } },
      '/api/herding/silage-fermentation': { post: { summary: 'Audit silage/haylage pH, butyric acid, NH3-N, Listeria risk, and aerobic clamp stability' } },
      '/api/herding/liver-fluke': { post: { summary: 'Compute Ollerenshaw monthly wetness index (Mt) for pasture liver-fluke grazing risk' } },
      '/api/fleet/road-transport': { post: { summary: 'Check tractor-trailer gross weight, axle loads, width/height, and §70 StVZO escort requirements' } },
      '/api/security/envelope-kms': { post: { summary: 'Seal or open AES-256-GCM holding evidence payloads with KEK/DEK envelope encryption' } },
      '/api/security/signed-receipt': { post: { summary: 'Issue or verify Ed25519 non-repudiation action receipts chained per holding' } },
      '/api/security/clock-cert-guard': { post: { summary: 'Validate edge device RTC clock skew or X.509 mTLS certificate chain and renewal headroom' } },
      '/api/operator/flights': { get: { summary: 'List a holding\'s open flights and their fields (flights:write API key)' } },
      '/api/operator/flights/{id}/results': { post: { summary: 'Close an open flight with its outcome, findings and treatment map (flights:write API key)' } },
      '/api/fleet/blackbox': { get: { summary: 'List EASA AMC1 UAS.SPEC.050 flight black-box records' }, post: { summary: 'Ingest post-flight black-box telemetry and detect hardware anomalies' } },
      '/api/security/regional-advisory': { get: { summary: 'Query anonymized 5 km geohashed regional predator, theft, and blight advisories' }, post: { summary: 'Publish an anonymized 5 km geohashed Rural Watch advisory (zero PII)' } },
      '/api/security/regional-advisory/{id}/action': { post: { summary: 'Report a regional advisory as wrong, or take back one of your own' } },
      '/api/portfolio/summary': { get: { summary: 'Cooperative multi-holding rollup across owned and delegated holdings' } },
      '/api/compliance/signed-bundle': { get: { summary: 'Export Ed25519-signed multi-artifact regulator & insurer audit bundle' } },
      '/api/security/uspace-check': { post: { summary: 'Check flight points against EUROCAE ED-269 European U-Space airspace zones' } },
      '/api/security/emergency-pass': { post: { summary: 'Issue a revocable first-responder pass with the gate and the site notes the farmer recorded' } },
      '/api/security/emergency-pass/{passId}/revoke': { post: { summary: 'End a first-responder pass before it expires' } },
      '/api/security/emergency-pass/{token}': { get: { summary: 'Read a first-responder pass' } },
      '/api/fleet/summary': { get: { summary: 'Airframe/battery/OFR-1 maintenance status and the contractor bill from completed work tickets' } },
      '/api/fleet/conflicts': { post: { summary: 'Detect equipment double-booking conflicts across holdings' } },
      '/api/fleet/dock-energy': { post: { summary: 'Forecast 48-hour off-grid solar and LiFePO4 dock autonomy' } },
      '/api/compliance/prescription-evidence': { post: { summary: 'Approve a surveyed map revision or confirm spray or nitrogen application evidence' } },
      '/api/compliance/spray-journal': { get: { summary: 'Export statutory 3-year PflSchG §11 Spray Application Journal (JSON or CSV), naming recorded sprays not in it yet' }, post: { summary: 'Put a recorded spray that has no drone map in the spray journal' } },
      '/api/compliance/export': { get: { summary: 'Annual Regulator & Insurer Compliance Archive with Risk Certificate' } },
      '/api/security': { get: { summary: 'Holding property security overview' } },
      '/api/security/triggers': { post: { summary: 'Ingest and fuse multi-sensor perimeter triggers (HMAC webhook or session); 200 when the trigger repeats an open incident' } },
      '/api/security/heartbeats': { post: { summary: 'Record perimeter sensor heartbeats from the holding\'s edge dock (HMAC webhook or edge:ingest API key)' } },
      '/api/security/mode': { post: { summary: 'Switch holding security operating mode' } },
      '/api/security-incidents': { get: { summary: 'List the security incidents of the signed-in farmer\'s holdings, newest first' } },
      '/api/security-incidents/{id}': { get: { summary: 'Read one security incident' } },
      '/api/security/incidents/{id}/respond': { post: { summary: 'Execute operator response on a security incident' } },
      '/api/security/incidents/{id}/legal-hold': { post: { summary: 'Freeze or release GDPR Legal Hold on an incident' } },
      '/api/security/incidents/{id}/evidence': { get: { summary: 'Export signed SHA-256 chain-of-custody evidence manifest' } },
      '/api/security/predator-dossier/{incidentId}': { get: { summary: 'Compile signed Wolfsriss predator-loss state compensation dossier from species, head_before and head_affected' } },
      '/api/security/passes': { post: { summary: 'Create an authorized staff, vehicle, guardian dog, or delivery pass' } },
      '/api/security/passes/{id}/revoke': { post: { summary: 'Revoke an authorized presence pass' } },
      '/api/security/permits': { post: { summary: 'Update SORA aviation, GDPR signage, and control-room permit settings' } },
      '/api/security/preflight': { post: { summary: 'Unified 7-gate cyber-physical launch pre-flight evaluation' } },
      '/api/security/prescriptions/verify': { post: { summary: 'Validate agronomic safety clamps and read-only CAN/ISOBUS diode' } },
      '/api/security/readiness-drill': { post: { summary: 'Run silent cyber-physical readiness and failover drill' } },
      '/api/security/pins': { post: { summary: 'Set the disarm PIN and the optional duress PIN' } },
      '/api/security/duress-check': { post: { summary: 'Verify primary vs. silent duress disarm code' } },
      '/api/security/island-snapshot': { get: { summary: 'Export signed offline Island Mode edge snapshot' } },
      '/api/emergency/halt': { post: { summary: 'Fleet-wide zero-friction Emergency Halt' } },
      '/api/wildlife/rescue-links': { post: { summary: 'Share a field\'s recent wildlife finds as an expiring, revocable rescue link' } },
      '/api/wildlife/rescue-links/{sessionId}/revoke': { post: { summary: 'End a rescue link before it expires' } },
      '/api/wildlife/rescue/{token}': { get: { summary: 'Read Kitzrettung fawn pins (JSON, GPX, or KML)' } },
      '/api/wildlife/rescue/{token}/confirm': { post: { summary: 'Confirm a fawn pin has been safely rescued' } },
      '/api/health/live': { get: { summary: 'Fast process liveness probe' } },
      '/api/health/ready': { get: { summary: 'Dependency readiness probe checking SQLite store and WAL headroom' } },
      '/api/health/jobs': { get: { summary: 'Background work probe: 503 when the scheduler, a scheduled job or the queue worker has stopped' } },
      '/api/health/metrics': { get: { summary: 'Sanitized OpenMetrics / Prometheus process, SSE, WAL & job-heartbeat telemetry' } },
      '/api/auth/sign-in': { post: { summary: 'Sign in with farmer credentials' } },
      '/api/auth/two-factor': { post: { summary: 'Complete TOTP 2FA verification challenge' } },
      '/api/auth/refresh': { post: { summary: 'Exchange a refresh token from sign-in for a new access token and refresh token' } },
      '/api/auth/confirm': { post: { summary: 'Confirm the password or second factor again, for the actions that ask for it' } },
      '/api/auth/two-factor/enable': { post: { summary: 'Verify 6-digit TOTP setup code and enable native 2FA for the signed-in farmer' } },
      '/api/auth/two-factor/disable': { post: { summary: 'Disable native 2FA for the signed-in farmer, with the password and an authenticator or recovery code' } },
      '/api/auth/two-factor/recovery-codes': { post: { summary: 'Replace the recovery codes, with an authenticator or recovery code' } },
      '/api/auth/sign-up': { post: { summary: 'Register a farmer account' } },
      '/api/auth/sign-out': { post: { summary: 'Sign out and revoke session cookies/tokens' } },
      '/api/auth/password/forgot': { post: { summary: 'Email a single-use password reset link; answers the same whether or not the account exists' } },
      '/api/auth/password/reset': { post: { summary: 'Set a new password with the token from the reset link, signing out every session' } },
      '/api/auth/verify-email/{id}/{token}': { get: { summary: 'Confirm a farmer email address from the single-use link in the sign-up mail' } },
      '/api/auth/verification-notification': { post: { summary: 'Mail the signed-in farmer a new email confirmation link' } },
      '/api/auth/{provider}/redirect': { get: { summary: 'Start Google or Apple OAuth sign-in' } },
      '/api/auth/{provider}/callback': { get: { summary: 'Complete OAuth callback' }, post: { summary: 'Complete Apple form_post callback' } },
      '/api/fleet/easa-operation-check': { post: { summary: 'Evaluate EASA (EU) 2019/947 & 2019/945 operation category, remote pilot competency, SORA SAIL, Remote ID, LuftVO §21h zones, and aviation insurance' } },
      '/api/fleet/occurrences': {
        get: { summary: 'List Reg. (EU) 376/2014 & 2019/947 Art. 19(2) aviation occurrences and 72-hour ECCAIRS deadlines' },
        post: { summary: 'Record a Reg. (EU) 376/2014 aviation occurrence or log ECCAIRS authority filing reference' },
      },
      '/api/agronomy/pflschg-gate': { post: { summary: 'Evaluate PflSchG (§3/§9/§11/§12/§16/§18), PflSchAnwV, PflSchGerätV, Reg. (EC) 1107/2009, Dir. 2009/128/EC IPM, and Reg. (EU) 2023/564 pre-spray gate' } },
      '/api/herding/tierschg-audit': { post: { summary: 'Audit holding and livestock operation against German TierSchG (§§ 1, 2, 3, 5, 11, 17) and TierSchNutztV duties' } },
      '/api/wildlife/kitzrettung-audit': { post: { summary: 'Evaluate TierSchG §1/§17 & BJagdG pre-mowing fawn rescue due diligence, 4-hour staleness limit, and post-mowing release proof' } },
      '/api/security/gdpr/breaches': {
        get: { summary: 'List GDPR Art. 33/34 personal data breaches and 72-hour supervisory notification status' },
        post: { summary: 'Record a GDPR Art. 33/34 personal data breach (72h triage) or log supervisory/subject notification' },
      },
      '/api/security/gdpr/dpia': { post: { summary: 'Evaluate GDPR Art. 35/36 Data Protection Impact Assessment (DPIA) and BDSG §4 TOMs' } },
      '/api/security/gdpr/ropa': { get: { summary: 'Export SHA-256 sealed GDPR Art. 30 Record of Processing Activities (RoPA) for the holding' } },
      '/api/security/gdpr/transfer-audit': { post: { summary: 'Audit GDPR Art. 28 Data Processing Agreement (AVV), Art. 32 TOMs, and Chapter V international transfer safeguards' } },
      '/api/security/gdpr/dsar': {
        get: { summary: 'List GDPR Art. 12(3) / Art. 15-22 data subject rights requests, 1-month SLAs, and Art. 18 processing restrictions' },
        post: { summary: 'Record or update a GDPR Art. 15-22 data subject rights request (DSAR) and Art. 18 processing restriction state' },
      },
      '/api/fleet/sora-oso-check': { post: { summary: 'Verify EASA SORA 2.5 Operational Safety Objectives (OSO #01-#24), ERP, and Step #9 enhanced containment against SAIL I-VI' } },
      '/api/fleet/pilot-currency': { post: { summary: 'Verify EASA remote pilot 90-day currency, annual emergency drill, zero-tolerance alcohol (LuftVO §4a), and ArbZG duty/rest limits' } },
      '/api/fleet/red-battery-check': { post: { summary: 'Verify EU RED 2014/53/EU radio bands & EIRP caps plus ADR UN 3480/3481, UN 38.3, and EU 2023/1542 Digital Battery Passport compliance' } },
      '/api/agronomy/ppp-storage-check': { post: { summary: 'Audit plant-protection chemical store against TRGS 510, GefStoffV §8, WHG bunding, PflSchG §12(5) disposal, EN 1717 air gap, and PAMIRA' } },
      '/api/agronomy/substance-ban-check': { post: { summary: 'Check EU/German PflSchAnwV active-substance bans, glyphosate §3b restrictions, and BVL NT101-NT109 terrestrial drift buffer matrix' } },
      '/api/herding/cattle-welfare': { post: { summary: 'Audit dairy and beef cattle housing and pasture against TierSchG §§ 2-3 and BMEL Leitlinien Rinderhaltung' } },
      '/api/herding/emergency-slaughter-check': { post: { summary: 'Evaluate Reg. (EC) 1099/2009, Reg. 1/2005 non-ambulatory ban, Reg. 853/2004 emergency slaughter, and TierSchG §4a stunning compliance' } },
      '/api/wildlife/bird-deterrence-check': { post: { summary: 'Evaluate BNatSchG §§ 39/44/45(7), EU Birds Directive 2009/147/EC, and Nachtruhe compliance for non-lethal bird deterrence' } },
      '/api/security/gdpr/lia': { post: { summary: 'Evaluate GDPR Art. 6(1)(f) 3-step Legitimate Interest Assessment (purpose, necessity, balancing) for farm monitoring' } },
      '/api/security/gdpr/dpo-check': { post: { summary: 'Evaluate GDPR Art. 37-38 & German BDSG §38 mandatory Data Protection Officer (DPO) designation and conflict-of-interest rules' } },
      '/api/security/gdpr/employee-privacy': { post: { summary: 'Audit GDPR Art. 88, German BDSG §26, and BetrVG §87(1) Nr. 6 employee & seasonal-worker privacy and anti-surveillance safeguards' } },
      '/api/security/gdpr/signage': { get: { summary: 'Generate ready-to-post multi-lingual (de/en/nl) BDSG §4(2) / GDPR Art. 13 layered entrance signage from live holding security posture' } },
      '/api/compliance/scorecard': { get: { summary: 'Evaluate live four-pillar EU aviation, plant-protection, TierSchG, and GDPR/BDSG compliance scorecard for the holding' } },
      '/api/fleet/uspace-conformance': { post: { summary: 'Evaluate EU U-Space Reg. (EU) 2021/664 Art. 4 DAR evacuation, Art. 8 NetRID heartbeat, Art. 10 4D conformance, and Art. 11 traffic link' } },
      '/api/fleet/luc-om-audit': { post: { summary: 'Audit EASA Reg. (EU) 2019/947 Part C LUC SMS, Operations Manual currency, annual ERP drill, site survey, EU DoC, and 3-year logbook retention' } },
      '/api/fleet/crossborder-check': { post: { summary: 'Verify EU cross-border Specific-category Art. 13/12(4) host NAA confirmations, Art. 41 third-country registration, and Reg. (EC) 785/2004 liability insurance' } },
      '/api/fleet/pdra-sts-check': { post: { summary: 'Verify EASA Reg. (EU) 2019/947 Appendix 1 STS-01/STS-02 & PDRA-S01/S02/G01/G02/G03 Specific-category scenario eligibility and mitigations' } },
      '/api/fleet/airspace-permit-check': { post: { summary: 'Evaluate German LuftVO §§ 21/21h(3), LuftVG §25 & BGB §905 CTR clearances, landowner takeoff/overflight consent, emergency-scene lockouts, and corridor setbacks' } },
      '/api/fleet/camp-maintenance-check': { post: { summary: 'Audit EASA AMC1 UAS.SPEC.050(1)(f) Life-Limited Parts (LLP), overdue AD/SB directives, dual-inspection sign-off, FCF, and corrosion intervals' } },
      '/api/fleet/weather-icing-check': { post: { summary: 'Evaluate EASA SORA OSO #23/#24 rotor-icing lockout, AFM wind limits, density-altitude thrust margin, geomagnetic Kp GNSS storm risk, and twilight transition' } },
      '/api/fleet/battery-charging-safety': { post: { summary: 'Audit VdS 3103 & DGUV 205-041 lithium drone battery storage/charging fire safety, F90/Type 90 cabinets, sub-zero charge locks, and quarantine drums' } },
      '/api/fleet/geo-caging-grb-check': { post: { summary: 'Compute and validate EASA SORA 2.5 Contingency Volume, Ground Risk Buffer (1:1 / ballistic / parachute drift), and programmable geo-caging containment' } },
      '/api/agronomy/drift-water-matrix': { post: { summary: 'Evaluate BVL NW605-642 surface-water buffer & JKI nozzle matrix, NW701/NW706 slope runoff, and NH677-NH681 treated-seed Heubach dust limits' } },
      '/api/agronomy/ipm-check': { post: { summary: 'Audit Integrated Pest Management (PflSchG §3 / Dir. 2009/128/EC Annex III 8 principles), FRAC/IRAC/HRAC MoA rotation, PPE, EN 15695 Cat. 4 cab, and worker re-entry notice' } },
      '/api/agronomy/ppp-authorisation-check': { post: { summary: 'Verify PflSchG §12 Indikationszulassung, Reg. (EC) 1107/2009 Art. 46 Aufbrauchfrist & Art. 53 emergency derogation, PflSchG §46 GP-number, and EU 2018/848 organic compatibility' } },
      '/api/agronomy/mrl-residue-check': { post: { summary: 'Evaluate EU Reg. (EC) 396/2005 Maximum Residue Levels, baby-food 0.01 mg/kg cap, ARfD/RASFF Art. 19 withdrawal triggers, and Art. 18 lot traceability' } },
      '/api/agronomy/duev-red-zone-check': { post: { summary: 'Audit German DüV §§ 4, 5, 6, 13a Nitrate Red-Zone -20% N reduction, parcel 170 kg organic N cap, winter Sperrfristen, soil state, and waterway slope buffers' } },
      '/api/agronomy/ppp-disposal-check': { post: { summary: 'Audit PflSchG §12(5) / KrWG AVV 02 01 08* hazardous PPP disposal, PAMIRA triple-rinse empties, and WHG §§ 32/48 rinsate dilution rules' } },
      '/api/agronomy/gaec-cap-check': { post: { summary: 'Audit EU CAP 2023-2027 Conditionality (Reg. (EU) 2021/2115 & German GAPKondV GLÖZ 1, 2, 4, 5, 6, 7, 8) cross-compliance duties' } },
      '/api/agronomy/seed-biocontrol-check': { post: { summary: 'Verify EU Reg. (EU) 2016/2031 Plant Passports & quarantine-pest duties, German SaatG/SortG §10a Nachbau, and BNatSchG §40 biological control release rules' } },
      '/api/agronomy/wsg-protection-check': { post: { summary: 'Audit German WHG §§ 51/52 & SchALVO Drinking-Water Protection Zones (WSG I, II, III) bans on slurry, W-Auflagen PPP, clamps, and autumn nitrate' } },
      '/api/herding/sow-welfare': { post: { summary: 'Audit sow farrowing pens, 5-day crate limit, 5.0 m^2 mating groups, weaning age, and non-routine tail-docking under TierSchNutztV §30 & Dir. 2008/120/EC' } },
      '/api/herding/mutilation-traceability-check': { post: { summary: 'Audit TierSchG §§ 4c/5/6 anaesthesia & non-therapeutic mutilation bans, TierSchNutztV §11 calf water/roughage/iron, and ViehVerkV / EU 2016/429 7-day HIT-Datenbank traceability' } },
      '/api/herding/transport-fitness-check': { post: { summary: 'Evaluate Reg. (EC) 1/2005 fitness to travel, German TierSchTrV §10 28-day calf age & 8-hour slaughter cap, thermal limits, and driver competency' } },
      '/api/herding/tierhaltkennzg-check': { post: { summary: 'Audit German TierHaltKennzG Levels 1-5 animal husbandry labelling, authority Kennnummer, and TierSchNutztV barn NH3/CO2/H2S/daylight/noise limits' } },
      '/api/herding/biosecurity-antimicrobial-check': { post: { summary: 'Audit German TAMG §58 antimicrobial therapy frequency Kennzahl 1/2, Reg. (EU) 2022/1255 reserve-antibiotic & prophylaxis bans, TÄHAV §12c antibiogram, and SchwHaltHygV biosecurity' } },
      '/api/herding/pasture-welfare-check': { post: { summary: 'Audit TierSchG §2 & BMEL year-round outdoor pasture keeping (Witterungsschutz, dry lying area, frost-free water, toxic plants, equine fencing, mud depth)' } },
      '/api/herding/beekeeping-compliance-check': { post: { summary: 'Audit German BienSeuchV §§ 1a/5/11/15, TierGesG §4 & TAMG apiary registration, AFB Gesundheitszeugnis, Sperrbezirk bans, and Varroa treatment' } },
      '/api/herding/small-ruminant-welfare-audit': { post: { summary: 'Audit TierSchG §2 sheep shearing & footrot duties, TierSchHuV guardian dogs, Wolfsabweisender Grundschutz fences, and ViehVerkV §34 double ID' } },
      '/api/wildlife/mowing-corridor-check': { post: { summary: 'Evaluate BNatSchG §§ 39/44, BJagdG & TierSchG §§ 1/17 wildlife-safe mowing pattern, cutting height, night-mowing ban, refuge strips, and ASF/boar harvest notice' } },
      '/api/security/gdpr/minimization-audit': { post: { summary: 'Audit dataset fields, optical imagery redaction, Art. 9 exclusion, WP216 k-anonymity/pseudonymization, and Art. 5(1)(e) retention limits' } },
      '/api/security/gdpr/consent-art22-audit': { post: { summary: 'Audit GDPR Art. 7/8 consent validity (granular, unbundled, withdrawal parity, age >= 16) and Art. 22 automated decision-making human-in-the-loop safeguards' } },
      '/api/security/gdpr/toms-art26-audit': { post: { summary: 'Audit GDPR Art. 32 Technical & Organisational Measures (encryption, MFA, RBAC, 90-day restore drill, patch SLA) and Art. 26 joint-controllership arrangements' } },
      '/api/security/gdpr/tdddg-cookie-audit': { post: { summary: 'Audit German TDDDG §25 / ePrivacy cookie & terminal-storage consent plus GDPR Art. 13/14 privacy notice completeness' } },
      '/api/security/gdpr/ai-act-interface-audit': { post: { summary: 'Audit EU AI Act (Reg. (EU) 2024/1689) Art. 5 prohibited practices, Annex I safety-component high-risk duties, Art. 12/14/26(7) safeguards, and Art. 50 transparency' } },
      '/api/security/gdpr/eu-data-act-audit': { post: { summary: 'Audit EU Data Act (Reg. (EU) 2023/2854) connected farm machinery telemetry access by design, third-party portability, GDPR Art. 4(12) primacy, and cloud switching' } },
      '/api/security/gdpr/nis2-incident-audit': { post: { summary: 'Audit EU NIS2 (Dir. (EU) 2022/2555) & German BSIG 24 h / 72 h / 30 d food-supply cyber incident reporting and parallel GDPR Art. 33 personal-data breach duties' } },
      '/api/security/gdpr/subprocessor-chain-audit': { post: { summary: 'Audit GDPR Art. 28(2)/(3)(g)/(4) multi-tier subprocessor authorisation, change-notice right to object, flow-down AVVs, and Chapter V residency' } },
      '/api/security/gdpr/retention-legal-hold-audit': { post: { summary: 'Resolve GDPR Art. 5(1)(e) / Art. 17(3)(b)/(e) retention & Legal-Hold proportionality conflicts across BDSG §4, PflSchG, DüV, TAMG, and AO §147/GoBD' } },
      '/api/notifications': { get: { summary: 'List inbox notifications, live holding attention counts, preferences, snooze status, Live Activities, push devices, delivery receipts, and pending outbox count' } },
      '/api/notifications/export': { get: { summary: 'Export the signed-in user notification inbox, channel preferences, push devices, and delivery receipts as JSON' } },
      '/api/notifications/read': { post: { summary: 'Mark one notification, a whole category, or all unread notifications as read' } },
      '/api/notifications/delete': { post: { summary: 'Delete one inbox notification or clear all read notifications for the signed-in user' } },
      '/api/notifications/preferences': { post: { summary: 'Save per-category in-app, email, and push notification channel preferences' } },
      '/api/notifications/snooze': { post: { summary: 'Temporarily pause non-life-safety email and push notifications (0 clears snooze)' } },
      '/api/notifications/push/vapid-key': { get: { summary: 'Return the installation RFC 8292 VAPID public key for browser Web Push subscription' } },
      '/api/notifications/push/subscribe': { post: { summary: 'Register a browser Web Push subscription or native Expo/FCM/APNs push device token' } },
      '/api/notifications/push/unsubscribe': { post: { summary: 'Remove a registered browser or mobile push device' } },
      '/api/notifications/test': { post: { summary: 'Send an end-to-end test notification across inbox, verified email, and registered push devices' } },
      '/api/notifications/flush': { post: { summary: 'Platform super-admin trigger to flush due email, push, and webhook deliveries from the alert outbox immediately' } },
      '/api/live-activities': { get: { summary: 'List active lone-worker, herd-move, and drone-flight Live Activities and registered Craft ActivityKit push tokens' } },
      '/api/live-activities/register': { post: { summary: 'Register a Craft iOS rotating ActivityKit push token for a lone-worker shift, herd drive, or flight' } },
      '/api/live-activities/unregister': { post: { summary: 'Remove a registered Craft iOS ActivityKit push token' } },
      '/api/live-activities/demo': { post: { summary: 'Start or end a 15-minute demonstration Live Activity preview in the Web Live Activity Dock' } },
      '/api/workspace/search': { get: { summary: 'Tenant-scoped Cmd+K workspace search across accessible holdings, open findings, fields, and permitted console destinations' } },
      '/api/admin/impersonation/users': { get: { summary: 'Platform super-admin list of eligible non-admin accounts available for audited read-only support viewing' } },
      '/api/admin/impersonation/start': { post: { summary: 'Start a 15-minute read-only, step-up confirmed, hash-chained audited support-view session as a user' } },
      '/api/admin/impersonation/stop': { post: { summary: 'End the active audited support-view session and clear the impersonation cookie' } },
    }

  const scopedApiKeyOps = new Set<string>([
    'POST /api/security/preflight',
    'POST /api/agronomy/briefing',
    'GET /api/agronomy/phi-rei',
    'POST /api/agronomy/phi-rei',
    'POST /api/agronomy/phi-rei/{id}/void',
    'GET /api/agronomy/lots',
    'POST /api/agronomy/lots',
    'GET /api/fleet/contractor-tickets',
    'POST /api/fleet/contractor-tickets',
    'POST /api/fleet/contractor-tickets/complete',
    'POST /api/fleet/contractor-tickets/review',
    'GET /api/security/devices',
    'POST /api/security/devices/bootstrap',
    'POST /api/security/devices/rotate',
    'GET /api/security/csp-report',
    'GET /api/agronomy/water-permits',
    'POST /api/agronomy/water-permits',
    'GET /api/herding/veterinary',
    'POST /api/herding/veterinary',
    'POST /api/herding/veterinary/{id}/void',
    'POST /api/security/evidence/sanitize',
    'POST /api/herding/dairy-tank',
    'GET /api/security/kill-switches',
    'POST /api/security/kill-switches',
    'GET /api/security/canaries',
    'POST /api/security/canaries',
    'POST /api/security/lone-worker',
    'GET /api/security/break-glass',
    'POST /api/security/break-glass',
    'GET /api/security/ai-act',
    'POST /api/security/ai-act',
    'POST /api/security/consents',
    'GET /api/security/siem/export',
    'GET /api/security/slo-quota',
    'GET /api/security/merkle-anchor',
    'POST /api/security/edge-entitlements',
    'POST /api/security/commit-reveal',
    'POST /api/security/insurance-actuarial',
    'POST /api/security/shamir-escrow',
    'GET /api/security/key-transparency',
    'POST /api/security/key-transparency',
    'POST /api/security/dpop-verify',
    'POST /api/security/bloom-revocation',
    'GET /api/security/fim-status',
    'GET /api/security/sbom',
    'POST /api/security/slsa-attest',
    'POST /api/security/coop-benchmarks',
    'POST /api/security/secret-leases',
    'POST /api/security/macaroon',
    'GET /api/security/signed-tree-head',
    'POST /api/security/signed-tree-head',
    'POST /api/security/chaos-drill',
    'POST /api/security/detached-jws',
    'POST /api/security/fpe-attestation',
    'POST /api/security/envelope-kms',
    'POST /api/security/signed-receipt',
    'POST /api/security/clock-cert-guard',
    'GET /api/calendar/holding.ics',
    'GET /api/fleet/occurrences',
    'POST /api/fleet/occurrences',
    'GET /api/security/gdpr/breaches',
    'POST /api/security/gdpr/breaches',
    'GET /api/security/gdpr/ropa',
    'GET /api/security/gdpr/dsar',
    'POST /api/security/gdpr/dsar',
    'GET /api/security/gdpr/signage',
    'GET /api/compliance/scorecard',
  ])

  const cookieOnlyOps = new Set<string>([
    'GET /api/agriculture/planning-fields',
    'POST /api/agriculture/planning-preview',
    'GET /api/agriculture/survey-evidence/fields/{farmId}/{fieldId}',
    'GET /api/agriculture/survey-evidence/{evidenceId}',
    'GET /api/agriculture/survey-evidence/{evidenceId}/files/{fileId}',
  ])

  const sessionOnlyOps = new Set<string>([
    'POST /api/farm-profiles/suggest',
    'POST /api/farm-profiles/claims/{id}/verify',
    'POST /api/farm-profiles/claims/{id}/withdraw',
    'POST /api/farm-profiles/{slug}/claim',
    'POST /api/farm-profiles/{slug}/follow',
    'POST /api/farm-profiles/{slug}/reviews',
    'POST /api/farm-profiles/{slug}/reviews/remove',
    'POST /api/farm-profiles/{slug}/questions',
    'POST /api/farm-profiles/{slug}/questions/{id}/remove',
    'POST /api/dashboard/profile',
    'POST /api/dashboard/profile/start',
    'POST /api/dashboard/profile/publish',
    'POST /api/dashboard/profile/photos',
    'POST /api/dashboard/profile/photos/{id}',
    'POST /api/dashboard/profile/posts',
    'POST /api/dashboard/profile/posts/{id}/remove',
    'POST /api/dashboard/profile/reviews/{id}/reply',
    'POST /api/dashboard/profile/questions/{id}/answer',
    'POST /api/dashboard/community/claims/{id}',
    'POST /api/dashboard/community/listings/{id}',
    'POST /api/dashboard/community/reports/{id}',
    'POST /api/dashboard/requests/{id}',
    'POST /api/dashboard/people/{id}/password-link',
    'POST /api/dashboard/staff/invitations',
    'POST /api/dashboard/staff/invitations/{id}/withdraw',
    'POST /api/dashboard/staff/{id}/remove',
    'POST /api/account/admin-invitation/accept',
    'POST /api/auth/verification-notification',
    'GET /api/herding',
    'POST /api/herding/preflight',
    'POST /api/herding/plan',
    'POST /api/herding/{id}/authorise',
    'POST /api/herding/{id}/start',
    'POST /api/herding/{id}/complete',
    'POST /api/herding/{id}/reject',
    'POST /api/herding/{id}/abort',
    'GET /api/herding/export',
    'GET /api/herding/{id}/audit',
    'POST /api/dashboard/capability',
    'POST /api/dashboard/drone/connect',
    'GET /api/dashboard/drone/status',
    'POST /api/dashboard/drone/{id}/papers',
    'POST /api/dashboard/drone/{id}/disconnect',
    'POST /api/dashboard/flight',
    'POST /api/dashboard/flight-cancel',
    'POST /api/dashboard/detection',
    'POST /api/dashboard/detections',
    'GET /api/dashboard/detections/{id}/photo',
    'POST /api/dashboard/detections/{id}/photo/remove',
    'POST /api/dashboard/detections/bulk',
    'GET /api/dashboard/detections/export',
    'POST /api/dashboard/fields',
    'POST /api/dashboard/fields/import-geo',
    'POST /api/dashboard/fields/{id}',
    'POST /api/dashboard/fields/{id}/gates',
    'POST /api/dashboard/seasons',
    'POST /api/dashboard/seasons/{id}',
    'POST /api/dashboard/seasons/{id}/delete',
    'POST /api/dashboard/herds',
    'POST /api/dashboard/herds/{id}',
    'POST /api/dashboard/herds/{id}/count',
    'GET /api/herding/register-export',
    'GET /api/herding/{id}/welfare-report',
    'POST /api/account/onboarding',
    'POST /api/account/farm',
    'POST /api/account/name',
    'POST /api/account/email',
    'POST /api/account/password',
    'POST /api/account/preferences',
    'POST /api/account/api-keys',
    'GET /api/account/gdpr-export',
    'POST /api/account/gdpr-erasure',
    'POST /api/account/delete',
    'GET /api/team',
    'POST /api/team/grants',
    'POST /api/team/grants/{id}/revoke',
    'GET /api/stream/holding',
    'GET /api/integrations/webhooks',
    'POST /api/integrations/webhooks',
    'POST /api/integrations/webhooks/{id}/action',
    'POST /api/integrations/alert-routing',
    'GET /api/fleet/summary',
    'POST /api/fleet/conflicts',
    'GET /api/fleet/blackbox',
    'POST /api/fleet/blackbox',
    'POST /api/compliance/prescription-evidence',
    'GET /api/compliance/spray-journal',
    'GET /api/compliance/signed-bundle',
    'GET /api/portfolio/summary',
    'POST /api/security/emergency-pass',
    'POST /api/security/emergency-pass/{passId}/revoke',
    'POST /api/security/regional-advisory',
    'POST /api/security/regional-advisory/{id}/action',
    'GET /api/security/predator-dossier/{incidentId}',
    'GET /api/native/dashboard',
    'POST /api/native/detections/{id}',
    'POST /api/native/flights',
    'POST /api/native/flights/{id}/cancel',
    'POST /api/native/capabilities',
    'GET /api/security',
    'POST /api/security/mode',
    'POST /api/security/incidents/{id}/respond',
    'POST /api/security/incidents/{id}/legal-hold',
    'GET /api/security/incidents/{id}/evidence',
    'POST /api/security/passes',
    'POST /api/security/passes/{id}/revoke',
    'POST /api/security/permits',
    'POST /api/security/readiness-drill',
    'POST /api/security/duress-check',
    'POST /api/security/pins',
    'POST /api/security/prescriptions/verify',
    'GET /api/security/island-snapshot',
    'GET /api/prescriptions/{fieldId}/isoxml',
    'GET /api/sustainability',
    'POST /api/wildlife/rescue-links',
    'POST /api/wildlife/rescue-links/{sessionId}/revoke',
    'GET /api/compliance/export',
    'GET /api/health/metrics',
    'POST /api/emergency/halt',
    'GET /api/account/security-audit',
    'POST /api/account/sessions/revoke-others',
    'POST /api/auth/confirm',
    'POST /api/auth/two-factor/enable',
    'POST /api/auth/two-factor/disable',
    'POST /api/auth/two-factor/recovery-codes',
  ])

  const hmacOrSessionOps = new Set<string>([
    'POST /api/security/triggers',
  ])
  // Only an edge dock posts these: a signed body or an edge:ingest API key, never a browser session.
  const edgeOnlyOps = new Set<string>([
    'POST /api/security/heartbeats',
  ])

  // The operator's own system, with a key the holding issued: never a session.
  const apiKeyOnlyOps = new Set<string>([
    'GET /api/operator/flights',
    'POST /api/operator/flights/{id}/results',
  ])

  // A drone, with the key it made itself: never a session or a holding's API key.
  const droneOnlyOps = new Set<string>([
    'POST /api/drones/check-in',
    'POST /api/drones/flights/{id}/results',
    'POST /api/drones/flights/{id}/track',
    'POST /api/drones/flights/{id}/frames',
  ])

  const integerPathParams = new Set(['id', 'farmId', 'fieldId', 'incidentId', 'evidenceId', 'fileId', 'sequence'])
  const stringIdPaths = new Set([
    '/api/team/grants/{id}/revoke',
    '/api/integrations/webhooks/{id}/action',
    '/api/security/regional-advisory/{id}/action',
    '/api/agronomy/phi-rei/{id}/void',
    '/api/herding/veterinary/{id}/void',
  ])
  const createdPostPaths = new Set([
    '/api/farm-profiles/suggest',
    '/api/farm-profiles/{slug}/claim',
    '/api/farm-profiles/{slug}/reviews',
    '/api/farm-profiles/{slug}/questions',
    '/api/farm-profiles/{slug}/report',
    '/api/dashboard/profile/start',
    '/api/dashboard/profile/photos',
    '/api/dashboard/profile/posts',
    '/api/demo-requests',
    '/api/dashboard/fields',
    '/api/dashboard/fields/import-geo',
    '/api/dashboard/herds',
    '/api/account/onboarding',
    '/api/account/api-keys',
    '/api/team/grants',
    '/api/integrations/webhooks',
    '/api/herding/plan',
    '/api/agronomy/phi-rei',
    '/api/agronomy/lots',
    '/api/agronomy/water-permits',
    '/api/herding/veterinary',
    '/api/fleet/contractor-tickets',
    '/api/security/passes',
    '/api/security/emergency-pass',
    '/api/security/signed-tree-head',
    '/api/wildlife/rescue-links',
    '/api/calendar/links',
    '/api/dashboard/detections',
    '/api/fleet/occurrences',
    '/api/security/gdpr/breaches',
    '/api/security/gdpr/dsar',
  ])
  const exportFormatPaths = new Set([
    '/api/herding/export',
    '/api/herding/register-export',
    '/api/dashboard/detections/export',
    '/api/compliance/spray-journal',
    '/api/sustainability',
    '/api/security/siem/export',
    '/api/wildlife/rescue/{token}',
  ])

  const problemJsonContent = {
    'application/problem+json': {
      schema: {
        type: 'object',
        properties: {
          type: { type: 'string' },
          title: { type: 'string' },
          status: { type: 'integer' },
          detail: { type: 'string' },
          code: { type: 'string' },
        },
      },
    },
  }

  const paths: Record<string, Record<string, unknown>> = {}
  for (const [pathKey, methods] of Object.entries(rawPaths)) {
    const paramNames = [...pathKey.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map(m => m[1]!)
    const pathParameters = paramNames.map(name => ({
      name,
      in: 'path',
      required: true,
      schema: integerPathParams.has(name) && !(name === 'id' && stringIdPaths.has(pathKey))
        ? { type: 'integer', minimum: 1 }
        : { type: 'string' },
    }))
    const enrichedMethods: Record<string, unknown> = {}

    for (const [method, meta] of Object.entries(methods)) {
      const m = method.toLowerCase()
      const opKey = `${m.toUpperCase()} ${pathKey}`
      const isScopedApiKey = scopedApiKeyOps.has(opKey)
      const isCookieOnly = cookieOnlyOps.has(opKey)
      const isSessionOnly = sessionOnlyOps.has(opKey)
      const isHmacOrSession = hmacOrSessionOps.has(opKey)
      const isEdgeOnly = edgeOnlyOps.has(opKey)
      const isApiKeyOnly = apiKeyOnlyOps.has(opKey)
      const isDroneOnly = droneOnlyOps.has(opKey)
      const isAuthenticated = isDroneOnly || isScopedApiKey || isCookieOnly || isSessionOnly || isHmacOrSession || isEdgeOnly || isApiKeyOnly

      const security = isDroneOnly
        ? [{ droneKeyAuth: [] }]
        : isHmacOrSession
        ? [{ hmacEdgeAuth: [] }, { bearerAuth: [] }, { cookieAuth: [] }]
        : isEdgeOnly
          ? [{ hmacEdgeAuth: [] }, { bearerAuth: [] }]
          : isApiKeyOnly
          ? [{ bearerAuth: [] }, { apiKeyAuth: [] }]
          : isScopedApiKey
          ? [{ bearerAuth: [] }, { apiKeyAuth: [] }, { cookieAuth: [] }]
          : isCookieOnly
            ? [{ cookieAuth: [] }]
            : isSessionOnly
              ? [{ bearerAuth: [] }, { cookieAuth: [] }]
              : []

      const successMediaType = pathKey.endsWith('.ics') || pathKey === '/api/calendar/feed/{token}'
        ? 'text/calendar'
        : pathKey === '/api/sdk/typescript'
          ? 'text/typescript'
          : pathKey === '/api/stream/holding'
            ? 'text/event-stream'
            : pathKey === '/api/health/metrics'
              ? 'text/plain'
              : pathKey === '/api/prescriptions/{fieldId}/isoxml'
                ? 'application/xml'
                : pathKey === '/api/agriculture/survey-evidence/{evidenceId}/files/{fileId}'
                  ? 'application/octet-stream'
                  : pathKey === '/api/dashboard/detections/{id}/photo' || pathKey === '/api/farm-profiles/{slug}/photos/{id}' || pathKey === '/api/farm-profiles/{slug}/share.jpg'
                    ? 'image/jpeg'
                    : pathKey === '/api/farm-profiles/{slug}/qr.svg'
                      ? 'image/svg+xml'
                  : (pathKey === '/api/herding/export' || pathKey === '/api/dashboard/detections/export' || pathKey === '/api/herding/register-export')
                      ? 'text/csv'
                      : 'application/json'

      const successSchema = successMediaType === 'application/json'
        ? { type: 'object', additionalProperties: true }
        : successMediaType === 'application/octet-stream' || successMediaType === 'image/jpeg'
          ? { type: 'string', format: 'binary' }
          : { type: 'string' }

      const responses: Record<string, Record<string, unknown>> = {
        200: {
          description: 'Successful response',
          content: { [successMediaType]: { schema: successSchema } },
        },
        429: {
          description: 'Rate limit exceeded',
          content: problemJsonContent,
        },
      }
      if (m === 'post' && createdPostPaths.has(pathKey)) {
        responses[201] = {
          description: 'Resource created',
          content: { 'application/json': { schema: { type: 'object', additionalProperties: true } } },
        }
      }
      if (isAuthenticated) {
        responses[401] = { description: 'Authentication required', content: problemJsonContent }
        responses[403] = { description: 'Insufficient holding or scope permissions', content: problemJsonContent }
      }
      if (m === 'post' || m === 'put' || m === 'patch')
        responses[422] = { description: 'Validation error', content: problemJsonContent }
      if (paramNames.length > 0)
        responses[404] = { description: 'Resource not found', content: problemJsonContent }

      const parameters: Array<Record<string, unknown>> = [...pathParameters]
      if (isAuthenticated && m === 'get') {
        parameters.push({
          name: 'farm_id',
          in: 'query',
          required: false,
          description: 'Target holding ID when the account manages multiple holdings.',
          schema: { type: 'integer', minimum: 1 },
        })
      }
      if (exportFormatPaths.has(pathKey)) {
        parameters.push({
          name: 'format',
          in: 'query',
          required: false,
          description: 'Output representation (for example json, csv, geojson, gpx, kml, ocsf, or cef).',
          schema: { type: 'string' },
        })
      }

      const op: Record<string, unknown> = {
        summary: meta.summary,
        responses,
        security,
      }
      if (parameters.length > 0)
        op.parameters = parameters
      if (m === 'post' || m === 'put' || m === 'patch') {
        const schema = assessmentRequestSchema(pathKey)
        op.requestBody = {
          required: requiresBody(schema),
          content: {
            'application/json': {
              schema: schema ?? { type: 'object', additionalProperties: true },
            },
          },
        }
      }
      enrichedMethods[m] = op
    }
    paths[pathKey] = enrichedMethods
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'Open Farming HTTP API',
      version: '1.0.0',
      description: 'Public agronomy catalog, signed ISOXML prescriptions, autonomous herding, farm and cyber-physical security, Kitzrettung wildlife rescue, and compliance exports.',
    },
    servers: [{ url: baseUrl }],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'Scoped machine API key (`of_live_...`) or native desktop/mobile Bearer session token.',
        },
        apiKeyAuth: {
          type: 'apiKey',
          in: 'header',
          name: 'X-API-Key',
          description: 'Scoped machine API key (`of_live_...`) passed via X-API-Key header on scoped endpoints.',
        },
        droneKeyAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'A secret of 32 to 256 characters the drone generates itself and keeps. It works once the drone\'s setup code was entered on a holding.',
        },
        cookieAuth: {
          type: 'apiKey',
          in: 'cookie',
          name: 'auth-token',
          description: 'HttpOnly SameSite=Lax farmer web session cookie issued by Stacks Auth.',
        },
        hmacEdgeAuth: {
          type: 'apiKey',
          in: 'header',
          name: 'X-OpenFarming-Signature',
          description: 'HMAC-SHA256 edge sensor webhook signature (`t=<unix>,v1=<hex>`) verified with constant-time comparison and 5-minute replay guard.',
        },
      },
    },
    paths,
  }
}
