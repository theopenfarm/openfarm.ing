import { readPhoto } from './finding-photos'
import { detectEvidenceMagic, MAX_EVIDENCE_BYTES, stripJpegExif } from './security/evidence-sanitizer'

export interface UploadedFileLike {
  readonly name: string
  readonly size: number
  bytes?: () => Promise<Uint8Array>
  arrayBuffer: () => Promise<ArrayBuffer>
  text: () => Promise<string>
}

export interface UploadRequest {
  get: (key: string) => unknown
  file?: (key: string) => UploadedFileLike | null
}

function realUpload(request: UploadRequest, field: string): UploadedFileLike | null {
  const uploaded = typeof request.file === 'function' ? request.file(field) : null
  if (!uploaded)
    return null
  // Browsers submit an empty unnamed File part for untouched optional file inputs.
  if (uploaded.size === 0 && !uploaded.name)
    return null
  return uploaded
}

async function readUploadBytes(uploaded: UploadedFileLike): Promise<Uint8Array> {
  if (typeof uploaded.bytes === 'function')
    return uploaded.bytes()
  return new Uint8Array(await uploaded.arrayBuffer())
}

export interface RequestPhotoResult {
  /** Whether the caller attempted to send a photo (binary upload or base64url field). */
  present: boolean
  /** Verified, EXIF-stripped JPEG bytes when valid; null when absent or refused. */
  bytes: Uint8Array | null
}

/**
 * Laravel-style photo reader for Stacks Actions.
 *
 * Accepts either a real `multipart/form-data` upload via `request.file(field)`
 * (`UploadedFile`) or a client-resized base64url string in `request.get(field)`.
 * Magic-byte JPEG verification and EXIF stripping run on both paths.
 */
export async function readRequestPhoto(
  request: UploadRequest,
  field = 'photo',
  fileField = `${field}_file`,
): Promise<RequestPhotoResult> {
  // Prefer a client-resized base64url photo when the browser already shrunk a
  // multi-megabyte phone image, then check binary multipart uploads (`photo` or `photo_file`).
  const sent = request.get(field)
  if (typeof sent === 'string' && sent.trim() !== '') {
    return { present: true, bytes: readPhoto(sent.trim()) }
  }

  const uploaded = realUpload(request, field) ?? realUpload(request, fileField)
  if (!uploaded)
    return { present: false, bytes: null }

  if (uploaded.size === 0 || uploaded.size > MAX_EVIDENCE_BYTES)
    return { present: true, bytes: null }

  const raw = await readUploadBytes(uploaded)
  if (raw.byteLength > MAX_EVIDENCE_BYTES || detectEvidenceMagic(raw) !== 'jpeg')
    return { present: true, bytes: null }

  return { present: true, bytes: stripJpegExif(raw).bytes }
}

/**
 * Read a text-based uploaded file (such as GeoJSON or KML) via Stacks'
 * `request.file(fileField)`, falling back to a pasted form field (`textFields`).
 */
export async function readRequestTextUpload(
  request: UploadRequest,
  fileField: string,
  textFields: readonly string[],
  maxBytes = 512 * 1024,
): Promise<{ present: boolean, text: string, tooLarge: boolean }> {
  const uploaded = realUpload(request, fileField)
  if (uploaded) {
    if (uploaded.size > maxBytes)
      return { present: true, text: '', tooLarge: true }
    return { present: true, text: await uploaded.text(), tooLarge: false }
  }
  for (const key of textFields) {
    const val = request.get(key)
    if (val !== undefined && val !== null && String(val).trim() !== '')
      return { present: true, text: String(val), tooLarge: false }
  }
  return { present: false, text: '', tooLarge: false }
}
