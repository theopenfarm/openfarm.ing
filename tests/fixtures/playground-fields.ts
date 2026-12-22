import assert from 'node:assert/strict'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { scenarios } from '../../app/Support/herding/scenarios'
import { renderPage } from '../support/render-page'

await injectGlobalAutoImports()

const lab = (scenario: string, query = '') => renderPage('playground/herding/[scenario]', { path: `playground/herding/${scenario}`, params: { scenario }, query })

/** What a browser would refuse to submit about the page's own number fields. */
function refused(html: string): string[] {
  const problems: string[] = []
  const fields = [...html.matchAll(/<input type="number"[^>]*>/g)].map(match => match[0])
  assert.equal(fields.length, 7, 'every number field of the mission lab is looked at')
  for (const field of fields) {
    const read = (name: string) => Number(field.match(new RegExp(`${name}="([^"]*)"`))?.[1])
    const [name, value, min, max, step] = [field.match(/name="([^"]*)"/)![1], read('value'), read('min'), read('max'), read('step')]
    const steps = (value - min) / step
    if (!(value >= min && value <= max) || Math.abs(steps - Math.round(steps)) > 1e-6)
      problems.push(`${name}=${value} (${min} to ${max}, step ${step})`)
  }
  return problems
}

for (const world of scenarios)
  assert.deepEqual(refused(await lab(world.slug)), [], `${world.slug} opens with a form that can be sent`)

// A gate picked on the map has two decimals.
assert.deepEqual(refused(await lab('rotation', 'gateX=0.37&gateY=0.51')), [])

console.log(JSON.stringify({ oracle: 'playground-fields' }))
