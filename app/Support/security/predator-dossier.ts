import type { FenceReading } from './fence-reading'
import { toSafeCsv } from '../interoperability'
import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * Livestock State Compensation & Veterinary Register Exports:
 * 1. `Wolfsriss-Entschädigung` Predator-Loss State Compensation Dossier
 * 2. `HI-Tier` / `VVVO` Livestock Pasture Movement Register (`Bestandsregister`)
 */

export interface PredatorDossierInput {
  farmName: string
  region: string
  holdingRegistrationNo?: string
  incidentId: number
  detectedAt: string
  threatKind: string
  severity: string
  zoneLabel: string
  /** The reading stored with the incident; null when no energiser reported within the hour before it. */
  fence: FenceReading | null
  evidenceChainSha256: string
  legalHoldActive: boolean
  legalHoldRef?: string | null
  herdSpecies: string
  headBefore: number
  headAffected: number
  summary: string
}

export function buildPredatorCompensationDossier(input: PredatorDossierInput, now = new Date()) {
  const core = {
    standard: 'DE-Wolfsriss-Dossier-v1',
    farmName: input.farmName,
    region: input.region,
    holdingRegistrationNo: input.holdingRegistrationNo || 'VVVO-PENDING',
    incidentId: input.incidentId,
    detectedAt: input.detectedAt,
    threatKind: input.threatKind,
    severity: input.severity,
    zoneLabel: input.zoneLabel,
    herdProtectionProof: {
      fenceVoltageBaselineKv: input.fence?.kv ?? null,
      fenceVoltageReadAt: input.fence?.at ?? null,
      fenceSensor: input.fence?.sensorName ?? null,
      minimumRequiredKv: 4.0,
      // Unknown is not a pass, and not a failure either.
      meetsBasicWolfProtectionStandard: input.fence ? input.fence.kv >= 4.0 : null,
    },
    forensicEvidence: {
      chainOfCustodySha256: input.evidenceChainSha256,
      legalHoldActive: input.legalHoldActive,
      legalHoldRef: input.legalHoldRef || null,
    },
    livestockImpact: {
      species: input.herdSpecies,
      headBefore: input.headBefore,
      headAffected: input.headAffected,
    },
    summary: input.summary,
    compiledAt: now.toISOString(),
  }

  return {
    ...core,
    dossierSha256: sha256Hex(canonicalJson(core)),
  }
}

export interface PastureMovementRow {
  moveId: number
  herdName: string
  species: string
  /** The animals counted at the end of the drive, or that set out when nobody counted. */
  headCount: number
  /** How many fewer arrived than set out; null when nobody counted. */
  missing: number | null
  fromField: string
  toField: string
  status: string
  reason: string
  movedAt: string
}

export function buildLivestockPastureRegisterCsv(
  farmName: string,
  rows: readonly PastureMovementRow[],
): string {
  return toSafeCsv(
    ['holding', 'move_id', 'herd_name', 'species', 'head_count', 'from_paddock', 'to_paddock', 'status', 'reason', 'timestamp_utc', 'missing'],
    rows.map(r => [
      farmName,
      r.moveId,
      r.herdName,
      r.species,
      r.headCount,
      r.fromField,
      r.toField,
      r.status,
      r.reason,
      r.movedAt,
      r.missing ?? '',
    ]),
  )
}
