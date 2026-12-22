import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { inflateSync } from 'node:zlib'
import { scrubSecretsFromString } from './secret-scrubber'

/**
 * Field Evidence Binary Magic-Byte Verifier, Polyglot Blocker, Lossless JPEG
 * EXIF GPS Stripper & RFC 9457 Problem Details Helper.
 */

export type EvidenceFileKind = 'jpeg' | 'png' | 'webp' | 'pdf' | 'zip' | 'tiff' | 'unknown'

export interface SanitizedEvidenceResult {
  allowed: boolean
  detectedType: EvidenceFileKind
  mimeType: string
  originalBytes: number
  sanitizedBytes: number
  exifSegmentsStripped: number
  polyglotDetected: boolean
  sha256: string
  reason?: string
  sanitizedBase64?: string
}

const MIME: Record<EvidenceFileKind, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  pdf: 'application/pdf',
  zip: 'application/zip',
  tiff: 'image/tiff',
  unknown: 'application/octet-stream',
}

const POLYGLOT_RE = [
  /<script\b/i,
  /<svg\b/i,
  /<!doctype\s+html/i,
  /<html\b/i,
  /<iframe\b/i,
  /<object\b/i,
  /<embed\b/i,
  /javascript:/i,
  /vbscript:/i,
  /\bon[a-z]+\s*=/i,
]

export function detectEvidenceMagic(bytes: Uint8Array): EvidenceFileKind {
  if (bytes.length < 4)
    return 'unknown'
  if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF)
    return 'jpeg'
  if (
    bytes.length >= 8
    && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47
    && bytes[4] === 0x0D && bytes[5] === 0x0A && bytes[6] === 0x1A && bytes[7] === 0x0A
  ) {
    return 'png'
  }
  if (
    bytes.length >= 12
    && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return 'webp'
  }
  if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)
    return 'pdf'
  if (bytes[0] === 0x50 && bytes[1] === 0x4B && (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07))
    return 'zip'
  if (
    (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2A && bytes[3] === 0x00)
    || (bytes[0] === 0x4D && bytes[1] === 0x4D && bytes[2] === 0x00 && bytes[3] === 0x2A)
  ) {
    return 'tiff'
  }
  return 'unknown'
}

export function stripJpegExif(bytes: Uint8Array): { bytes: Uint8Array, strippedSegments: number } {
  if (detectEvidenceMagic(bytes) !== 'jpeg')
    return { bytes, strippedSegments: 0 }

  const out: Uint8Array[] = [bytes.subarray(0, 2)]
  let offset = 2
  let strippedSegments = 0

  while (offset + 1 < bytes.length) {
    if (bytes[offset] !== 0xFF) {
      out.push(bytes.subarray(offset))
      break
    }
    // Skip ITU-T T.81 consecutive 0xFF fill bytes before marker code
    let markerPos = offset + 1
    while (markerPos < bytes.length && bytes[markerPos] === 0xFF)
      markerPos++
    if (markerPos >= bytes.length) {
      out.push(bytes.subarray(offset))
      break
    }
    const marker = bytes[markerPos] ?? 0
    if (marker === 0xDA || marker === 0xD9) {
      // Truncate any post-EOI (0xFFD9) trailer bytes after SOS/EOI scan data.
      if (marker === 0xD9) {
        out.push(bytes.subarray(offset, markerPos + 1))
      }
      else {
        let eoiEnd = bytes.length
        for (let k = bytes.length - 2; k >= markerPos + 1; k--) {
          if (bytes[k] === 0xFF && bytes[k + 1] === 0xD9) {
            eoiEnd = k + 2
            break
          }
        }
        if (eoiEnd < bytes.length)
          strippedSegments += 1
        out.push(bytes.subarray(offset, eoiEnd))
      }
      break
    }
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD8)) {
      out.push(bytes.subarray(offset, markerPos + 1))
      offset = markerPos + 1
      continue
    }
    if (markerPos + 2 >= bytes.length) {
      out.push(bytes.subarray(offset))
      break
    }
    const segLen = ((bytes[markerPos + 1] ?? 0) << 8) | (bytes[markerPos + 2] ?? 0)
    const nextOffset = markerPos + 1 + segLen
    if (segLen < 2 || nextOffset > bytes.length) {
      out.push(bytes.subarray(offset))
      break
    }
    // Strip EXIF/XMP (APP1 0xE1), ICC/FlashPix (APP2 0xE2), Ducky (APP12 0xEC), IPTC/Photoshop (APP13 0xED), and COM (0xFE).
    if (marker === 0xE1 || marker === 0xE2 || marker === 0xEC || marker === 0xED || marker === 0xFE)
      strippedSegments += 1
    else
      out.push(bytes.subarray(offset, nextOffset))
    offset = nextOffset
  }

  return {
    bytes: new Uint8Array(Buffer.concat(out.map(c => Buffer.from(c)))),
    strippedSegments,
  }
}

