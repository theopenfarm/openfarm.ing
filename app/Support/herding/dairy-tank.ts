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
  somaticCellCountPerMl: number // EU legal cap 400,000; Grade S <= 150,000
  totalBacterialCountPerMl: number // EU legal cap 100,000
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

export function evaluateDairyTankPickup(input: DairyBulkTankInput): DairyPickupVerdict {
  const blocks: string[] = []
  const advisories: string[] = []

  const fpProvided = input.freezingPointC !== undefined && input.freezingPointC !== null
  const fp = fpProvided ? input.freezingPointC : undefined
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
    blocks.push('Verify the tank ID, sample time since milking, volume, temperature, SCC, TBC and optional freezing point.')
    return {
      tankId: String(input.tankId ?? '').trim(),
      clearedForDairyTanker: false,
      qualityGrade: 'unknown',
      tamgMilkCleared: vet.cleared,
      blocks,
      advisories,
    }
  }

  if (input.somaticCellCountPerMl > 400_000)
    blocks.push(`SCC ${input.somaticCellCountPerMl}/mL exceeds EU Reg. 853/2004 400,000/mL statutory ceiling.`)
  if (input.totalBacterialCountPerMl > 100_000)
    blocks.push(`TBC ${input.totalBacterialCountPerMl}/mL exceeds EU Reg. 853/2004 100,000/mL statutory ceiling.`)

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
  else if (input.somaticCellCountPerMl <= 150_000 && input.totalBacterialCountPerMl <= 25_000 && input.tankTempC <= 4.2)
    qualityGrade = 'grade_s_bonus'
  else if (input.somaticCellCountPerMl > 300_000 || input.totalBacterialCountPerMl > 70_000)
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
