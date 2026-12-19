import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { listHoldingAudit } from './holding-audit'

/**
 * Domain-Separated SHA-256 Merkle Tree & O(log N) Regulatory Inclusion Proofs.
 */

export interface MerkleStep {
  position: 'left' | 'right'
  hash: string
}

export interface HoldingMerkleProof {
  leafIndex: number
  leafHash: string
  root: string
  leafCount: number
  steps: MerkleStep[]
}

function sha256(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex')
}

function hashLeaf(item: string): string {
  return sha256(Buffer.concat([Buffer.from([0x00]), Buffer.from(item, 'utf8')]))
}

function hashPair(left: string, right: string): string {
  return sha256(Buffer.concat([Buffer.from([0x01]), Buffer.from(left, 'hex'), Buffer.from(right, 'hex')]))
}

export function buildAuditMerkleTree(items: readonly string[]): { root: string, leafCount: number, leaves: string[], layers: string[][] } {
  if (items.length === 0) {
    const emptyRoot = sha256(Buffer.from('EMPTY_OPENFARMING_MERKLE', 'utf8'))
    return { root: emptyRoot, leafCount: 0, leaves: [], layers: [[emptyRoot]] }
  }
  const leaves = items.map(hashLeaf)
  const layers: string[][] = [leaves]
  let cur = leaves
  while (cur.length > 1) {
    const next: string[] = []
    for (let i = 0; i < cur.length; i += 2) {
      const left = cur[i]!
      const right = cur[i + 1]
      // RFC 6962 odd-node promotion avoids duplicate-leaf second-preimage malleability
      next.push(right !== undefined ? hashPair(left, right) : left)
    }
    layers.push(next)
    cur = next
  }
  return { root: cur[0]!, leafCount: leaves.length, leaves, layers }
}

export function createInclusionProof(items: readonly string[], leafIndex: number): HoldingMerkleProof {
  const tree = buildAuditMerkleTree(items)
  if (!Number.isInteger(leafIndex) || leafIndex < 0 || leafIndex >= tree.leafCount) {
    throw new RangeError(`Leaf index ${leafIndex} out of bounds for ${tree.leafCount} items`)
  }
  const steps: MerkleStep[] = []
  let idx = leafIndex
  for (let layerIdx = 0; layerIdx < tree.layers.length - 1; layerIdx++) {
    const layer = tree.layers[layerIdx]!
    const isRight = idx % 2 === 1
    const siblingIdx = isRight ? idx - 1 : idx + 1
    if (siblingIdx >= 0 && siblingIdx < layer.length) {
      steps.push({ position: isRight ? 'left' : 'right', hash: layer[siblingIdx]! })
    }
    idx = Math.floor(idx / 2)
  }
  return {
    leafIndex,
    leafHash: tree.leaves[leafIndex]!,
    root: tree.root,
    leafCount: tree.leafCount,
    steps,
  }
}

const HEX64_RE = /^[0-9a-f]{64}$/i

export function verifyInclusionProof(item: string, proof: HoldingMerkleProof): boolean {
  if (
    !proof
    || !Number.isInteger(proof.leafCount)
    || proof.leafCount <= 0
    || !Number.isInteger(proof.leafIndex)
    || proof.leafIndex < 0
    || proof.leafIndex >= proof.leafCount
    || !Array.isArray(proof.steps)
    || proof.steps.length > 64
    || !HEX64_RE.test(proof.leafHash)
    || !HEX64_RE.test(proof.root)
  ) {
    return false
  }
  let computed = hashLeaf(item)
  if (computed !== proof.leafHash.toLowerCase()) return false

  // Deterministically derive expected sibling positions and exact step count from (leafIndex, leafCount)
  const expectedPositions: Array<'left' | 'right'> = []
  let idx = proof.leafIndex
  let layerSize = proof.leafCount
  while (layerSize > 1) {
    const isRight = idx % 2 === 1
    const siblingIdx = isRight ? idx - 1 : idx + 1
    if (siblingIdx >= 0 && siblingIdx < layerSize) {
      expectedPositions.push(isRight ? 'left' : 'right')
    }
    idx = Math.floor(idx / 2)
    layerSize = Math.ceil(layerSize / 2)
  }

  if (proof.steps.length !== expectedPositions.length)
    return false

  for (let i = 0; i < proof.steps.length; i++) {
    const step = proof.steps[i]!
    const expectedPos = expectedPositions[i]!
    if (step.position !== expectedPos || !HEX64_RE.test(step.hash))
      return false
    computed = expectedPos === 'left'
      ? hashPair(step.hash, computed)
      : hashPair(computed, step.hash)
  }
  return computed === proof.root.toLowerCase()
}

export function buildHoldingAuditMerkleAnchor(farmId: number, limit = 100): {
  farmId: number
  root: string
  leafCount: number
  latestProof: HoldingMerkleProof | null
} {
  // Order leaves oldest-first so leaf index 0 stays append-stable across STH checkpoints.
  const entries = [...listHoldingAudit(farmId, limit)].reverse()
  const serialized = entries.map(e => JSON.stringify({ seq: e.seq, action: e.action, target: e.target, entryHash: e.entryHash }))
  const tree = buildAuditMerkleTree(serialized)
  return {
    farmId,
    root: tree.root,
    leafCount: tree.leafCount,
    latestProof: serialized.length > 0 ? createInclusionProof(serialized, serialized.length - 1) : null,
  }
}