const PNG_STRIP_CHUNKS = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt'])

export function stripPngMetadata(bytes: Uint8Array): { bytes: Uint8Array, strippedSegments: number } {
  if (detectEvidenceMagic(bytes) !== 'png')
    return { bytes, strippedSegments: 0 }
  const out: Uint8Array[] = [bytes.subarray(0, 8)]
  let offset = 8
  let strippedSegments = 0
  while (offset + 12 <= bytes.length) {
    const len = ((bytes[offset]! << 24) | (bytes[offset + 1]! << 16) | (bytes[offset + 2]! << 8) | bytes[offset + 3]!) >>> 0
    const chunkType = Buffer.from(bytes.subarray(offset + 4, offset + 8)).toString('ascii')
    const next = offset + 12 + len
    if (next > bytes.length) {
      out.push(bytes.subarray(offset))
      break
    }
    if (PNG_STRIP_CHUNKS.has(chunkType)) {
      strippedSegments += 1
    }
    else {
      out.push(bytes.subarray(offset, next))
    }
    offset = next
    if (chunkType === 'IEND')
      break
  }
  return { bytes: new Uint8Array(Buffer.concat(out.map(c => Buffer.from(c)))), strippedSegments }
}

const WEBP_STRIP_CHUNKS = new Set(['EXIF', 'XMP '])

export function stripWebpMetadata(bytes: Uint8Array): { bytes: Uint8Array, strippedSegments: number } {
  if (detectEvidenceMagic(bytes) !== 'webp' || bytes.length < 12)
    return { bytes, strippedSegments: 0 }
  const chunks: Uint8Array[] = []
  let offset = 12
  let strippedSegments = 0
  while (offset + 8 <= bytes.length) {
    const fourcc = Buffer.from(bytes.subarray(offset, offset + 4)).toString('ascii')
    const size = (bytes[offset + 4]! | (bytes[offset + 5]! << 8) | (bytes[offset + 6]! << 16) | (bytes[offset + 7]! << 24)) >>> 0
    const padded = size + (size % 2)
    const next = offset + 8 + padded
    if (next > bytes.length)
      break
    if (WEBP_STRIP_CHUNKS.has(fourcc)) {
      strippedSegments += 1
    }
    else {
      chunks.push(bytes.subarray(offset, next))
    }
    offset = next
  }
  if (strippedSegments === 0)
    return { bytes, strippedSegments: 0 }
  const body = Buffer.concat(chunks.map(c => Buffer.from(c)))
  const header = Buffer.alloc(12)
  header.write('RIFF', 0, 'ascii')
  header.writeUInt32LE(4 + body.length, 4)
  header.write('WEBP', 8, 'ascii')
  return { bytes: new Uint8Array(Buffer.concat([header, body])), strippedSegments }
}

