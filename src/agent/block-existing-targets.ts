// ============================================================================
// Block statements pinned Mermaid reads only after the block they name
// (FamilyOperations.existingTargets). Mermaid 12.2.0 builds blocks in
// statement order: a `style` before the statement that declares its block
// fails the parse, and a `class` before it is ignored. Ours applies both
// wherever they stand, so a source-preserving edit must not write one above
// its block where the canonical writer writes it below.
// ============================================================================

import { tokenize } from '../block/lexer.ts'
import { T } from '../block/tokens.ts'
import type { PrematureStatement } from './family-registry.ts'

/** The block ids a `style id1,id2 …` or `class id1,id2 name` statement names. */
export function blockExistingTargets(statement: string): string[] {
  const match = /^(?:style|class)\s+(\S+)/.exec(statement.trim())
  return match ? match[1]!.split(',').map(id => id.trim()).filter(Boolean) : []
}

/** The `style` and `class` statements of a Block source written before a
 * block they name is first mentioned (declared, or named by an edge). */
export function blockPrematureStatements(source: string): PrematureStatement[] {
  const lines = source.split(/\r?\n/)
  const header = lines.findIndex(line => /^block(?:-beta)?\b/.test(line.trim()))
  if (header < 0) return []
  const body = lines.slice(header).join('\n')
  let tokens: ReturnType<typeof tokenize>
  try { tokens = tokenize(body) } catch { return [] }
  const starts = [0]
  for (let at = body.indexOf('\n'); at >= 0; at = body.indexOf('\n', at + 1)) starts.push(at + 1)
  const lineOf = (offset: number) => {
    let low = 0, high = starts.length - 1
    while (low < high) { const mid = (low + high + 1) >> 1; if (starts[mid]! <= offset) low = mid; else high = mid - 1 }
    return low
  }
  const mentioned = new Set<string>()
  const premature: PrematureStatement[] = []
  for (let index = 0; index < tokens.types.length; index++) {
    const type = tokens.types[index]
    if (type === T.NODE_ID) mentioned.add(tokens.texts[index]!.trim())
    else if ((type === T.STYLE_ENTITY_IDS || type === T.CLASSENTITY_IDS) && index > 0) {
      const names = tokens.texts[index]!.split(',').map(id => id.trim()).filter(id => id && !mentioned.has(id))
      if (!names.length) continue
      const line = lineOf(tokens.starts[index - 1]!)
      premature.push({ line: header + line + 1, statement: lines[header + line]!.trim(), names })
    }
  }
  return premature
}
