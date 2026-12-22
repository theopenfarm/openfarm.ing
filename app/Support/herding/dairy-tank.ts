import { checkVeterinaryDispatchClearance } from './veterinary-withdrawal'

/**
 * Cold-Chain Dairy Bulk-Tank Quality & Tanker Pickup Gate (EU Reg. 853/2004).
 *
 * Evaluates somatic cell count (SCC), total bacterial count (TBC), freezing point
 * (water adulteration check), the storage temperature of Reg. 853/2004 Annex III
 * Section IX Chapter I Part II.B (cooled immediately after milking to at most
 * 8 C when collected daily, 6 C when not; no limit for milk processed within
 * 2 h of milking), and active TAMG veterinary milk withdrawal locks.
 */

export interface DairyBulkTankInput {
  farmId: number
  herdId: number
  tankId: string
  volumeLiters: number
  tankTempC: number
  minutesSinceMilkingEnd: number
  /** Cell count of this one sample. */
  somaticCellCountPerMl: number
  /** Plate count of this one sample. */
  totalBacterialCountPerMl: number
  /** Rolling geometric average over three months, at least one sample a month. The 400,000/mL limit applies to this. */
  somaticCellAverage3MonthsPerMl?: number
  /** Rolling geometric average over two months, at least two samples a month. The 100,000/mL limit applies to this. */
  plateCountAverage2MonthsPerMl?: number
  /** When the authority was first told that an average is over its limit. */
  limitBreachNotifiedAtIso?: string
  freezingPointC?: number // pure raw milk <= -0.515 C (higher signals wash water); optional advisory when omitted
  checkedAtIso?: string
  sampledAtIso: string
  /** Milk is collected every day (8 C limit) rather than every other day or less often (6 C). Unknown is held to 6 C. */
  dailyCollection?: boolean
  /** The milk goes to processing within 2 h of milking, which Reg. 853/2004 exempts from the cooling requirement. */
  processedWithinTwoHours?: boolean
}

export interface DairyPickupVerdict {
  tankId: string
  clearedForDairyTanker: boolean
  qualityGrade: 'unknown' | 'grade_s_bonus' | 'grade_1_standard' | 'penalty_warning' | 'rejected_do_not_collect'
  tamgMilkCleared: boolean
  blocks: string[]
  advisories: string[]
}

/**
 * Reg. 853/2004 Annex III Section IX Chapter I Part III.3 limits the rolling
 * geometric average, not one sample. A breached average does not stop collection
 * at once: the authority is told, and delivery is suspended when the breach is
 * not corrected within three months of that (Reg. 2019/627 Art. 50).
 */
function judgeRollingLimit(label: string, sample: number, average: number | undefined, limit: number, window: string, notifiedAtIso: string | undefined, checkMs: number): { block: boolean, message: string } | null {
  if (average !== undefined && average > limit) {
    const notifiedMs = Date.parse(notifiedAtIso ?? '')
    if (!Number.isFinite(notifiedMs) || notifiedMs > checkMs)
      return { block: true, message: `${label} ${window} average ${average}/mL is over the ${limit}/mL limit of Reg. 853/2004. Tell the authority, and record the date before the milk is collected.` }
    const deadline = new Date(notifiedMs)
    deadline.setUTCMonth(deadline.getUTCMonth() + 3)
    const until = deadline.toISOString().slice(0, 10)
    if (checkMs > deadline.getTime())
      return { block: true, message: `${label} ${window} average ${average}/mL is still over the ${limit}/mL limit of Reg. 853/2004, and the three months to correct it ended on ${until}. Delivery is suspended.` }
    return { block: false, message: `${label} ${window} average ${average}/mL is over the ${limit}/mL limit of Reg. 853/2004. Correct it by ${until}, or delivery is suspended.` }
  }
  if (sample > limit) {
    return {
      block: false,
      message: average === undefined
        ? `${label} ${sample}/mL in this sample is over ${limit}/mL. The Reg. 853/2004 limit applies to the ${window} rolling average, which was not given: check it.`
        : `${label} ${sample}/mL in this sample is over ${limit}/mL. The ${window} average (${average}/mL) is still within the Reg. 853/2004 limit.`,
    }
  }
  return null
}

