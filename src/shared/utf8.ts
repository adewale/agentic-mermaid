/** Exact UTF-8 byte count up to a caller-provided ceiling, without allocating
 * an encoded copy. Returning `limit + 1` means the value exceeded the ceiling
 * and scanning stopped early. */
export function boundedUtf8ByteLength(value: string, limit: number): number {
  // UTF-16 length is a lower bound on UTF-8 bytes, including lone surrogates.
  if (value.length !== 0 && value.length > limit) return limit + 1
  if (!/[^\x00-\x7f]/.test(value)) return value.length
  let bytes = 0
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index)
    if (code <= 0x7f) bytes += 1
    else if (code <= 0x7ff) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length) {
      const low = value.charCodeAt(index + 1)
      if (low >= 0xdc00 && low <= 0xdfff) {
        bytes += 4
        index++
      } else bytes += 3
    } else bytes += 3
    if (bytes > limit) return limit + 1
  }
  return bytes
}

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
