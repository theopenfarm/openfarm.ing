import { createHash, randomUUID } from 'node:crypto'
import { opsKvGet, opsKvSet, opsKvTransaction } from '../sqlite-kv'
import { recordHoldingAudit } from './holding-audit'

/**
 * EU AI Act (Regulation (EU) 2024/1689) Agronomic & Cyber-Physical Decision
 * Transparency & Human-in-the-Loop (HITL) Sign-Off Ledger.
 */

export const AI_ACT_RISK_TIERS = ['minimal', 'limited', 'high_risk'] as const
export const AI_ACT_DOMAINS = ['agronomy_copilot', 'predator_detection', 'autonomous_herding', 'disease_forecast', 'spray_prescription'] as const
export type AiActRiskTier = typeof AI_ACT_RISK_TIERS[number]
export type AiSignOffStatus = 'auto_logged' | 'pending_human_review' | 'approved' | 'overridden' | 'fallback_manual'

export interface AiDecisionRecord {
  id: string
  farmId: number
  modelId: string
  modelVersion: string
  domain: typeof AI_ACT_DOMAINS[number]
  riskTier: AiActRiskTier
  inputFeatureHash: string
  confidence: number | null
  sensorAgeMinutes: number | null
  recommendation: string
  status: AiSignOffStatus
  fallbackToManual: boolean
  humanReviewer: string | null
  humanNote: string | null
  createdAt: string
  reviewedAt: string | null
}

const NS_AI = 'holding_ai_act_ledger'

function loadRecords(farmId: number): AiDecisionRecord[] {
  return opsKvGet<AiDecisionRecord[]>(NS_AI, String(farmId), Date.now(), true) ?? []
}

function saveRecords(farmId: number, list: AiDecisionRecord[]): void {
  opsKvSet(NS_AI, String(farmId), list, null)
}

export const AI_ACT_LEDGER_NS = NS_AI

export function recordAiActDecision(input: {
  farmId: number
  modelId: string
  modelVersion: string
  domain: AiDecisionRecord['domain']
  riskTier: AiActRiskTier
  inputFeatures: Record<string, unknown>
  confidence: number
  sensorAgeMinutes: number
  recommendation: string
  minConfidenceThreshold?: number
  maxSensorAgeMinutes?: number
}): AiDecisionRecord {
  if (![input.modelId, input.modelVersion, input.recommendation].every(v => typeof v === 'string' && v.trim())
    || !input.inputFeatures || Array.isArray(input.inputFeatures) || typeof input.inputFeatures !== 'object' || !Object.keys(input.inputFeatures).length)
    throw new RangeError('Record the actual model, version, input features and recommendation.')
  const minConf = input.minConfidenceThreshold !== undefined && Number.isFinite(input.minConfidenceThreshold)
    ? input.minConfidenceThreshold
    : (input.riskTier === 'high_risk' ? 0.85 : 0.65)
  const maxAge = input.maxSensorAgeMinutes !== undefined && Number.isFinite(input.maxSensorAgeMinutes)
    ? input.maxSensorAgeMinutes
    : 30
  const validConf = Number.isFinite(input.confidence) && input.confidence >= 0 && input.confidence <= 1
  const validAge = Number.isFinite(input.sensorAgeMinutes) && input.sensorAgeMinutes >= 0
  const fallbackToManual = !validConf || !validAge || input.confidence < minConf || input.sensorAgeMinutes > maxAge

  let status: AiSignOffStatus = 'auto_logged'
  if (fallbackToManual)
    status = 'fallback_manual'
  else if (input.riskTier === 'high_risk')
    status = 'pending_human_review'

  const inputFeatureHash = createHash('sha256').update(JSON.stringify(input.inputFeatures)).digest('hex')
  const record: AiDecisionRecord = {
    id: `ai_${randomUUID().slice(0, 12)}`,
    farmId: input.farmId,
    modelId: input.modelId.trim(),
    modelVersion: input.modelVersion.trim(),
    domain: input.domain,
    riskTier: input.riskTier,
    inputFeatureHash,
    confidence: validConf ? input.confidence : null,
    sensorAgeMinutes: validAge ? input.sensorAgeMinutes : null,
    recommendation: input.recommendation.trim().slice(0, 300),
    status,
    fallbackToManual,
    humanReviewer: null,
    humanNote: fallbackToManual ? 'Confidence below floor or sensor telemetry stale; manual operator control enforced.' : null,
    createdAt: new Date().toISOString(),
    reviewedAt: null,
  }

  return opsKvTransaction(() => {
    const list = loadRecords(input.farmId)
    list.push(record)
    saveRecords(input.farmId, list)

    recordHoldingAudit(input.farmId, {
      actor: `model:${record.modelId}@${record.modelVersion}`,
      action: 'ai_act.decision_logged',
      target: record.domain,
      outcome: fallbackToManual ? 'warn' : 'allow',
      metadata: { decisionId: record.id, riskTier: record.riskTier, confidence: record.confidence, status: record.status },
    })
    return record
  })
}

export function reviewAiActDecision(input: {
  farmId: number
  decisionId: string
  reviewer: string
  verdict: 'approved' | 'overridden'
  note?: string
}): { ok: true, record: AiDecisionRecord } | { ok: false, error: string } {
  if (!['approved', 'overridden'].includes(input.verdict) || !input.reviewer?.trim())
    return { ok: false, error: 'Supply a human reviewer and explicit verdict.' }
  return opsKvTransaction(() => {
    const list = loadRecords(input.farmId)
    const record = list.find(r => r.id === input.decisionId)
    if (!record)
      return { ok: false, error: 'AI decision record not found on this holding.' }
    if (record.status !== 'pending_human_review') {
      return { ok: false, error: `AI decision ${record.id} is in status "${record.status}" and cannot be reviewed.` }
    }

    record.status = input.verdict
    record.humanReviewer = input.reviewer.trim()
    record.humanNote = input.note ? input.note.trim().slice(0, 240) : null
    record.reviewedAt = new Date().toISOString()
    saveRecords(input.farmId, list)

    recordHoldingAudit(input.farmId, {
      actor: record.humanReviewer,
      action: `ai_act.decision_${input.verdict}`,
      target: record.id,
      outcome: 'allow',
      metadata: { domain: record.domain, modelId: record.modelId },
    })
    return { ok: true, record }
  })
}

export function listHoldingAiDecisions(farmId: number, limit = 50, offset = 0): AiDecisionRecord[] {
  const start = Number.isSafeInteger(offset) && offset > 0 ? offset : 0
  return loadRecords(farmId).reverse().slice(start, start + Math.max(1, Math.min(200, limit)))
}

export function summarizeAiActGovernance(farmId: number): {
  totalDecisions: number
  pendingHumanReview: number
  manualFallbacks: number
  overrideRatePct: number
  compliant: boolean
} {
  const list = loadRecords(farmId)
  const pendingHumanReview = list.filter(r => r.status === 'pending_human_review').length
  const manualFallbacks = list.filter(r => r.fallbackToManual).length
  const reviewed = list.filter(r => r.status === 'approved' || r.status === 'overridden')
  const overridden = list.filter(r => r.status === 'overridden').length
  const overrideRatePct = reviewed.length > 0 ? Number(((overridden / reviewed.length) * 100).toFixed(1)) : 0
  return {
    totalDecisions: list.length,
    pendingHumanReview,
    manualFallbacks,
    overrideRatePct,
    compliant: pendingHumanReview === 0,
  }
}
