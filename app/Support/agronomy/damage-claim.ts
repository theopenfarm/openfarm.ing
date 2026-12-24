import { isoToWallDay, wallTimeToIso } from '../local-time'
import { createHash } from 'node:crypto'

/**
 * Agricultural Loss-Adjustment & Wildschaden (BJagdG §29/§34) / Hail Claim Dossier.
 *
 * Calculates net EUR crop loss from drone-measured damaged polygons, enforces
 * Germany's strict 1-week statutory reporting deadline (BJagdG §34) for wildlife
 * crop damage, and produces a SHA-256 sealed evidence dossier. Insurance has no
 * statutory deadline: there it counts the four days policies usually allow.
 */

export const DAMAGE_CAUSES = ['wild_boar_wildschaden', 'deer_wildschaden', 'hail', 'storm_lodging', 'flood'] as const
export type DamageCause = typeof DAMAGE_CAUSES[number]

export interface DamagedPolygonInput {
  label?: string
  areaHectares: number
  severityPct: number
  evidencePhotoSha256?: string
}

export interface DamageClaimInput {
  farmName: string
  fieldName: string
  crop: string
  cause: DamageCause
  discoveredAtIso: string
  expectedYieldTonnesHa: number
  marketPriceEurPerTonne: number
  savedHarvestCostEurPerHa?: number
  polygons: DamagedPolygonInput[]
  municipalityOrInsurer?: string
}

export interface AgriculturalDamageClaimDossier {
  claimId: string
  farmName: string
  fieldName: string
  crop: string
  cause: DamageCause
  municipalityOrInsurer: string
  discoveredAt: string
  /** The deadline of BJagdG §34. `null` for insured damage, whose deadline is in the policy. */
  statutoryDeadlineAt: string | null
  reportingDeadlineAt: string
  deadlineBasis: 'bjagdg_34' | 'typical_policy_term'
  daysRemainingToReport: number
  deadlineUrgent: boolean
  totalDamagedHectares: number
  effectiveLostHectares: number
  estimatedLostTonnes: number
  grossLossEur: number
  savedHarvestCostEur: number
  netClaimEur: number
  evidenceHashes: string[]
  legalNotice: string
  dossierSha256: string
  generatedAt: string
}

