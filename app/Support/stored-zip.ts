/**
 * A ZIP archive of small files, stored without compression: enough for a set
 * of files that only work together, such as a shapefile.
 */
export function storedZip(files: readonly { name: string, content: Uint8Array }[], modified = new Date()): Uint8Array<ArrayBuffer> {
  const time = (modified.getUTCHours() << 11) | (modified.getUTCMinutes() << 5) | (modified.getUTCSeconds() >> 1)
  const date = (Math.max(0, modified.getUTCFullYear() - 1980) << 9) | ((modified.getUTCMonth() + 1) << 5) | modified.getUTCDate()
  const local: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  for (const { name, content } of files) {
    const nameBytes = new TextEncoder().encode(name)
    // What a local header and a directory entry share: version 2.0, UTF-8 names, stored.
    const shared = new DataView(new ArrayBuffer(26))
    shared.setUint16(0, 20, true)
    shared.setUint16(2, 0x0800, true)
    shared.setUint16(6, time, true)
    shared.setUint16(8, date, true)
    shared.setUint32(10, Bun.hash.crc32(content), true)
    shared.setUint32(14, content.length, true)
    shared.setUint32(18, content.length, true)
    shared.setUint16(22, nameBytes.length, true)
    const sharedBytes = new Uint8Array(shared.buffer)
    const header = joined([Uint8Array.of(0x50, 0x4B, 3, 4), sharedBytes, nameBytes])
    local.push(header, content)

    const place = new DataView(new ArrayBuffer(14))
    place.setUint32(10, offset, true)
    central.push(joined([Uint8Array.of(0x50, 0x4B, 1, 2, 20, 0), sharedBytes, new Uint8Array(place.buffer), nameBytes]))
    offset += header.length + content.length
  }
  const directory = joined(central)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054B50, true)
  end.setUint16(8, files.length, true)
  end.setUint16(10, files.length, true)
  end.setUint32(12, directory.length, true)
  end.setUint32(16, offset, true)
  return joined([...local, directory, new Uint8Array(end.buffer)])
}

function joined(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}
