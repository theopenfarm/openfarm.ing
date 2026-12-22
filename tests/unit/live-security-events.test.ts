import { describe, expect, test } from 'bun:test'
import { describeLiveEvent, describeRefusal } from '../../resources/functions/console-helpers'

const labels = {
  events: { 'incident.created': 'New incident', 'security.mode_changed': 'Security mode changed', 'emergency.halt': 'Emergency halt' },
  threats: { theft_fuel: 'Fuel theft' },
  severities: { critical: 'Critical' },
  modes: { night_armed: 'Night armed' },
  fallback: 'Live event',
}

describe('a live security event reads as a sentence, never as its raw body', () => {
  test('an incident names its threat, severity and zone', () => {
    const raw = JSON.stringify({ id: 7, farm_id: 1, threat_kind: 'theft_fuel', severity: 'critical', zone_label: 'Diesel tank', summary: 'CRITICAL theft fuel', fused_triggers: '[]' })
    expect(describeLiveEvent('incident.created', raw, labels)).toBe('New incident: Fuel theft · Critical · Diesel tank')
  })

  test('a mode change names the new mode', () => {
    expect(describeLiveEvent('security.mode_changed', JSON.stringify({ security_mode: 'night_armed' }), labels)).toBe('Security mode changed: Night armed')
  })

  test('an unknown event, or a body that is not JSON, still shows only labels', () => {
    expect(describeLiveEvent('emergency.halt', 'not json', labels)).toBe('Emergency halt')
    expect(describeLiveEvent('something.else', JSON.stringify({ secret: 'x' }), labels)).toBe('Live event')
    expect(describeLiveEvent('incident.created', JSON.stringify({ threat_kind: 'unheard_of' }), labels)).toBe('New incident')
  })
})

describe('a refused request is explained in the page\'s language', () => {
  const refusal = { codes: { lone_worker_safety_blocked: 'Wear the gas monitor.' }, signedOut: 'Signed out.', notAllowed: 'Not your role.', invalid: 'Check the entries.', tooMany: 'Wait.', failed: 'Failed ({status}).' }

  test('the reason is kept where it matters, and the server\'s English never shows', () => {
    const payload = { code: 'lone_worker_safety_blocked', detail: 'Personal H2S/CO2 gas monitor is mandatory for solo slurry-pit or silo work.' }
    expect(describeRefusal(422, payload, refusal)).toBe('Wear the gas monitor.')
    expect(describeRefusal(422, { code: 'constructor', message: 'Bad input' }, refusal)).toBe('Check the entries.')
    expect([401, 403, 429, 503].map(status => describeRefusal(status, { message: 'English' }, refusal))).toEqual(['Signed out.', 'Not your role.', 'Wait.', 'Failed (503).'])
    expect(describeRefusal(500, null, refusal)).toBe('Failed (500).')
  })
})
