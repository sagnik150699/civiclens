import { DatabaseSync } from 'node:sqlite'

import type { ObjectBucket, SqlDatabase, SqlStatement } from '@/lib/cf-env'

/**
 * Stand-ins for the Worker's database and photo bucket, for unit tests.
 *
 * The database runs the store's real SQL against an in-memory SQLite, so the
 * limit checks and the conditional inserts are tested as written.
 */
type SqlValue = null | number | bigint | string

export function createDatabase(): { db: SqlDatabase; raw: DatabaseSync } {
  const raw = new DatabaseSync(':memory:')

  const statement = (sql: string, values: SqlValue[] = []): SqlStatement => ({
    bind: (...next) => statement(sql, next as SqlValue[]),
    first: async <T>() => (raw.prepare(sql).get(...values) ?? null) as T | null,
    all: async <T>() => ({ results: raw.prepare(sql).all(...values) as T[] }),
    run: async () => raw.prepare(sql).run(...values),
  })

  return {
    raw,
    db: {
      prepare: (sql) => statement(sql),
      batch: async (statements) => {
        for (const item of statements) await item.run()
        return []
      },
    },
  }
}

export type FakeBucket = {
  bucket: ObjectBucket
  objects: Map<string, { bytes: Uint8Array; contentType?: string }>
  /** Makes the next `put` fail, as a storage outage would. */
  failNextPut(): void
}

export function createBucket(): FakeBucket {
  const objects = new Map<string, { bytes: Uint8Array; contentType?: string }>()
  let failPut = false

  return {
    objects,
    failNextPut: () => {
      failPut = true
    },
    bucket: {
      put: async (key, value, options) => {
        if (failPut) {
          failPut = false
          throw new Error('storage is down')
        }
        const bytes = value instanceof Uint8Array ? value : new Uint8Array(value)
        objects.set(key, { bytes: new Uint8Array(bytes), contentType: options?.httpMetadata?.contentType })
      },
      get: async (key) => {
        const found = objects.get(key)
        if (!found) return null
        return { body: new Blob([found.bytes as BlobPart]).stream(), size: found.bytes.length }
      },
      delete: async (key) => {
        objects.delete(key)
      },
    },
  }
}

/** The smallest files that pass as each photo type, with the given size in pixels in their header. */
export function pngBytes(width = 4, height = 3): Uint8Array {
  const bytes = new Uint8Array(33)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const view = new DataView(bytes.buffer)
  view.setUint32(8, 13)
  bytes.set([0x49, 0x48, 0x44, 0x52], 12)
  view.setUint32(16, width)
  view.setUint32(20, height)
  return bytes
}

export function jpegBytes(width = 4, height = 3): Uint8Array {
  const bytes = new Uint8Array(2 + 18 + 19)
  const view = new DataView(bytes.buffer)
  bytes.set([0xff, 0xd8])
  // An APP0 segment first, as real files have, then the frame header.
  bytes.set([0xff, 0xe0], 2)
  view.setUint16(4, 16)
  bytes.set([0xff, 0xc0], 20)
  view.setUint16(22, 17)
  bytes[24] = 8
  view.setUint16(25, height)
  view.setUint16(27, width)
  return bytes
}

export function webpBytes(width = 4, height = 3): Uint8Array {
  const bytes = new Uint8Array(30)
  bytes.set([0x52, 0x49, 0x46, 0x46])
  bytes.set([0x57, 0x45, 0x42, 0x50], 8)
  bytes.set([0x56, 0x50, 0x38, 0x58], 12)
  const w = width - 1
  const h = height - 1
  bytes.set([w & 0xff, (w >> 8) & 0xff, (w >> 16) & 0xff], 24)
  bytes.set([h & 0xff, (h >> 8) & 0xff, (h >> 16) & 0xff], 27)
  return bytes
}
