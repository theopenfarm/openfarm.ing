import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { AssessmentRefusal } from './assessment-refusal'
import { registerAssessmentSchema, registerRequestSchema } from './assessment-schemas'
import { isValidIsoTimestamp, parseStrictFiniteNumber } from './validation-guards'

/**
 * One definition for every calculator endpoint: the inputs it needs, the
 * limit it runs under and the engine it calls.
 *
 * A calculator answers questions such as "may I spray?" and "is this pit safe
 * to enter?", so an input it was not given is never filled in with a sample.
 * A required field that is missing, or any field that cannot be read, refuses
 * the request with a 422 naming it. The OpenAPI document is generated from the
 * same definition, so what it calls required is what the endpoint enforces.
 */

export type FieldKind = 'number' | 'integer' | 'string' | 'enum' | 'boolean' | 'timestamp' | 'array' | 'object' | 'json'

export interface AssessmentField<T, Required extends boolean = boolean> {
  kind: FieldKind
  required: Required
  /** The JSON schema of the field, as published in the OpenAPI document. */
  schema: Record<string, unknown>
  /** The parsed value, or `INVALID` with what the field must be. */
  parse: (raw: unknown) => T | Invalid
}

export interface Invalid { invalid: string }

export type AssessmentFields = Record<string, AssessmentField<any, boolean>>

type RequiredKeys<F extends AssessmentFields> = { [K in keyof F]: F[K]['required'] extends true ? K : never }[keyof F]
type ValueOf<F> = F extends AssessmentField<infer T, boolean> ? T : never

export type AssessmentInput<F extends AssessmentFields> =
  & { [K in RequiredKeys<F>]: ValueOf<F[K]> }
  & { [K in Exclude<keyof F, RequiredKeys<F>>]?: ValueOf<F[K]> }

function isInvalid(value: unknown): value is Invalid {
  return typeof value === 'object' && value !== null && typeof (value as Invalid).invalid === 'string' && Object.keys(value).length === 1
}

interface NumberOptions { min?: number, max?: number, integer?: boolean, description?: string }

function numberField<R extends boolean>(required: R, options: NumberOptions): AssessmentField<number, R> {
  const { min, max, integer, description } = options
  const range = min !== undefined && max !== undefined
    ? ` between ${min} and ${max}`
    : min !== undefined ? ` of ${min} or more` : max !== undefined ? ` of ${max} or less` : ''
  const expected = `a ${integer ? 'whole ' : ''}number${range}`
  return {
    kind: integer ? 'integer' : 'number',
    required,
    schema: {
      type: integer ? 'integer' : 'number',
      ...(min !== undefined ? { minimum: min } : {}),
      ...(max !== undefined ? { maximum: max } : {}),
      ...(description ? { description } : {}),
    },
    parse: (raw) => {
      const value = parseStrictFiniteNumber(raw, { min, max })
      return value === null || (integer && !Number.isInteger(value)) ? { invalid: expected } : value
    },
  }
}

function enumField<const T extends readonly (string | number)[], R extends boolean>(allowed: T, required: R): AssessmentField<T[number], R> {
  const numeric = allowed.every(value => typeof value === 'number')
  return {
    kind: 'enum',
    required,
    schema: { type: numeric ? 'number' : 'string', enum: [...allowed] },
    parse: (raw) => {
      const wanted = typeof raw === 'string' ? raw.trim() : raw
      const hit = allowed.find(value => value === wanted || (typeof value === 'number' && parseStrictFiniteNumber(raw) === value))
      return hit === undefined ? { invalid: `one of ${allowed.join(', ')}` } : hit
    },
  }
}

function booleanField<R extends boolean>(required: R): AssessmentField<boolean, R> {
  return {
    kind: 'boolean',
    required,
    schema: { type: 'boolean' },
    // Only real answers count: `Boolean("false")` is true, and an unknown is not a "no".
    parse: raw => raw === true || raw === 'true'
      ? true
      : raw === false || raw === 'false' ? false : { invalid: 'true or false' },
  }
}

function stringField<R extends boolean>(required: R, options: { maxLength?: number } = {}): AssessmentField<string, R> {
  const maxLength = options.maxLength ?? 200
  return {
    kind: 'string',
    required,
    schema: { type: 'string', maxLength },
    parse: raw => typeof raw === 'string' && raw.trim().length <= maxLength
      ? raw.trim()
      : { invalid: `text of at most ${maxLength} characters` },
  }
}

function timestampField<R extends boolean>(required: R): AssessmentField<string, R> {
  return {
    kind: 'timestamp',
    required,
    schema: { type: 'string', description: 'ISO 8601 date or date-time' },
    parse: raw => typeof raw === 'string' && isValidIsoTimestamp(raw) ? raw.trim() : { invalid: 'an ISO 8601 date or date-time' },
  }
}

