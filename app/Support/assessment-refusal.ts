/**
 * Raised by an engine, or by an action's `evaluate`, when the figures are
 * readable one by one but cannot be assessed together. Kept apart from the
 * endpoint helper so an engine can raise it without loading the router; it is
 * a RangeError, so callers that already handle those still do.
 */
export class AssessmentRefusal extends RangeError {
  readonly missingFields: string[]

  /** `missingFields` names inputs this particular case needs, e.g. by facility kind. */
  constructor(message: string, missingFields: string[] = []) {
    super(message)
    this.name = 'AssessmentRefusal'
    this.missingFields = missingFields
  }
}

/**
 * Refuses a case that turns on facts nobody gave, naming them: `because` says
 * what makes them count here, e.g. "treated seed is sown".
 */
export function requireFacts(because: string, facts: Record<string, unknown>): void {
  const missing = Object.keys(facts).filter(name => facts[name] === undefined || facts[name] === null || facts[name] === '')
  if (missing.length > 0)
    throw new AssessmentRefusal(`Required: ${missing.join(', ')}, because ${because}.`, missing)
}
