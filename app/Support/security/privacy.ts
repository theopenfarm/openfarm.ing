import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Property-line geofence & hardware privacy-mask digesting, GDPR/BDSG §4
 * retention expiry & legal-hold guards, cryptographic proof-of-deletion
 * receipts, and tamper-evident chain-of-custody evidence manifests.
 */

export interface PrivacyMaskPolygon {
  label: string
  kind: 'public_road' | 'footpath' | 'neighbour_house' | 'neighbour_garden' | 'other_boundary'
  ring: [number, number][]
}

export interface EvidenceArtifactDigest {
  path: string
  sha256: string
  byteLength: number
  contentType?: string
}

export interface IncidentEvidenceManifest {
  version: 1
  createdAt: string
  prevHash: string
  metadata: Record<string, unknown>
  artifacts: EvidenceArtifactDigest[]
  manifestSha256: string
  signatureHmacSha256?: string
}

export const SECURITY_GENESIS_HASH = '0'.repeat(64)

const MAX_CANONICAL_DEPTH = 32

function sortKeysDeep(value: unknown, depth = 0): unknown {
  if (depth > MAX_CANONICAL_DEPTH)
    return '[MAX_DEPTH]'
  if (Array.isArray(value))
    return value.map(item => sortKeysDeep(item, depth + 1))
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value as Record<string, unknown>).sort())
      out[key] = sortKeysDeep((value as Record<string, unknown>)[key], depth + 1)
    return out
  }
  return value
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeysDeep(value))
}

export function sha256Hex(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex')
}

/** Parse stored privacy-mask polygons safely. */
export function parsePrivacyMasks(raw: unknown): PrivacyMaskPolygon[] {
  if (!raw)
    return []
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (!Array.isArray(parsed))
      return []
    const out: PrivacyMaskPolygon[] = []
    for (const item of parsed) {
      if (!item || typeof item !== 'object')
        continue
      const rec = item as Record<string, unknown>
      const rawRing = Array.isArray(rec.ring) ? rec.ring : []
      const ring = rawRing
        .filter((pt: unknown) => Array.isArray(pt) && pt.length >= 2)
        .map((pt: unknown[]) => [Number(pt[0]), Number(pt[1])] as [number, number])
        .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
      if (ring.length < 3)
        continue
      const kind = String(rec.kind ?? 'other_boundary')
      const validKind = ['public_road', 'footpath', 'neighbour_house', 'neighbour_garden', 'other_boundary'].includes(kind)
        ? kind as PrivacyMaskPolygon['kind']
        : 'other_boundary'
      out.push({
        label: String(rec.label ?? 'Masked boundary').slice(0, 120),
        kind: validKind,
        ring,
      })
    }
    return out
  }
  catch {
    return []
  }
}

/** Compute the canonical SHA-256 digest of a holding's geofence and privacy masks. */
export function computeZoneDigest(input: {
  propertyBoundary: unknown
  privacyMasks: unknown
  quietZones: unknown
}): string {
  return sha256Hex(canonicalJson({
    propertyBoundary: input.propertyBoundary ?? [],
    privacyMasks: input.privacyMasks ?? [],
    quietZones: input.quietZones ?? [],
  }))
}

/** Recommended German DSK BDSG §4 ceiling for routine security video clips (72 hours). */
export const BDSG_RECOMMENDED_RETENTION_HOURS = 72
/** Maximum documented weekend/holiday security clip retention under DSK guidance (168 hours / 7 days). */
export const BDSG_MAX_ROUTINE_RETENTION_HOURS = 168

export interface BdsgVideoComplianceInput {
  retentionHours: number
  retentionJustification?: string
  adjacentPublicRoadOrFootpath: boolean
  adjacentNeighbourDwellings: boolean
  privacyMasks: readonly PrivacyMaskPolygon[]
  entranceSignageVerified: boolean
  signageListsControllerAndDpo: boolean
  signageListsPurposeAndRetention: boolean
  dpiaCompleted: boolean
}

/**
 * Evaluate German BDSG §4 & GDPR Art. 6(1)(f) / Art. 13 / Art. 25 video and
 * aerial-perimeter monitoring posture.
 */
