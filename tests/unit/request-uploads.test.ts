import { Buffer } from 'node:buffer'
import { describe, expect, it } from 'bun:test'
import { uploadedFile } from '@stacksjs/storage'
import { readRequestPhoto, readRequestTextUpload } from '../../app/Support/request-uploads'

const VALID_JPEG = new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xFF, 0xD9])

function fakeRequest(fields: Record<string, unknown>, files: Record<string, File | null> = {}) {
  return {
    get: (key: string) => fields[key],
    file: (key: string) => (files[key] ? uploadedFile(files[key]!) : null),
  }
}

describe('Laravel-style request upload helpers', () => {
  it('reads valid binary JPEG uploads from request.file() and ignores empty optional inputs', async () => {
    const empty = await readRequestPhoto(fakeRequest({}, { photo: new File([], '', { type: 'application/octet-stream' }) }))
    expect(empty).toEqual({ present: false, bytes: null })

    const binary = await readRequestPhoto(fakeRequest({}, { photo_file: new File([VALID_JPEG], 'leaf.jpg', { type: 'image/jpeg' }) }))
    expect(binary.present).toBe(true)
    expect(binary.bytes).not.toBeNull()
    expect(binary.bytes![0]).toBe(0xFF)
    expect(binary.bytes![1]).toBe(0xD8)
  })

  it('rejects non-JPEG binary uploads and still accepts base64url payloads', async () => {
    const bad = await readRequestPhoto(fakeRequest({}, { photo: new File(['not a jpeg'], 'fake.jpg', { type: 'image/jpeg' }) }))
    expect(bad).toEqual({ present: true, bytes: null })

    const b64 = Buffer.from(VALID_JPEG).toString('base64url')
    const legacy = await readRequestPhoto(fakeRequest({ photo: b64 }))
    expect(legacy.present).toBe(true)
    expect(legacy.bytes).not.toBeNull()
  })

  it('reads GeoJSON/KML from multipart boundary_file with fallback to pasted geometry text', async () => {
    const geo = '{"type":"Polygon","coordinates":[[[10,52],[10.01,52],[10.01,52.01],[10,52.01],[10,52]]]}'
    const fromFile = await readRequestTextUpload(
      fakeRequest({}, { boundary_file: new File([geo], 'north.geojson', { type: 'application/geo+json' }) }),
      'boundary_file',
      ['geometry'],
    )
    expect(fromFile).toEqual({ present: true, text: geo, tooLarge: false })

    const fromText = await readRequestTextUpload(fakeRequest({ geometry: geo }), 'boundary_file', ['geometry'])
    expect(fromText).toEqual({ present: true, text: geo, tooLarge: false })
  })
})
