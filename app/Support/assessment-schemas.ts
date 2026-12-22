/**
 * The request-body schemas of the calculators declared with
 * `defineAssessment`, by path. Kept apart from the helper so the OpenAPI
 * builder can read them without loading the router. A schema is there once
 * the action that declares it has been imported, as routes/api.ts does.
 */
const requestSchemas = new Map<string, Record<string, unknown>>()

export function registerAssessmentSchema(path: string, schema: Record<string, unknown>): void {
  requestSchemas.set(path, schema)
}

export function assessmentRequestSchema(path: string): Record<string, unknown> | undefined {
  return requestSchemas.get(path)
}

/** Every declared path, for checks that cover them all. */
export function assessmentPaths(): string[] {
  return [...requestSchemas.keys()].sort()
}
