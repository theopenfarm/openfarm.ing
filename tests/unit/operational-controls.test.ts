import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { recordFieldSprayLockout, listFieldSprayLockouts } from '../../app/Support/agronomy/phi-rei-lockout'
import { registerWaterPermit, recordWaterAbstraction } from '../../app/Support/agronomy/water-permit'
import { computeFieldGrossMargin } from '../../app/Support/agronomy/gross-margin'
import { evaluateGrainHedging } from '../../app/Support/agronomy/grain-hedging'
import { calculateAgronomicRoi, computeSustainabilityLedger } from '../../app/Support/agronomy/sustainability'
import { createContractorTicket, completeContractorTicket, contractorTicketsToCsv } from '../../app/Support/fleet/contractor-tickets'
import { aircraftGrounded, analyzeAndRecordFlightBlackbox, launchHold, releaseGrounding } from '../../app/Support/fleet/flight-blackbox'
import { getScheduledJobHeartbeats } from '../../app/Support/notifications/dispatcher'
import { recordScheduledJobFailure } from '../../app/Support/notifications/job-failure'
import { recordVeterinaryTreatment } from '../../app/Support/herding/veterinary-withdrawal'
import { waitingPeriodEvents } from '../../app/Support/waiting-periods'
import { recordAiActDecision, reviewAiActDecision, summarizeAiActGovernance, listHoldingAiDecisions } from '../../app/Support/security/ai-act-ledger'
import { evaluateHoldingComplianceWatchdog } from '../../app/Jobs/RunWave9ComplianceWatchdog'
import { configureOperationalStorePath, opsKvSet } from '../../app/Support/sqlite-kv'

test('small permits and millilitre readings reconcile across retries and seasons', () => {
  const scope = { farmId: 9993, seasonYear: 2025, permitId: 'TEST' }
  const draw = { ...scope, addVolumeM3: 0.0004, eventId: '0' }
  expect(() => recordWaterAbstraction(draw)).toThrow()
  registerWaterPermit({ ...scope, annualLimitM3: 0.5, sourceName: 'Well' })
  expect(recordWaterAbstraction({ ...draw, eventId: 'bad', addVolumeM3: 0.75 }).allowed).toBe(false)
  for (let i = 0; i < 10; i++)
    recordWaterAbstraction({ ...draw, eventId: String(i) })
  expect(recordWaterAbstraction({ ...draw, eventId: '9' }).permit.usedM3).toBe(0.004)
  expect(() => recordWaterAbstraction({ ...draw, addVolumeM3: 1 })).toThrow()
  recordWaterAbstraction({ ...draw, eventId: 'end', addVolumeM3: 0.496 })
  const alerts = (year: number) => evaluateHoldingComplianceWatchdog(scope.farmId, Date.UTC(year, 1)).filter(f => f.category === 'water_permit')
  expect(alerts(2025)[0]?.message).toContain('2025')
  expect(alerts(2026)).toHaveLength(0)
})

test('the watchdog reports dates it cannot read instead of passing them', () => {
  const farmId = 99_224
  opsKvSet('tamg_vet_withdrawals', `${farmId}:1`, [{ administeredAt: '2026-05-01T08:00:00Z', milkClearedAt: 'soon', meatClearedAt: '2026-05-20T08:00:00Z' }], null)
  opsKvSet('edge_enroll_dev', `farm:${farmId}:cam-7`, { deviceId: 'cam-7', farmId, status: 'active', enrolledAt: 'unknown' }, null)
  const findings = evaluateHoldingComplianceWatchdog(farmId, Date.UTC(2026, 5, 1))
  expect(findings.find(f => f.category === 'tamg_withdrawal')).toMatchObject({ severity: 'critical' })
  expect(findings.find(f => f.category === 'edge_key_age')).toMatchObject({ severity: 'critical' })
})

test('quotes, cancellations, review and payable work stay separate', () => {
  const ticket = () => createContractorTicket({ farmId: 991, contractorName: 'C', fieldName: 'F', taskKind: 'harvesting', plannedHectares: 20, rateEurPerHa: 30 })
  const finish = (actualHectares: number, windDeclared = true) => completeContractorTicket({ farmId: 991, ticketId: ticket().ticketId, actualHectares, geofenceDeclared: true, windDeclared, declaredBy: 'owner@farm.test' })!
  const quote = ticket()
  expect(quote.totalEur).toBeNull()
  expect(finish(0).status).toBe('cancelled')
  expect(finish(23).status).toBe('review')
  expect(finish(20, false).totalEur).toBeNull()
  const done = finish(21)
  expect(done.totalEur).toBe(630)
  const csv = contractorTicketsToCsv([quote, done])
  expect(csv).toContain('wind_declared')
  expect(csv).toContain('quoted_eur')
  expect(csv).toContain('630')
})

