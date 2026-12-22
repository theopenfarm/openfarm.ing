import assert from 'node:assert/strict'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { displayFeature } from '../../app/Support/catalog'
import { translateTokens } from '../../app/Support/translations'
import { renderPage, visibleText } from '../support/render-page'

await injectGlobalAutoImports()

for (const slug of ['irrigation-analysis', 'wildlife-rescue', 'targeted-weed-control']) {
  const feature = await displayFeature(slug)
  assert(feature, `${slug} is in the catalog`)
  const html = await renderPage('features/[slug]', { path: `features/${slug}`, params: { slug } })
  const page = translateTokens(visibleText(html.slice(html.indexOf('<article>'), html.indexOf('</article>'))), 'en')
  for (const text of [translateTokens(feature.tagline, 'en'), translateTokens(feature.summary, 'en')])
    assert.equal(page.split(text).length - 1, 1, `${slug} says "${text}" once`)
}

const german = visibleText(await renderPage('features/[slug]', { locale: 'de', path: 'features/targeted-weed-control', params: { slug: 'targeted-weed-control' } }))
assert(!/\d\.\d+ (?:ha|cm\/px)/.test(german), 'German figures use a decimal comma')

console.log(JSON.stringify({ oracle: 'capability-page' }))
