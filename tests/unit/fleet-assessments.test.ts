import { describe, expect, it } from 'bun:test'
import { BatteryLifecycleAction } from '../../app/Actions/Fleet/Wave8FleetAction'
import { FarmGovernanceAction, MachineryEfficiencyAction, SwarmRouteAction } from '../../app/Actions/Fleet/Wave10FleetSecurityAction'
import { assessmentRequestSchema } from '../../app/Support/assessment-schemas'
import { buildAdrUn3481Manifest, evaluateBatteryPackSoH } from '../../app/Support/fleet/battery-lifecycle'
import { evaluateMachineryEfficiency } from '../../app/Support/fleet/machinery-efficiency'
import { planSwarmFieldRoute } from '../../app/Support/fleet/swarm-router'
import { evaluateFarmGovernance } from '../../app/Support/security/farm-governance'
import { callAction } from '../support/call-action'

type Calculator = Parameters<typeof callAction>[0]

const pack = {
  packSerial: 'BAT-1', nominalWh: 222, nominalCapacityAh: 10, measuredCapacityAh: 9.3, cycleCount: 72, maxRatedCycles: 300,
  cellInternalResistanceMOhm: 5.1, baselineResistanceMOhm: 4.5, highTempStorageHours: 0, swollenOrDamaged: false,
}
const field = { fieldId: 1, fieldName: 'Near', lat: 48.622, lon: 12.182, hectares: 12 }

/** Every fleet, herding and security calculator, with a request it can answer. */
const calculators: Array<[path: string, action: Calculator, complete: Record<string, unknown>]> = [
  ['/api/fleet/battery-adr', BatteryLifecycleAction, { packs: [pack] }],
  ['/api/fleet/machinery-efficiency', MachineryEfficiencyAction, { machineKind: 'tractor_tillage', wheelSlipPct: 12, currentTirePressureBar: 1.6, fuelLitersPerHa: 14, idleTimePct: 10 }],
  ['/api/fleet/swarm-route', SwarmRouteAction, { dockLat: 48.62, dockLon: 12.18, windFromDeg: 270, hectaresPerBattery: 15, fields: [field] }],
  ['/api/security/governance', FarmGovernanceAction, { harvestShifts: [{ workerName: 'M. Weber', shiftHours: 9, breakMinutes: 45, hoursRestSinceLastShift: 12 }] }],
]

describe('every fleet, herding and security calculator', () => {
  it.each(calculators)('%s refuses an empty request and answers a complete one', async (path, action, complete) => {
    const empty = await callAction(action, {})
    expect(empty.status).toBe(422)
    expect(empty.body.ok).toBe(false)
    const answered = await callAction(action, complete)
    expect(answered.body.error).toBeUndefined()
    expect(answered.status).toBe(200)

    // Each required field on its own is enough to refuse, and is named.
    const required = (assessmentRequestSchema(path)?.required ?? []) as string[]
    for (const key of required) {
      const { [key]: _, ...rest } = complete
      const refused = await callAction(action, rest)
      expect(refused.status, key).toBe(422)
      expect(refused.body.missingFields, key).toContain(key)
    }
  })
})

describe('what an engine does without a figure', () => {
  it('quarantines a battery pack nobody inspected, and approves no empty van', async () => {
    const { swollenOrDamaged: _, ...uninspected } = pack
    expect(evaluateBatteryPackSoH(uninspected as never)).toMatchObject({ roadTransportAllowed: false, status: 'retire_quarantine' })
    expect(evaluateBatteryPackSoH({ ...pack, baselineResistanceMOhm: undefined } as never).roadTransportAllowed).toBe(false)
    expect(buildAdrUn3481Manifest('Van', []).roadTransportApproved).toBe(false)
    expect(buildAdrUn3481Manifest('Van', [pack]).roadTransportApproved).toBe(true)
  })

  it('compares battery wear before rounding it', () => {
    // 2.1999 times the baseline is under the 2.2 limit; 74.96 % health is under the 75 % floor.
    expect(evaluateBatteryPackSoH({ ...pack, baselineResistanceMOhm: 1, cellInternalResistanceMOhm: 2.1999, cycleCount: 0 }).roadTransportAllowed).toBe(true)
    expect(evaluateBatteryPackSoH({ ...pack, measuredCapacityAh: 7.496 })).toMatchObject({ status: 'retire_quarantine', sohPercent: 74.9 })
  })

  it('asks for a combine\'s grain loss, and prices it only with a yield and a price', async () => {
    const combine = { machineKind: 'combine_harvester', wheelSlipPct: 8, currentTirePressureBar: 1.6, fuelLitersPerHa: 14, idleTimePct: 10 } as const
    expect((await callAction(MachineryEfficiencyAction, { ...combine })).body.missingFields).toEqual(['combineGrainLossPct'])
    expect(evaluateMachineryEfficiency({ machineName: 'C', ...combine }).efficiencyScore).toBe(0)
    expect(evaluateMachineryEfficiency({ machineName: 'C', ...combine, combineGrainLossPct: 2 }).combineLossEurPerHa).toBeNull()
    expect(evaluateMachineryEfficiency({ machineName: 'C', ...combine, combineGrainLossPct: 2, expectedYieldTonnesHa: 10, grainPriceEurPerTonne: 200 }).combineLossEurPerHa).toBe(40)
  })

  it('refuses a route it would have to cut short', async () => {
    const route = { dockLat: 48.62, dockLon: 12.18, windFromDeg: 270, hectaresPerBattery: 15 }
    const fields = Array.from({ length: 41 }, (_, i) => ({ ...field, fieldId: i, lat: 48.6 + i / 1000 }))
    expect((await callAction(SwarmRouteAction, { ...route, fields })).body.error).toContain('1 to 40')
    expect(() => planSwarmFieldRoute({ ...route, fields })).toThrow('at most 40 fields and 41 were given')
    expect(planSwarmFieldRoute({ ...route, fields: fields.slice(0, 40) }).orderedFields).toHaveLength(40)
    expect(() => planSwarmFieldRoute({ ...route, fields: [field, { ...field, lat: Number.NaN }] })).toThrow('Field 2')
  })

  it('does not report working hours as compliant when there were none to check', () => {
    expect(evaluateFarmGovernance({ leases: [] }).arbzgCompliant).toBeNull()
    expect(evaluateFarmGovernance({ harvestShifts: [{ workerName: 'W', shiftHours: Number.NaN, breakMinutes: 45, hoursRestSinceLastShift: 12 }] }).arbzgCompliant).toBe(false)
    expect(() => evaluateFarmGovernance({ leases: [{ leaseId: 'L', parcelName: 'P', hectares: 1, annualRentEurHa: 1, leaseEndDateIso: 'soon' }] })).toThrow('cannot be read')
  })
})
