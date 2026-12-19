import { createHash, createHmac, randomUUID } from 'node:crypto'
import { opsKvGet, opsKvSet, opsKvTransaction } from '../sqlite-kv'
import { listHoldingAudit, recordHoldingAudit } from './holding-audit'

/**
 * Holding-Scoped GDPR Art. 7 / AI Act Cryptographic Consent Ledger
 * and OCSF v1.1 / ArcSight CEF SIEM Telemetry Exporter.
 */

export type ConsentPurpose = 'camera_perimeter' | 'regional_watch_sharing' | 'ai_copilot_telemetry' | 'contractor_location'

export interface HoldingConsentEntry {
  id: string
  farmId: number
  subjectId: string
  purpose: ConsentPurpose | string
  policyVersion: string
  policyTextHash: string
  lawfulBasis: 'consent' | 'contract' | 'legal_obligation' | 'legitimate_interest'
  granted: boolean
  actor: string
  recordedAt: string
  previousHash: string
  entryHash: string
}

const NS_CONSENT = 'holding_consent_ledger'
const NS_CONSENT_LATEST = 'holding_consent_latest'
const MAX_CONSENT_ENTRIES = 500

interface ConsentLedgerState {
  checkpointHash: string
  entries: HoldingConsentEntry[]
}

function hashConsent(base: Omit<HoldingConsentEntry, 'entryHash'>): string {
  return createHash('sha256').update(JSON.stringify(base)).digest('hex')
}

function loadConsentState(farmId: number): ConsentLedgerState {
  const raw = opsKvGet<ConsentLedgerState | HoldingConsentEntry[]>(NS_CONSENT, String(farmId))
  if (!raw)
    return { checkpointHash: 'GENESIS', entries: [] }
  if (Array.isArray(raw))
    return { checkpointHash: 'GENESIS', entries: raw }
  return {
    checkpointHash: raw.checkpointHash || 'GENESIS',
    entries: Array.isArray(raw.entries) ? raw.entries : [],
  }
}

function loadConsents(farmId: number): HoldingConsentEntry[] {
  return loadConsentState(farmId).entries
}

function saveConsentState(farmId: number, state: ConsentLedgerState): void {
  let checkpointHash = state.checkpointHash || 'GENESIS'
  let entries = state.entries
  if (entries.length > MAX_CONSENT_ENTRIES) {
    const dropCount = entries.length - MAX_CONSENT_ENTRIES
    checkpointHash = entries[dropCount - 1]!.entryHash
    entries = entries.slice(dropCount)
  }
  opsKvSet(NS_CONSENT, String(farmId), { checkpointHash, entries }, null)
}

export function recordHoldingConsent(input: {
  farmId: number
  subjectId: string
  purpose: ConsentPurpose | string
  policyVersion: string
  policyTextHash: string
  lawfulBasis?: HoldingConsentEntry['lawfulBasis']
  granted: boolean
  actor?: string
}): HoldingConsentEntry {
  const entry = opsKvTransaction(() => {
    const state = loadConsentState(input.farmId)
    const list = [...state.entries]
    const previousHash = list.length > 0 ? list[list.length - 1]!.entryHash : state.checkpointHash
    const base: Omit<HoldingConsentEntry, 'entryHash'> = {
      id: `cns_${randomUUID().slice(0, 12)}`,
      farmId: input.farmId,
      subjectId: input.subjectId.trim(),
      purpose: input.purpose.trim(),
      policyVersion: input.policyVersion.trim(),
      policyTextHash: input.policyTextHash.trim(),
      lawfulBasis: input.lawfulBasis ?? 'consent',
      granted: Boolean(input.granted),
      actor: (input.actor ?? input.subjectId).trim(),
      recordedAt: new Date().toISOString(),
      previousHash,
    }
    const nextEntry: HoldingConsentEntry = { ...base, entryHash: hashConsent(base) }
    list.push(nextEntry)
    saveConsentState(input.farmId, { checkpointHash: state.checkpointHash, entries: list })
    // Persist latest per-subject/purpose consent state outside the 500-entry rolling log so active withdrawals can never be evicted.
    opsKvSet(NS_CONSENT_LATEST, `${input.farmId}:${nextEntry.subjectId}:${nextEntry.purpose}`, nextEntry, null)
    return nextEntry
  })

  recordHoldingAudit(input.farmId, {
    actor: entry.actor,
    action: entry.granted ? 'gdpr.consent_granted' : 'gdpr.consent_withdrawn',
    target: `${entry.subjectId}:${entry.purpose}`,
    outcome: 'allow',
    metadata: { consentId: entry.id, policyVersion: entry.policyVersion },
  })
  return entry
}

