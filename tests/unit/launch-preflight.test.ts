import { describe, expect, it } from 'bun:test'
import { missingPreflightSections } from '../../app/Support/security/launch-preflight'
import { validateNtripAnchor } from '../../app/Support/security/positioning'

const complete = {
  gnss: { horizontalAccuracyM: 0.02 },
  rf: { rssiDbm: -60 },
  dock: { stateOfChargePct: 90 },
  airspace: { notamActive: false },
  ntrip: { casterUrl: 'ntrips://caster.example' },
  dronePose: { xM: 0, yM: 0, altitudeAglM: 0 },
  roverPose: { xM: 80, yM: 10, altitudeAglM: 0 },
  flightControllerDigestSha256: 'a'.repeat(64),
  companionDigestSha256: 'a'.repeat(64),
}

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
})
