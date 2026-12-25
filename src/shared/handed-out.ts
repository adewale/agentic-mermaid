// Which layout views have left our code. A host reaches one only through a
// published layout hook (src/agent/public-family.ts), and may edit it there.

const handedOut = new WeakSet<object>()

/** Record that a host holds `positioned`, and so every part of it. */
export function markHandedOut(positioned: object): void {
  for (const part of Object.values(positioned)) if (typeof part === 'object' && part !== null) handedOut.add(part)
}
/** Whether a host has held this part of a view. A host's copy of the view
 * keeps the parts it did not replace. */
export function wasHandedOut(part: object): boolean { return handedOut.has(part) }
