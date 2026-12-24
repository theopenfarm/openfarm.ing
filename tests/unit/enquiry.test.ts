import { describe, expect, spyOn, test } from 'bun:test'
import { resolve } from 'node:path'
import { renderTemplate } from '@stacksjs/stx/render'
import { ENQUIRY_MAX_HECTARES, validateEnquiry } from '../../app/Support/enquiry'
import { enquiryPrefill } from '../../app/Support/enquiry-plan'

const SEGMENTS = ['winter-wheat', 'dairy-pasture']

function submit(fields: Record<string, string>) {
  return validateEnquiry(key => fields[key], SEGMENTS)
}

const valid = { name: 'Anna Huber', email: 'Anna@Example.de ', hectares: '120', segment: 'winter-wheat' }

describe('contact links', () => {
  const prefill = (search: string) => enquiryPrefill(new URLSearchParams(search), SEGMENTS)

  test('carry the operation and the plan the visitor came from', () => {
    expect(prefill('segment=dairy-pasture')).toEqual({ segment: 'dairy-pasture', plan: '', source: 'contact' })
    expect(prefill('plan=season')).toEqual({ segment: '', plan: 'season', source: 'pricing-season' })
  })

  test('drop anything the form does not offer', () => {
    expect(prefill('segment=<script>&plan=gold')).toEqual({ segment: '', plan: '', source: 'contact' })
    expect(prefill('')).toEqual({ segment: '', plan: '', source: 'contact' })
  })
})

describe('enquiry validation', () => {
  test('accepts a complete enquiry and normalises the address', () => {
    const result = submit({ ...valid, farm_name: 'Hof Huber', message: 'Hello' })
    expect(result).toEqual({
      ok: true,
      value: { name: 'Anna Huber', email: 'anna@example.de', farmName: 'Hof Huber', segment: 'winter-wheat', hectares: 120, message: 'Hello', source: 'contact' },
    })
  })

  test('refuses a short name and a malformed address with their own codes', () => {
    expect(submit({ ...valid, name: ' A ' })).toEqual({ ok: false, code: 'name' })
    expect(submit({ ...valid, email: 'anna@example' })).toEqual({ ok: false, code: 'email' })
  })

  test('takes fractional hectares, with a comma or a point', () => {
    expect(submit({ ...valid, hectares: '12.5' })).toMatchObject({ ok: true, value: { hectares: 12.5 } })
    expect(submit({ ...valid, hectares: '12,75' })).toMatchObject({ ok: true, value: { hectares: 12.75 } })
    expect(submit({ ...valid, hectares: '0.333' })).toMatchObject({ ok: true, value: { hectares: 0.33 } })
    expect(submit({ ...valid, hectares: '' })).toMatchObject({ ok: true, value: { hectares: null } })
  })

  test('reads grouped thousands as thousands, in any of the three languages', () => {
    for (const [raw, ha] of [['1,234', 1234], ['1.234', 1234], ['1 234', 1234], ['12.500', 12500], ['1.234,5', 1234.5], ['1,234.5', 1234.5], ['1.000.000', 1000000], ['0,250', 0.25], ['12,5', 12.5]] as const)
      expect(submit({ ...valid, hectares: raw })).toMatchObject({ ok: true, value: { hectares: ha } })
    for (const hectares of ['1,23,4', '1.234.5', '1,2.3,4', '12,', '1..2'])
      expect(submit({ ...valid, hectares })).toEqual({ ok: false, code: 'hectares' })
  })

  test('refuses hectares that are not a number in range, as hectares rather than a general error', () => {
    for (const hectares of ['-1', 'lots', 'Infinity', String(ENQUIRY_MAX_HECTARES + 1)])
      expect(submit({ ...valid, hectares })).toEqual({ ok: false, code: 'hectares' })
    expect(submit({ ...valid, hectares: String(ENQUIRY_MAX_HECTARES) })).toMatchObject({ ok: true })
  })

  test('takes a listed operation, "other" or none, and refuses anything else', () => {
    expect(submit({ ...valid, segment: 'dairy-pasture' })).toMatchObject({ ok: true })
    expect(submit({ ...valid, segment: 'other' })).toMatchObject({ ok: true, value: { segment: 'other' } })
    expect(submit({ ...valid, segment: '' })).toMatchObject({ ok: true, value: { segment: '' } })
    expect(submit({ ...valid, segment: 'crypto-mining' })).toEqual({ ok: false, code: 'segment' })
  })
})

