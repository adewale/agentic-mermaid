import { boundedUtf8ByteLength } from './utf8.ts'

/** Exact bounded UTF-8 count for one serialization emitted in chunks. A high
 * surrogate at a chunk boundary belongs to the next chunk when it starts
 * with its low surrogate; counting chunks independently would overcharge it.
 * No concatenated artifact or encoded copy is allocated. */
export function createBoundedUtf8ByteCounter(limit: number): Readonly<{ append(value: string): void; finish(): number }> {
  let bytes = 0, high = false
  const add = (count: number): void => { bytes = Math.min(limit + 1, bytes + count) }
  return {
    append(value) {
      if (bytes > limit || value.length === 0) return
      let start = 0, end = value.length
      if (high) {
        const first = value.charCodeAt(0)
        if (first >= 0xdc00 && first <= 0xdfff) { add(4); start = 1 } else add(3)
        high = false
      }
      if (bytes > limit) return
      if (start < end) {
        const last = value.charCodeAt(end - 1)
        if (last >= 0xd800 && last <= 0xdbff) { high = true; end-- }
        add(boundedUtf8ByteLength(start === 0 && end === value.length ? value : value.slice(start, end), limit - bytes))
      }
    },
    finish() { if (high) { add(3); high = false }; return bytes },
  }
}
