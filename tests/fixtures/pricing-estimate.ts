import assert from 'node:assert/strict'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { translateTokens } from '../../app/Support/translations'
import { renderPage, visibleText } from '../support/render-page'

await injectGlobalAutoImports()

const estimate = async (query = '', locale?: 'de') => translateTokens(visibleText(await renderPage('pricing', { query, locale })), locale ?? 'en')

// The example: every price behind it is on the page, and no benefit nobody entered.
const example = await estimate()
for (const shown of ['saves 55% of that spend', 'EUR 0 a year, only what you enter', 'EUR 18 per hectare', 'EUR 24,000', 'EUR 6,000', 'EUR 22,000', 'EUR 15,800'])
  assert(example.includes(shown), `the assumption "${shown}" is listed`)
assert(example.includes('EUR 18,480'), '240 ha at EUR 140 and 55%')
assert(example.includes('24 months'), 'EUR 24,000 from what is left after EUR 6,000 a year')

// Nothing to gain: said plainly, not as the largest model.
const nothing = await estimate('ha=700&spend=20&share=10')
assert(nothing.includes('Wait: at these figures none of them pays for itself'))
assert(nothing.includes('Does not pay back') && !nothing.includes('null'))
assert((await estimate('ha=700&spend=0')).includes('EUR 0'), 'a zero the visitor typed is kept')

// The visitor's own figures are used, a decimal comma included.
assert((await estimate('ha=100&spend=100&share=12,5&other=1000')).includes('EUR 1,250'))
assert((await estimate('', 'de')).includes('EUR 18.480'), 'German figures')

console.log(JSON.stringify({ oracle: 'pricing-estimate' }))
