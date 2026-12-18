import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { evaluateBiodiversityHedgerow } from '../../Support/agronomy/biodiversity-hedgerow'
import { evaluateFarmSuccessionDscr } from '../../Support/agronomy/farm-succession-dscr'
import { evaluateGypsumLime } from '../../Support/agronomy/gypsum-lime'
import { evaluateManureSeparator } from '../../Support/agronomy/manure-separator'
import { evaluateSoftFruitTunnel } from '../../Support/agronomy/soft-fruit-tunnel'

function getBody(request: RequestInstance): Record<string, any> {
  return (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
}

export const GypsumLimeAction = new Action({
  name: 'GypsumLimeAction',
  description: 'Prescribe variable-rate agricultural gypsum (CaSO4), dolomite, or burnt lime for subsoil acidity/sodicity',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-gypsum-lime', 60).per('minute')
    const body = getBody(request)
    const data = evaluateGypsumLime({
      soilTexture: (body.soilTexture ?? 'loam') as 'sand' | 'loam' | 'clay',
      subsoilPh: Number(body.subsoilPh ?? 5.4),
      exchangeableSodiumPct: Number(body.exchangeableSodiumPct ?? 2.5),
      caToMgRatio: Number(body.caToMgRatio ?? 6.5),
      cecMeqPer100g: Number(body.cecMeqPer100g ?? 16),
    })
    return Response.json({ ok: true, data })
  },
})

export const SoftFruitTunnelAction = new Action({
  name: 'SoftFruitTunnelAction',
  description: 'Monitor polytunnel heat sterility, Botrytis cinerea humidity pressure, and picker-crew staffing',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-soft-fruit', 60).per('minute')
    const body = getBody(request)
    const data = evaluateSoftFruitTunnel({
      crop: (body.crop ?? 'strawberry') as 'strawberry' | 'raspberry' | 'blueberry',
      tunnelAreaHectares: Number(body.tunnelAreaHectares ?? 2.5),
      peakDayTempC: Number(body.peakDayTempC ?? 26),
      nightRelativeHumidityPct: Number(body.nightRelativeHumidityPct ?? 84),
      nightLeafDewHours: Number(body.nightLeafDewHours ?? 4),
      expectedFlushKgPerHa: Number(body.expectedFlushKgPerHa ?? 950),
      pickerProductivityKgPerHour: body.pickerProductivityKgPerHour !== undefined ? Number(body.pickerProductivityKgPerHour) : undefined,
      shiftHours: body.shiftHours !== undefined ? Number(body.shiftHours) : 7,
    })
    return Response.json({ ok: true, data })
  },
})

export const ManureSeparatorAction = new Action({
  name: 'ManureSeparatorAction',
  description: 'Partition raw slurry/digestate into exportable P-rich solid cake and N-rich liquid fraction',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-manure-separator', 60).per('minute')
    const body = getBody(request)
    const data = evaluateManureSeparator({
      rawSlurryM3: Number(body.rawSlurryM3 ?? 2400),
      rawDryMatterPct: Number(body.rawDryMatterPct ?? 8.5),
      rawTotalNKgPerM3: Number(body.rawTotalNKgPerM3 ?? 4.8),
      rawP2o5KgPerM3: Number(body.rawP2o5KgPerM3 ?? 2.1),
      separatorType: (body.separatorType ?? 'decanter_centrifuge') as 'screw_press' | 'decanter_centrifuge',
      holdingPhosphorusSurplusKgP2o5: Number(body.holdingPhosphorusSurplusKgP2o5 ?? 3200),
    })
    return Response.json({ ok: true, data })
  },
})

export const BiodiversityHedgerowAction = new Action({
  name: 'BiodiversityHedgerowAction',
  description: 'Enforce German BNatSchG §39 hedgerow pruning ban, CAP OZ 1a share, and pollinator corridor connectivity',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-biodiversity', 60).per('minute')
    const body = getBody(request)
    const data = evaluateBiodiversityHedgerow({
      arableHectares: Number(body.arableHectares ?? 120),
      nonProductiveFlowerStripAndHedgeHa: Number(body.nonProductiveFlowerStripAndHedgeHa ?? 5.4),
      maxDistanceBetweenHabitatsM: Number(body.maxDistanceBetweenHabitatsM ?? 240),
      plannedPruningMonth: Number(body.plannedPruningMonth ?? 11),
      pruningScope: (body.pruningScope ?? 'heavy_coppice_or_removal') as 'light_form_trim' | 'heavy_coppice_or_removal',
    })
    return Response.json({ ok: true, data })
  },
})

export const FarmSuccessionDscrAction = new Action({
  name: 'FarmSuccessionDscrAction',
  description: 'Run Hofuebergabe generational handover DSCR stress test (-20% EBITDA / +200 bps) and Altenteil check',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-succession-dscr', 60).per('minute')
    const body = getBody(request)
    const data = evaluateFarmSuccessionDscr({
      annualEbitdaEur: Number(body.annualEbitdaEur ?? 220_000),
      annualDebtPrincipalEur: Number(body.annualDebtPrincipalEur ?? 65_000),
      totalDebtBalanceEur: Number(body.totalDebtBalanceEur ?? 850_000),
      currentInterestRatePct: Number(body.currentInterestRatePct ?? 3.8),
      annualAltenteilAnnuityEur: Number(body.annualAltenteilAnnuityEur ?? 24_000),
      annualFamilyLivingDrawEur: Number(body.annualFamilyLivingDrawEur ?? 42_000),
    })
    return Response.json({ ok: true, data })
  },
})

export default GypsumLimeAction