export function evaluateBdsgVideoCompliance(input: BdsgVideoComplianceInput): {
  compliant: boolean
  violations: string[]
  warnings: string[]
} {
  const violations: string[] = []
  const warnings: string[] = []

  if (!Number.isFinite(input.retentionHours) || input.retentionHours <= 0) {
    violations.push('GDPR Art. 5(1)(e): security clip retention window must be a positive finite hour count.')
  }
  else if (input.retentionHours > BDSG_MAX_ROUTINE_RETENTION_HOURS) {
    violations.push(`BDSG §4 / DSK video guidance: routine clip retention (${input.retentionHours} h) exceeds the ${BDSG_MAX_ROUTINE_RETENTION_HOURS} h (7-day) ceiling; reduce to <= 72 h and use Legal Hold for incidents.`)
  }
  else if (input.retentionHours > BDSG_RECOMMENDED_RETENTION_HOURS && !String(input.retentionJustification ?? '').trim()) {
    warnings.push(`BDSG §4 / DSK guidance: retention (${input.retentionHours} h) exceeds the 72 h benchmark; document an operational justification (e.g. weekend unmanned farm coverage).`)
  }

  const hasPublicMask = input.privacyMasks.some(m => (m.kind === 'public_road' || m.kind === 'footpath') && m.ring.length >= 3)
  const hasNeighbourMask = input.privacyMasks.some(m => (m.kind === 'neighbour_house' || m.kind === 'neighbour_garden') && m.ring.length >= 3)
  if (input.adjacentPublicRoadOrFootpath && !hasPublicMask) {
    violations.push('BDSG §4 / GDPR Art. 25: public roads or footpaths adjacent to monitored zones must be masked out in hardware privacy_masks polygons.')
  }
  if (input.adjacentNeighbourDwellings && !hasNeighbourMask) {
    violations.push('GDPR Art. 25 / BGB §823: neighbouring houses or gardens must be excluded via privacy_masks polygons.')
  }

  if (!input.entranceSignageVerified) {
    violations.push('BDSG §4(2) / GDPR Art. 13: visible entrance signage announcing video/aerial monitoring must be verified at all farm access points.')
  }
  if (!input.signageListsControllerAndDpo || !input.signageListsPurposeAndRetention) {
    violations.push('GDPR Art. 13(1)-(2) / DSK layered signage standard: entrance notice must state controller identity, DPO/privacy contact, purpose, Art. 6(1)(f) lawful basis, retention period, and data subject rights.')
  }
  if (!input.dpiaCompleted) {
    violations.push('GDPR Art. 35(3)(c): systematic perimeter or aerial monitoring requires a completed Data Protection Impact Assessment (DPIA).')
  }

  return {
    compliant: violations.length === 0,
    violations,
    warnings,
  }
}

/** Compute GDPR retention expiry timestamp (default 72 hours, clamped 1..720h). */
export function computeSecurityRetentionExpiry(createdAt: Date | string, retentionHours = 72): string {
  const base = createdAt instanceof Date ? createdAt : new Date(createdAt)
  const startMs = Number.isNaN(base.getTime()) ? Date.now() : base.getTime()
  const hours = Number.isFinite(retentionHours) ? Math.min(720, Math.max(1, Math.round(retentionHours))) : 72
  return new Date(startMs + hours * 3_600_000).toISOString()
}

/** Records under an active Legal Hold are never automatically purged. */
export function isIncidentEligibleForPurge(
  incident: { retention_expires_at?: unknown, legal_hold?: unknown, purged_at?: unknown },
  now: Date = new Date(),
): boolean {
  if (incident.purged_at)
    return false
  if (incident.legal_hold === true || incident.legal_hold === 1)
    return false
  if (!incident.retention_expires_at)
    return false
  const expiry = new Date(String(incident.retention_expires_at))
  if (Number.isNaN(expiry.getTime()))
    return false
  return expiry.getTime() <= now.getTime()
}

/** Compute tamper-evident chain link for an incident or deletion event. */
export function computeIncidentChainHash(prevHash: string, payload: unknown, createdAt: string): string {
  const normalizedPrev = prevHash || SECURITY_GENESIS_HASH
  return sha256Hex(`${normalizedPrev}\n${createdAt}\n${canonicalJson(payload)}`)
}

/** Why an incident's content was purged: its retention window ran out, or its holding's owner had their account erased. */
export type IncidentPurgeEvent = 'gdpr.retention_purged' | 'gdpr.erasure_purged'

/**
 * The receipt a purged incident carries: a hash over its kept chain hash, the
 * reason and the purge time, so the chain check can tell a purge from tampering.
 */
export function incidentPurgeReceipt(evidenceSha256: string, event: IncidentPurgeEvent, incidentId: number, farmId: number, purgedAt: string): string {
  return computeIncidentChainHash(evidenceSha256 || SECURITY_GENESIS_HASH, { event, incidentId, farmId }, purgedAt)
}

