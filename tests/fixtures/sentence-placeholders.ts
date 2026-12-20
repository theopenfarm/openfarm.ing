import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import process from 'node:process'
import { database } from '@stacksjs/config'
import { renderTemplate } from '@stacksjs/stx/render'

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

const PLACEHOLDER = /\{(?:untreated|hectares|resolution|treated|total|zones|area|count|email)\}/

const EXPECTED: Record<string, Record<'en' | 'de' | 'nl', RegExp[]>> = {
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
    en: [/weed area was \d+ m²\. The prescription/, /below 75% \(\d+ on this flight\)/, /all \d+ detections with their coordinates/],
    de: [/Unkrautfläche betrug \d+ m²\. Die/, /unter 75% \(\d+ bei diesem Flug\)/, /alle \d+ Funde mit Koordinaten/],
    nl: [/onkruidoppervlak was \d+ m²\. De/, /onder 75% \(\d+ bij deze vlucht\)/, /alle \d+ vondsten met coördinaten/],
  },
  'how-it-works': {
    en: [/resolve\. \d+ zones, with cells/, /prescription: [\d.]+ of [\d.]+ hectares, exported/],
    de: [/schalten kann\. \d+ Zonen, Zellen/, /Applikationskarte: [\d.]+ von [\d.]+ Hektar, exportiert/],
    nl: [/kan schakelen\. \d+ zones, waarbij/, /taakkaart: [\d.]+ van [\d.]+ hectare, geëxporteerd/],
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
    assert.doesNotMatch(html, /\{t:[\w.]+(?:Before|Middle|After)\}/, `${view} ${locale}: a sentence fragment`)
    for (const sentence of byLocale[locale]) {
      assert.match(html, sentence, `${view} ${locale}`)
      checked++
    }
  }
}

console.log(JSON.stringify({ oracle: 'sentence-placeholders', checked }))
