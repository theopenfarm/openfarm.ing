import { describe, expect, test } from 'bun:test'
import {
  DEMO_FIELD,
  demoDetections,
  demoTreatedHectares,
  demoZones,
} from '../../app/Support/content/demo-field'
import { featureCategories, features } from '../../app/Support/content/features'
import { useCaseSegments, useCases } from '../../app/Support/content/use-cases'
import { wantsHtml } from '../../app/Support/formResponse'
import englishStrings from '../../resources/translations/en.json'

describe('capability catalog', () => {
  test('every feature references use cases that exist', () => {
    const slugs = new Set(useCases.map(u => u.slug))
    for (const feature of features) {
      for (const slug of feature.useCases)
        expect({ feature: feature.slug, references: slug, exists: slugs.has(slug) }).toEqual({ feature: feature.slug, references: slug, exists: true })
    }
  })

  test('every use case references features that exist', () => {
    const slugs = new Set(features.map(f => f.slug))
    for (const useCase of useCases) {
      for (const slug of useCase.features)
        expect({ useCase: useCase.slug, references: slug, exists: slugs.has(slug) }).toEqual({ useCase: useCase.slug, references: slug, exists: true })
    }
  })

  test('slugs are unique, because they are the URLs', () => {
    expect(new Set(features.map(f => f.slug)).size).toBe(features.length)
    expect(new Set(useCases.map(u => u.slug)).size).toBe(useCases.length)
  })

  test('every category and segment used has a label', () => {
    for (const feature of features)
      expect(featureCategories[feature.category]).toBeDefined()

    for (const useCase of useCases)
      expect(useCaseSegments[useCase.segment]).toBeDefined()
  })

  test('every use case and feature cross-reference is bidirectional', () => {
    for (const f of features) {
      for (const uSlug of f.useCases) {
        const u = useCases.find(item => item.slug === uSlug)
        expect(u).toBeDefined()
        expect(u!.features).toContain(f.slug)
      }
    }
    for (const u of useCases) {
      for (const fSlug of u.features) {
        const f = features.find(item => item.slug === fSlug)
        expect(f).toBeDefined()
        expect(f!.useCases).toContain(u.slug)
      }
    }
  })

  test('no em-dashes reach a visitor', () => {
    // The single most common AI design tell, and a house rule. Checked here
    // rather than by eye because the copy is long and edited often.
    const copy = [
      ...features.flatMap(f => [f.name, f.tagline, f.summary, f.problem, f.cadence, ...f.sensors, ...f.outputs, ...f.readings, ...f.steps.flatMap(s => [s.title, s.text])]),
      ...useCases.flatMap(u => [u.name, u.tagline, u.summary, u.challenge, u.approach, u.scale, ...u.outcomes, ...u.season.flatMap(s => [s.window, s.focus])]),
    ]

    const offenders = copy.filter(text => text.includes('—') || text.includes('–'))
    expect(offenders).toEqual([])
  })
})

describe('demonstration field', () => {
  test('generates the same dataset every time', () => {
    // The figures are quoted in the site copy, so a change here would silently
    // make the pages lie.
    const first = demoDetections()
    const second = demoDetections()
    expect(second).toEqual(first)
  })

  test('produces the numbers the copy quotes', () => {
    const detections = demoDetections()
    const zones = demoZones(detections)

    expect(detections.length).toBe(98)
    expect(zones.length).toBe(62)
    expect(demoTreatedHectares(zones)).toBe(4.71)
    expect(DEMO_FIELD.hectares).toBe(24.6)
  })

  test('names its crop in every language', () => {
    // The public pages show the crop through a translation, since the field
    // record holds the English name; the English entry is that name.
    expect(englishStrings.fieldReport.demoCrop).toBe(DEMO_FIELD.crop)
  })

  test('treats a minority of the field, which is the whole argument', () => {
    const treated = demoTreatedHectares()
    expect(treated).toBeLessThan(DEMO_FIELD.hectares / 2)
  })

  test('every detection sits inside the drawable field space', () => {
    for (const d of demoDetections()) {
      expect(d.x).toBeGreaterThanOrEqual(0)
      expect(d.x).toBeLessThanOrEqual(1)
      expect(d.y).toBeGreaterThanOrEqual(0)
      expect(d.y).toBeLessThanOrEqual(1)
      expect(d.confidence).toBeGreaterThan(0)
      expect(d.confidence).toBeLessThanOrEqual(1)
    }
  })
})

