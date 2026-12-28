import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'

/**
 * Files that can be made again, kept until they take up too much room.
 *
 * For what is slow to make and the same for everybody. A cache that cannot be
 * read or written is not an error: the caller makes the thing again.
 */
export interface BoundedFileCache {
  read: (key: string) => Promise<Uint8Array<ArrayBuffer> | null>
  write: (key: string, bytes: Uint8Array) => Promise<void>
}

/** `name` is a folder under `storage/framework/runtime`. Tests get one of their own, so what they make up is never shown. */
export function boundedFileCache(name: string, maxBytes: number): BoundedFileCache {
  const directory = process.env.APP_ENV === 'test' ? join(tmpdir(), `openfarm-cache-${process.pid}`, name) : join(process.cwd(), 'storage/framework/runtime', name)
  let held: number | null = null
  const fileOf = (key: string): string => join(directory, createHash('sha256').update(key).digest('hex').slice(0, 40))

  /** Remove the oldest until a quarter of the room is free, so this does not run on every write. */
  async function makeRoom(): Promise<void> {
    const names = await readdir(directory)
    const files = (await Promise.all(names.map(async (name) => {
      const info = await stat(join(directory, name)).catch(() => null)
      return info?.isFile() ? { name, size: info.size, at: info.mtimeMs } : null
    }))).filter(file => file !== null).sort((a, b) => a.at - b.at)
    held = files.reduce((sum, file) => sum + file.size, 0)
    if (held <= maxBytes)
      return
    for (const file of files) {
      await rm(join(directory, file.name), { force: true })
      held -= file.size
      if (held <= maxBytes * 0.75)
        break
    }
  }

  return {
    async read(key) {
      try {
        const file = Bun.file(fileOf(key))
        return await file.exists() ? await file.bytes() : null
      }
      catch {
        return null
      }
    },
    async write(key, bytes) {
      try {
        await mkdir(directory, { recursive: true })
        if (held === null)
          await makeRoom()
        // Under another name first, so nobody reads half a file.
        const target = fileOf(key)
        const partial = `${target}.${randomUUID().slice(0, 8)}`
        await Bun.write(partial, bytes)
        await rename(partial, target)
        held = (held ?? 0) + bytes.length
        if (held > maxBytes)
          await makeRoom()
      }
      catch {
        // Not kept, and made again next time.
      }
    },
  }
}