/** Build a police/insurer-ready tamper-evident chain-of-custody evidence manifest. */
export function buildSecurityEvidenceManifest(
  artifacts: readonly EvidenceArtifactDigest[],
  metadata: Record<string, unknown>,
  options: { prevHash?: string, signingSecret?: string, now?: Date } = {},
): IncidentEvidenceManifest {
  const createdAt = (options.now ?? new Date()).toISOString()
  const prevHash = options.prevHash || SECURITY_GENESIS_HASH
  const sortedArtifacts = [...artifacts]
    .map(item => ({
      path: String(item.path),
      sha256: String(item.sha256).toLowerCase(),
      byteLength: Number(item.byteLength),
      ...(item.contentType ? { contentType: String(item.contentType) } : {}),
    }))
    .sort((a, b) => a.path.localeCompare(b.path))

  const body = {
    version: 1 as const,
    createdAt,
    prevHash,
    metadata,
    artifacts: sortedArtifacts,
  }
  const manifestSha256 = sha256Hex(canonicalJson(body))
  const signatureHmacSha256 = options.signingSecret
    ? createHmac('sha256', options.signingSecret).update(manifestSha256, 'utf8').digest('hex')
    : undefined

  return {
    ...body,
    manifestSha256,
    ...(signatureHmacSha256 ? { signatureHmacSha256 } : {}),
  }
}

export function verifySecurityEvidenceManifest(
  manifest: IncidentEvidenceManifest,
  signingSecret?: string,
): boolean {
  const body = {
    version: manifest.version,
    createdAt: manifest.createdAt,
    prevHash: manifest.prevHash,
    metadata: manifest.metadata,
    artifacts: manifest.artifacts,
  }
  if (sha256Hex(canonicalJson(body)) !== manifest.manifestSha256)
    return false
  if (signingSecret !== undefined) {
    if (!manifest.signatureHmacSha256)
      return false
    const expected = createHmac('sha256', signingSecret).update(manifest.manifestSha256, 'utf8').digest('hex')
    const a = Buffer.from(manifest.signatureHmacSha256, 'utf8')
    const b = Buffer.from(expected, 'utf8')
    if (a.length !== b.length || !timingSafeEqual(a, b))
      return false
  }
  return true
}

const STRICT_TS_RE = /^\d{10,13}$/
const STRICT_SIG_RE = /^(?:sha256=)?([0-9a-f]{64})$/i

export interface SensorIngestVerification {
  valid: boolean
  ts?: number
  sigHex?: string
}

/** Verify incoming HMAC-SHA256 webhook/edge-sensor signatures and return canonical normalized values for replay protection. */
export function verifySensorIngestSignatureDetailed(input: {
  secret: string
  timestampHeader: string | null
  signatureHeader: string | null
  rawBody: string
  now?: Date
  maxSkewSeconds?: number
}): SensorIngestVerification {
  if (!input.secret || !input.timestampHeader || !input.signatureHeader)
    return { valid: false }
  const tsRaw = input.timestampHeader.trim()
  if (!STRICT_TS_RE.test(tsRaw))
    return { valid: false }
  const parsedTs = Number.parseInt(tsRaw, 10)
  // Support 10-digit Unix seconds or 13-digit Unix milliseconds, normalizing to integer seconds.
  const ts = tsRaw.length === 13 ? Math.floor(parsedTs / 1000) : parsedTs
  if (!Number.isSafeInteger(ts))
    return { valid: false }

  const sigMatch = STRICT_SIG_RE.exec(input.signatureHeader.trim())
  if (!sigMatch)
    return { valid: false }
  const sigHex = sigMatch[1]!.toLowerCase()

  const nowSec = Math.floor((input.now ?? new Date()).getTime() / 1000)
  const maxSkew = input.maxSkewSeconds ?? 300
  if (Math.abs(nowSec - ts) > maxSkew)
    return { valid: false }

  const expected = createHmac('sha256', input.secret).update(`${ts}.${input.rawBody}`, 'utf8').digest('hex')
  const a = Buffer.from(sigHex, 'utf8')
  const b = Buffer.from(expected, 'utf8')
  if (a.length !== b.length || !timingSafeEqual(a, b))
    return { valid: false }
  return { valid: true, ts, sigHex }
}

/** Verify incoming HMAC-SHA256 webhook/edge-sensor signatures with replay-window check. */
export function verifySensorIngestSignature(input: {
  secret: string
  timestampHeader: string | null
  signatureHeader: string | null
  rawBody: string
  now?: Date
  maxSkewSeconds?: number
}): boolean {
  return verifySensorIngestSignatureDetailed(input).valid
}