function positionField<R extends boolean>(required: R): AssessmentField<[number, number], R> {
  return {
    kind: 'array',
    required,
    schema: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 3, description: 'WGS84 position: longitude, latitude (GeoJSON order)' },
    parse: (raw) => {
      const [lon, lat] = Array.isArray(raw) && raw.length <= 3
        ? [parseStrictFiniteNumber(raw[0], { min: -180, max: 180 }), parseStrictFiniteNumber(raw[1], { min: -90, max: 90 })]
        : [null, null]
      return lon === null || lat === null ? { invalid: 'a position as [longitude, latitude]' } : [lon, lat]
    },
  }
}

function arrayField<T, R extends boolean>(item: AssessmentField<T, boolean>, required: R, options: { minItems?: number, maxItems?: number } = {}): AssessmentField<T[], R> {
  const minItems = options.minItems ?? 0
  const maxItems = options.maxItems ?? 200
  return {
    kind: 'array',
    required,
    schema: { type: 'array', items: item.schema, minItems, maxItems },
    parse: (raw) => {
      // Refused rather than cut short: a dropped entry could be the one that matters.
      if (!Array.isArray(raw) || raw.length < minItems || raw.length > maxItems)
        return { invalid: `a list of ${minItems} to ${maxItems} entries` }
      const out: T[] = []
      for (const [index, entry] of raw.entries()) {
        const value = item.parse(entry)
        if (item.kind !== 'json' && isInvalid(value))
          return { invalid: `a list whose entry ${index + 1} is ${value.invalid}` }
        out.push(value as T)
      }
      return out
    },
  }
}

function objectField<F extends AssessmentFields, R extends boolean>(fields: F, required: R): AssessmentField<AssessmentInput<F>, R> {
  return {
    kind: 'object',
    required,
    schema: fieldsSchema(fields),
    parse: (raw) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        return { invalid: 'an object' }
      const parsed = parseAssessmentInput(fields, raw as Record<string, unknown>)
      return parsed.ok ? parsed.input : { invalid: `an object where ${parsed.error}` }
    },
  }
}

/** Any JSON value, handed on as sent: a document that is classified, hashed or signed rather than read. */
function jsonField<R extends boolean>(required: R, description?: string): AssessmentField<unknown, R> {
  return { kind: 'json', required, schema: description ? { description } : {}, parse: raw => raw }
}

/** Fields the answer depends on. Leaving one out refuses the request. */
export const need = {
  number: (options: Omit<NumberOptions, 'integer'> = {}) => numberField(true, options),
  integer: (options: Omit<NumberOptions, 'integer'> = {}) => numberField(true, { ...options, integer: true }),
  oneOf: <const T extends readonly (string | number)[]>(allowed: T) => enumField(allowed, true),
  boolean: () => booleanField(true),
  string: (options?: { maxLength?: number }) => stringField(true, options),
  timestamp: () => timestampField(true),
  position: () => positionField(true),
  array: <T>(item: AssessmentField<T, boolean>, options?: { minItems?: number, maxItems?: number }) => arrayField(item, true, options),
  object: <F extends AssessmentFields>(fields: F) => objectField(fields, true),
  json: (description?: string) => jsonField(true, description),
}

/**
 * Fields the engine can do without: a label, or a reading it reports as "not
 * measured". Use one only when leaving it out cannot make the answer look
 * safer than the evidence. A value that is sent must still be readable.
 */
export const maybe = {
  number: (options: Omit<NumberOptions, 'integer'> = {}) => numberField(false, options),
  integer: (options: Omit<NumberOptions, 'integer'> = {}) => numberField(false, { ...options, integer: true }),
  oneOf: <const T extends readonly (string | number)[]>(allowed: T) => enumField(allowed, false),
  boolean: () => booleanField(false),
  string: (options?: { maxLength?: number }) => stringField(false, options),
  timestamp: () => timestampField(false),
  position: () => positionField(false),
  array: <T>(item: AssessmentField<T, boolean>, options?: { minItems?: number, maxItems?: number }) => arrayField(item, false, options),
  object: <F extends AssessmentFields>(fields: F) => objectField(fields, false),
  json: (description?: string) => jsonField(false, description),
}

function fieldsSchema(fields: AssessmentFields): Record<string, unknown> {
  const required = Object.entries(fields).filter(([, field]) => field.required).map(([key]) => key)
  return {
    type: 'object',
    properties: Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, field.schema])),
    ...(required.length > 0 ? { required } : {}),
  }
}

/** The same fields, with these ones needed: for an operation that is stricter than the list it shares. */
export function requiring(fields: AssessmentFields, ...keys: string[]): AssessmentFields {
  return Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, keys.includes(key) ? { ...field, required: true } : field]))
}

/**
 * Publishes the body of an action that calls `parseAssessmentInput` itself, so
 * the OpenAPI document names the fields it refuses to do without. `rules` says
 * in JSON Schema what turns on another field.
 */
export function publishRequest(path: string, fields: AssessmentFields, rules: Record<string, unknown> = {}): void {
  registerRequestSchema(path, { ...fieldsSchema(fields), ...rules })
}

/**
 * The same for an action that does several things: `key` names the operation,
 * and each has its own fields. The first is what the action does when `key` is
 * left out, unless `keyRequired`.
 */
