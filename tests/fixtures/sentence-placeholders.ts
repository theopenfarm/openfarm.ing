import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import process from 'node:process'
import { database } from '@stacksjs/config'
import { renderTemplate } from '@stacksjs/stx/render'
import { features } from '../../app/Support/content/features'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')

// The report pages show the published demonstration field, so publish it.
const sync = Bun.spawnSync([process.execPath, '--no-install', '--no-env-file', 'node_modules/@stacksjs/buddy/dist/cli.js', 'catalog:sync'], { env: process.env, stdout: 'pipe', stderr: 'pipe' })
assert.equal(sync.exitCode, 0, `catalog:sync failed: ${sync.stderr.toString().slice(-600)}`)

/**
 * Sentences with a number inside are translated whole, with placeholders,
 * so each language can put the number where its grammar wants it. They are
 * filled in the page script for the locale the request renders in.
 */

async function render(view: string, locale: string): Promise<string> {
  const scope = globalThis as { requestContext?: unknown, __stxServeContext?: unknown }
  const previous = [scope.requestContext, scope.__stxServeContext]
  scope.requestContext = { url: () => `https://openfarm.ing/${locale === 'en' ? '' : `${locale}/`}${view}` }
  scope.__stxServeContext = { locale }
  try {
    return await renderTemplate(resolve(`resources/views/${view}.stx`), {
      options: { partialsDir: resolve('resources/partials'), layoutsDir: resolve('resources/views/layouts') },
      processClientScripts: false,
      templateOnly: true,
    })
  }
  finally {
    [scope.requestContext, scope.__stxServeContext] = previous
  }
}

const PLACEHOLDER = /\{(?:untreated|hectares|resolution|treated|total|zones|area|count|email|field|detections|headroom|ceiling|command|link|visible|mode|tier|limit)\}/

// The home page states how many capabilities there are; the catalog decides.
const capabilities = features.length