async function renderContact(query: string) {
  const warnings = spyOn(console, 'warn')
  const previous = (globalThis as { requestContext?: unknown }).requestContext
  ;(globalThis as { requestContext?: unknown }).requestContext = { url: () => `https://openfarm.ing/contact${query}` }
  try {
    const html = await renderTemplate(resolve('resources/views/contact.stx'), {
      context: {},
      options: { partialsDir: resolve('resources/partials'), layoutsDir: resolve('resources/views/layouts') },
      processClientScripts: false,
      templateOnly: true,
    })
    expect(warnings.mock.calls.flat().filter(value => String(value).includes('[stx] server <script>'))).toEqual([])
    return html
  }
  finally {
    ;(globalThis as { requestContext?: unknown }).requestContext = previous
    warnings.mockRestore()
  }
}

/** Alerts a visitor sees on load; the script's own wait under `x-cloak` until it mounts. */
function visibleAlerts(html: string): string[] {
  return [...html.matchAll(/<p\b[^>]*role="alert"[^>]*>([^<]*)<\/p>/g)]
    .filter(match => !match[0].includes('x-cloak'))
    .map(match => match[1]!)
}

describe('contact form', () => {
  test('starts on an unchosen operation and lets hectares take decimals', async () => {
    const html = await renderContact('')
    expect(html).toMatch(/<select id="segment"[^>]*>\s*<option value=""\s+selected\s*>\{t:contact\.chooseOperation\}<\/option>/)
    expect(html).toMatch(/<input id="hectares"[^>]*step="any"/)
    expect(html).toMatch(/<input id="hectares"[^>]*max="1000000"/)
    expect(visibleAlerts(html)).toEqual([])
  })

  test('opens on the operation or plan a link names', async () => {
    const operation = await renderContact('?segment=dairy-pasture')
    expect(operation).toMatch(/<option value="dairy-pasture"\s+selected\s*>/)
    expect(operation.match(/<option\b[^>]*\sselected\b/g)).toHaveLength(1)

    const plan = await renderContact('?plan=season')
    expect(plan).toMatch(/<input type="hidden" name="source" value="pricing-season">/)
    expect(await renderContact('?plan=gold')).toMatch(/<input type="hidden" name="source" value="contact">/)
  })

  test('keeps the script\'s messages hidden until it mounts, one per refusal', async () => {
    const html = await renderContact('')
    const cloaked = [...html.matchAll(/<p\b[^>]*role="alert"[^>]*@if="enquiryRefusal\(\) === '([a-z]+)'"[^>]*x-cloak[^>]*>/g)].map(match => match[1])
    expect(cloaked.sort()).toEqual(['email', 'error', 'hectares', 'name', 'segment'])
  })

  test('explains each refusal beside the field it concerns', async () => {
    const hectares = await renderContact('?e=hectares')
    expect(visibleAlerts(hectares)).toEqual(['{t:contact.errorHectares}'])
    expect(hectares).toMatch(/<input id="hectares"[^>]*aria-invalid="true"/)
    expect(hectares).toMatch(/<input id="hectares"[^>]*aria-describedby="contact-error-hectares hectares-help"/)

    const segment = await renderContact('?e=segment')
    expect(visibleAlerts(segment)).toEqual(['{t:contact.errorSegment}'])
    expect(segment).toMatch(/<select id="segment"[^>]*aria-invalid="true"/)

    for (const [code, key] of [['name', 'errorName'], ['email', 'errorEmail'], ['error', 'errorGeneral']] as const) {
      const html = await renderContact(`?e=${code}`)
      expect(visibleAlerts(html)).toEqual([`{t:contact.${key}}`])
    }
  })

  test('ignores a code the action never sends', async () => {
    const html = await renderContact('?e=%3Cscript%3E')
    expect(visibleAlerts(html)).toEqual([])
  })
})