export function verifyHoldingConsentState(farmId: number, subjectId: string, purpose: string, requiredVersion?: string): {
  consented: boolean
  chainValid: boolean
  latest: HoldingConsentEntry | null
} {
  const state = loadConsentState(farmId)
  const list = state.entries
  let expectedPrev = state.checkpointHash || 'GENESIS'
  let chainValid = true
  for (const r of list) {
    const { entryHash, ...base } = r
    if (r.previousHash !== expectedPrev || hashConsent(base) !== entryHash) {
      chainValid = false
      break
    }
    expectedPrev = entryHash
  }
  let latest: HoldingConsentEntry | null = null
  for (let i = list.length - 1; i >= 0; i--) {
    const r = list[i]!
    if (r.subjectId === subjectId && r.purpose === purpose) {
      latest = r
      break
    }
  }
  if (!latest) {
    const pinned = opsKvGet<HoldingConsentEntry>(NS_CONSENT_LATEST, `${farmId}:${subjectId.trim()}:${purpose.trim()}`)
    if (pinned) {
      const { entryHash, ...base } = pinned
      if (hashConsent(base) === entryHash)
        latest = pinned
      else
        chainValid = false
    }
  }
  const consented = Boolean(
    chainValid
    && latest
    && latest.granted
    && (!requiredVersion || latest.policyVersion === requiredVersion),
  )
  return { consented, chainValid, latest }
}

export function exportHoldingConsentProof(farmId: number, subjectId: string, signingKey: string): {
  farmId: number
  subjectId: string
  generatedAt: string
  records: HoldingConsentEntry[]
  signature: string
} {
  const records = loadConsents(farmId).filter(r => r.subjectId === subjectId)
  const generatedAt = new Date().toISOString()
  const signature = createHmac('sha256', signingKey)
    .update(JSON.stringify({ farmId, subjectId, generatedAt, records }))
    .digest('hex')
  return { farmId, subjectId, generatedAt, records, signature }
}

function escapeCef(val: string, mode: 'header' | 'ext'): string {
  // Strip ANSI CSI & OSC escape codes, BiDi override characters, and C0/C1 control characters
  const stripped = val
    .replace(/\x1B\][^\x07\x1B]*(?:\x07|\x1B\\)/g, '')
    .replace(/\x1B\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/[\u202A-\u202E\u2066-\u2069\u200E\u200F]/g, '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]/g, '')
  const clean = stripped.replace(/\\/g, '\\\\').replace(/[\r\n]+/g, ' ')
  return mode === 'header' ? clean.replace(/\|/g, '\\|') : clean.replace(/=/g, '\\=')
}

export function exportHoldingSiemFeed(
  farmId: number,
  format: 'ocsf' | 'cef',
  limit = 100,
): {
  format: 'ocsf' | 'cef'
  count: number
  contentType: string
  payload: string
  sha256: string
} {
  const entries = listHoldingAudit(farmId, limit)
  const lines = entries.map((e) => {
    const severity = e.outcome === 'deny' ? 'high' : e.outcome === 'warn' ? 'medium' : 'informational'
    if (format === 'ocsf') {
      return JSON.stringify({
        class_uid: 2004,
        class_name: 'Detection Finding',
        category_uid: 2,
        severity_id: severity === 'high' ? 4 : severity === 'medium' ? 3 : 1,
        severity,
        time: Date.parse(e.timestamp) || Date.now(),
        status: e.outcome,
        message: `${e.action} on ${e.target}`,
        metadata: { version: '1.1.0', product: { vendor_name: 'OpenFarming', name: 'FarmGuard' } },
        actor: { user: { uid: e.actor } },
        src_endpoint: { ip: e.ipMasked },
        unmapped: { ...e.metadata, farm_id: farmId, seq: e.seq, entry_hash: e.entryHash },
      })
    }
    const sevNum = severity === 'high' ? 8 : severity === 'medium' ? 5 : 1
    return `CEF:0|OpenFarming|FarmGuard|1.0|${escapeCef(e.action, 'header')}|${escapeCef(`${e.action} on ${e.target}`, 'header')}|${sevNum}|externalId=${e.seq} suser=${escapeCef(e.actor, 'ext')} src=${escapeCef(e.ipMasked, 'ext')} outcome=${e.outcome} cs1=${farmId} cs1Label=farmId`
  })

  const payload = lines.join('\n')
  const sha256 = createHash('sha256').update(payload, 'utf8').digest('hex')
  return {
    format,
    count: entries.length,
    contentType: format === 'ocsf' ? 'application/x-ndjson' : 'text/plain; charset=utf-8',
    payload,
    sha256,
  }
}