export function publishOperations(path: string, key: string, operations: Record<string, AssessmentFields>, options: { keyRequired?: boolean } = {}): void {
  registerRequestSchema(path, {
    type: 'object',
    ...(options.keyRequired ? { required: [key] } : {}),
    oneOf: Object.entries(operations).map(([operation, fields], index) => {
      const schema = fieldsSchema(fields) as { properties: Record<string, unknown>, required?: string[] }
      const required = [...(index > 0 || options.keyRequired ? [key] : []), ...(schema.required ?? [])]
      return {
        title: operation,
        type: 'object',
        properties: { ...schema.properties, [key]: { const: operation } },
        ...(required.length > 0 ? { required } : {}),
      }
    }),
  })
}

function isBlank(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === 'string' && value.trim() === '')
}

export type ParsedAssessment<F extends AssessmentFields> =
  | { ok: true, input: AssessmentInput<F> }
  | { ok: false, error: string, missingFields: string[], invalidFields: Record<string, string> }

export function parseAssessmentInput<F extends AssessmentFields>(fields: F, body: Record<string, unknown>): ParsedAssessment<F> {
  const input: Record<string, unknown> = {}
  const missingFields: string[] = []
  const invalidFields: Record<string, string> = {}

  for (const [key, field] of Object.entries(fields)) {
    const raw = Object.hasOwn(body, key) ? body[key] : undefined
    if (isBlank(raw)) {
      if (field.required)
        missingFields.push(key)
      continue
    }
    const value = field.parse(raw)
    if (field.kind !== 'json' && isInvalid(value))
      invalidFields[key] = value.invalid
    else
      input[key] = value
  }

  const problems = [
    ...(missingFields.length > 0 ? [`Required: ${missingFields.join(', ')}.`] : []),
    ...Object.entries(invalidFields).map(([key, expected]) => `${key} must be ${expected}.`),
  ]
  return problems.length > 0
    ? { ok: false, error: problems.join(' '), missingFields, invalidFields }
    : { ok: true, input: input as AssessmentInput<F> }
}

export { AssessmentRefusal }

/** `headers` carries what a signed-in endpoint adds to every answer, such as its API key quota. */
export function assessmentRefusal(problem: { error: string, missingFields?: string[], invalidFields?: Record<string, string> }, headers: Record<string, string> = {}): Response {
  return Response.json({
    ok: false,
    error: problem.error,
    message: problem.error,
    missingFields: problem.missingFields ?? [],
    invalidFields: problem.invalidFields ?? {},
  }, { status: 422, headers: { 'Cache-Control': 'no-store', ...headers } })
}

/**
 * The most text one field of a request can carry. The server refuses a body
 * over 1 MiB (`config/server.ts`), so a higher limit would never be reached.
 */
export const MAX_REQUEST_TEXT = 1_000_000

export function jsonBodyOf(request: RequestInstance): Record<string, unknown> {
  const body = (request as unknown as { jsonBody?: unknown }).jsonBody
  return body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {}
}

/** A JSON body, or a console form's fields: forms send snake_case names, API clients camelCase JSON. */
export function bodyOrForm(request: RequestInstance, names: Record<string, string>): Record<string, unknown> {
  const body = jsonBodyOf(request)
  return { ...body, ...Object.fromEntries(Object.entries(names).map(([key, formName]) => [key, body[key] ?? request.get(formName)])) }
}

export interface AssessmentDefinition<F extends AssessmentFields> {
  name: string
  description: string
  /** The full path the route is served at, e.g. `/api/agronomy/tank-mix`. */
  path: string
  /** Rate-limit bucket. Every calculator allows 60 calls a minute unless `perMinute` says otherwise. */
  limit: string
  perMinute?: number
  fields: F
  /** Ends every refusal, for a check where "no answer" must not read as "go ahead". */
  refusalNote?: string
  /** What the published schema adds where one field turns on another, in JSON Schema. */
  rules?: Record<string, unknown>
  evaluate: (input: AssessmentInput<F>, request: RequestInstance) => unknown
}

export function defineAssessment<const F extends AssessmentFields>(definition: AssessmentDefinition<F>) {
  registerAssessmentSchema(definition.path, { ...fieldsSchema(definition.fields), ...definition.rules })
  return new Action({
    name: definition.name,
    description: definition.description,
    method: 'POST',

    async handle(request: RequestInstance) {
      await rateLimit(definition.limit, definition.perMinute ?? 60).per('minute')
      const refuse = (problem: Parameters<typeof assessmentRefusal>[0]) => assessmentRefusal({
        ...problem,
        error: definition.refusalNote ? `${problem.error} ${definition.refusalNote}` : problem.error,
      })
      const parsed = parseAssessmentInput(definition.fields, jsonBodyOf(request))
      if (!parsed.ok)
        return refuse(parsed)
      try {
        const data = await definition.evaluate(parsed.input, request)
        return data instanceof Response ? data : Response.json({ ok: true, data })
      }
      catch (error) {
        if (error instanceof AssessmentRefusal)
          return refuse({ error: error.message, missingFields: error.missingFields })
        throw error
      }
    },
  })
}