test('forecasts preserve downside, zero savings, small gains and precise inventory limits', () => {
  const base = { crop: 'Wheat', hectares: 10, expectedYieldTonnesHa: 10, marketPriceEurPerTonne: 100, seedCostEurHa: 5,
    blanketFertiliserEurHa: 0, blanketMachineryFuelEurHa: 0, blanketPlantProtectionEurHa: 100, targetedAreaShare: 1, droneServiceCostEurHa: 0 }
  const loss = computeFieldGrossMargin({ ...base, expectedYieldUpliftPercent: -5 })
  expect(loss.chemicalSavingsEurHa).toBe(0)
  expect(loss.marginGainEurHa).toBe(-50)
  expect(loss.breakEvenHectaresForOwnDock).toBeNull()
  expect(computeFieldGrossMargin({ ...base, expectedYieldUpliftPercent: 0.1 }).breakEvenHectaresForOwnDock).toBe(12000)
  const roi = calculateAgronomicRoi({ hectares: 100, annualInputSpendEurHa: 100, expectedSavingsShare: 0, annualSecurityLossAvoidedEur: 0 })
  expect(roi.annualInputSavingsEur).toBe(0)
  expect(roi.recommendedTier).toBe('defer')
  expect(() => calculateAgronomicRoi({ hectares: 0 })).toThrow()
  // No benefit is assumed that nobody entered, and running costs come off before the price is paid back.
  const plain = calculateAgronomicRoi({ hectares: 200, annualInputSpendEurHa: 100, expectedSavingsShare: 0.5 })
  expect(plain.totalAnnualBenefitEur).toBe(10_000)
  expect(plain.ownedDockPaybackMonths).toBe(72)
  expect(plain.ofr1RoverPaybackMonths).toBeNull()
  // Equipment that never pays back is not suggested, however large the holding.
  const thin = calculateAgronomicRoi({ hectares: 250, annualInputSpendEurHa: 40, expectedSavingsShare: 0.5 })
  expect(thin.ownedDockPaybackMonths).toBeNull()
  expect(thin.recommendedTier).toBe('scout_service')
  for (const isPreHarvest of [true, false]) {
    const input = { commodity: 'corn' as const, expectedHarvestTonnes: 1000, alreadyForwardSoldTonnes: isPreHarvest ? 649 : 999,
      proposedNewSaleTonnes: 1, matifFuturesEurPerTonne: 200, regionalBasisEurPerTonne: 1, breakEvenCostEurPerTonne: 190, isPreHarvest, initialMarginPct: 12 }
    expect(evaluateGrainHedging(input).washoutOverHedgeRisk).toBe(false)
    expect(evaluateGrainHedging({ ...input, proposedNewSaleTonnes: 1.4 }).washoutOverHedgeRisk).toBe(true)
  }
})

test('no scouting earns no savings, and no unsprayed share earns an eco-scheme', () => {
  const base = { farmName: 'F', totalHectares: 100, scoutedHectares: 100, treatedHectares: 60, detectionsTotal: 0, detectionsTreated: 0, seasonNitrogenKgHa: 90, nitrogenRequirementKgHa: 160 }
  // No German eco-scheme pays for the share left unsprayed, so the ledger claims none.
  const ledger = computeSustainabilityLedger(base)
  expect(ledger.unsprayedSharePercent).toBe(40)
  expect(`${Object.keys(ledger)} ${ledger.csvRows}`).not.toMatch(/eco.?scheme/i)
  const empty = computeSustainabilityLedger({ ...base, scoutedHectares: 0, treatedHectares: 0 })
  expect(empty.inputCostSavedEur).toBe(0)
})

