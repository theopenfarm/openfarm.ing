/**
 * The request-body schemas by path: those of the calculators declared with
 * `defineAssessment`, and those other actions publish. Kept apart from the
 * helper so the OpenAPI builder can read them without loading the router. A
 * schema is there once the action that declares it has been imported, as
 * routes/api.ts does.
 */
const requestSchemas = new Map<string, Record<string, unknown>>()
const calculators = new Set<string>()

export function registerRequestSchema(path: string, schema: Record<string, unknown>): void {
  requestSchemas.set(path, schema)
}

export function registerAssessmentSchema(path: string, schema: Record<string, unknown>): void {
  calculators.add(path)
  registerRequestSchema(path, schema)
}

export function assessmentRequestSchema(path: string): Record<string, unknown> | undefined {
  return requestSchemas.get(path)
}

/** Whether an empty body is refused: a field is required, or one of several alternatives is. */
export function requiresBody(schema: Record<string, unknown> | undefined): boolean {
  if (Array.isArray(schema?.required) && schema.required.length > 0)
    return true
  const alternatives = (schema?.oneOf ?? schema?.anyOf) as Record<string, unknown>[] | undefined
  return alternatives !== undefined && alternatives.every(requiresBody)
}

/** Every calculator's path, for checks that cover them all. */
export function assessmentPaths(): string[] {
  return [...calculators].sort()
}