const EXPECTED: Record<string, Record<'en' | 'de' | 'nl', RegExp[]>> = {
  'index': {
    en: [new RegExp(`>\\s*${capabilities} jobs a drone does better than a walk`), new RegExp(`shared across all ${capabilities} capabilities\\.`)],
    de: [new RegExp(`>\\s*${capabilities} Aufgaben, die eine Drohne`), new RegExp(`für alle ${capabilities} Leistungen\\.`)],
    nl: [new RegExp(`>\\s*${capabilities} taken die een drone`), new RegExp(`gedeeld over alle ${capabilities} toepassingen\\.`)],
  },
  'features': {
    en: [/between the \d+ capabilities below/],
    de: [/zwischen den \d+ Leistungen unten/],
    nl: [/tussen de \d+ diensten hieronder/],
  },
  'use-cases': {
    en: [/set up \d+ different ways/],
    de: [/auf \d+ Arten eingerichtet/],
    nl: [/op \d+ manieren ingericht/],
  },
  'field-report': {
    en: [/<meta name="description" content="[^"]*: 98 weed detections, 62 treatment zones, and 4\.34 of 24\.6 hectares/, /18 April 2026 at 08:40/, /<title>Weed map of [^<:]+: \d+ detections, \d+ treatment zones<\/title>/, /weed area was \d+ m²\. The prescription/, /below 75% \(\d+ on this flight\)/, /all \d+ detections with their coordinates/],
    de: [/<meta name="description" content="[^"]*: 98 Unkrautfunde, 62 Behandlungszonen und 4,34 von 24,6 Hektar/, /18\. April 2026 um 08:40/, /<title>Unkrautkarte für [^<:]+: \d+ Erkennungen, \d+ Behandlungszonen<\/title>/, /Unkrautfläche betrug \d+ m²\. Die/, /unter 75% \(\d+ bei diesem Flug\)/, /alle \d+ Funde mit Koordinaten/],
    nl: [/<meta name="description" content="[^"]*: 98 onkruiddetecties, 62 behandelzones en 4,34 van de 24,6 hectare/, /18 april 2026 om 08:40/, /<title>Onkruidkaart van [^<:]+: \d+ detecties, \d+ behandelzones<\/title>/, /onkruidoppervlak was \d+ m²\. De/, /onder 75% \(\d+ bij deze vlucht\)/, /alle \d+ vondsten met coördinaten/],
  },
  'how-it-works': {
    en: [/resolve\. \d+ zones, with cells/, /prescription: [\d.]+ of [\d.]+ hectares, exported/],
    de: [/schalten kann\. \d+ Zonen, Zellen/, /Applikationskarte: \d+,\d+ von \d+,\d+ Hektar, exportiert/],
    nl: [/kan schakelen\. \d+ zones, waarbij/, /taakkaart: \d+,\d+ van \d+,\d+ hectare, geëxporteerd/],
  },
  'playground/herding': {
    en: [/\d+ verified scenarios/, /Scenario library \(\d+ deterministic test worlds\)/, /Acoustic headroom: <strong[^>]*>\d+(?:\.\d+)? dB<\/strong> below the \d+ dB\(A\) ceiling\./, /in your terminal with <code[^>]*>buddy herding:sim --scenario [\w-]+<\/code>\./, /Read <a href="\/\{t:og\.localePrefix\}features\/automated-herding">[^<]+<\/a> for how a real farm move/],
    de: [/\d+ geprüfte Szenarien/, /Szenariobibliothek \(\d+ deterministische Testwelten\)/, /Akustikreserve: <strong[^>]*>\d+(?:,\d+)? dB<\/strong> unter dem Grenzwert von \d+ dB\(A\)\./, /im Terminal mit <code[^>]*>buddy herding:sim --scenario [\w-]+<\/code>\./, /Lesen Sie <a href="\/\{t:og\.localePrefix\}features\/automated-herding">[^<]+<\/a> für Planung/],
    nl: [/\d+ geverifieerde scenario(?:'|&#39;|&#x27;)s/, /Scenariobibliotheek \(\d+ deterministische testwerelden\)/, /Geluidsmarge: <strong[^>]*>\d+(?:,\d+)? dB<\/strong> onder de grens van \d+ dB\(A\)\./, /terminal met <code[^>]*>buddy herding:sim --scenario [\w-]+<\/code>\./, /Lees <a href="\/\{t:og\.localePrefix\}features\/automated-herding">[^<]+<\/a> over hoe/],
  },
  'playground/security': {
    en: [/\d+ verified scenarios/, /Mode: \S/, /Tier \d/],
    de: [/\d+ geprüfte Szenarien/, /Modus: \S/, /Stufe \d/],
    nl: [/\d+ geverifieerde scenario(?:'|&#39;|&#x27;)s/, /Stand: \S/, /Niveau \d/],
  },
  'api-docs': {
    en: [/data-api-visible-count="1">\d+<\/span> \/ \d+ documented HTTP operations/],
    de: [/data-api-visible-count="1">\d+<\/span> \/ \d+ dokumentierte HTTP-Operationen/],
    nl: [/data-api-visible-count="1">\d+<\/span> \/ \d+ gedocumenteerde HTTP-operaties/],
  },
  'errors/500': {
    en: [/or email <a href="mailto:hello@openfarm\.ing"[^>]*>hello@openfarm\.ing<\/a> if the problem stays\./],
    de: [/schreiben Sie an <a href="mailto:hello@openfarm\.ing"[^>]*>hello@openfarm\.ing<\/a>, falls das Problem bleibt\./],
    nl: [/mail naar <a href="mailto:hello@openfarm\.ing"[^>]*>hello@openfarm\.ing<\/a> als het probleem blijft\./],
  },
}

let checked = 0
for (const [view, byLocale] of Object.entries(EXPECTED)) {
  for (const locale of ['en', 'de', 'nl'] as const) {
    const html = await render(view, locale)
    assert.doesNotMatch(html, PLACEHOLDER, `${view} ${locale}: an unfilled placeholder`)
    assert.doesNotMatch(html, /\{t:(?!og\.localePrefix\})[\w.]+(?:Before|Middle|After|Prefix|Suffix|Mid)\}/, `${view} ${locale}: a sentence fragment`)
    for (const sentence of byLocale[locale]) {
      assert.match(html, sentence, `${view} ${locale}`)
      checked++
    }
  }
}

console.log(JSON.stringify({ oracle: 'sentence-placeholders', checked }))