describe('form response negotiation', () => {
  test('a browser form post wants a page', () => {
    expect(wantsHtml({ header: () => 'text/html,application/xhtml+xml,*/*;q=0.8' })).toBe(true)
  })

  test('a fetch caller wants JSON', () => {
    expect(wantsHtml({ header: () => 'application/json' })).toBe(false)
    expect(wantsHtml({ header: () => undefined })).toBe(false)
    expect(wantsHtml({})).toBe(false)
  })

  test('reads the header off a bare Request too', () => {
    const request = new Request('https://openfarm.ing/api/demo-requests', { headers: { accept: 'text/html' } })
    expect(wantsHtml(request)).toBe(true)
  })
})

describe('translations', () => {
  const locales = ['en', 'de', 'nl'] as const

  const flatten = (value: Record<string, unknown>, prefix = ''): string[] =>
    Object.entries(value).flatMap(([key, child]) =>
      child !== null && typeof child === 'object'
        ? flatten(child as Record<string, unknown>, `${prefix}${key}.`)
        : [`${prefix}${key}`])

  const load = (locale: string): Record<string, unknown> => {
    // Once a module of the app has imported the file as ESM, require hands
    // back its module namespace, with the document under `default` beside the
    // keys; read the document itself either way.
    // eslint-disable-next-line ts/no-require-imports
    const loaded = require(`../../resources/translations/${locale}.json`) as Record<string, unknown> & { default?: Record<string, unknown> }
    return loaded.default ?? loaded
  }

  test('no locale carries a key English does not have', () => {
    // The English file is generated from the content modules, so it is the
    // source of truth. A key only present in a translation is a leftover from
    // renamed copy and will never be rendered.
    const english = new Set(flatten(load('en')))

    for (const locale of locales) {
      const orphans = flatten(load(locale)).filter(key => !english.has(key))
      expect({ locale, orphans }).toEqual({ locale, orphans: [] })
    }
  })

  test('the copy a visitor meets first is translated everywhere', () => {
    // Full coverage of the catalog's long-form prose is being filled in; what
    // must never regress is the copy on the way in — navigation, the pages'
    // own headlines, and the name, tagline and summary of every capability
    // and use case. A key missing from a locale renders the English, so this
    // is about quality rather than breakage.
    const english = load('en') as Record<string, any>
    const required = [
      ...Object.keys(english.nav ?? {}).map(k => `nav.${k}`),
      ...Object.keys(english.cta ?? {}).map(k => `cta.${k}`),
      ...Object.keys(english.features ?? {}).flatMap(slug => ['name', 'tagline', 'summary'].map(f => `features.${slug}.${f}`)),
      ...Object.keys(english.useCases ?? {}).flatMap(slug => ['name', 'tagline', 'summary'].map(f => `useCases.${slug}.${f}`)),
    ]

    for (const locale of locales.filter(l => l !== 'en')) {
      const have = new Set(flatten(load(locale)))
      const missing = required.filter(key => !have.has(key))
      expect({ locale, missing }).toEqual({ locale, missing: [] })
    }
  })

  test('every authored capability has all tokenised prose in every locale', () => {
    const required = features.flatMap(feature => [
      ...['name', 'tagline', 'summary', 'problem', 'cadence'].map(field => ({ slug: feature.slug, field })),
      ...(['sensors', 'outputs', 'readings'] as const).flatMap(field =>
        Array.from(feature[field].keys(), index => ({ slug: feature.slug, field: `${field}.${index}` }))),
      ...Array.from(feature.steps.keys()).flatMap(index =>
        ['title', 'text'].map(field => ({ slug: feature.slug, field: `steps.${index}.${field}` }))),
    ])

    for (const locale of locales) {
      const entries = load(locale).features as Record<string, Record<string, unknown>>
      const missing = required.filter(({ slug, field }) => {
        const value = entries[slug]?.[field]
        return typeof value !== 'string' || value.trim().length === 0
      })
      expect({ locale, missing }).toEqual({ locale, missing: [] })
    }
  })

  test('nothing is left untranslated by accident', () => {
    const english = load('en') as Record<string, Record<string, string>>

    for (const locale of locales.filter(l => l !== 'en')) {
      const translated = load(locale) as Record<string, Record<string, string>>
      // Words that are genuinely identical in the target language, not
      // oversights: the brand name, "Contact" and "Account" (the same in
      // Dutch), and "Ha", which is the hectare symbol everywhere.
      const allowed = new Set([
        // The same word in German, Dutch or both.
        'adminDesk.figAccounts',
        'dashboard.menuAdmin',
        'menu.admin',
        // German calls it a problem too.
        'replay.legendFinding',
        'notificationsCenter.pushFindingTitle',
        'enums.farmPageStatus.published',
        'adminDesk.filter',
        'adminDesk.administrator',
        'nav.home',
        'footer.contact',
        'nav.account',
        // Units read the same in all three: "Ha" is the symbol, and Dutch
        // spells hectares exactly as English does.
        'dashboard.ha',
        'dashboard.hectares',
        // "Name" is the German word as well.
        'farmEditor.productName',
        // Dutch sells "fruit" too.
        'enums.farmProductCategory.fruit',
        // "Endpoints" is the word Dutch uses for these too.
        'fieldReport.endpoints',
        // Dutch spells "open" and "sensor" exactly as English does; German
        // has "offen" and "Sensor" and is translated.
        'detections.openCount',
        'securityPlayground.sensorsOne',
        'enums.gdprRequestStatus.open',
        // Dutch mail programs call it "Inbox" too.
        'notificationsCenter.deliveryChannel.database',
        // Alternate Open Graph locale codes naturally overlap across two of the three locales.
        'og.alt1',
        'og.alt2',
        // Viticulture, season and planning nouns spelled identically in target locales.
        'useCases.vineyards.season.3.window',
        'useCases.contractors.season.4.window',
        'useCases.cooperatives.season.0.window',
        // International table header cognate spelled identically in EN, DE, and NL.
        'herdingPlayground.colStatus',
        'dashboard.statusLabel',
        // Status labels that are the same word: German "Standard", "Online"
        // and "Offline" in both languages, Dutch "Open" and "Drone".
        'enums.pressureProfile.standard',
        'enums.certificateTier.standard',
        'enums.sensorStatus.online',
        'enums.sensorStatus.offline',
        'enums.incidentStatus.open',
        'enums.contractorTicketStatus.dispatched',
        'enums.verificationPlatform.drone',
        // Dutch spells "budget", "score" and "platform" as English does.
        'dashboard.sloBudget',
        'dashboard.scoreLabel',
        'securityConsole.platformLabel',
        // A product name, not a word.
        'enums.edgeDeviceClass.dock_v2',
        // Diagram labels that are technical terms in all three: "Dock" is the
        // word German and Dutch drone makers use, red-edge and NIR are band
        // names, and "Export" with its file formats reads the same.
        'diagrams.intruderDock',
        'diagrams.spectralBands',
        'diagrams.sustainabilityExport',
        // German writes "Name" as English does, and the example holding,
        // region and parcel names are German on the English page too.
        'fieldsConsole.nameLabel',
        'dashboard.holdingNamePlaceholder',
        'dashboard.regionPlaceholder',
        'dashboard.firstParcelPlaceholder',
        'fieldsConsole.parcelNamePlaceholder',
        // "Audit" is the same word in German and Dutch, and Dutch counts open
        // incidents as "{count} open".
        'herdingConsole.colAudit',
        'portfolioConsole.openIncidentsCount',
        'fleetConsole.colAsset',
        'portfolioConsole.incidentsOne',
        'portfolioConsole.haTotal',
        'notificationsCenter.attentionIncidentsOne',
        // Dutch says menu too.
        'nav.menuShort',
        // German writes "Name" and "Scopes" as English does, and Dutch
        // "Scopes" and "Label".
        'teamConsole.nameLabel',
        'securityConsole.passLabel',
        'securityConsole.nodeLabel',
        'integrationsConsole.scopesLabel',
        'integrationsConsole.labelField',
        // Dutch keeps the loanwords
        // "canary" and "break-glass" lower case like English.
        'securityConsole.canaryUnit',
        'securityConsole.breakGlassUnit',
        // German writes frost, wind and inversion as English does, Dutch wind.
        'weatherConsole.frost',
        'weatherConsole.blocker.wind',
        'weatherConsole.blocker.inversion',
        // German and Dutch both call a cookie "Cookie", the privacy notice's
        // column heading included, and Dutch heads its contact and accounts
        // sections "Contact" and "Accounts" as English does.
        'legal.cookieName',
        'legal.contactHeading',
        'legal.accountsHeading',
        // The agronomy lab's readings are a number and a translated band in
        // brackets, with nothing to translate around them; German writes
        // "optimal" and "Normal" as English does.
        'agronomyCards.deltaTValue',
        'agronomyCards.diseaseValue',
        'agronomyCards.floodValue',
        'agronomyCards.thiValue',
        'agronomyLabels.deltaT_optimal',
        'agronomyLabels.flood_normal',
        // German says "Person" and "Wolf", Dutch "Wolf" too, and both call the
        // drone's base station a "Dock".
        'enums.securitySubject.human',
        'enums.securitySubject.person',
        'enums.securitySubject.wolf',
        'securityScenarioText.dock',
        'securityScenarioText.dock-ups',
        'agronomyCards.dockValue',
        // "Zone" is the same word in all three.
        'securityAlertEmail.rowZone',
        // So is "Route", and Dutch says "Drone" too.
        'replay.legendRoute',
        'replay.legendDrone',
        // A unit, and a number before a herd's own name.
        'aerial.metres',
        'aerial.herd',
        // Dutch writes "incident", "lynx" and "rover" as English does.
        'securityConsole.openIncidentsOne',
        'securityAlertEmail.rowIncident',
        'enums.securitySubject.lynx',
        'securityScenarioText.ofr-1-rover',
        // The native apps: units, and patterns that only join two values.
        'native.tones.percent',
        'native.client.countThousands',
        'native.client.hectares',
        'native.actions.other',
        'native.actions.readings.windSpeedMs',
        // Words all three languages share on a small button or label.
        'native.tones.status.online',
        'native.tones.status.offline',
        'native.detectionMeta.idLabel',
        'native.detectionMeta.scouting',
        'native.sync.sourceCloud',
        'native.client.soloTasks.silo_maintenance',
        'native.mobile.briefing.live',
        'native.mobile.settings.liveMode',
        'native.mobile.settings.codePlaceholder',
        'native.desktopSettings.code',
        'native.desktop.nav.briefing',
        'native.desktop.common.web',
        'native.desktop.common.status',
        'native.desktop.sidebar.live',
        'native.desktop.fields.cropStatus',
        'native.desktop.fleet.assetStatus',
        'native.desktop.herding.simulator',
        'native.desktop.herding.route',
        // German says "Inversion", "Version" and "Compliance" as English does.
        'native.mobile.briefing.inversion',
        'native.mobile.settings.version',
        'native.desktopSettings.version',
        'native.desktop.security.compliance',
        // Dutch writes "open", "recent" and "sync" as English does.
        'native.tones.status.open',
        'native.tones.detectionStatus.open',
        'native.client.digestRecent',
        'native.mobile.detections.statOpen',
        'native.mobile.detections.filters.open',
        'native.mobile.security.sync',
        'native.desktop.statusWords.open',
        'native.desktop.detections.filterOpen',
        // Farm pages: "Region", "Name", "Logo", "Website", "Text" and "Spam", and Demeter is a label's name.
        'enums.farmPractice.demeter',
        'enums.farmPractice.agroforestry',
        'enums.farmReportReason.spam',
        'farms.region',
        'farms.sort.name',
        'farms.contactTitle',
        'farmEditor.photoKind.logo',
        'farmEditor.region',
        'farmEditor.website',
        'farmEditor.postBody',
      ])
      const readKey = (root: Record<string, unknown>, path: string): unknown => {
        let cur: unknown = root
        const parts = path.split('.')
        for (let i = 0; i < parts.length; i++) {
          if (!cur || typeof cur !== 'object')
            return undefined
          const obj = cur as Record<string, unknown>
          const remaining = parts.slice(i).join('.')
          if (remaining in obj)
            return obj[remaining]
          cur = obj[parts[i]!]
        }
        return cur
      }

      const declared = new Set(flatten(translated))
      const untranslated = flatten(english)
        .filter(key => !allowed.has(key))
        // Only keys this locale actually declares: one it has not been given
        // yet renders the English by design, and is counted by the coverage
        // test above rather than here.
        .filter(key => declared.has(key))
        .filter(key => readKey(english, key) === readKey(translated, key))

      expect({ locale, untranslated }).toEqual({ locale, untranslated: [] })
    }
  })
})

describe('account', () => {
  test('a farmer with no address has no visits', async () => {
    const { visitsFor } = await import('../../app/Support/account')

    // Guards the join: matching visits on an empty email would return every
    // visit ever booked without one to whoever signed in first.
    expect(await visitsFor('')).toEqual([])
  })
})
