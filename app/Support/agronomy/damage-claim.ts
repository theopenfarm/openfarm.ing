import { createHash } from 'node:crypto'

/**
 * Agricultural Loss-Adjustment & Wildschaden (BJagdG §29/§34) / Hail Claim Dossier.
 *
 * Calculates net EUR crop loss from drone-measured damaged polygons, enforces
 * Germany's strict 1-week statutory reporting deadline (BJagdG §34) for wildlife
 * crop damage, and produces a SHA-256 sealed evidence dossier.
 */

export type DamageCause = 'wild_boar_wildschaden' | 'deer_wildschaden' | 'hail' | 'storm_lodging' | 'flood'

export interface DamagedPolygonInput {
  label: string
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
  statutoryDeadlineAt: string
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
  const discoveredMs = Number.isFinite(Date.parse(input.discoveredAtIso)) ? Date.parse(input.discoveredAtIso) : Date.now()
  const nowMs = Number.isFinite(Date.parse(nowIso)) ? Date.parse(nowIso) : Date.now()
  const isWildschaden = input.cause === 'wild_boar_wildschaden' || input.cause === 'deer_wildschaden'
  // BJagdG §34 requires reporting within 1 week (7 days) of discovery; hail insurers typically 4 days.
  const statutoryDays = isWildschaden ? 7 : 4
  const deadlineMs = discoveredMs + statutoryDays * 86_400_000
  const daysRemaining = Number(((deadlineMs - nowMs) / 86_400_000).toFixed(1))

  let totalDamagedHa = 0
  let effectiveLostHa = 0
  const evidenceHashes: string[] = []

  for (const poly of input.polygons) {
    const ha = Math.max(0, Number(poly.areaHectares))
    const sev = Math.max(0, Math.min(100, Number(poly.severityPct))) / 100
    totalDamagedHa += ha
    effectiveLostHa += ha * sev
    if (poly.evidencePhotoSha256)
      evidenceHashes.push(poly.evidencePhotoSha256.trim())
  }

  const yieldT = Math.max(0, Number(input.expectedYieldTonnesHa))
  const priceEur = Math.max(0, Number(input.marketPriceEurPerTonne))
  const savedPerHa = Math.max(0, Number(input.savedHarvestCostEurPerHa ?? 95))

  const lostTonnes = Number((effectiveLostHa * yieldT).toFixed(2))
  const grossLossEur = Number((lostTonnes * priceEur).toFixed(2))
  const savedHarvestCostEur = Number((effectiveLostHa * savedPerHa).toFixed(2))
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
    statutoryDeadlineAt: new Date(deadlineMs).toISOString(),
    daysRemainingToReport: daysRemaining,
    deadlineUrgent: daysRemaining <= 2,
    totalDamagedHectares: Number(totalDamagedHa.toFixed(2)),
    effectiveLostHectares: Number(effectiveLostHa.toFixed(2)),
    estimatedLostTonnes: lostTonnes,
    grossLossEur,
    savedHarvestCostEur,
    netClaimEur,
    evidenceHashes,
    legalNotice: isWildschaden
      ? 'BJagdG §29/§34: Submit written Wildschaden notification to the municipality within 7 days of discovery.'
      : 'Submit geotagged orthomosaic damage polygons and photo digests to the crop insurer within the policy reporting window.',
    generatedAt: new Date(nowMs).toISOString(),
  }

  const dossierSha256 = createHash('sha256').update(JSON.stringify(body)).digest('hex')
  return { ...body, dossierSha256 }
}
