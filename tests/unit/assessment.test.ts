import { describe, expect, it } from 'bun:test'
import { AssessmentRefusal, defineAssessment, maybe, need, parseAssessmentInput } from '../../app/Support/assessment'
import { assessmentRequestSchema } from '../../app/Support/assessment-schemas'
import { evaluateObstacleClearance } from '../../app/Support/fleet/obstacle-clearance'
import { buildOpenApi31Spec } from '../../app/Support/interoperability'
import { callAction } from '../support/call-action'

const fields = {
  crop: need.oneOf(['wheat', 'maize']),
  areaHa: need.number({ min: 0, max: 100 }),
  passes: need.integer({ min: 1 }),
  flowering: need.boolean(),
  sownAt: maybe.timestamp(),
  rates: maybe.array(need.number({ min: 0 }), { minItems: 1, maxItems: 3 }),
  site: maybe.object({ slopePct: need.number() }),
}
const complete = { crop: 'wheat', areaHa: 12, passes: 2, flowering: false }

describe('assessment input', () => {
  it('names every required field an empty request leaves out', () => {
    const parsed = parseAssessmentInput(fields, {})
    expect(parsed).toMatchObject({ ok: false, missingFields: ['crop', 'areaHa', 'passes', 'flowering'] })
  })

  it('counts a blank string and null as missing, never as zero', () => {
    const parsed = parseAssessmentInput(fields, { ...complete, areaHa: ' ', passes: null })
    expect(parsed).toMatchObject({ ok: false, missingFields: ['areaHa', 'passes'] })
  })

  it('refuses values it cannot read, including optional ones', () => {
    const parsed = parseAssessmentInput(fields, {
      crop: 'triffid', areaHa: '12 ha', passes: 1.5, flowering: 'maybe', sownAt: '2026-02-30', rates: [1, 'x'], site: {},
    })
    expect(parsed.ok).toBe(false)
    if (!parsed.ok)
      expect(Object.keys(parsed.invalidFields).sort()).toEqual(['areaHa', 'crop', 'flowering', 'passes', 'rates', 'site', 'sownAt'])
  })

  it('refuses a list that is too long instead of cutting it short', () => {
    expect(parseAssessmentInput(fields, { ...complete, rates: [1, 2, 3, 4] }).ok).toBe(false)
  })

  it('keeps the range at its edges and reads numbers sent as text', () => {
    expect(parseAssessmentInput(fields, { ...complete, areaHa: '100' })).toMatchObject({ ok: true, input: { areaHa: 100 } })
    expect(parseAssessmentInput(fields, { ...complete, areaHa: 100.01 }).ok).toBe(false)
  })

  it('passes on only declared fields, and leaves out optional ones that were not sent', () => {
    const parsed = parseAssessmentInput(fields, { ...complete, extra: 1 })
    expect(parsed).toEqual({ ok: true, input: complete } as never)
  })

  it('hands on any JSON value as sent, but not a missing one', () => {
    const payload = { invalid: 'looks like a refusal' }
    expect(parseAssessmentInput({ payload: need.json() }, { payload })).toEqual({ ok: true, input: { payload } })
    expect(parseAssessmentInput({ payload: need.json() }, {})).toMatchObject({ ok: false, missingFields: ['payload'] })
  })

  it('reads a map position in GeoJSON order, and refuses one off the globe', () => {
    const at = (raw: unknown) => parseAssessmentInput({ at: need.position() }, { at: raw })
    expect(at([11.5, 48.1, 520])).toEqual({ ok: true, input: { at: [11.5, 48.1] } })
    for (const bad of [[11.5], [181, 48], [11, 91], ['x', 48], [1, 2, 3, 4], '11,48'])
      expect(at(bad)).toMatchObject({ ok: false, invalidFields: { at: 'a position as [longitude, latitude]' } })
  })

  it('does not take a field from the prototype', () => {
    expect(parseAssessmentInput({ toString: need.string() }, {})).toMatchObject({ ok: false, missingFields: ['toString'] })
  })
})

describe('defineAssessment', () => {
  const action = defineAssessment({
    name: 'ProbeAction',
    description: 'probe',
    path: '/api/agronomy/tank-mix',
    limit: 'assessment-probe',
    fields: { value: need.number({ min: 1 }) },
    evaluate: ({ value }) => {
      if (value > 10)
        throw new AssessmentRefusal('value is outside the table.')
      return { doubled: value * 2 }
    },
  })

  it('answers with the evaluation, or a 422 that names the fields', async () => {
    expect(await callAction(action, { value: 4 })).toEqual({ status: 200, body: { ok: true, data: { doubled: 8 } } })
    const refused = await callAction(action, {})
    expect(refused.status).toBe(422)
    expect(refused.body).toMatchObject({ ok: false, error: 'Required: value.', missingFields: ['value'] })
    expect((await callAction(action, { value: 11 })).body.error).toBe('value is outside the table.')
  })

  it('names inputs that only this case needs, and ends each refusal with its note', async () => {
    const pit = defineAssessment({
      name: 'PitProbeAction',
      description: 'probe',
      path: '/api/test/pit-probe',
      limit: 'assessment-probe',
      fields: { kind: need.oneOf(['pit', 'store']), gas: maybe.number() },
      refusalNote: 'Do not enter.',
      evaluate: ({ kind, gas }) => {
        if (kind === 'pit' && gas === undefined)
          throw new AssessmentRefusal('Required: gas.', ['gas'])
        return { kind }
      },
    })
    expect((await callAction(pit, { kind: 'pit' })).body).toMatchObject({ error: 'Required: gas. Do not enter.', missingFields: ['gas'] })
    expect((await callAction(pit, {})).body.error).toBe('Required: kind. Do not enter.')
    expect((await callAction(pit, { kind: 'store' })).status).toBe(200)
  })

  it('publishes the same requirements in the OpenAPI document', () => {
    const declared = assessmentRequestSchema('/api/agronomy/tank-mix')
    const spec = buildOpenApi31Spec('https://openfarm.ing') as any
    const body = spec.paths['/api/agronomy/tank-mix'].post.requestBody
    expect(body.required).toBe(true)
    expect(body.content['application/json'].schema).toEqual(declared)
  })
})

describe('overhead line clearance', () => {
  const machine = { assetKind: 'sprayer_boom', operatingHeightM: 4, boomOrSpanWidthM: 24, lineHeightM: 8, horizontalDistanceToLineM: 0, headlandWidthM: 14 } as const

  it('asks for the widest clearance when the voltage is unknown', () => {
    expect(evaluateObstacleClearance({ ...machine, lineVoltageKv: 20 }).cleared).toBe(true)
    const unknown = evaluateObstacleClearance({ ...machine, lineVoltageKv: 0 })
    expect(unknown).toMatchObject({ cleared: false, requiredElectricalClearanceM: 5 })
  })

  it('skips the electrical check only when somebody confirmed there is no line', () => {
    expect(evaluateObstacleClearance({ ...machine, lineVoltageKv: 0, noOverheadLine: true }).cleared).toBe(true)
  })

  it('compares the clearance before rounding it', () => {
    expect(evaluateObstacleClearance({ ...machine, lineVoltageKv: 20, lineHeightM: 6.996 }).cleared).toBe(false)
  })

  it('does not clear a ground machine whose headland width is unknown', () => {
    const { headlandWidthM: _, ...rest } = machine
    expect(evaluateObstacleClearance({ ...rest, lineVoltageKv: 20 }).cleared).toBe(false)
  })
})
