import { describe, expect, test } from 'bun:test'
import de from '../../resources/translations/de.json'
import en from '../../resources/translations/en.json'
import nl from '../../resources/translations/nl.json'
import { scenarioTextKey } from '../../app/Support/security/messages'
import { SECURITY_SCENARIOS, securityPlaygroundRun } from '../../app/Support/security/playground'

/** Every piece of recorded scenario text the playground shows: sensors, zones, passes, masks, rings, map points. */
function recordedText(): string[] {
  const texts = new Set<string>()
  for (const scenario of SECURITY_SCENARIOS) {
    for (const signal of scenario.signals) {
      texts.add(signal.sensorName)
      texts.add(signal.zoneLabel)
    }
    for (const presence of scenario.presences)
      texts.add(presence.label)
    for (const mask of scenario.privacyMasks)
      texts.add(mask.label)
    for (const zone of scenario.quietZones)
      texts.add(zone.label)
    for (const point of scenario.points)
      texts.add(point.label)
    if (scenario.standoffRing)
      texts.add(scenario.standoffRing.label)
  }
  return [...texts]
}

describe('security playground translations', () => {
  test('every recorded scenario text has a translation, and English reads as recorded', () => {
    const missing = recordedText().filter(text => !(scenarioTextKey(text) in en.securityScenarioText))
    expect(missing).toEqual([])
    for (const text of recordedText())
      expect((en.securityScenarioText as Record<string, string>)[scenarioTextKey(text)]).toBe(text)
  })

  test('the English scenario names and briefs are the ones the scenarios carry', () => {
    for (const scenario of SECURITY_SCENARIOS) {
      const copy = (en.securityScenarios as Record<string, { name: string, brief: string }>)[scenario.slug]
      expect(copy).toEqual({ name: scenario.name, brief: scenario.brief })
    }
  })

  test('every subject a scenario reaches has a label', () => {
    const labels = en.enums.securitySubject as Record<string, string>
    for (const scenario of SECURITY_SCENARIOS) {
      const run = securityPlaygroundRun(scenario.slug)!
      expect(labels[run.decision.subject], `${scenario.slug}: ${run.decision.subject}`).toBeDefined()
      for (const signal of scenario.signals.filter(signal => signal.subject))
        expect(labels[String(signal.subject)], `${scenario.slug}: ${signal.subject}`).toBeDefined()
    }
  })

  test('German and Dutch runs show the engine in that language', () => {
    for (const scenario of SECURITY_SCENARIOS) {
      const english = securityPlaygroundRun(scenario.slug, {}, 'en')!
      for (const locale of ['de', 'nl'] as const) {
        const run = securityPlaygroundRun(scenario.slug, {}, locale)!
        expect(run.decision.summary, `${scenario.slug} ${locale}`).not.toBe(english.decision.summary)
        expect(run.decision.platformReason, `${scenario.slug} ${locale}`).not.toBe(english.decision.platformReason)
        expect(run.scenario.name).toBe((locale === 'de' ? de : nl).securityScenarios[scenario.slug as keyof typeof de.securityScenarios].name)
        for (const signal of run.signalsDisplay)
          expect(Object.values(locale === 'de' ? de.securityScenarioText : nl.securityScenarioText)).toContain(signal.sensorName)
      }
      // The decision the engine stores stays English and carries its messages.
      expect(english.decision.messages.summary.key.startsWith('summary')).toBe(true)
    }
  })
})
