// ============================================================================
// Block statements pinned Mermaid reads only after the block they name
// (FamilyOperations.existingTargets). Mermaid 12.2.0 builds blocks in
// statement order: a `style` before the statement that declares its block
// fails the parse, and a `class` before it drops the block. Ours applies both
// wherever they stand, so a source-preserving edit must not write one above
// its block where the canonical writer writes it below.
// ============================================================================

import { readBlockSource } from './block-body.ts'
import type { PrematureStatement } from './family-registry.ts'

/** The block ids a `style id1,id2 …` or `class id1,id2 name` statement names. */
export function blockExistingTargets(statement: string): string[] {
  const match = /^(?:style|class)\s+(\S+)/.exec(statement.trim())
  return match ? match[1]!.split(',').map(id => id.trim()).filter(Boolean) : []
}

/** The `style` and `class` statements of a Block source written above the
 * declaration of a block they name that Mermaid reads, where Mermaid fails
 * the diagram (`style`) or drops the block (`class`): the reader's own record
 * of Mermaid's statement order, the one verify reports from. A `class` for a
 * block Mermaid reads no declaration of (an inner node of a chained link) is
 * no effect in Mermaid wherever it stands, so it is not counted here. */
export function blockPrematureStatements(source: string): PrematureStatement[] {
  const reading = readBlockSource(source)
  if (!reading) return []
  const lines = source.split(/\r?\n/)
  const premature = new Map<number, string[]>()
  for (const { id, early, unknown, mermaid, offset } of reading.read.styleTargets) {
    if (!early || unknown || (mermaid !== 'drops' && mermaid !== 'rejects') || offset === undefined) continue
    const line = reading.lineAt(offset)
    premature.set(line, [...(premature.get(line) ?? []), id])
  }
  return [...premature].map(([line, names]) => ({ line, statement: lines[line - 1]!.trim(), names }))
}