test('traffic cannot erase pending reviews, expired history or aircraft holds', () => {
  const farmId = 9994
  const ai = { farmId, modelId: 'A', modelVersion: '1', domain: 'disease_forecast' as const, riskTier: 'high_risk' as const,
    inputFeatures: { wind: 3 }, confidence: 0.9, sensorAgeMinutes: 5, recommendation: 'Inspect' }
  const pending = recordAiActDecision(ai)
  expect(recordAiActDecision({ ...ai, confidence: Number.NaN }).status).toBe('fallback_manual')
  expect(() => recordAiActDecision({ ...ai, inputFeatures: {} })).toThrow()
  for (let i = 0; i < 201; i++)
    recordAiActDecision({ ...ai, riskTier: 'minimal' })
  const review = { farmId, decisionId: pending.id, reviewer: 'operator' }
  expect(reviewAiActDecision({ ...review, verdict: 'approve' as any }).ok).toBe(false)
  expect(summarizeAiActGovernance(farmId).pendingHumanReview).toBe(1)
  expect(listHoldingAiDecisions(farmId, 50, 200).at(-1)?.id).toBe(pending.id)
  expect(reviewAiActDecision({ ...review, verdict: 'overridden' }).ok).toBe(true)
  const flight = { farmId, assetSerial: 'A', missionPurpose: 'survey', durationMinutes: 10, maxCellVoltageSagV: 0.1, maxMotorTempDeltaC: 1,
    rmsVibrationMs2: 1, rtkFixLossPercent: 0, minBatteryReservePercent: 40, flownAt: new Date().toISOString() }
  const hold = analyzeAndRecordFlightBlackbox(flight)
  expect(hold.complete).toBe(false)
  for (let i = 0; i < 101; i++)
    analyzeAndRecordFlightBlackbox({ ...flight, flightId: String(i) })
  expect(aircraftGrounded(farmId, 'A')).toBe(true)
  // The grounded aircraft may not launch, nor one nobody named; another may.
  expect(launchHold(farmId, 'A')?.status).toBe(409)
  expect(launchHold(farmId, '')?.status).toBe(422)
  expect(launchHold(farmId, 'B')).toBeNull()
  const inspector = { id: 1, label: 'owner@farm.test' }
  const evidence = 'Props replaced, motors run up, logs read clean.'
  expect(releaseGrounding(farmId, 'B', hold.logId, inspector, evidence)).toEqual({ ok: false, reason: 'no_such_hold' })
  // A word is not an inspection, an essay is refused whole rather than cut, and somebody has to sign it.
  expect(releaseGrounding(farmId, 'A', hold.logId, inspector, 'ok')).toEqual({ ok: false, reason: 'evidence_too_short' })
  expect(releaseGrounding(farmId, 'A', hold.logId, inspector, 'x'.repeat(1001))).toEqual({ ok: false, reason: 'evidence_too_long' })
  expect(releaseGrounding(farmId, 'A', hold.logId, { id: 1, label: ' ' }, evidence)).toEqual({ ok: false, reason: 'no_inspector' })
  expect(aircraftGrounded(farmId, 'A')).toBe(true)
  expect(releaseGrounding(farmId, 'A', hold.logId, inspector, evidence)).toEqual({ ok: true })
  expect(releaseGrounding(farmId, 'A', hold.logId, inspector, evidence)).toEqual({ ok: false, reason: 'already_released' })
  expect(aircraftGrounded(farmId, 'A')).toBe(false)
  expect(launchHold(farmId, 'A')).toBeNull()
  expect(launchHold(farmId, '')).toBeNull()
  for (let i = 0; i < 15; i++)
    recordFieldSprayLockout({ farmId, fieldId: 1, productName: String(i), reiHours: 24, grazingBanDays: 14, phiDays: 21, sprayedAt: new Date(Date.now() - 60 * 86400000).toISOString() })
  expect(listFieldSprayLockouts(farmId, 1)).toHaveLength(15)
})

test('a failed job marks its heartbeat, and a broken store never replaces the job\'s own error', () => {
  const dir = mkdtempSync(join(tmpdir(), 'job-failure-'))
  try {
    configureOperationalStorePath(join(dir, 'test.db'))
    recordScheduledJobFailure('RunRetentionSweep', 'retention:sweep', new Error('disk full'))
    expect(getScheduledJobHeartbeats()).toMatchObject([{ jobName: 'RunRetentionSweep', status: 'failed', detail: 'disk full' }])
    // A directory cannot be opened as a database, so the heartbeat cannot be written.
    configureOperationalStorePath(dir)
    expect(() => recordScheduledJobFailure('RunRetentionSweep', 'retention:sweep', new Error('disk full'))).not.toThrow()
  }
  finally {
    configureOperationalStorePath(null)
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the calendar says when the last waiting period of a field or herd ends, without naming products', () => {
  const farmId = 9994
  const now = Date.now()
  const daysAgo = (days: number) => new Date(now - days * 86400000).toISOString()
  recordFieldSprayLockout({ farmId, fieldId: 1, fieldName: 'Long Acre', productName: 'Secret Mix', sprayedAt: daysAgo(1), reiHours: 48, grazingBanDays: 7, phiDays: 14 })
  recordFieldSprayLockout({ farmId, fieldId: 1, fieldName: 'Long Acre', productName: 'Secret Mix', sprayedAt: daysAgo(3), reiHours: 24, grazingBanDays: 7, phiDays: 35 })
  recordVeterinaryTreatment({ farmId, herdId: 2, herdName: 'Dairy', productName: 'Secret Drug', treatedHeadCount: 1, totalHerdHeadCount: 10, treatmentDays: 1, administeredAt: daysAgo(6), milkWithdrawalDays: 2, meatWithdrawalDays: 10 })
  const events = waitingPeriodEvents(farmId, now)
  const inDays = Object.fromEntries(events.map(e => [e.summary, Math.round((Date.parse(e.startsAt) - now) / 86400000)]))
  expect(inDays).toEqual({ 'Entry allowed again: Long Acre': 1, 'Grazing allowed again: Long Acre': 6, 'Harvest allowed again: Long Acre': 32, 'Meat waiting period ends: Dairy': 5 })
  expect(JSON.stringify(events)).not.toContain('Secret')
  expect(waitingPeriodEvents(9995, now)).toEqual([])
})
