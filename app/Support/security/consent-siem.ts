import { createHash, createHmac, randomUUID } from 'node:crypto'
import { opsKvGet, opsKvSet } from '../sqlite-kv'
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

function hashConsent(base: Omit<HoldingConsentEntry, 'entryHash'>): string {
  return createHash('sha256').update(JSON.stringify(base)).digest('hex')
}

function loadConsents(farmId: number): HoldingConsentEntry[] {
  return opsKvGet<HoldingConsentEntry[]>(NS_CONSENT, String(farmId)) ?? []
}

function saveConsents(farmId: number, list: HoldingConsentEntry[]): void {
  opsKvSet(NS_CONSENT, String(farmId), list.slice(-500), null)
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
  const list = loadConsents(input.farmId)
  const previousHash = list.length > 0 ? list[list.length - 1]!.entryHash : 'GENESIS'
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
  const entry: HoldingConsentEntry = { ...base, entryHash: hashConsent(base) }
  list.push(entry)
  saveConsents(input.farmId, list)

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
  const list = loadConsents(farmId)
  let expectedPrev = 'GENESIS'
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
  const clean = val.replace(/\\/g, '\\\\').replace(/[\r\n]+/g, ' ')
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
        unmapped: { farm_id: farmId, seq: e.seq, entry_hash: e.entryHash, ...e.metadata },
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