export function evaluateDairyTankPickup(input: DairyBulkTankInput): DairyPickupVerdict {
  const blocks: string[] = []
  const advisories: string[] = []

  const fpProvided = input.freezingPointC !== undefined && input.freezingPointC !== null
  const fp = fpProvided ? input.freezingPointC : undefined
  const averages = [input.somaticCellAverage3MonthsPerMl, input.plateCountAverage2MonthsPerMl]
  const sampleMs = Date.parse(input.sampledAtIso ?? '')
  const checkMs = Date.parse(input.checkedAtIso ?? new Date().toISOString())
  const numericsOk = [
    input.volumeLiters,
    input.tankTempC,
    input.minutesSinceMilkingEnd,
    input.somaticCellCountPerMl,
    input.totalBacterialCountPerMl,
  ].every(v => typeof v === 'number' && Number.isFinite(v))
    && (!fpProvided || (typeof fp === 'number' && Number.isFinite(fp) && fp >= -2.0 && fp <= 0.5))
    && averages.every(v => v === undefined || (typeof v === 'number' && Number.isFinite(v) && v >= 0))
    && input.volumeLiters > 0 && typeof input.tankId === 'string' && Boolean(input.tankId.trim())
    && Number.isFinite(sampleMs) && Number.isFinite(checkMs)
    && sampleMs <= checkMs && sampleMs >= checkMs - input.minutesSinceMilkingEnd * 60000
    && input.minutesSinceMilkingEnd >= 0
    && input.somaticCellCountPerMl >= 0
    && input.totalBacterialCountPerMl >= 0

  const vet = checkVeterinaryDispatchClearance(input.farmId, input.herdId, 'milk_delivery', input.checkedAtIso)
  if (!vet.cleared) {
    blocks.push(`TAMG Milk Withdrawal Active: ${vet.activeTreatments[0]?.productName ?? 'veterinary medicine'} blocks milk collection until ${vet.blockedUntil}.`)
  }

  if (!numericsOk) {
    blocks.push('Verify the tank ID, sample time since milking, volume, temperature, SCC, TBC and the optional averages and freezing point.')
    return {
      tankId: String(input.tankId ?? '').trim(),
      clearedForDairyTanker: false,
      qualityGrade: 'unknown',
      tamgMilkCleared: vet.cleared,
      blocks,
      advisories,
    }
  }

  const cellLimit = judgeRollingLimit('SCC', input.somaticCellCountPerMl, input.somaticCellAverage3MonthsPerMl, 400_000, 'three-month', input.limitBreachNotifiedAtIso, checkMs)
  const plateLimit = judgeRollingLimit('TBC', input.totalBacterialCountPerMl, input.plateCountAverage2MonthsPerMl, 100_000, 'two-month', input.limitBreachNotifiedAtIso, checkMs)
  for (const verdict of [cellLimit, plateLimit]) {
    if (verdict?.block)
      blocks.push(verdict.message)
    else if (verdict)
      advisories.push(verdict.message)
  }

  if (!fpProvided)
    advisories.push('Cryoscope freezing point was omitted: verify CIP wash-water drain check before tanker transfer.')
  else if (fp! > -0.515)
    blocks.push(`Freezing point ${fp} C (> -0.515 C) indicates possible CIP wash-water dilution in bulk tank.`)

  const storageLimitC = input.dailyCollection === true ? 8.0 : 6.0
  const exemptForProcessing = input.processedWithinTwoHours === true && input.minutesSinceMilkingEnd < 120
  if (input.dailyCollection === undefined)
    advisories.push('Collection frequency not given: held to the 6.0 C limit for milk not collected daily; milk collected every day may be up to 8.0 C.')
  if (exemptForProcessing)
    advisories.push(`No storage temperature applies: the milk is processed within 2 h of milking (Reg. 853/2004 Annex III Section IX Chapter I Part II.B point 3).`)
  else if (input.tankTempC > storageLimitC)
    blocks.push(`Cold-chain breach: tank temp ${input.tankTempC} C exceeds the ${storageLimitC.toFixed(1)} C Reg. 853/2004 limit for milk collected ${input.dailyCollection === true ? 'daily' : 'less often than daily'}.`)
  else if (input.tankTempC > 4.5)
    advisories.push(`Tank temp ${input.tankTempC} C is legal but above optimal 4.0 C dairy storage target.`)

  let qualityGrade: DairyPickupVerdict['qualityGrade'] = 'grade_1_standard'
  if (blocks.length > 0)
    qualityGrade = 'rejected_do_not_collect'
  else if (!cellLimit && !plateLimit && input.somaticCellCountPerMl <= 150_000 && input.totalBacterialCountPerMl <= 25_000 && input.tankTempC <= 4.2)
    qualityGrade = 'grade_s_bonus'
  else if (cellLimit || plateLimit || input.somaticCellCountPerMl > 300_000 || input.totalBacterialCountPerMl > 70_000)
    qualityGrade = 'penalty_warning'

  if (blocks.length === 0 && advisories.length === 0)
    advisories.push(`Bulk tank (${input.volumeLiters} L) cleared for dairy tanker pickup at ${qualityGrade.replace(/_/g, ' ')}.`)

  return {
    tankId: String(input.tankId ?? '').trim(),
    clearedForDairyTanker: blocks.length === 0,
    qualityGrade,
    tamgMilkCleared: vet.cleared,
    blocks,
    advisories,
  }
}