function pdfHasActiveContentInCompressedStreams(bytes: Uint8Array, pdfActiveRe: RegExp): boolean {
  const buf = Buffer.from(bytes)
  const streamToken = Buffer.from('stream')
  const endstreamToken = Buffer.from('endstream')
  let pos = 0
  let streamsInspected = 0
  while (pos < buf.length && streamsInspected < 32) {
    const startIdx = buf.indexOf(streamToken, pos)
    if (startIdx === -1)
      break
    let dataStart = startIdx + streamToken.length
    if (buf[dataStart] === 0x0D && buf[dataStart + 1] === 0x0A)
      dataStart += 2
    else if (buf[dataStart] === 0x0A)
      dataStart += 1
    else {
      pos = dataStart
      continue
    }
    const endIdx = buf.indexOf(endstreamToken, dataStart)
    if (endIdx === -1)
      break
    pos = endIdx + endstreamToken.length
    const compressed = buf.subarray(dataStart, endIdx)
    if (compressed.length < 2 || compressed.length > 2 * 1024 * 1024)
      continue
    streamsInspected += 1
    try {
      const inflated = inflateSync(compressed, { maxOutputLength: 256 * 1024 })
      const text = inflated.toString('latin1')
      const decoded = text.includes('#')
        ? text.replace(/#([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
        : text
      if (pdfActiveRe.test(decoded) || POLYGLOT_RE.some(re => re.test(text)))
        return true
    }
    catch (error) {
      // Not deflate, or damaged: nothing a reader could run from it. A packed
      // group of objects too large to look through is refused, because that is
      // where a script would be hidden; a large picture is not.
      if ((error as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') {
        const dictionary = buf.toString('latin1', Math.max(0, startIdx - 512), startIdx)
          .replace(/#([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
        if (dictionary.slice(dictionary.lastIndexOf(' obj') + 1).includes('/ObjStm'))
          return true
      }
    }
  }
  return false
}

/** The largest file whose base64 text fits in a request body of 1 MiB (`config/server.ts`). */
export const MAX_EVIDENCE_BYTES = 750_000

export function sanitizeFieldEvidenceBinary(
  bytes: Uint8Array,
  options: { stripExif?: boolean, maxBytes?: number, includeBase64?: boolean } = {},
): SanitizedEvidenceResult {
  const maxBytes = options.maxBytes ?? MAX_EVIDENCE_BYTES
  const detectedType = detectEvidenceMagic(bytes)

  if (bytes.length === 0 || bytes.length > maxBytes) {
    return {
      allowed: false,
      detectedType,
      mimeType: MIME[detectedType],
      originalBytes: bytes.length,
      sanitizedBytes: 0,
      exifSegmentsStripped: 0,
      polyglotDetected: false,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      reason: bytes.length === 0 ? 'empty_file' : 'file_too_large',
    }
  }

  // Scan the entire file in overlapping 1 MiB windows so >2 MB middle-file payloads cannot evade inspection
  const pdfActiveRe = /\/(?:JavaScript|JS|OpenAction|Launch|AA|RichMedia|XFA|EmbeddedFile)\b/i
  const chunkStep = 1024 * 1024
  const overlap = 256
  let polyglotDetected = false

  for (let offset = 0; offset < bytes.length; offset += chunkStep) {
    const start = Math.max(0, offset - overlap)
    const end = Math.min(bytes.length, offset + chunkStep)
    const windowText = Buffer.from(bytes.subarray(start, end)).toString('latin1')
    if (detectedType === 'pdf') {
      // Decode PDF hex-escaped name tokens (e.g. /J#61vaScript -> /JavaScript) before active-content check
      const decodedPdf = windowText.includes('#')
        ? windowText.replace(/#([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
        : windowText
      if (pdfActiveRe.test(decodedPdf) || POLYGLOT_RE.some(re => re.test(windowText))) {
        polyglotDetected = true
        break
      }
    }
    else if (POLYGLOT_RE.some(re => re.test(windowText))) {
      polyglotDetected = true
      break
    }
  }

  if (!polyglotDetected && detectedType === 'pdf' && pdfHasActiveContentInCompressedStreams(bytes, pdfActiveRe)) {
    polyglotDetected = true
  }

  if (polyglotDetected) {
    return {
      allowed: false,
      detectedType,
      mimeType: MIME[detectedType],
      originalBytes: bytes.length,
      sanitizedBytes: 0,
      exifSegmentsStripped: 0,
      polyglotDetected: true,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      reason: 'polyglot_script_detected',
    }
  }

  if (detectedType === 'unknown') {
    return {
      allowed: false,
      detectedType,
      mimeType: MIME.unknown,
      originalBytes: bytes.length,
      sanitizedBytes: 0,
      exifSegmentsStripped: 0,
      polyglotDetected: false,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      reason: 'unsupported_magic_signature',
    }
  }

  let cleaned: { bytes: Uint8Array, strippedSegments: number } = { bytes, strippedSegments: 0 }
  if (options.stripExif !== false) {
    if (detectedType === 'jpeg')
      cleaned = stripJpegExif(bytes)
    else if (detectedType === 'png')
      cleaned = stripPngMetadata(bytes)
    else if (detectedType === 'webp')
      cleaned = stripWebpMetadata(bytes)
  }

  return {
    allowed: true,
    detectedType,
    mimeType: MIME[detectedType],
    originalBytes: bytes.length,
    sanitizedBytes: cleaned.bytes.length,
    exifSegmentsStripped: cleaned.strippedSegments,
    polyglotDetected: false,
    sha256: createHash('sha256').update(cleaned.bytes).digest('hex'),
    ...(options.includeBase64 ? { sanitizedBase64: Buffer.from(cleaned.bytes).toString('base64') } : {}),
  }
}

export function openFarmProblemResponse(input: {
  status: number
  code: string
  title: string
  detail: string
  requestId?: string
}): Response {
  const safeCode = input.code.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '_') || 'error'
  const body = {
    type: `https://openfarm.ing/problems/${safeCode}`,
    title: scrubSecretsFromString(input.title.trim().slice(0, 140)),
    status: input.status,
    detail: scrubSecretsFromString(input.detail.trim().slice(0, 400)),
    code: safeCode,
    ...(input.requestId ? { requestId: input.requestId } : {}),
  }
  return new Response(JSON.stringify(body), {
    status: input.status,
    headers: {
      'Content-Type': 'application/problem+json; charset=utf-8',
      'Cache-Control': 'private, no-store',
    },
  })
}