export function buildAgriculturalDamageClaim(
  input: DamageClaimInput,
  nowIso = new Date().toISOString(),
): AgriculturalDamageClaimDossier {
  // The reporting deadline runs from the day the damage was found, so that day must be known:
  // an unreadable or future date is refused, never replaced with today.
  const discoveredMs = Date.parse(String(input.discoveredAtIso ?? ''))
  const nowMs = Date.parse(nowIso)
  if (!Number.isFinite(nowMs))
    throw new RangeError('The claim time is not a valid date.')
  if (!Number.isFinite(discoveredMs))
    throw new RangeError('Give the date the damage was discovered as an ISO date.')
  if (discoveredMs > nowMs)
    throw new RangeError('The discovery date is in the future.')
  if (!DAMAGE_CAUSES.includes(input.cause))
    throw new RangeError(`The cause must be one of: ${DAMAGE_CAUSES.join(', ')}.`)
  const isWildschaden = input.cause === 'wild_boar_wildschaden' || input.cause === 'deer_wildschaden'
  // BJagdG §34 requires reporting within 1 week (7 days) of discovery; hail insurers typically 4 days.
  // The day itself does not count (BGB §187), and the last day counts whole (BGB §188), on the farm's calendar.
  // §193 can carry it past a weekend or a holiday; that is not counted on here, so the date shown is never too late.
  const [year, month, day] = isoToWallDay(new Date(discoveredMs).toISOString()).split('-').map(Number) as [number, number, number]
  const lastDay = new Date(Date.UTC(year, month - 1, day + (isWildschaden ? 7 : 4))).toISOString().slice(0, 10)
  const deadlineMs = Date.parse(wallTimeToIso(lastDay, { hour: 23, minute: 59, second: 59 })!)
  const daysRemaining = (deadlineMs - nowMs) / 86_400_000

  let totalDamagedHa = 0
  let effectiveLostHa = 0
  let unharvestableTotalLossHa = 0
  const evidenceHashes: string[] = []

  const safePolygons = Array.isArray(input.polygons)
    ? input.polygons.filter((p): p is DamagedPolygonInput => Boolean(p && typeof p === 'object'))
    : []

  if (safePolygons.length === 0)
    throw new RangeError('Give at least one damaged area.')
  for (const poly of safePolygons) {
    const ha = Number(poly.areaHectares)
    const severity = Number(poly.severityPct)
    // A damaged area the claim cannot measure is refused, not left out of the total.
    if (!Number.isFinite(ha) || ha <= 0 || !Number.isFinite(severity) || severity < 0 || severity > 100)
      throw new RangeError(`Damaged area "${String(poly.label ?? '').slice(0, 60)}" needs an area above 0 ha and a severity from 0 to 100 %.`)
    const sev = severity / 100
    totalDamagedHa += ha
    // Under German agricultural loss adjustment (BJagdG §29 / Hagelversicherung),
    // combine harvest costs are only saved on polygons with total loss (severity >= 90%)
    // that are abandoned rather than harvested; partial damage still requires running the combine.
    // Nothing is harvested there, so the whole area is lost.
    if (sev >= 0.9)
      unharvestableTotalLossHa += ha
    effectiveLostHa += sev >= 0.9 ? ha : ha * sev
    if (typeof poly.evidencePhotoSha256 === 'string' && poly.evidencePhotoSha256.trim())
      evidenceHashes.push(poly.evidencePhotoSha256.trim())
  }

  const yieldT = Number(input.expectedYieldTonnesHa)
  const priceEur = Number(input.marketPriceEurPerTonne)
  if (!Number.isFinite(yieldT) || yieldT < 0 || !Number.isFinite(priceEur) || priceEur < 0)
    throw new RangeError('Give the expected yield (t/ha) and the market price (EUR/t).')
  // The harvest cost saved is deducted only on abandoned total-loss areas, and then it must be the farm's own figure.
  const savedPerHa = unharvestableTotalLossHa > 0 ? Number(input.savedHarvestCostEurPerHa) : 0
  if (!Number.isFinite(savedPerHa) || savedPerHa < 0)
    throw new RangeError('Give the harvest cost saved per hectare on the areas lost outright.')

  const lostTonnes = Number((effectiveLostHa * yieldT).toFixed(2))
  const grossLossEur = Number((lostTonnes * priceEur).toFixed(2))
  const savedHarvestCostEur = Number((unharvestableTotalLossHa * savedPerHa).toFixed(2))
  const netClaimEur = Number(Math.max(0, grossLossEur - savedHarvestCostEur).toFixed(2))

  const claimId = `CLM-${new Date(discoveredMs).toISOString().slice(0, 10).replace(/-/g, '')}-${createHash('sha256').update(`${input.farmName}:${input.fieldName}:${discoveredMs}`).digest('hex').slice(0, 8).toUpperCase()}`
  const body = {
    claimId,
    farmName: input.farmName.trim().slice(0, 120),
    fieldName: input.fieldName.trim().slice(0, 120),
    crop: input.crop.trim().slice(0, 80),
    cause: input.cause,
    municipalityOrInsurer: (input.municipalityOrInsurer ?? (isWildschaden ? 'Zustaendige Gemeinde (BJagdG §34)' : 'Hagelversicherung')).trim(),
    discoveredAt: new Date(discoveredMs).toISOString(),
    statutoryDeadlineAt: isWildschaden ? new Date(deadlineMs).toISOString() : null,
    reportingDeadlineAt: new Date(deadlineMs).toISOString(),
    deadlineBasis: isWildschaden ? 'bjagdg_34' as const : 'typical_policy_term' as const,
    daysRemainingToReport: Number(daysRemaining.toFixed(1)),
    deadlineUrgent: daysRemaining <= 3,
    totalDamagedHectares: Number(totalDamagedHa.toFixed(2)),
    effectiveLostHectares: Number(effectiveLostHa.toFixed(2)),
    estimatedLostTonnes: lostTonnes,
    grossLossEur,
    savedHarvestCostEur,
    netClaimEur,
    evidenceHashes,
    legalNotice: isWildschaden
      ? 'BJagdG §29/§34: Submit written Wildschaden notification to the municipality within 7 days of discovery.'
      : 'Submit geotagged orthomosaic damage polygons and photo digests to the crop insurer within the policy reporting window. The deadline shown is the four days policies usually allow: check your own policy.',
    generatedAt: new Date(nowMs).toISOString(),
  }

  const dossierSha256 = createHash('sha256').update(JSON.stringify(body)).digest('hex')
  return { ...body, dossierSha256 }
}
