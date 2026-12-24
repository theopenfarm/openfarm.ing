import { describe, expect, it } from 'bun:test'
import { evaluateAirspaceGate } from '../../app/Support/security/airspace'
import { assessRfLinkHealth } from '../../app/Support/security/c2-integrity'
import { evaluateDockPreflight } from '../../app/Support/security/dock-safety'
import { missingPreflightSections } from '../../app/Support/security/launch-preflight'
import { assessGnssIntegrity, validateNtripAnchor } from '../../app/Support/security/positioning'
import { READY_FOR_LAUNCH as complete } from '../support/launch-readings'

describe('launch preflight input', () => {
  it('accepts a request that reports every gate', () => {
    expect(missingPreflightSections(complete)).toEqual([])
  })

  it('names every section left out, corrections and rover position included', () => {
    expect(missingPreflightSections({})).toHaveLength(7)
    for (const section of ['gnss', 'rf', 'dock', 'airspace', 'ntrip', 'dronePose', 'roverPose', 'companionDigestSha256']) {
      const { [section as keyof typeof complete]: _omitted, ...rest } = complete
      expect(missingPreflightSections(rest), section).toHaveLength(1)
    }
  })

  it('does not take a position without numbers for a position', () => {
    for (const roverPose of [{}, { xM: null, yM: 1, altitudeAglM: 0 }, { xM: '80', yM: 10, altitudeAglM: 0 }, 'yard'])
      expect(missingPreflightSections({ ...complete, roverPose })).toHaveLength(1)
  })

  it('skips a gate only when the holding says it does not apply', () => {
    const { ntrip: _ntrip, roverPose: _rover, dronePose: _drone, ...rest } = complete
    expect(missingPreflightSections({ ...rest, ntripInUse: false, roverOnSite: false })).toEqual([])
    expect(missingPreflightSections({ ...rest, ntripInUse: 'false', roverOnSite: 0 })).toHaveLength(2)
  })

  it('refuses a correction source that reports no readings', () => {
    const verdict = validateNtripAnchor({} as any)
    expect(verdict.valid).toBe(false)
    expect(verdict.reasons).toHaveLength(5)
  })

  it('clears the aircraft these readings describe', () => {
    expect(assessGnssIntegrity(complete.gnss as any).trusted).toBe(true)
    expect(validateNtripAnchor(complete.ntrip).valid).toBe(true)
    expect(assessRfLinkHealth(complete.rf).flightPermitted).toBe(true)
    expect(evaluateDockPreflight(complete.dock as any).launchPermitted).toBe(true)
    expect(evaluateAirspaceGate(complete.airspace).aerialPermitted).toBe(true)
  })

  it('names every single reading that is missing, null or of the wrong kind', () => {
    for (const section of ['gnss', 'rf', 'dock', 'airspace', 'ntrip'] as const) {
      expect(missingPreflightSections({ ...complete, [section]: {} })).toHaveLength(Object.keys(complete[section]).length)
      for (const name of Object.keys(complete[section])) {
        const { [name]: _left, ...others } = complete[section] as Record<string, unknown>
        const wrong: unknown[] = ['nearestMannedTrafficDistanceKm', 'nearestLightningKm'].includes(name) ? ['far', -1, Number.NaN] : [null, {}, Number.NaN]
        for (const values of [others, ...wrong.map(value => ({ ...others, [name]: value }))]) {
          const missing = missingPreflightSections({ ...complete, [section]: values })
          expect(missing, `${section}.${name}`).toHaveLength(1)
          expect(missing[0]).toContain(`"${section}.${name}"`)
        }
      }
    }
  })

  it('does not take "false" or 0 for a flag, nor a negative age or distance', () => {
    expect(missingPreflightSections({ ...complete, dock: { ...complete.dock, cabinetTamperSwitchOpen: 'false' } })).toHaveLength(1)
    expect(missingPreflightSections({ ...complete, rf: { ...complete.rf, wireguardPrimaryUp: 1 } })).toHaveLength(1)
    expect(missingPreflightSections({ ...complete, airspace: { ...complete.airspace, notamFeedAgeMinutes: -5 } })).toHaveLength(1)
  })

  it('counts a discrepancy whichever way it points', () => {
    for (const reading of ['velocityInnovationMs', 'altitudeInnovationM', 'positionJumpM']) {
      for (const value of [-10, 10])
        expect(assessGnssIntegrity({ ...complete.gnss, [reading]: value } as any).spoofSuspected, `${reading} ${value}`).toBe(true)
    }
    expect(validateNtripAnchor({ ...complete.ntrip, anchorDriftM: -3 }).valid).toBe(false)
  })

  it('takes a close aircraft of unknown altitude for a low one', () => {
    const near = { ...complete.airspace, nearestMannedTrafficDistanceKm: 0.5 }
    expect(evaluateAirspaceGate(near).immediateDescendYield).toBe(true)
    expect(evaluateAirspaceGate(near).reasons[0]).toContain('unknown altitude')
    expect(evaluateAirspaceGate({ ...near, nearestMannedTrafficAltitudeAglM: 2400 }).aerialPermitted).toBe(true)
  })
})
