import type { TerminalBounds } from './terminal-document.ts'

const STRIDE = 2 ** 26
type Border = { frame: number; axis: number }
type Crosses = (x: number, y: number, axis: number, entered: readonly boolean[]) => boolean

/** Settled borders shared across route attempts. The permitted crossing axis
 * is 1 horizontal, 2 vertical, or 0 at a corner. Later frames win overlaps. */
export function frameBorders(enclosures: readonly TerminalBounds[]): { crosses: Crosses } | undefined {
  const cells = new Map<number, Border>()
  enclosures.forEach((box, frame) => {
    const right = box.x + box.width - 1, bottom = box.y + box.height - 1
    for (let x = box.x; x <= right; x++) for (const y of [box.y, bottom]) cells.set(x * STRIDE + y, { frame, axis: x === box.x || x === right ? 0 : 2 })
    for (let y = box.y + 1; y < bottom; y++) for (const x of [box.x, right]) cells.set(x * STRIDE + y, { frame, axis: 1 })
  })
  if (!cells.size) return

  // Short searches keep the Map. After four probes per distinct cell try
  // once to replace the lookup, releasing the Map with the original closure.
  let remaining = 4 * cells.size
  const borders: { crosses: Crosses } = {
    crosses(x, y, axis, entered) {
      const border = cells.get(x * STRIDE + y)
      if (--remaining === 0 && enclosures.length <= 63) borders.crosses = borderPlane(cells) ?? borders.crosses
      return !border || (entered[border.frame]! && border.axis === axis)
    },
  }
  return borders
}

function borderPlane(cells: ReadonlyMap<number, Border>): Crosses | undefined {
  // Decode the *packed key* on both paths, never the raw coordinates. Even
  // (x, STRIDE) and (x + 1, 0) must still address exactly the same cell.
  let minX = Infinity, minY = Infinity, maxX = 0, maxY = 0
  for (const key of cells.keys()) {
    if (!Number.isInteger(key) || key < 0 || key >= STRIDE * STRIDE) return
    const x = Math.floor(key / STRIDE), y = key & (STRIDE - 1)
    minX = Math.min(minX, x); maxX = Math.max(maxX, x)
    minY = Math.min(minY, y); maxY = Math.max(maxY, y)
  }
  // Each dimension is at most 2^26, so area is exact. These bounds choose
  // storage only; sparse or oversized borders retain their Map.
  const width = maxX - minX + 1, area = width * (maxY - minY + 1)
  if (area > 1024 * 1024 || area > 64 * cells.size) return
  const bytes = new Uint8Array(area)
  for (const [key, border] of cells) {
    const x = Math.floor(key / STRIDE), y = key & (STRIDE - 1)
    bytes[(y - minY) * width + (x - minX)] = 4 * (border.frame + 1) + border.axis
  }
  return (fromX, fromY, axis, entered) => {
    const key = fromX * STRIDE + fromY
    if (!Number.isInteger(key)) return true
    const x = Math.floor(key / STRIDE)
    if (x < minX || x > maxX) return true
    const y = key & (STRIDE - 1)
    if (y < minY || y > maxY) return true
    const code = bytes[(y - minY) * width + (x - minX)]!
    return !code || (entered[(code >>> 2) - 1]! && (code & 3) === axis)
  }
}
